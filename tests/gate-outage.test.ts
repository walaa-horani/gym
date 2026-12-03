import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { db } from "@/db";
import { mintGateToken } from "@/db/dal/check-ins";
import { freezeMembership, unfreezeMembership } from "@/db/dal/memberships";
import { MEMBERSHIP_STATUS, ROLE } from "@/db/enums";
import { checkIns } from "@/db/schema";
import { env } from "@/lib/env";
import { readCachedMembership } from "@/lib/gate/membership-cache";
import { GATE_LIMITS } from "@/lib/gate/rate-limit";
import { redis, redisKeys } from "@/lib/redis";
import { redisHealth } from "@/lib/redis-guard";
import { createGateDevice, signedIn } from "./support/fixtures";
import { attempts, member, redisIsUp, scan, tokenFor } from "./support/gate";

// Takes the real Redis container down. Anything else using it is interrupted while this file runs.
const port = new URL(env.REDIS_URL).port || "6379";
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const container = docker("ps", "-q", "--filter", `publish=${port}`).split("\n")[0];

let restore: (() => void) | undefined;
function takeDown(how: "stop" | "pause") {
  docker(how, ...(how === "stop" ? ["-t", "1"] : []), container);
  restore = () => docker(how === "stop" ? "start" : "unpause", container);
}
function bringBack() {
  restore?.();
  restore = undefined;
}
async function recovered() {
  bringBack();
  await vi.waitFor(async () => expect(await redis.ping()).toBe("PONG"), { timeout: 20_000, interval: 200 });
  await redisIsUp();
}

let gate: { id: string; key: string };
let admin: Awaited<ReturnType<typeof signedIn>>;
beforeEach(async () => {
  expect(container, `no container publishes port ${port}`).toBeTruthy();
  gate = await createGateDevice();
  admin = await signedIn(ROLE.ADMIN);
});
afterEach(async () => {
  if (restore) await recovered();
  vi.restoreAllMocks();
});

const enter = async (memberId: string) => (await scan(gate.key, tokenFor(memberId))).outcome;
const timed = async <T>(work: () => Promise<T>) => {
  const started = performance.now();
  return { result: await work(), ms: performance.now() - started };
};

describe.each(["stop", "pause"] as const)("Redis container %s", (how) => {
  test("same decisions, bounded latency, limits kept, flushed on recovery", { timeout: 90_000 }, async () => {
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    const seen = (event: string) => warnings.mock.calls.some(([line]) => String(line).includes(event));

    const active = await member();
    const frozen = await member({ status: MEMBERSHIP_STATUS.FROZEN });
    const toFreeze = await member();
    const toUnfreeze = await member({ status: MEMBERSHIP_STATUS.FROZEN });
    const usedToken = tokenFor(active.id);
    const visitor = await signedIn();

    // Warm the cache with answers that are about to become wrong.
    expect((await scan(gate.key, usedToken)).outcome).toBe("ALLOWED");
    expect(await enter(toFreeze.id)).toBe("ALLOWED");
    expect(await enter(toUnfreeze.id)).toBe("DENIED_FROZEN");
    expect((await readCachedMembership(toUnfreeze.id))?.state).toBe("FROZEN");

    takeDown(how);

    // The first scan pays at most a few short timeouts.
    const first = await timed(() => scan(gate.key, usedToken));
    expect(first.result.outcome).toBe("DENIED_REPLAY");
    expect(first.ms).toBeLessThan(1_500);
    expect(redisHealth()).toMatchObject({ breaker: "open", degraded: true });
    expect(seen("redis_degraded")).toBe(true);

    await admin.client.run(() => freezeMembership({ membershipId: toFreeze.membershipId }));
    await admin.client.run(() => unfreezeMembership({ membershipId: toUnfreeze.membershipId }));
    expect(seen("gate_cache_invalidation_failed")).toBe(true);
    expect(redisHealth().cacheFlushPending).toBe(true);

    const open = await timed(async () => {
      expect(await enter(frozen.id)).toBe("DENIED_FROZEN");
      expect(await enter(toFreeze.id)).toBe("DENIED_FROZEN");
      const newcomer = await member();
      expect(await enter(newcomer.id)).toBe("ALLOWED");
      expect(await enter(newcomer.id)).toBe("DENIED_ALREADY_CHECKED_IN");
      expect((await scan(gate.key, usedToken)).outcome).toBe("DENIED_REPLAY");

      // Replay protection comes from the database alone.
      const token = tokenFor((await member()).id);
      const results = await Promise.all(Array.from({ length: 5 }, () => scan(gate.key, token)));
      expect(results.map((r) => r.outcome).sort()).toEqual(["ALLOWED", ...Array(4).fill("DENIED_REPLAY")]);
    });
    // Eleven scans without waiting for Redis. A probe may cost one timeout every two seconds.
    expect(open.ms).toBeLessThan(2_500);

    // Signed-in members keep getting codes.
    expect(await visitor.client.run(() => mintGateToken({}))).toHaveProperty("token");

    // The in-memory limiter allows half, and neither everything nor nothing.
    const busy = await member();
    const results = [];
    for (let i = 0; i < GATE_LIMITS.scanPerMember; i++) results.push(await scan(gate.key, tokenFor(busy.id)));
    expect(results.filter((r) => r.status !== 429)).toHaveLength(GATE_LIMITS.scanPerMember / 2);
    expect(results.at(-1)).toMatchObject({ outcome: "RATE_LIMITED" });
    expect(Number(results.at(-1)!.retryAfter)).toBeGreaterThan(0);

    await recovered();
    expect(redisHealth()).toEqual({ breaker: "closed", degraded: false, cacheFlushPending: false });
    expect(seen("redis_recovered")).toBe(true);
    expect(Number(await redis.get(redisKeys.gateEpoch()))).toBeGreaterThan(0);

    // Redis kept its data through the outage, but none of it is believed.
    expect((await readCachedMembership(toUnfreeze.id))?.state).toBeNull();
    expect(await enter(toUnfreeze.id)).toBe("ALLOWED");
    expect(await enter(toFreeze.id)).toBe("DENIED_FROZEN");
    expect((await attempts()).filter((row) => row.outcome === "ALLOWED")).toHaveLength(6);
    expect(await db.$count(checkIns)).toBeGreaterThan(10);
  });
});
