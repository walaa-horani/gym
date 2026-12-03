import { sql } from "drizzle-orm";
import { afterAll, beforeEach, vi } from "vitest";
import { db, pool } from "@/db";
import { resetMemoryLimits } from "@/lib/gate/rate-limit";
import { redis } from "@/lib/redis";
import { resetRedisGuard } from "@/lib/redis-guard";
import { currentClient } from "./client";
import { redisIsUp } from "./gate";

// The only fake in the suite: Next's per-request cookies() and headers().
vi.mock("next/headers", () => ({
  headers: async () => currentClient().headers,
  cookies: async () => currentClient().cookieStore,
}));

beforeEach(async () => {
  if (redis.options.db !== 15) throw new Error("Tests flush Redis: they must run on database 15.");
  await redis.flushdb();
  resetRedisGuard();
  resetMemoryLimits();
  // The gate never waits for a slow first connection, so the tests do.
  await redisIsUp();
  await db.execute(sql`truncate audit_log, gate_scan_keys, check_ins, gate_devices, sessions, idempotency_keys, bookings, gym_classes, memberships, users`);
});

afterAll(async () => {
  resetRedisGuard();
  await Promise.all([pool.end(), redis.quit()]);
});
