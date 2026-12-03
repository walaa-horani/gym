import "server-only";
import { z } from "zod";
import { logEvent } from "@/lib/log";
import { redisKeys } from "@/lib/redis";
import { guarded, markCacheDirty } from "@/lib/redis-guard";

export const CACHE_TTL_MAX_MS = 60_000;
const VERSION_TTL_SECONDS = 60 * 60;

export const membershipStateSchema = z.enum(["VALID", "FROZEN", "EXPIRED", "NONE"]);
export type MembershipState = z.infer<typeof membershipStateSchema>;

// One atomic read of the namespace epoch, the member's version and the entry.
const READ = `
local epoch = redis.call("GET", KEYS[1]) or "0"
local version = redis.call("GET", KEYS[2]) or "0"
return { epoch .. "." .. version, redis.call("GET", KEYS[3]) }`;

const keysOf = (memberId: string) =>
  [redisKeys.gateEpoch(), redisKeys.gateMemberVersion(memberId), redisKeys.gateMembership(memberId)] as const;

/**
 * Against the stale write, every entry carries the version stamp that was current BEFORE its data was
 * read from PostgreSQL. Invalidation raises the member's version, so a slow reader may still write its
 * old value afterwards, but with an old stamp that is never accepted. A version stamp was chosen over
 * delete-only, which cannot stop that late write, and over compare-before-set, which needs the same
 * version and still has to check it on every fill. Returns null when Redis cannot be used.
 */
export async function readCachedMembership(memberId: string) {
  const result = await guarded((redis) => redis.eval(READ, 3, ...keysOf(memberId)));
  if (!result.ok) return null;
  const [stamp, entry] = result.value as [string, string | null];
  const [entryStamp, state] = entry?.split(":") ?? [];
  return { stamp, state: entryStamp === stamp ? membershipStateSchema.parse(state) : null };
}

/** `until` is when the state changes by itself (end or start date). The entry never outlives it. */
export async function fillCachedMembership(
  memberId: string,
  stamp: string,
  state: MembershipState,
  until: Date | null,
): Promise<void> {
  const ttl = Math.floor(Math.min(CACHE_TTL_MAX_MS, until ? until.getTime() - Date.now() : CACHE_TTL_MAX_MS));
  if (ttl <= 0) return;
  await guarded((redis) => redis.set(redisKeys.gateMembership(memberId), `${stamp}:${state}`, "PX", ttl));
}

/** Call only AFTER the database commit. */
export async function invalidateCachedMembership(memberId: string): Promise<void> {
  const [, versionKey, entryKey] = keysOf(memberId);
  const result = await guarded((redis) =>
    redis.multi().incr(versionKey).expire(versionKey, VERSION_TTL_SECONDS).del(entryKey).exec(),
  );
  if (result.ok && result.value?.every(([error]) => !error)) return;
  // The whole namespace is flushed before the cache is used again. An admission never rests on the
  // cache anyway (db/dal/check-ins.ts), so a missed invalidation cannot let a frozen member in.
  markCacheDirty();
  logEvent("gate_cache_invalidation_failed", { memberId });
}
