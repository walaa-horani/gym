import "server-only";
import { once } from "node:events";
import { Redis } from "ioredis";
import { env } from "./env";
import { logEvent } from "./log";
import { redisKeys } from "./redis";

/**
 * The gate's only way to Redis. Every call has a hard deadline and goes through a circuit breaker, so a
 * Redis that is down or hanging costs at most a few short timeouts and then nothing. Callers get
 * `{ ok: false }` instead of an error and must have an answer that is just as safe without Redis.
 */
export const REDIS_TIMEOUT_MS = 150;
export const BREAKER_THRESHOLD = 3;
export const BREAKER_COOLDOWN_MS = 2_000;
const EPOCH_TTL_SECONDS = 24 * 60 * 60;

type BreakerState = "closed" | "open" | "half-open";

type Guard = {
  client?: Redis;
  state: BreakerState;
  failures: number;
  retryAt: number;
  /** Raised whenever cached data may be stale. Flushed up to `flushed`. */
  dirty: number;
  flushed: number;
};

const fresh = (): Guard => ({ client: undefined, state: "closed", failures: 0, retryAt: 0, dirty: 0, flushed: 0 });
// Survives hot reloads in development.
const globalStore = globalThis as unknown as { gymRedisGuard?: Guard };
const guard = (globalStore.gymRedisGuard ??= fresh());

function client(): Redis {
  if (guard.client) return guard.client;
  const created = new Redis(env.REDIS_URL, {
    // Nothing is queued or resent: a command either runs now or fails now.
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    maxRetriesPerRequest: 0,
    commandTimeout: REDIS_TIMEOUT_MS,
    connectTimeout: 1_000,
    retryStrategy: () => 500,
  });
  // Failures are counted by the breaker. Error texts are never logged.
  created.on("error", () => {});
  return (guard.client = created);
}

async function withDeadline<T>(work: (redis: Redis) => Promise<T>): Promise<T> {
  const redis = client();
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("redis deadline")), REDIS_TIMEOUT_MS);
  });
  const run = async () => {
    if (redis.status !== "ready") await once(redis, "ready", { signal: abort.signal });
    abort.signal.throwIfAborted();
    return work(redis);
  };
  try {
    return await Promise.race([run(), deadline]);
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/** Makes every cached membership decision unreadable, see lib/gate/membership-cache.ts. */
const flushGateCache = (redis: Redis) =>
  redis.multi().incr(redisKeys.gateEpoch()).expire(redisKeys.gateEpoch(), EPOCH_TTL_SECONDS).exec();

/** The cache can no longer be trusted. It is flushed before the next successful call uses it. */
export function markCacheDirty(): void {
  guard.dirty += 1;
}

function open(): void {
  if (guard.state !== "open") logEvent("redis_degraded", { breaker: "open" });
  guard.state = "open";
  guard.retryAt = Date.now() + BREAKER_COOLDOWN_MS;
}

export async function guarded<T>(work: (redis: Redis) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  // Half-open lets exactly one request probe. The others do not wait for it.
  if (guard.state === "half-open") return { ok: false };
  if (guard.state === "open") {
    if (Date.now() < guard.retryAt) return { ok: false };
    guard.state = "half-open";
    // Anything may have happened during the outage, so recovery always flushes.
    markCacheDirty();
  }
  const probing = guard.state === "half-open";
  try {
    const dirty = guard.dirty;
    if (dirty > guard.flushed) {
      await withDeadline(flushGateCache);
      guard.flushed = Math.max(guard.flushed, dirty);
    }
    const value = await withDeadline(work);
    // A late success of a call started before the breaker opened must not close it.
    if (probing) {
      guard.state = "closed";
      logEvent("redis_recovered", { breaker: "closed" });
    }
    if (guard.state === "closed") guard.failures = 0;
    return { ok: true, value };
  } catch {
    guard.failures += 1;
    if (probing || guard.failures >= BREAKER_THRESHOLD) open();
    return { ok: false };
  }
}

export function redisHealth() {
  return {
    breaker: guard.state,
    degraded: guard.state !== "closed",
    cacheFlushPending: guard.dirty > guard.flushed,
  };
}

/** For tests: drops the connection and forgets all breaker state. */
export function resetRedisGuard(): void {
  guard.client?.disconnect();
  Object.assign(guard, fresh());
}
