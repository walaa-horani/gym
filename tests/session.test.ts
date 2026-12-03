import { eq, sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { db } from "@/db";
import { setUserRole, setUserStatus } from "@/db/dal/users";
import { ROLE, USER_STATUS } from "@/db/enums";
import { sessions, users } from "@/db/schema";
import { login, LOGIN_LIMITS, logout, register } from "@/lib/auth/account";
import { getSession, SESSION_TTL_SECONDS, sessionCookieName, sessionCookieOptions } from "@/lib/auth/session";
import { redis } from "@/lib/redis";
import { Client } from "./support/client";
import { createUser, outcome, PASSWORD, signedIn } from "./support/fixtures";

const COOKIE = sessionCookieName(false);

describe("session cookie and storage", () => {
  test("the login cookie has the required flags", async () => {
    const { client } = await signedIn();
    const [cookie] = client.setCookies;
    expect(cookie.name).toBe(COOKIE);
    expect(cookie.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_TTL_SECONDS });
    expect(cookie.options.expires).toBeInstanceOf(Date);
    expect(sessionCookieOptions(true).secure).toBe(true);
    expect(sessionCookieName(true)).toBe("__Host-gym_session");
  });

  test("the database holds only a hash of the token, with an expiry", async () => {
    const { client } = await signedIn();
    const token = client.cookies.get(COOKIE)!;
    const rows = await db.select().from(sessions);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + (SESSION_TTL_SECONDS - 60) * 1000);
  });

  test("an expired session is refused", async () => {
    const { client } = await signedIn();
    await db.update(sessions).set({ expiresAt: sql`now() - interval '1 second'` });
    expect(await client.run(getSession)).toBeNull();
  });

  test("login issues a new token and kills the old one", async () => {
    const { client, email } = await signedIn();
    const oldToken = client.cookies.get(COOKIE)!;
    await client.run(() => login({ email, password: PASSWORD }));
    expect(client.cookies.get(COOKIE)).not.toBe(oldToken);

    const attacker = new Client();
    attacker.cookies.set(COOKIE, oldToken);
    expect(await attacker.run(getSession)).toBeNull();
  });
});

describe("invalidation", () => {
  test("logout kills the session on the server, not only the cookie", async () => {
    const { client } = await signedIn();
    const token = client.cookies.get(COOKIE)!;
    await client.run(logout);
    expect(client.cookies.has(COOKIE)).toBe(false);
    client.cookies.set(COOKIE, token);
    expect(await client.run(getSession)).toBeNull();
  });

  test("a role change invalidates every session of that user", async () => {
    const [admin, member] = [await signedIn(ROLE.ADMIN), await signedIn()];
    const secondDevice = new Client();
    await secondDevice.run(() => login({ email: member.email, password: PASSWORD }));

    await admin.client.run(() => setUserRole({ userId: member.id, role: ROLE.TRAINER }));
    expect(await member.client.run(getSession)).toBeNull();
    expect(await secondDevice.run(getSession)).toBeNull();
    expect(await admin.client.run(getSession)).not.toBeNull();
  });

  test("disabling a user ends sessions and blocks login, and re-enabling revives none", async () => {
    const [admin, member] = [await signedIn(ROLE.ADMIN), await signedIn()];
    const token = member.client.cookies.get(COOKIE)!;
    const setStatus = (status: string) => admin.client.run(() => setUserStatus({ userId: member.id, status }));

    await setStatus(USER_STATUS.DISABLED);
    const relogin = new Client().run(() => login({ email: member.email, password: PASSWORD }));
    expect(await outcome(relogin)).toBe("INVALID_CREDENTIALS");

    await setStatus(USER_STATUS.ACTIVE);
    member.client.cookies.set(COOKIE, token);
    expect(await member.client.run(getSession)).toBeNull();
  });

  test("two admins demoting each other at once leave exactly one admin", async () => {
    const [a, b] = [await signedIn(ROLE.ADMIN), await signedIn(ROLE.ADMIN)];
    // Hold both rows until both requests are past their session check and waiting in PostgreSQL.
    const requests = await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).for("update");
      const pending = [
        outcome(a.client.run(() => setUserRole({ userId: b.id, role: ROLE.MEMBER }))),
        outcome(b.client.run(() => setUserRole({ userId: a.id, role: ROLE.MEMBER }))),
      ];
      const blocked = sql`select 1 from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`;
      await vi.waitFor(async () => expect((await db.execute(blocked)).rowCount).toBe(2));
      return { pending };
    });
    expect((await Promise.all(requests.pending)).sort()).toEqual(["FORBIDDEN", "OK"]);
    expect(await db.$count(users, eq(users.role, ROLE.ADMIN))).toBe(1);
  });
});

describe("login", () => {
  test("unknown email and wrong password give the same error", async () => {
    const { email } = await createUser();
    const attempt = (input: object) => outcome(new Client().run(() => login(input)));
    expect(await attempt({ email, password: "wrong" })).toBe("INVALID_CREDENTIALS");
    expect(await attempt({ email: "nobody@gym.test", password: "wrong" })).toBe("INVALID_CREDENTIALS");
  });

  test("the rate limit holds under parallel attempts, even for the right password", async () => {
    const { email } = await createUser();
    const client = new Client();
    const results = await Promise.all(
      Array.from({ length: LOGIN_LIMITS.perIpAndEmail + 3 }, () =>
        outcome(client.run(() => login({ email, password: "wrong" }))),
      ),
    );
    expect(results.filter((result) => result === "RATE_LIMITED")).toHaveLength(3);
    expect(await outcome(client.run(() => login({ email, password: PASSWORD })))).toBe("RATE_LIMITED");
    for (const key of await redis.keys("gym:ratelimit:*")) expect(await redis.ttl(key)).toBeGreaterThan(0);
  });

  test("login, register and logout reject a foreign Origin", async () => {
    const { client, email } = await signedIn();
    client.headers.set("origin", "http://evil.test");
    expect(await outcome(client.run(() => login({ email, password: PASSWORD })))).toBe("BAD_ORIGIN");
    expect(await outcome(client.run(() => register({})))).toBe("BAD_ORIGIN");
    expect(await outcome(client.run(logout))).toBe("BAD_ORIGIN");
  });
});

test("registration always creates a MEMBER and never touches an existing account", async () => {
  const submit = (email: string) =>
    new Client().run(() =>
      register({ name: "New", email, password: PASSWORD, role: ROLE.ADMIN, status: "DISABLED", sessionVersion: 9 }),
    );
  await submit("New@gym.test");
  await submit("nEW@GYM.test");
  const rows = await db
    .select({ email: users.email, role: users.role, status: users.status, version: users.sessionVersion })
    .from(users);
  expect(rows).toEqual([{ email: "new@gym.test", role: ROLE.MEMBER, status: USER_STATUS.ACTIVE, version: 1 }]);
});
