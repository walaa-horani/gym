import { randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import { POST as scanRoute } from "@/app/api/gate/scans/route";
import { db } from "@/db";
import { checkIns } from "@/db/schema";
import { mintToken } from "@/lib/gate/token";
import { guarded } from "@/lib/redis-guard";
import { Client } from "./client";
import { createMembership, createUser } from "./fixtures";

type ScanOptions = { key?: string | null; client?: Client; headers?: Record<string, string> };

/** One HTTP scan. `outcome` is the gate outcome, or the error code of a request that was not decided. */
export async function scan(gateKey: string | null, token: string, options: ScanOptions = {}) {
  const { key = randomUUID(), client = new Client(), headers = {} } = options;
  if (gateKey) client.headers.set("authorization", `Bearer ${gateKey}`);
  for (const [name, value] of Object.entries(headers)) client.headers.set(name, value);
  const request = new Request("http://gym.test", {
    method: "POST",
    headers: key === null ? {} : { "Idempotency-Key": key },
    body: JSON.stringify({ token }),
  });
  const response = await client.run(() => scanRoute(request));
  const body = await response.json();
  return {
    status: response.status,
    outcome: (body.outcome ?? body.error.code) as string,
    retryAfter: response.headers.get("retry-after"),
    body,
  };
}

export const tokenFor = (memberId: string) => mintToken(memberId).token;

export async function member(values: Parameters<typeof createMembership>[1] = {}) {
  const user = await createUser();
  const membership = await createMembership(user.id, values);
  return { ...user, membershipId: membership.id, endsAt: membership.endsAt };
}

export const attempts = () =>
  db.select({ memberId: checkIns.memberId, outcome: checkIns.outcome, nonce: checkIns.nonce }).from(checkIns);

/** Waits until the gate's own Redis connection works and its breaker is closed. */
export const redisIsUp = () =>
  vi.waitFor(async () => expect((await guarded((redis) => redis.ping())).ok).toBe(true), {
    timeout: 15_000,
    interval: 200,
  });
