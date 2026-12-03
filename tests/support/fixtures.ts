import { db } from "@/db";
import { MEMBERSHIP_PLAN, ROLE, type Role } from "@/db/enums";
import { bookings, gateDevices, gymClasses, memberships, users } from "@/db/schema";
import { login } from "@/lib/auth/account";
import { hashGateKey, newGateKey } from "@/lib/auth/gate";
import { hashPassword } from "@/lib/auth/password";
import { AppError } from "@/lib/errors";
import { Client } from "./client";

export const PASSWORD = "correct-horse-battery";
const passwordHash = hashPassword(PASSWORD);

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
export const fromNow = (ms: number) => new Date(Date.now() + ms);

let counter = 0;

export async function createUser(role: Role = ROLE.MEMBER) {
  const email = `user${++counter}@gym.test`;
  const [user] = await db
    .insert(users)
    .values({ name: `User ${counter}`, email, role, passwordHash: await passwordHash })
    .returning({ id: users.id, email: users.email });
  return user;
}

/** A user signed in through the real login flow. */
export async function signedIn(role: Role = ROLE.MEMBER) {
  const user = await createUser(role);
  const client = new Client();
  await client.run(() => login({ email: user.email, password: PASSWORD }));
  return { ...user, client };
}

export async function createMembership(memberId: string, values: Partial<typeof memberships.$inferInsert> = {}) {
  const [row] = await db
    .insert(memberships)
    .values({ memberId, plan: MEMBERSHIP_PLAN.MONTHLY, startsAt: fromNow(-DAY), endsAt: fromNow(30 * DAY), ...values })
    .returning({ id: memberships.id, endsAt: memberships.endsAt });
  return row;
}

export async function signedInWithMembership() {
  const member = await signedIn();
  const membership = await createMembership(member.id);
  return { ...member, membershipId: membership.id };
}

export async function createClass(trainerId: string, values: Partial<typeof gymClasses.$inferInsert> = {}) {
  const startsAt = values.startsAt ?? fromNow(2 * DAY);
  const [row] = await db
    .insert(gymClasses)
    .values({
      title: "Yoga",
      trainerId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + HOUR),
      capacity: 10,
      ...values,
    })
    .returning({ id: gymClasses.id });
  return row;
}

export async function insertBooking(classId: string, memberId: string) {
  const [row] = await db.insert(bookings).values({ classId, memberId }).returning({ id: bookings.id });
  return row;
}

/** "OK", or the error code. Anything that is not an AppError fails the test. */
export async function outcome(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "OK";
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
}

export async function createGateDevice() {
  const key = newGateKey();
  const [row] = await db
    .insert(gateDevices)
    .values({ name: "Gate", keyHash: hashGateKey(key) })
    .returning({ id: gateDevices.id });
  return { id: row.id, key };
}
