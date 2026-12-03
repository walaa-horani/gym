import { sql } from "drizzle-orm";
import { hashPassword } from "@/lib/auth/password";
import { env, isProduction } from "@/lib/env";
import { db, pool } from "./index";
import { MEMBERSHIP_PLAN, ROLE } from "./enums";
import { bookings, gymClasses, memberships, users } from "./schema";

// Development only. NODE_ENV is often unset in a plain shell, so the database host is checked as well.
const host = new URL(env.DATABASE_URL).hostname;
if (isProduction || !["localhost", "127.0.0.1", "[::1]"].includes(host)) {
  console.error("Refusing to seed: this is production or a non-local database.");
  process.exit(1);
}

const PASSWORD = "local-dev-password";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const fromNow = (ms: number) => new Date(Date.now() + ms);

async function seed() {
  const passwordHash = await hashPassword(PASSWORD);
  await db.transaction(async (tx) => {
    const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(users);
    if (count > 0) throw new Error("The database already has users; nothing was changed.");

    const [, trainer, member, secondMember] = await tx
      .insert(users)
      .values([
        { name: "Ada Admin", email: "admin@gym.local", role: ROLE.ADMIN, passwordHash },
        { name: "Theo Trainer", email: "trainer@gym.local", role: ROLE.TRAINER, passwordHash },
        { name: "Mia Member", email: "member@gym.local", role: ROLE.MEMBER, passwordHash },
        { name: "Nora Member", email: "nora@gym.local", role: ROLE.MEMBER, passwordHash },
      ])
      .returning({ id: users.id });

    // Two members who can book, so the race for the last seat can be shown in two browsers.
    await tx.insert(memberships).values(
      [member, secondMember].map(({ id }) => ({
        memberId: id,
        plan: MEMBERSHIP_PLAN.MONTHLY,
        startsAt: fromNow(-DAY),
        endsAt: fromNow(29 * DAY),
      })),
    );

    const classAt = (title: string, startsIn: number, capacity: number, location: string) => ({
      title,
      location,
      trainerId: trainer.id,
      startsAt: fromNow(startsIn),
      endsAt: fromNow(startsIn + HOUR),
      capacity,
    });
    const [yoga] = await tx
      .insert(gymClasses)
      .values([
        classAt("Yoga", 2 * DAY, 10, "Studio B"),
        classAt("Spin (one seat)", 3 * DAY, 1, "Cycle Room"),
        classAt("Boxing (inside the cancellation cutoff)", HOUR, 10, "Studio A"),
        classAt("Pilates (after the membership ends)", 40 * DAY, 10, "Studio B"),
      ])
      .returning({ id: gymClasses.id });

    await tx.insert(bookings).values({ classId: yoga.id, memberId: member.id });
  });
  console.log(`Seeded admin@, trainer@, member@ and nora@gym.local. Password: ${PASSWORD}`);
}

seed()
  .catch((error: Error) => {
    console.error("Seed failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
