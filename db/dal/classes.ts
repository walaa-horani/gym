import "server-only";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db } from "@/db";
import { BOOKING_STATUS, CLASS_STATUS } from "@/db/enums";
import { bookings, gymClasses, users } from "@/db/schema";
import { operation } from "@/lib/auth/operation";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { managedClassScope, timetableScope } from "./scopes";

const myBooking = alias(bookings, "my_booking");

/** Upcoming classes, optionally of one calendar day in the gym's time zone. */
export const listUpcomingClasses = operation({
  action: "classes.list",
  mutates: false,
  input: z.object({ day: z.iso.date().optional() }),
  run: (user, { day }) =>
    db
      .select({
        id: gymClasses.id,
        title: gymClasses.title,
        location: gymClasses.location,
        trainerName: users.name,
        startsAt: gymClasses.startsAt,
        endsAt: gymClasses.endsAt,
        capacity: gymClasses.capacity,
        booked: db.$count(
          bookings,
          and(eq(bookings.classId, gymClasses.id), eq(bookings.status, BOOKING_STATUS.CONFIRMED)),
        ),
        // Only ever the caller's own booking. Other members appear as a number in `booked`.
        myBookingId: myBooking.id,
      })
      .from(gymClasses)
      .innerJoin(users, eq(users.id, gymClasses.trainerId))
      .leftJoin(
        myBooking,
        and(
          eq(myBooking.classId, gymClasses.id),
          eq(myBooking.memberId, user.id),
          eq(myBooking.status, BOOKING_STATUS.CONFIRMED),
        ),
      )
      .where(
        and(
          eq(gymClasses.status, CLASS_STATUS.SCHEDULED),
          gt(gymClasses.startsAt, new Date()),
          timetableScope(user),
          day === undefined
            ? undefined
            : sql`(${gymClasses.startsAt} at time zone ${env.GYM_TIME_ZONE})::date = ${day}::date`,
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
