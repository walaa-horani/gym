import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { BOOKING_OUTCOME, BOOKING_STATUS, CLASS_STATUS } from "@/db/enums";
import { bookings, gymClasses, memberships, users } from "@/db/schema";
import { operation } from "@/lib/auth/operation";
import { can } from "@/lib/auth/policy";
import { enforceRateLimits } from "@/lib/auth/rate-limit";
import { AppError } from "@/lib/errors";
import { redisKeys } from "@/lib/redis";
import { oncePerKey, type BookingResult, type Transaction } from "./idempotency";
import { validMembershipCovering } from "./memberships";
import { bookingScope } from "./scopes";

/** Members can cancel until this long before the class starts. */
export const CANCELLATION_CUTOFF_MS = 2 * 60 * 60 * 1000;

/** Booking requests per member and rate-limit window. Retries count too. */
export const BOOKING_LIMIT_PER_USER = 30;

/**
 * Serializes every change to one class's seats. Booking and cancelling both take this lock before they
 * touch a booking row, so they cannot deadlock. Other classes are unaffected.
 *
 * Chosen over SERIALIZABLE, which aborts the losers and needs retry loops that get worse as the last
 * seat gets more popular, and over an atomic seat counter, a second source of truth that can drift from
 * the bookings. With the lock the confirmed rows are the count, and every waiting request gets a
 * definite answer. Keep it short: no network or Redis calls until the transaction has ended.
 */
async function lockClass(tx: Transaction, classId: string) {
  const [gymClass] = await tx
    .select({ startsAt: gymClasses.startsAt, capacity: gymClasses.capacity, status: gymClasses.status })
    .from(gymClasses)
    .where(eq(gymClasses.id, classId))
    .for("update");
  return gymClass;
}

const bookingDto = {
  id: bookings.id,
  status: bookings.status,
  classId: gymClasses.id,
  classTitle: gymClasses.title,
  location: gymClasses.location,
  startsAt: gymClasses.startsAt,
  memberName: users.name,
};

const selectBookings = () =>
  db
    .select(bookingDto)
    .from(bookings)
    .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
    .innerJoin(users, eq(users.id, bookings.memberId));

export const listBookings = operation({
  action: "bookings.list",
  mutates: false,
  input: z.object({}),
  run: (user) => selectBookings().where(bookingScope(user)).orderBy(desc(bookings.createdAt)).limit(100),
});

export const getBooking = operation({
  action: "bookings.read",
  mutates: false,
  input: z.object({ id: z.uuid() }),
  run: async (user, { id }) => {
    const [row] = await selectBookings().where(and(eq(bookings.id, id), bookingScope(user)));
    if (!row) throw new AppError("NOT_FOUND");
    return row;
  },
});

const rejected = (outcome: Exclude<BookingResult["outcome"], "CONFIRMED">): BookingResult => ({
  outcome,
  bookingId: null,
});

/** Takes a seat for the member, or says why not. Every check runs while the class lock is held. */
async function takeSeat(tx: Transaction, memberId: string, classId: string): Promise<BookingResult> {
  const gymClass = await lockClass(tx, classId);
  // Read the clock after the lock: the wait may have been long.
  const now = new Date();
  if (!gymClass || gymClass.status !== CLASS_STATUS.SCHEDULED || gymClass.startsAt <= now) {
    return rejected(BOOKING_OUTCOME.CLASS_UNAVAILABLE);
  }

  // The share lock stops the membership from being cancelled between this check and the commit.
  const [membership] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(validMembershipCovering(memberId, now, gymClass.startsAt))
    .for("share");
  if (!membership) return rejected(BOOKING_OUTCOME.MEMBERSHIP_INVALID);

  const [seats] = await tx
    .select({
      taken: sql<number>`count(*)::int`,
      mine: sql<number>`(count(*) filter (where ${bookings.memberId} = ${memberId}))::int`,
    })
    .from(bookings)
    .where(and(eq(bookings.classId, classId), eq(bookings.status, BOOKING_STATUS.CONFIRMED)));
  if (seats.mine > 0) return rejected(BOOKING_OUTCOME.ALREADY_BOOKED);
  if (seats.taken >= gymClass.capacity) return rejected(BOOKING_OUTCOME.SEAT_TAKEN);

  // The partial unique index is the backstop for any writer that skips the lock.
  const [created] = await tx
    .insert(bookings)
    .values({ classId, memberId })
    .onConflictDoNothing()
    .returning({ id: bookings.id });
  if (!created) return rejected(BOOKING_OUTCOME.ALREADY_BOOKED);
  return { outcome: BOOKING_OUTCOME.CONFIRMED, bookingId: created.id };
}

/**
 * Books the signed-in member. There is no member ID in the input, so nobody can book for someone else.
 * Safe to retry with the same idempotency key: the first result, success or failure, is returned again.
 */
export const createBooking = operation({
  action: "bookings.create",
  mutates: true,
  // Lowercase, so the same UUID in another spelling gives the same fingerprint.
  input: z.object({ classId: z.uuid().toLowerCase(), idempotencyKey: z.uuid().toLowerCase() }),
  run: async (user, { classId, idempotencyKey }) => {
    await enforceRateLimits([{ key: redisKeys.bookingByUser(user.id), max: BOOKING_LIMIT_PER_USER }]);

    const request = { userId: user.id, key: idempotencyKey, action: "bookings.create", target: classId };
    const result = await db.transaction(
      (tx) => oncePerKey(tx, request, () => takeSeat(tx, user.id, classId)),
      { isolationLevel: "read committed" },
    );

    // Thrown only now, after the commit, so a rejection is stored with its key as well.
    if (result.outcome !== BOOKING_OUTCOME.CONFIRMED) throw new AppError(result.outcome);
    return { outcome: result.outcome, id: result.bookingId };
  },
});

/** Idempotent: cancelling a cancelled booking succeeds and changes nothing. */
export const cancelBooking = operation({
  action: "bookings.cancel",
  mutates: true,
  input: z.object({ bookingId: z.uuid() }),
  run: (user, { bookingId }) =>
    db.transaction(
      async (tx) => {
        // Ownership is part of the query. A booking never moves to another class, so no lock is needed yet.
        const owned = and(eq(bookings.id, bookingId), bookingScope(user));
        const [target] = await tx
          .select({ classId: bookings.classId })
          .from(bookings)
          .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
          .where(owned);
        if (!target) throw new AppError("NOT_FOUND");
        await lockClass(tx, target.classId);

        // Read the status only now: another request may have cancelled while this one waited.
        const [booking] = await tx
          .select({ id: bookings.id, status: bookings.status, startsAt: gymClasses.startsAt })
          .from(bookings)
          .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
          .where(owned)
          .for("update", { of: bookings });
        if (!booking) throw new AppError("NOT_FOUND");
        if (booking.status === BOOKING_STATUS.CANCELLED) return { id: booking.id, status: booking.status };

        const now = new Date();
        const closed = now.getTime() > booking.startsAt.getTime() - CANCELLATION_CUTOFF_MS;
        if (closed && !can(user, "bookings.cancelAfterCutoff")) throw new AppError("CANCELLATION_CLOSED");

        // Seats are counted from confirmed rows, so this alone frees the seat.
        const [cancelled] = await tx
          .update(bookings)
          .set({ status: BOOKING_STATUS.CANCELLED, cancelledAt: now })
          .where(eq(bookings.id, booking.id))
          .returning({ id: bookings.id, status: bookings.status });
        return cancelled;
      },
      { isolationLevel: "read committed" },
    ),
});
