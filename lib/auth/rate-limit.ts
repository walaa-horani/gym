import "server-only";
import { AppError } from "@/lib/errors";
import { redis } from "@/lib/redis";

// Increment and expiry run atomically, so a counter can never be left without a TTL.
const HIT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
return count`;

export const RATE_LIMIT_WINDOW_SECONDS = 15 * 60;

/** Counts one attempt against each limit and throws when any of them is exceeded. */
export async function enforceRateLimits(limits: { key: string; max: number }[]): Promise<void> {
  const counts = await Promise.all(limits.map(({ key }) => redis.eval(HIT, 1, key, RATE_LIMIT_WINDOW_SECONDS)));
  if (counts.some((count, i) => Number(count) > limits[i].max)) throw new AppError("RATE_LIMITED");
}
