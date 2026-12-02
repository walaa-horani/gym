import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { BOOKING_STATUS, CLASS_STATUS } from "@/db/enums";
import { bookings, gymClasses, memberships, users } from "@/db/schema";
import { operation } from "@/lib/auth/operation";
import { can } from "@/lib/auth/policy";
import { AppError } from "@/lib/errors";
import { validMembershipCovering } from "./memberships";
import { bookingScope } from "./scopes";

/** Members can cancel until this long before the class starts. */
export const CANCELLATION_CUTOFF_MS = 2 * 60 * 60 * 1000;

const bookingDto = {
  id: bookings.id,
  status: bookings.status,
  classId: gymClasses.id,
  classTitle: gymClasses.title,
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

/** Books the signed-in member. There is no member ID in the input, so nobody can book for someone else. */
export const createBooking = operation({
  action: "bookings.create",
  mutates: true,
  input: z.object({ classId: z.uuid() }),
  run: (user, { classId }) =>
    db.transaction(async (tx) => {
      // A row lock on the class makes bookings for that class run one at a time, so the seat count
      // below cannot change before the insert. Chosen over SERIALIZABLE (needs retry loops) and over
      // a seat counter column (a second source of truth that can drift). Other classes are unaffected.
      const [gymClass] = await tx
        .select({ startsAt: gymClasses.startsAt, capacity: gymClasses.capacity, status: gymClasses.status })
        .from(gymClasses)
        .where(eq(gymClasses.id, classId))
        .for("update");
      if (!gymClass) throw new AppError("NOT_FOUND");

      // Read the clock after the lock: the wait may have been long.
      const now = new Date();
      if (gymClass.status !== CLASS_STATUS.SCHEDULED || gymClass.startsAt <= now) {
        throw new AppError("CLASS_UNAVAILABLE");
      }

      // The share lock stops the membership from being cancelled between this check and the commit.
      const [membership] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(validMembershipCovering(user.id, now, gymClass.startsAt))
        .for("share");
      if (!membership) throw new AppError("MEMBERSHIP_REQUIRED");

      const [seats] = await tx
        .select({
          taken: sql<number>`count(*)::int`,
          mine: sql<number>`(count(*) filter (where ${bookings.memberId} = ${user.id}))::int`,
        })
        .from(bookings)
        .where(and(eq(bookings.classId, classId), eq(bookings.status, BOOKING_STATUS.CONFIRMED)));
      if (seats.mine > 0) throw new AppError("ALREADY_BOOKED");
      if (seats.taken >= gymClass.capacity) throw new AppError("CLASS_FULL");

      // The partial unique index is the backstop for any writer that skips the lock.
      const [created] = await tx
        .insert(bookings)
        .values({ classId, memberId: user.id })
        .onConflictDoNothing()
        .returning({ id: bookings.id, status: bookings.status });
      if (!created) throw new AppError("ALREADY_BOOKED");
      return created;
    }),
});

/** Idempotent: cancelling a cancelled booking succeeds and changes nothing. */
export const cancelBooking = operation({
  action: "bookings.cancel",
  mutates: true,
  input: z.object({ bookingId: z.uuid() }),
  run: (user, { bookingId }) =>
    db.transaction(async (tx) => {
      const [booking] = await tx
        .select({ id: bookings.id, status: bookings.status, startsAt: gymClasses.startsAt })
        .from(bookings)
        .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
        .where(and(eq(bookings.id, bookingId), bookingScope(user)))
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
    }),
});
