import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { ROLE, USER_STATUS } from "@/db/enums";
import { users } from "@/db/schema";
import { operation } from "@/lib/auth/operation";
import type { SessionUser } from "@/lib/auth/policy";
import { AppError } from "@/lib/errors";
import { invalidateCachedMembership } from "@/lib/gate/membership-cache";

const userDto = { id: users.id, name: users.name, email: users.email, role: users.role, status: users.status };

/** The caller's own account. Takes no ID, so it can never return someone else's. */
export const getProfile = operation({
  action: "profile.read",
  mutates: false,
  input: z.object({}),
  run: async (user) => {
    const [row] = await db
      .select({ name: users.name, email: users.email, role: users.role, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, user.id));
    if (!row) throw new AppError("NOT_FOUND");
    return row;
  },
});

export const listUsers = operation({
  action: "users.list",
  mutates: false,
  input: z.object({}),
  run: () => db.select(userDto).from(users).orderBy(asc(users.createdAt)).limit(200),
});

/**
 * Changes role or status and bumps the session version in one statement, which invalidates every
 * session of that user. Admins cannot change themselves, and the active admins are locked first, so
 * two admins demoting each other at the same moment cannot leave the gym without one.
 */
async function changeAccess(
  actor: SessionUser,
  targetId: string,
  change: { role: keyof typeof ROLE } | { status: keyof typeof USER_STATUS },
) {
  if (targetId === actor.id) throw new AppError("FORBIDDEN");
  const changed = await db.transaction(async (tx) => {
    const admins = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, ROLE.ADMIN), eq(users.status, USER_STATUS.ACTIVE)))
      .orderBy(asc(users.id))
      .for("update");
    if (!admins.some((admin) => admin.id === actor.id)) throw new AppError("FORBIDDEN");

    const [updated] = await tx
      .update(users)
      .set({ ...change, sessionVersion: sql`${users.sessionVersion} + 1` })
      .where(eq(users.id, targetId))
      .returning(userDto);
    if (!updated) throw new AppError("NOT_FOUND");
    return updated;
  });
  // A disabled account is refused at the gate, so its cached decision must go.
  await invalidateCachedMembership(targetId);
  return changed;
}

export const setUserRole = operation({
  action: "users.setRole",
  mutates: true,
  input: z.object({ userId: z.uuid(), role: z.enum(ROLE) }),
  run: (actor, { userId, role }) => changeAccess(actor, userId, { role }),
});

export const setUserStatus = operation({
  action: "users.setStatus",
  mutates: true,
  input: z.object({ userId: z.uuid(), status: z.enum(USER_STATUS) }),
  run: (actor, { userId, status }) => changeAccess(actor, userId, { status }),
});
