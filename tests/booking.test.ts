import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { db } from "@/db";
import { cancelBooking, createBooking } from "@/db/dal/bookings";
import { BOOKING_STATUS, CLASS_STATUS, MEMBERSHIP_STATUS, ROLE } from "@/db/enums";
import { bookings, type memberships } from "@/db/schema";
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

const confirmedCount = (classId: string) =>
  db.$count(bookings, and(eq(bookings.classId, classId), eq(bookings.status, BOOKING_STATUS.CONFIRMED)));

const tally = (results: string[], code: string) => results.filter((result) => result === code).length;

describe("concurrency", () => {
  test("parallel requests for the last seat give exactly one booking", async () => {
    const gymClass = await createClass(trainerId, { capacity: 2 });
    await insertBooking(gymClass.id, (await createUser()).id);
    const members = await Promise.all(Array.from({ length: 10 }, signedInWithMembership));

    const results = await Promise.all(
      members.map(({ client }) => outcome(client.run(() => createBooking({ classId: gymClass.id })))),
    );

    expect(tally(results, "OK")).toBe(1);
    expect(tally(results, "CLASS_FULL")).toBe(9);
    expect(await confirmedCount(gymClass.id)).toBe(2);
  });

  test("a double submit by the same member gives one booking", async () => {
    const gymClass = await createClass(trainerId);
    const { client } = await signedInWithMembership();

    const results = await Promise.all(
      Array.from({ length: 5 }, () => outcome(client.run(() => createBooking({ classId: gymClass.id })))),
    );

    expect(tally(results, "OK")).toBe(1);
    expect(tally(results, "ALREADY_BOOKED")).toBe(4);
    expect(await confirmedCount(gymClass.id)).toBe(1);
  });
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

    expect(await outcome(client.run(() => createBooking({ classId: gymClass.id })))).toBe("MEMBERSHIP_REQUIRED");
    expect(await confirmedCount(gymClass.id)).toBe(0);
  });
});

test("cancelled and past classes cannot be booked", async () => {
  const { client } = await signedInWithMembership();
  const cancelled = await createClass(trainerId, { status: CLASS_STATUS.CANCELLED });
  const past = await createClass(trainerId, { startsAt: fromNow(-HOUR) });
  expect(await outcome(client.run(() => createBooking({ classId: cancelled.id })))).toBe("CLASS_UNAVAILABLE");
  expect(await outcome(client.run(() => createBooking({ classId: past.id })))).toBe("CLASS_UNAVAILABLE");
});

describe("cancellation", () => {
  test("is idempotent and frees the seat", async () => {
    const gymClass = await createClass(trainerId, { capacity: 1 });
    const [first, second] = [await signedInWithMembership(), await signedInWithMembership()];
    const booking = await first.client.run(() => createBooking({ classId: gymClass.id }));
    expect(await outcome(second.client.run(() => createBooking({ classId: gymClass.id })))).toBe("CLASS_FULL");

    const cancel = () => outcome(first.client.run(() => cancelBooking({ bookingId: booking.id })));
    expect(await Promise.all([cancel(), cancel()])).toEqual(["OK", "OK"]);
    expect(await cancel()).toBe("OK");

    expect(await outcome(second.client.run(() => createBooking({ classId: gymClass.id })))).toBe("OK");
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
