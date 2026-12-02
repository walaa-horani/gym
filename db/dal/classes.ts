import "server-only";
import { and, asc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { BOOKING_STATUS, CLASS_STATUS } from "@/db/enums";
import { bookings, gymClasses, users } from "@/db/schema";
import { operation } from "@/lib/auth/operation";
import { AppError } from "@/lib/errors";
import { managedClassScope, timetableScope } from "./scopes";

export const listUpcomingClasses = operation({
  action: "classes.list",
  mutates: false,
  input: z.object({}),
  run: (user) =>
    db
      .select({
        id: gymClasses.id,
        title: gymClasses.title,
        trainerName: users.name,
        startsAt: gymClasses.startsAt,
        endsAt: gymClasses.endsAt,
        capacity: gymClasses.capacity,
        booked: db.$count(
          bookings,
          and(eq(bookings.classId, gymClasses.id), eq(bookings.status, BOOKING_STATUS.CONFIRMED)),
        ),
      })
      .from(gymClasses)
      .innerJoin(users, eq(users.id, gymClasses.trainerId))
      .where(
        and(
          eq(gymClasses.status, CLASS_STATUS.SCHEDULED),
          gt(gymClasses.startsAt, new Date()),
          timetableScope(user),
        ),
      )
      .orderBy(asc(gymClasses.startsAt))
      .limit(100),
});

/** Confirmed attendees of one class the user manages. */
export const listClassBookings = operation({
  action: "classes.listBookings",
  mutates: false,
  input: z.object({ id: z.uuid() }),
  run: async (user, { id }) => {
    const rows = await db
      .select({
        title: gymClasses.title,
        startsAt: gymClasses.startsAt,
        bookingId: bookings.id,
        memberName: users.name,
      })
      .from(gymClasses)
      .leftJoin(
        bookings,
        and(eq(bookings.classId, gymClasses.id), eq(bookings.status, BOOKING_STATUS.CONFIRMED)),
      )
      .leftJoin(users, eq(users.id, bookings.memberId))
      .where(and(eq(gymClasses.id, id), managedClassScope(user)));
    if (rows.length === 0) throw new AppError("NOT_FOUND");

    const { title, startsAt } = rows[0];
    const attendees = rows.flatMap(({ bookingId, memberName }) => (bookingId ? [{ bookingId, memberName }] : []));
    return { title, startsAt, attendees };
  },
});
