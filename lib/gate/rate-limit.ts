import "server-only";
import { guarded } from "@/lib/redis-guard";

// Increment and expiry run atomically, so a counter can never be left without a TTL.
const HIT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
return { count, redis.call("TTL", KEYS[1]) }`;

export const GATE_WINDOW_SECONDS = 60;

/** Attempts per window. */
export const GATE_LIMITS = {
  mintPerMember: 20,
  scanPerMember: 12,
  scanPerGate: 120,
  scanPerSource: 300,
  invalidPerGate: 30,
  unauthenticatedPerSource: 30,
} as const;

/** Without Redis each instance counts on its own, so it allows only this share of every limit. */
export const FALLBACK_SHARE = 0.5;
export const MEMORY_KEYS_MAX = 10_000;

const memory = new Map<string, { count: number; resetAt: number }>();

function hitMemory(key: string, now: number) {
  let entry = memory.get(key);
  if (!entry || entry.resetAt <= now) {
    memory.delete(key);
    // Insertion order: the first key is the oldest window.
    if (memory.size >= MEMORY_KEYS_MAX) memory.delete(memory.keys().next().value!);
    entry = { count: 0, resetAt: now + GATE_WINDOW_SECONDS * 1000 };
    memory.set(key, entry);
  }
  entry.count += 1;
  return entry;
}

export const resetMemoryLimits = () => memory.clear();

/** Counts one attempt. Returns null when allowed, otherwise the seconds to wait. Never throws. */
export async function hitGateLimit(key: string, max: number): Promise<number | null> {
  const result = await guarded((redis) => redis.eval(HIT, 1, key, GATE_WINDOW_SECONDS));
  if (result.ok) {
    const [count, ttl] = result.value as [number, number];
    return count > max ? Math.max(1, ttl) : null;
  }
  const now = Date.now();
  const entry = hitMemory(key, now);
  return entry.count > Math.max(1, Math.floor(max * FALLBACK_SHARE))
    ? Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
    : null;
}
