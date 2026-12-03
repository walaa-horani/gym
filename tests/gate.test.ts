import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET as tokenRoute } from "@/app/api/gate/token/route";
import { db } from "@/db";
import { listCheckIns, mintGateToken } from "@/db/dal/check-ins";
import { createGate, revokeGate } from "@/db/dal/gates";
import { freezeMembership, renewMembership, unfreezeMembership } from "@/db/dal/memberships";
import { setUserStatus } from "@/db/dal/users";
import { MEMBERSHIP_STATUS, ROLE, USER_STATUS } from "@/db/enums";
import { auditLog, checkIns, gateDevices, memberships } from "@/db/schema";
import { env } from "@/lib/env";
import { CACHE_TTL_MAX_MS, fillCachedMembership, readCachedMembership } from "@/lib/gate/membership-cache";
import { GATE_LIMITS } from "@/lib/gate/rate-limit";
import { mintToken, TOKEN_TTL_SECONDS, verifyToken } from "@/lib/gate/token";
import { redis, redisKeys } from "@/lib/redis";
import { Client } from "./support/client";
import { createGateDevice, createMembership, createUser, DAY, fromNow, HOUR, outcome, signedIn } from "./support/fixtures";
import { attempts, member, scan, tokenFor } from "./support/gate";

let gate: { id: string; key: string };
let admin: Awaited<ReturnType<typeof signedIn>>;

beforeEach(async () => {
  gate = await createGateDevice();
  admin = await signedIn(ROLE.ADMIN);
});

const asAdmin = <T>(work: () => Promise<T>) => admin.client.run(work);
const freeze = (membershipId: string) => asAdmin(() => freezeMembership({ membershipId }));
const unfreeze = (membershipId: string) => asAdmin(() => unfreezeMembership({ membershipId }));
const renew = (membershipId: string, endsAt: Date) =>
  asAdmin(() => renewMembership({ membershipId, expectedEndsAt: endsAt.toISOString() }));
const enter = async (memberId: string) => (await scan(gate.key, tokenFor(memberId))).outcome;
const cached = async (memberId: string) => (await readCachedMembership(memberId))?.state;
const tally = (results: { outcome: string }[], wanted: string) =>
  results.filter((result) => result.outcome === wanted).length;
const times = <T>(count: number, make: () => Promise<T>) => Promise.all(Array.from({ length: count }, make));
/** Moves every recorded visit back, as if the time had passed. */
const age = (seconds: number) =>
  db.update(checkIns).set({ createdAt: sql`${checkIns.createdAt} - make_interval(secs => ${seconds})` });

describe("token at the gate", () => {
  test("a valid scan is ALLOWED and shows only the first name", async () => {
    const m = await member();
    const result = await scan(gate.key, tokenFor(m.id));
    expect(result).toMatchObject({ status: 200, outcome: "ALLOWED" });
    expect(result.body).toEqual({ outcome: "ALLOWED", reason: "Welcome.", firstName: "User" });
    expect(await attempts()).toEqual([{ memberId: m.id, outcome: "ALLOWED", nonce: expect.any(String) }]);
  });

  test("forged and malformed codes are refused and blamed on nobody", async () => {
    const m = await member();
    const forged = mintToken(m.id, Date.now(), { current: "x".repeat(32) }).token;
    for (const token of [forged, `${tokenFor(m.id)}x`, "not a token"]) {
      expect(await scan(gate.key, token)).toMatchObject({ status: 400, outcome: "DENIED_QR_INVALID" });
    }
    expect((await attempts()).map((row) => row.memberId)).toEqual([null, null, null]);
  });

  test("an expired code is refused", async () => {
    const m = await member();
    const old = mintToken(m.id, Date.now() - TOKEN_TTL_SECONDS * 1000).token;
    expect(await scan(gate.key, old)).toMatchObject({ status: 410, outcome: "DENIED_QR_EXPIRED" });
  });

  test("a code for member A cannot admit member B", async () => {
    const [a, b] = [await member(), await member()];
    const [mine, theirs] = [tokenFor(a.id).split("."), tokenFor(b.id).split(".")];
    const mixed = [mine[0], mine[1], mine[2], theirs[3], mine[4]].join(".");
    expect(await enter(b.id)).toBe("ALLOWED");
    expect((await scan(gate.key, mixed)).outcome).toBe("DENIED_QR_INVALID");
  });

  test("a code works once, with the Redis marker and without it", async () => {
    const token = tokenFor((await member()).id);
    expect((await scan(gate.key, token)).outcome).toBe("ALLOWED");
    expect(await redis.keys("gym:gate:nonce:*")).toHaveLength(1);
    expect(await scan(gate.key, token)).toMatchObject({ status: 409, outcome: "DENIED_REPLAY" });
    await redis.del(...(await redis.keys("gym:gate:nonce:*")));
    expect((await scan(gate.key, token)).outcome).toBe("DENIED_REPLAY");
  });

  test("a refused code is used up as well", async () => {
    const m = await member();
    await freeze(m.membershipId);
    const token = tokenFor(m.id);
    expect((await scan(gate.key, token)).outcome).toBe("DENIED_FROZEN");
    await unfreeze(m.membershipId);
    expect((await scan(gate.key, token)).outcome).toBe("DENIED_REPLAY");
  });
});

describe("scanner retries", () => {
  test("the same key returns the original decision, even after the code expired", async () => {
    const m = await member();
    const token = tokenFor(m.id);
    const key = randomUUID();
    const first = await scan(gate.key, token, { key });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + (TOKEN_TTL_SECONDS + 1) * 1000 });
    try {
      expect((await scan(gate.key, token, { key })).body).toEqual(first.body);
    } finally {
      vi.useRealTimers();
    }
    expect(await attempts()).toHaveLength(1);
  });

  test("the same key with another code is a client error", async () => {
    const m = await member();
    const key = randomUUID();
    await scan(gate.key, tokenFor(m.id), { key });
    expect(await scan(gate.key, tokenFor(m.id), { key })).toMatchObject({
      status: 422,
      outcome: "IDEMPOTENCY_KEY_REUSED",
    });
  });

  test.each([null, "abc"])("Idempotency-Key %s writes nothing", async (key) => {
    const result = await scan(gate.key, tokenFor((await member()).id), { key });
    expect(result).toMatchObject({ status: 400, outcome: "INVALID_INPUT" });
    expect(await attempts()).toHaveLength(0);
  });
});

describe("authorization", () => {
  test("scanning needs a gate key: anonymous 401, every signed-in role 403", async () => {
    const m = await member();
    expect(await scan(null, tokenFor(m.id))).toMatchObject({ status: 401, outcome: "UNAUTHENTICATED" });
    for (const role of Object.values(ROLE)) {
      const { client } = await signedIn(role);
      expect(await scan(null, tokenFor(m.id), { client }), role).toMatchObject({ status: 403, outcome: "FORBIDDEN" });
    }
    expect((await scan(`gk_${"a".repeat(43)}`, tokenFor(m.id))).status).toBe(401);
    expect(await attempts()).toHaveLength(0);
    expect((await scan(gate.key, tokenFor(m.id))).outcome).toBe("ALLOWED");
  });

  test("a gate key is stored hashed and stops working when revoked", async () => {
    const { id, key } = await asAdmin(() => createGate({ name: "Side door" }));
    expect(JSON.stringify(await db.select().from(gateDevices))).not.toContain(key);
    const m = await member();
    expect((await scan(key, tokenFor(m.id))).outcome).toBe("ALLOWED");
    await asAdmin(() => revokeGate({ gateId: id }));
    expect((await scan(key, tokenFor(m.id))).status).toBe(401);
  });

  test("only a member can mint, and only for themselves", async () => {
    const call = async (client: Client) => {
      const response = await client.run(() => tokenRoute());
      return { status: response.status, body: await response.json() };
    };
    const me = await signedIn();
    const mine = await call(me.client);
    expect(verifyToken(mine.body.token)).toMatchObject({ status: "OK", memberId: me.id });

    const injected = await me.client.run(() => mintGateToken({ memberId: admin.id }));
    expect(verifyToken(injected.token)).toMatchObject({ memberId: me.id });

    expect((await call(new Client())).status).toBe(401);
    const device = new Client();
    device.headers.set("authorization", `Bearer ${gate.key}`);
    expect((await call(device)).status).toBe(401);
    expect((await call(admin.client)).status).toBe(403);
    expect((await call((await signedIn(ROLE.TRAINER)).client)).status).toBe(403);
  });

  test("a member cannot freeze, unfreeze or renew their own membership", async () => {
    const me = await signedIn();
    const mine = await createMembership(me.id);
    const input = { membershipId: mine.id };
    const device = new Client();
    device.headers.set("authorization", `Bearer ${gate.key}`);
    for (const operation of [freezeMembership, unfreezeMembership]) {
      expect(await outcome(me.client.run(() => operation(input)))).toBe("FORBIDDEN");
      expect(await outcome(device.run(() => operation(input)))).toBe("UNAUTHENTICATED");
    }
    const renewal = { ...input, expectedEndsAt: mine.endsAt.toISOString() };
    expect(await outcome(me.client.run(() => renewMembership(renewal)))).toBe("FORBIDDEN");
    expect(await outcome(device.run(() => renewMembership(renewal)))).toBe("UNAUTHENTICATED");
    const [row] = await db.select().from(memberships);
    expect(row).toMatchObject({ status: MEMBERSHIP_STATUS.ACTIVE, endsAt: mine.endsAt });
  });

  test("a member sees only their own visits", async () => {
    const [me, other] = [await signedIn(), await member()];
    await createMembership(me.id);
    await enter(me.id);
    await enter(other.id);
    expect(await me.client.run(() => listCheckIns({}))).toHaveLength(1);
  });
});

describe("membership rules", () => {
  const cases = [
    ["active", {}, "ALLOWED"],
    ["frozen", { status: MEMBERSHIP_STATUS.FROZEN }, "DENIED_FROZEN"],
    ["past its end", { startsAt: fromNow(-30 * DAY), endsAt: fromNow(-DAY) }, "DENIED_EXPIRED"],
    ["marked expired", { status: MEMBERSHIP_STATUS.EXPIRED }, "DENIED_EXPIRED"],
    ["in the future", { startsAt: fromNow(DAY) }, "DENIED_NO_MEMBERSHIP"],
    ["cancelled", { status: MEMBERSHIP_STATUS.CANCELLED }, "DENIED_NO_MEMBERSHIP"],
  ] as const;

  test.each(cases)("%s", async (_, values, expected) => {
    expect(await enter((await member(values)).id)).toBe(expected);
  });

  test("no membership at all", async () => {
    expect(await enter((await createUser()).id)).toBe("DENIED_NO_MEMBERSHIP");
  });

  test("a disabled account is refused at once, even with a warm cache", async () => {
    const m = await member();
    expect(await enter(m.id)).toBe("ALLOWED");
    await asAdmin(() => setUserStatus({ userId: m.id, status: USER_STATUS.DISABLED }));
    expect(await enter(m.id)).toBe("DENIED_NO_MEMBERSHIP");
  });

  test("the cooldown refuses a second entry and allows one after the window", async () => {
    const m = await member();
    expect(await enter(m.id)).toBe("ALLOWED");
    expect(await scan(gate.key, tokenFor(m.id))).toMatchObject({ status: 409, outcome: "DENIED_ALREADY_CHECKED_IN" });
    await age(env.GATE_COOLDOWN_SECONDS + 1);
    expect(await enter(m.id)).toBe("ALLOWED");
  });

  test("a renewal after expiry admits again and keeps the history", async () => {
    const m = await member({ startsAt: fromNow(-60 * DAY), endsAt: fromNow(-DAY) });
    expect(await enter(m.id)).toBe("DENIED_EXPIRED");
    await renew(m.membershipId, m.endsAt);
    expect(await enter(m.id)).toBe("ALLOWED");
    const rows = await db.select({ status: memberships.status }).from(memberships);
    expect(rows.map((row) => row.status).sort()).toEqual(["ACTIVE", "EXPIRED"]);
  });

  test("a double submit of a renewal adds one period", async () => {
    const m = await member();
    const results = await Promise.all([1, 2].map(() => outcome(renew(m.membershipId, m.endsAt))));
    expect(results.sort()).toEqual(["MEMBERSHIP_STATE_CONFLICT", "OK"]);
    const [row] = await db.select({ endsAt: memberships.endsAt }).from(memberships);
    expect(row.endsAt.getTime() - m.endsAt.getTime()).toBeLessThan(32 * DAY);
    expect(await db.$count(auditLog)).toBe(1);
  });

  test("every change is audited once; repeating it changes nothing", async () => {
    const m = await member();
    await freeze(m.membershipId);
    await freeze(m.membershipId);
    await unfreeze(m.membershipId);
    const rows = await db.select().from(auditLog).orderBy(auditLog.createdAt);
    expect(rows.map((row) => row.action)).toEqual(["MEMBERSHIP_FREEZE", "MEMBERSHIP_UNFREEZE"]);
    expect(rows[0]).toMatchObject({ actorId: admin.id, memberId: m.id, targetId: m.membershipId });
  });

  test("a frozen membership is still the one live membership", async () => {
    const m = await member();
    await freeze(m.membershipId);
    await expect(createMembership(m.id)).rejects.toThrow();
  });

  test("an expired or frozen membership cannot be frozen or renewed", async () => {
    const lapsed = await member({ startsAt: fromNow(-60 * DAY), endsAt: fromNow(-DAY) });
    expect(await outcome(freeze(lapsed.membershipId))).toBe("MEMBERSHIP_STATE_CONFLICT");
    const m = await member();
    await freeze(m.membershipId);
    expect(await outcome(renew(m.membershipId, m.endsAt))).toBe("MEMBERSHIP_STATE_CONFLICT");
  });
});

describe("cache", () => {
  test("a miss fills the entry and a hit is used for a refusal", async () => {
    const m = await member({ status: MEMBERSHIP_STATUS.FROZEN });
    expect(await cached(m.id)).toBeNull();
    expect(await enter(m.id)).toBe("DENIED_FROZEN");
    expect(await cached(m.id)).toBe("FROZEN");
    // Changed behind the app's back, so nothing is invalidated: the answer proves a hit.
    await db.update(memberships).set({ status: MEMBERSHIP_STATUS.ACTIVE });
    expect(await enter(m.id)).toBe("DENIED_FROZEN");
  });

  test("a cached VALID never admits anyone by itself", async () => {
    const m = await member();
    await enter(m.id);
    await age(env.GATE_COOLDOWN_SECONDS + 1);
    expect(await cached(m.id)).toBe("VALID");
    await db.update(memberships).set({ status: MEMBERSHIP_STATUS.FROZEN });
    expect(await enter(m.id)).toBe("DENIED_FROZEN");
  });

  test.each([
    ["a long membership: the 60 second cap", 30 * DAY, CACHE_TTL_MAX_MS],
    ["a membership ending soon: its end", 20_000, 20_000],
  ])("TTL for %s", async (_, endsIn, most) => {
    const m = await member({ endsAt: fromNow(endsIn) });
    await enter(m.id);
    const ttl = await redis.pttl(redisKeys.gateMembership(m.id));
    expect(ttl).toBeGreaterThan(most - 5_000);
    expect(ttl).toBeLessThanOrEqual(most);
  });

  test("every gate key has a TTL", async () => {
    const m = await member();
    await enter(m.id);
    await freeze(m.membershipId);
    for (const key of await redis.keys("gym:*")) expect(await redis.ttl(key), key).toBeGreaterThan(0);
  });

  test("freeze denies the very next scan while the entry is warm", async () => {
    const m = await member();
    expect(await enter(m.id)).toBe("ALLOWED");
    expect(await cached(m.id)).toBe("VALID");
    await freeze(m.membershipId);
    expect(await cached(m.id)).toBeNull();
    expect(await enter(m.id)).toBe("DENIED_FROZEN");
  });

  test("unfreeze admits the very next scan while the refusal is warm", async () => {
    const m = await member({ status: MEMBERSHIP_STATUS.FROZEN });
    await enter(m.id);
    expect(await cached(m.id)).toBe("FROZEN");
    await unfreeze(m.membershipId);
    expect(await enter(m.id)).toBe("ALLOWED");
  });

  test("renew admits the very next scan while the refusal is warm", async () => {
    const m = await member({ startsAt: fromNow(-60 * DAY), endsAt: fromNow(-HOUR) });
    await enter(m.id);
    expect(await cached(m.id)).toBe("EXPIRED");
    await renew(m.membershipId, m.endsAt);
    expect(await enter(m.id)).toBe("ALLOWED");
  });

  test("a slow cache fill racing a freeze leaves no pre-freeze entry", async () => {
    const m = await member();
    // The slow reader took its stamp and read VALID from the database...
    const reader = await readCachedMembership(m.id);
    await freeze(m.membershipId);
    // ...and writes it only after the invalidation.
    await fillCachedMembership(m.id, reader!.stamp, "VALID", m.endsAt);
    expect(await redis.exists(redisKeys.gateMembership(m.id))).toBe(1);
    expect(await cached(m.id)).toBeNull();
  });
});

describe("concurrency", () => {
  test("10 scans of one code: one ALLOWED, one redemption", async () => {
    const token = tokenFor((await member()).id);
    const results = await times(10, () => scan(gate.key, token));
    expect(tally(results, "ALLOWED")).toBe(1);
    expect(tally(results, "DENIED_REPLAY")).toBe(9);
    const rows = await attempts();
    expect(rows.filter((row) => row.nonce !== null)).toEqual([expect.objectContaining({ outcome: "ALLOWED" })]);
    expect(rows).toHaveLength(10);
  });

  test("10 scans with one Idempotency-Key: one result, one row", async () => {
    const token = tokenFor((await member()).id);
    const key = randomUUID();
    const results = await times(10, () => scan(gate.key, token, { key }));
    expect(tally(results, "ALLOWED")).toBe(10);
    expect(await attempts()).toHaveLength(1);
  });

  test("10 different codes of one member: the cooldown admits once", async () => {
    const m = await member();
    const results = await times(10, () => scan(gate.key, tokenFor(m.id)));
    expect(tally(results, "ALLOWED")).toBe(1);
    expect(tally(results, "DENIED_ALREADY_CHECKED_IN")).toBe(9);
  });

  test("a freeze racing a scan always ends consistent", async () => {
    for (let run = 0; run < 15; run++) {
      const m = await member();
      const [first] = await Promise.all([enter(m.id), freeze(m.membershipId)]);
      expect(["ALLOWED", "DENIED_FROZEN"], `run ${run}`).toContain(first);
      expect(await enter(m.id), `run ${run}`).toBe("DENIED_FROZEN");
      expect(await cached(m.id), `run ${run}`).not.toBe("VALID");
    }
  });

  test("a scan waits for an uncommitted freeze, and gives up with 503 if it takes too long", async () => {
    const m = await member();
    const waiting = sql`select 1 from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`;
    const lock = (work: () => Promise<void>) =>
      db.transaction(async (tx) => {
        await tx.update(memberships).set({ status: MEMBERSHIP_STATUS.FROZEN }).where(eq(memberships.id, m.membershipId));
        await work();
      });

    const token = tokenFor(m.id);
    const key = randomUUID();
    let stuck: Awaited<ReturnType<typeof scan>> | undefined;
    await lock(async () => {
      stuck = await scan(gate.key, token, { key });
    });
    expect(stuck).toMatchObject({ status: 503, outcome: "GATE_BUSY", retryAfter: "1" });
    expect(await attempts()).toHaveLength(0);

    await db.update(memberships).set({ status: MEMBERSHIP_STATUS.ACTIVE });
    let pending: ReturnType<typeof scan> | undefined;
    await lock(async () => {
      pending = scan(gate.key, token, { key });
      await vi.waitFor(async () => expect((await db.execute(waiting)).rowCount).toBe(1));
    });
    expect((await pending!).outcome).toBe("DENIED_FROZEN");
  });
});

describe("rate limits", () => {
  const limited = { status: 429, outcome: "RATE_LIMITED" };

  test("per member, with Retry-After, until the window ends", async () => {
    const m = await member();
    for (let i = 0; i < GATE_LIMITS.scanPerMember; i++) await enter(m.id);
    const over = await scan(gate.key, tokenFor(m.id));
    expect(over).toMatchObject(limited);
    expect(Number(over.retryAfter)).toBeGreaterThan(0);
    expect(over.body.firstName).toBeNull();
    expect((await attempts()).filter((row) => row.outcome === "RATE_LIMITED")).toHaveLength(1);
    expect(await enter((await member()).id)).toBe("ALLOWED");

    await redis.pexpire(redisKeys.gateScanByMember(m.id), 20);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await enter(m.id)).toBe("DENIED_ALREADY_CHECKED_IN");
  });

  test("a limited scan is decided properly when retried later with the same key", async () => {
    const m = await member();
    await redis.set(redisKeys.gateScanByMember(m.id), GATE_LIMITS.scanPerMember, "EX", 60);
    const key = randomUUID();
    const token = tokenFor(m.id);
    expect(await scan(gate.key, token, { key })).toMatchObject(limited);
    await redis.del(redisKeys.gateScanByMember(m.id));
    expect((await scan(gate.key, token, { key })).outcome).toBe("ALLOWED");
  });

  test("per gate, leaving other gates alone", async () => {
    await redis.set(redisKeys.gateScanByGate(gate.id), GATE_LIMITS.scanPerGate, "EX", 60);
    const m = await member();
    expect(await scan(gate.key, tokenFor(m.id))).toMatchObject(limited);
    expect((await scan((await createGateDevice()).key, tokenFor(m.id))).outcome).toBe("ALLOWED");
  });

  test("a flood of invalid codes does not block a real member", async () => {
    const flood = await times(GATE_LIMITS.invalidPerGate + 5, () => scan(gate.key, "garbage"));
    expect(tally(flood, "RATE_LIMITED")).toBe(5);
    expect(await enter((await member()).id)).toBe("ALLOWED");
  });

  test("a spoofed X-Forwarded-For does not get a fresh limit", async () => {
    let next = 0;
    const spoofed = () => ({ headers: { "x-forwarded-for": `203.0.113.${++next}` } });
    const results = [];
    for (let i = 0; i <= GATE_LIMITS.unauthenticatedPerSource; i++) {
      results.push(await scan(`gk_${"b".repeat(43)}`, "garbage", spoofed()));
    }
    expect(results.at(-1)).toMatchObject({ status: 429, outcome: "RATE_LIMITED" });
    expect(results.at(-1)!.retryAfter).not.toBeNull();
    // The gate with a good key is not affected by that flood.
    expect((await scan(gate.key, tokenFor((await member()).id), spoofed())).outcome).toBe("ALLOWED");
  });

  test("with a trusted proxy the address it reports is limited", async () => {
    env.GATE_TRUSTED_PROXY_HOPS = 1;
    try {
      await redis.set(redisKeys.gateScanBySource("203.0.113.9"), GATE_LIMITS.scanPerSource, "EX", 60);
      const from = (chain: string) => ({ headers: { "x-forwarded-for": chain } });
      const m = await member();
      // Only the entry added by the proxy counts, whatever the client puts before it.
      expect(await scan(gate.key, tokenFor(m.id), from("1.2.3.4, 203.0.113.9"))).toMatchObject(limited);
      expect((await scan(gate.key, tokenFor(m.id), from("203.0.113.9, 198.51.100.7"))).outcome).toBe("ALLOWED");
    } finally {
      env.GATE_TRUSTED_PROXY_HOPS = 0;
    }
  });

  test("minting is limited per member", async () => {
    const me = await signedIn();
    for (let i = 0; i < GATE_LIMITS.mintPerMember; i++) await me.client.run(() => mintGateToken({}));
    const response = await me.client.run(() => tokenRoute());
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await (await signedIn()).client.run(() => outcome(mintGateToken({})))).toBe("OK");
  });
});
