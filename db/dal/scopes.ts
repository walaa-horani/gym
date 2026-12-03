import "server-only";
import { eq, sql, type SQL } from "drizzle-orm";
import { ROLE } from "@/db/enums";
import { bookings, checkIns, gymClasses, memberships } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/policy";

/**
 * Row-level ownership, used inside the WHERE clause of every protected query.
 * A row outside the scope is simply not found, exactly like an ID that does not exist.
 */
const everyRow = sql`true`;
const noRow = sql`false`;

export function membershipScope(user: SessionUser): SQL {
  if (user.role === ROLE.ADMIN) return everyRow;
  if (user.role === ROLE.MEMBER) return eq(memberships.memberId, user.id);
  return noRow;
}

/** Classes the user manages. Not for the public timetable, which every signed-in member may see. */
export function managedClassScope(user: SessionUser): SQL {
  if (user.role === ROLE.ADMIN) return everyRow;
  if (user.role === ROLE.TRAINER) return eq(gymClasses.trainerId, user.id);
  return noRow;
}

/** The query must join gym_classes: trainers reach bookings through the classes they teach. */
export function bookingScope(user: SessionUser): SQL {
  if (user.role === ROLE.ADMIN) return everyRow;
  if (user.role === ROLE.TRAINER) return eq(gymClasses.trainerId, user.id);
  if (user.role === ROLE.MEMBER) return eq(bookings.memberId, user.id);
  return noRow;
}

/** Timetable rows: trainers see only their own classes, members and admins see all of them. */
export function timetableScope(user: SessionUser): SQL {
  if (user.role === ROLE.ADMIN || user.role === ROLE.MEMBER) return everyRow;
  if (user.role === ROLE.TRAINER) return eq(gymClasses.trainerId, user.id);
  return noRow;
}

export function checkInScope(user: SessionUser): SQL {
  if (user.role === ROLE.ADMIN) return everyRow;
  if (user.role === ROLE.MEMBER) return eq(checkIns.memberId, user.id);
  return noRow;
}
