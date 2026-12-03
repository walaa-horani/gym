import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { POST as bookRoute } from "@/app/api/classes/[id]/bookings/route";
import { db } from "@/db";
import { BOOKING_LIMIT_PER_USER, cancelBooking } from "@/db/dal/bookings";
import { deleteExpiredIdempotencyKeys } from "@/db/dal/idempotency";
import { BOOKING_STATUS, CLASS_STATUS, MEMBERSHIP_STATUS, ROLE } from "@/db/enums";
import { bookings, gymClasses, idempotencyKeys, type memberships } from "@/db/schema";
import { redis } from "@/lib/redis";
import type { Client } from "./support/client";
import {
  createClass,
  createMembership,
  createUser,
  DAY,
  fromNow,
  HOUR,
  insertBooking,
  outcome,
  signedIn,
  signedInWithMembership,
} from "./support/fixtures";

let trainerId: string;
beforeEach(async () => {
  trainerId = (await createUser(ROLE.TRAINER)).id;
});

type BookingResponse = { status: number; code: string; id?: string };

/** One HTTP booking request. `code` is "CONFIRMED" or the error code. */
async function book(client: Client, classId: string, key: string | null = randomUUID()): Promise<BookingResponse> {
  const request = new Request("http://gym.test", {
    method: "POST",
    headers: key === null ? {} : { "Idempotency-Key": key },
  });
  const response = await client.run(() => bookRoute(request, { params: Promise.resolve({ id: classId }) }));
  const body = await response.json();
  return { status: response.status, code: body.outcome ?? body.error.code, id: body.id };
}

const confirmedCount = (classId: string) =>
  db.$count(bookings, and(eq(bookings.classId, classId), eq(bookings.status, BOOKING_STATUS.CONFIRMED)));

const tally = (results: BookingResponse[], status: number, code: string) =>
  results.filter((result) => result.status === status && result.code === code).length;

const times = <T>(count: number, make: () => Promise<T>) => Promise.all(Array.from({ length: count }, make));

describe("concurrency", () => {
  test("10 members race for 1 seat, 20 times: always 1 CONFIRMED and 9 SEAT_TAKEN", { timeout: 60_000 }, async () => {
    const members = await times(10, signedInWithMembership);
    for (let run = 1; run <= 20; run++) {
      const { id } = await createClass(trainerId, { capacity: 1 });
      const results = await Promise.all(members.map(({ client }) => book(client, id)));

      // Together these cover all 10 responses, so there was no 5xx, deadlock or other error.
      expect(tally(results, 200, "CONFIRMED"), `run ${run}`).toBe(1);
      expect(tally(results, 409, "SEAT_TAKEN"), `run ${run}`).toBe(9);
      expect(await confirmedCount(id), `run ${run}`).toBe(1);
    }
  });

  test("10 requests with different keys from one member give one booking", async () => {
    const { id } = await createClass(trainerId);
    const { client } = await signedInWithMembership();
    const results = await times(10, () => book(client, id));
    expect(tally(results, 200, "CONFIRMED")).toBe(1);
    expect(tally(results, 409, "ALREADY_BOOKED")).toBe(9);
    expect(await confirmedCount(id)).toBe(1);
  });

  test("booking and cancelling the same class at once never deadlocks or oversells", async () => {
    const { id } = await createClass(trainerId, { capacity: 1 });
    const [holder, ...others] = await times(6, signedInWithMembership);
    const held = await book(holder.client, id);
    const [cancelled, ...results] = await Promise.all([
      outcome(holder.client.run(() => cancelBooking({ bookingId: held.id! }))),
      ...others.map(({ client }) => book(client, id)),
    ]);
    expect(cancelled).toBe("OK");
    const confirmed = tally(results, 200, "CONFIRMED");
    expect(confirmed + tally(results, 409, "SEAT_TAKEN")).toBe(5);
    expect(await confirmedCount(id)).toBe(confirmed);
    expect(confirmed).toBeLessThanOrEqual(1);
  });

  test("cancelling waits for the class lock", async () => {
    const { id } = await createClass(trainerId);
    const { client } = await signedInWithMembership();
    const { id: bookingId } = await book(client, id);
    let finished = false;
    const cancelling = await db.transaction(async (tx) => {
      await tx.select({ id: gymClasses.id }).from(gymClasses).where(eq(gymClasses.id, id)).for("update");
      const pending = outcome(client.run(() => cancelBooking({ bookingId: bookingId! }))).finally(() => {
        finished = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(finished).toBe(false);
      return { pending };
    });
    expect(await cancelling.pending).toBe("OK");
  });

  test("a locked class does not block bookings for another class", async () => {
    const [busy, free] = [await createClass(trainerId), await createClass(trainerId)];
    const { client } = await signedInWithMembership();
    await db.transaction(async (tx) => {
      await tx.select({ id: gymClasses.id }).from(gymClasses).where(eq(gymClasses.id, busy.id)).for("update");
      expect((await book(client, free.id)).code).toBe("CONFIRMED");
    });
  });

  test("the database itself refuses a second confirmed booking", async () => {
    const { id } = await createClass(trainerId);
    const member = await createUser();
    await insertBooking(id, member.id);
    await expect(insertBooking(id, member.id)).rejects.toMatchObject({ cause: { code: "23505" } });
  });
});

describe("idempotency", () => {
  test("10 parallel requests with the same key give one booking and one answer", async () => {
    const { id } = await createClass(trainerId);
    const { client } = await signedInWithMembership();
    const key = randomUUID();
    const results = await times(10, () => book(client, id, key));
    expect(tally(results, 200, "CONFIRMED")).toBe(10);
    expect(new Set(results.map((result) => result.id)).size).toBe(1);
    expect(await db.$count(bookings)).toBe(1);
    // Another spelling of the same UUIDs is the same request.
    expect(await book(client, id.toUpperCase(), key.toUpperCase())).toEqual(results[0]);
  });

  test("a stored failure is replayed even after a seat frees up; a new key tries again", async () => {
    const { id } = await createClass(trainerId, { capacity: 1 });
    const [first, second] = await times(2, signedInWithMembership);
    const held = await book(first.client, id);
    const key = randomUUID();
    expect(await book(second.client, id, key)).toMatchObject({ status: 409, code: "SEAT_TAKEN" });

    await first.client.run(() => cancelBooking({ bookingId: held.id! }));
    expect(await book(second.client, id, key)).toMatchObject({ status: 409, code: "SEAT_TAKEN" });
    expect(await confirmedCount(id)).toBe(0);
    expect((await book(second.client, id)).code).toBe("CONFIRMED");
  });

  test("the same key for another class is rejected with 422, also in parallel", async () => {
    const [a, b, c] = [await createClass(trainerId), await createClass(trainerId), await createClass(trainerId)];
    const { client } = await signedInWithMembership();
    const key = randomUUID();
    await book(client, a.id, key);
    expect(await book(client, b.id, key)).toMatchObject({ status: 422, code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await confirmedCount(b.id)).toBe(0);

    const parallelKey = randomUUID();
    const results = await Promise.all([book(client, b.id, parallelKey), book(client, c.id, parallelKey)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 422]);
    expect((await confirmedCount(b.id)) + (await confirmedCount(c.id))).toBe(1);
  });

  test("one member's key never replays another member's result", async () => {
    const { id } = await createClass(trainerId);
    const [alice, bob] = await times(2, signedInWithMembership);
    const outsider = await signedIn();
    const key = randomUUID();
    const hers = await book(alice.client, id, key);
    const his = await book(bob.client, id, key);
    expect(his.code).toBe("CONFIRMED");
    expect(his.id).not.toBe(hers.id);
    expect(await book(outsider.client, id, key)).toEqual({ status: 409, code: "MEMBERSHIP_INVALID", id: undefined });
  });

  test("a missing or malformed key is rejected and nothing is written", async () => {
    const { id } = await createClass(trainerId);
    const { client } = await signedInWithMembership();
    for (const key of [null, "", "not-a-uuid"]) {
      expect(await book(client, id, key)).toMatchObject({ status: 400, code: "INVALID_INPUT" });
    }
    expect(await db.$count(bookings)).toBe(0);
    expect(await db.$count(idempotencyKeys)).toBe(0);
  });

  test("an unexpected error rolls back the booking and the key together", async () => {
    const { id } = await createClass(trainerId);
    const { client } = await signedInWithMembership();
    const key = randomUUID();
    // Makes the last statement of the transaction fail, after the booking was inserted.
    await db.execute(sql`alter table idempotency_keys add constraint fail_for_test check (outcome is null)`);
    try {
      expect(await book(client, id, key)).toMatchObject({ status: 500, code: "INTERNAL" });
    } finally {
      await db.execute(sql`alter table idempotency_keys drop constraint fail_for_test`);
    }
    expect(await db.$count(bookings)).toBe(0);
    expect(await db.$count(idempotencyKeys)).toBe(0);
    expect((await book(client, id, key)).code).toBe("CONFIRMED");
  });

  test("cleanup deletes expired keys only, and an expired key can be used again", async () => {
    const [a, b, c] = [await createClass(trainerId), await createClass(trainerId), await createClass(trainerId)];
    const { client } = await signedInWithMembership();
    const [expired, reused, active] = [randomUUID(), randomUUID(), randomUUID()];
    await book(client, a.id, expired);
    await book(client, b.id, reused);
    const kept = await book(client, c.id, active);
    for (const key of [expired, reused]) {
      await db.update(idempotencyKeys).set({ expiresAt: fromNow(-HOUR) }).where(eq(idempotencyKeys.key, key));
    }

    // Executed again instead of replayed, and live from now on.
    expect((await book(client, b.id, reused)).code).toBe("ALREADY_BOOKED");
    expect(await deleteExpiredIdempotencyKeys()).toBe(1);
    expect(await db.$count(idempotencyKeys)).toBe(2);
    expect(await book(client, c.id, active)).toEqual(kept);
    expect(await confirmedCount(a.id)).toBe(1);
  });
});

test("booking is rate-limited per member", async () => {
  const { id } = await createClass(trainerId);
  const [busy, other] = await times(2, signedInWithMembership);
  const key = randomUUID();
  const results = await times(BOOKING_LIMIT_PER_USER + 2, () => book(busy.client, id, key));
  expect(tally(results, 200, "CONFIRMED")).toBe(BOOKING_LIMIT_PER_USER);
  expect(tally(results, 429, "RATE_LIMITED")).toBe(2);
  expect((await book(other.client, id)).code).toBe("CONFIRMED");
  for (const limitKey of await redis.keys("gym:ratelimit:booking-*")) {
    expect(await redis.ttl(limitKey)).toBeGreaterThan(0);
  }
});

test("only members can book, and only with a session", async () => {
  const { id } = await createClass(trainerId);
  for (const role of [ROLE.TRAINER, ROLE.ADMIN]) {
    expect(await book((await signedIn(role)).client, id)).toMatchObject({ status: 403, code: "FORBIDDEN" });
  }
  const { client } = await signedInWithMembership();
  client.cookies.clear();
  expect(await book(client, id)).toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
  expect(await db.$count(bookings)).toBe(0);
});

describe("membership gating", () => {
  const rejected: [string, Partial<typeof memberships.$inferInsert> | null][] = [
    ["missing", null],
    ["ACTIVE but past its end date", { startsAt: fromNow(-30 * DAY), endsAt: fromNow(-HOUR) }],
    ["ACTIVE but not started yet", { startsAt: fromNow(HOUR), endsAt: fromNow(30 * DAY) }],
    ["ACTIVE but ending before the class", { endsAt: fromNow(DAY) }],
    ["CANCELLED within its dates", { status: MEMBERSHIP_STATUS.CANCELLED }],
    ["EXPIRED within its dates", { status: MEMBERSHIP_STATUS.EXPIRED }],
  ];

  test.each(rejected)("rejects a membership that is %s", async (_, membership) => {
    const { id, client } = await signedIn();
    if (membership) await createMembership(id, membership);
    const gymClass = await createClass(trainerId);

    expect(await book(client, gymClass.id)).toMatchObject({ status: 409, code: "MEMBERSHIP_INVALID" });
    expect(await confirmedCount(gymClass.id)).toBe(0);
  });
});

test("cancelled, past and unknown classes cannot be booked", async () => {
  const { client } = await signedInWithMembership();
  const cancelled = await createClass(trainerId, { status: CLASS_STATUS.CANCELLED });
  const past = await createClass(trainerId, { startsAt: fromNow(-HOUR) });
  for (const classId of [cancelled.id, past.id, randomUUID()]) {
    expect(await book(client, classId)).toMatchObject({ status: 409, code: "CLASS_UNAVAILABLE" });
  }
});

describe("cancellation", () => {
  test("is idempotent and frees the seat", async () => {
    const gymClass = await createClass(trainerId, { capacity: 1 });
    const [first, second] = [await signedInWithMembership(), await signedInWithMembership()];
    const booking = await book(first.client, gymClass.id);
    expect((await book(second.client, gymClass.id)).code).toBe("SEAT_TAKEN");

    const cancel = () => outcome(first.client.run(() => cancelBooking({ bookingId: booking.id! })));
    expect(await Promise.all([cancel(), cancel()])).toEqual(["OK", "OK"]);
    expect(await cancel()).toBe("OK");

    expect((await book(second.client, gymClass.id)).code).toBe("CONFIRMED");
    expect(await confirmedCount(gymClass.id)).toBe(1);
  });

  test("closes for members at the cutoff, but not for admins", async () => {
    const soon = await createClass(trainerId, { startsAt: fromNow(2 * HOUR - 60_000) });
    const later = await createClass(trainerId, { startsAt: fromNow(2 * HOUR + 60_000) });
    const [member, admin] = [await signedIn(), await signedIn(ROLE.ADMIN)];
    const late = await insertBooking(soon.id, member.id);
    const inTime = await insertBooking(later.id, member.id);

    expect(await outcome(member.client.run(() => cancelBooking({ bookingId: late.id })))).toBe("CANCELLATION_CLOSED");
    expect(await outcome(member.client.run(() => cancelBooking({ bookingId: inTime.id })))).toBe("OK");
    expect(await outcome(admin.client.run(() => cancelBooking({ bookingId: late.id })))).toBe("OK");
  });
});
