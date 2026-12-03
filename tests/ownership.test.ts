import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { GET as getBookingRoute } from "@/app/api/bookings/[id]/route";
import { GET as getClassBookingsRoute } from "@/app/api/classes/[id]/bookings/route";
import { GET as getMembershipRoute } from "@/app/api/memberships/[id]/route";
import { db } from "@/db";
import { cancelBooking, createBooking, listBookings } from "@/db/dal/bookings";
import { listUpcomingClasses } from "@/db/dal/classes";
import { listMemberships } from "@/db/dal/memberships";
import { BOOKING_STATUS, ROLE } from "@/db/enums";
import { bookings } from "@/db/schema";
import type { Client } from "./support/client";
import { createClass, insertBooking, outcome, signedIn, signedInWithMembership } from "./support/fixtures";

let alice: Awaited<ReturnType<typeof signedInWithMembership>>;
let bob: Awaited<ReturnType<typeof signedInWithMembership>>;
let trainer: Awaited<ReturnType<typeof signedIn>>;
let otherTrainer: Awaited<ReturnType<typeof signedIn>>;
let classId: string;
let bobsBooking: string;

beforeEach(async () => {
  [alice, bob] = [await signedInWithMembership(), await signedInWithMembership()];
  [trainer, otherTrainer] = [await signedIn(ROLE.TRAINER), await signedIn(ROLE.TRAINER)];
  classId = (await createClass(trainer.id)).id;
  bobsBooking = (await insertBooking(classId, bob.id)).id;
});

type Route = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;

async function fetchRoute(client: Client, route: Route, id: string) {
  const request = new Request("http://gym.test");
  const response = await client.run(() => route(request, { params: Promise.resolve({ id }) }));
  return { status: response.status, body: await response.text() };
}

describe("foreign IDs get the same 404 as IDs that do not exist", () => {
  test.each([
    ["member reads another member's booking", () => [alice, getBookingRoute, bobsBooking] as const],
    ["member reads another member's membership", () => [alice, getMembershipRoute, bob.membershipId] as const],
    ["trainer reads a booking of another trainer's class", () => [otherTrainer, getBookingRoute, bobsBooking] as const],
    ["trainer lists another trainer's class", () => [otherTrainer, getClassBookingsRoute, classId] as const],
  ])("%s", async (_, scenario) => {
    const [user, route, foreignId] = scenario();
    const foreign = await fetchRoute(user.client, route, foreignId);
    expect(foreign.status).toBe(404);
    expect(foreign).toEqual(await fetchRoute(user.client, route, randomUUID()));
  });

  test("the rightful owners can read the same records", async () => {
    expect((await fetchRoute(bob.client, getBookingRoute, bobsBooking)).status).toBe(200);
    expect((await fetchRoute(bob.client, getMembershipRoute, bob.membershipId)).status).toBe(200);
    expect((await fetchRoute(trainer.client, getBookingRoute, bobsBooking)).status).toBe(200);
    expect((await fetchRoute(trainer.client, getClassBookingsRoute, classId)).status).toBe(200);
  });
});

test("a member cannot cancel another member's booking", async () => {
  expect(await outcome(alice.client.run(() => cancelBooking({ bookingId: bobsBooking })))).toBe("NOT_FOUND");
  const [row] = await db.select({ status: bookings.status }).from(bookings).where(eq(bookings.id, bobsBooking));
  expect(row.status).toBe(BOOKING_STATUS.CONFIRMED);
});

test("a member cannot book on behalf of another member", async () => {
  const other = await createClass(trainer.id);
  await alice.client.run(() =>
    createBooking({ classId: other.id, idempotencyKey: randomUUID(), memberId: bob.id, userId: bob.id }),
  );
  const rows = await db.select({ memberId: bookings.memberId }).from(bookings).where(eq(bookings.classId, other.id));
  expect(rows).toEqual([{ memberId: alice.id }]);
});

test("lists contain only the caller's own rows", async () => {
  expect(await alice.client.run(() => listBookings({}))).toEqual([]);
  expect((await bob.client.run(() => listBookings({}))).map((b) => b.id)).toEqual([bobsBooking]);
  expect((await alice.client.run(() => listMemberships({}))).map((m) => m.id)).toEqual([alice.membershipId]);
  expect(await otherTrainer.client.run(() => listBookings({}))).toEqual([]);
  expect(await otherTrainer.client.run(() => listUpcomingClasses({}))).toEqual([]);
  expect(await trainer.client.run(() => listUpcomingClasses({}))).toMatchObject([{ id: classId, booked: 1 }]);
});
