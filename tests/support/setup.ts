import { sql } from "drizzle-orm";
import { afterAll, beforeEach, vi } from "vitest";
import { db, pool } from "@/db";
import { redis } from "@/lib/redis";
import { currentClient } from "./client";

// The only fake in the suite: Next's per-request cookies() and headers().
vi.mock("next/headers", () => ({
  headers: async () => currentClient().headers,
  cookies: async () => currentClient().cookieStore,
}));

beforeEach(async () => {
  if (redis.options.db !== 15) throw new Error("Tests flush Redis: they must run on database 15.");
  await redis.flushdb();
  await db.execute(sql`truncate idempotency_keys, bookings, gym_classes, memberships, users`);
});

afterAll(async () => {
  await Promise.all([pool.end(), redis.quit()]);
});
