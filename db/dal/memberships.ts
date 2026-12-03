import "server-only";
import { and, desc, eq, gt, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { AUDIT_ACTION, MEMBERSHIP_PLAN, MEMBERSHIP_STATUS, type AuditAction } from "@/db/enums";
import { auditLog, memberships, users } from "@/db/schema";
import { operation } from "@/lib/auth/operation";
import { AppError } from "@/lib/errors";
import { invalidateCachedMembership, type MembershipState } from "@/lib/gate/membership-cache";
import type { Transaction } from "./idempotency";
import { membershipScope } from "./scopes";

const membershipDto = {
  id: memberships.id,
  plan: memberships.plan,
  status: memberships.status,
  startsAt: memberships.startsAt,
  endsAt: memberships.endsAt,
  // Rows are scoped, so a member sees only their own name here.
  memberName: users.name,
};

const selectMemberships = () =>
  db.select(membershipDto).from(memberships).innerJoin(users, eq(users.id, memberships.memberId));

/**
 * The gate's reading of a member's memberships. Locks them, so a freeze or renewal and a scan of the
 * same member happen one after the other, and so do two scans (the cooldown depends on that).
 * `until` is the moment the answer changes without anyone writing.
 */
export async function lockMembershipState(
  tx: Transaction,
  memberId: string,
): Promise<{ state: MembershipState; until: Date | null }> {
  const rows = await tx
    .select({ status: memberships.status, startsAt: memberships.startsAt, endsAt: memberships.endsAt })
    .from(memberships)
    .where(and(eq(memberships.memberId, memberId), ne(memberships.status, MEMBERSHIP_STATUS.CANCELLED)))
    .orderBy(memberships.id)
    .for("no key update");
  // Read the clock after the lock: the wait may have been long.
  const now = new Date();
  const live = rows.find((row) => row.status !== MEMBERSHIP_STATUS.EXPIRED);
  if (!live) return { state: rows.length > 0 ? "EXPIRED" : "NONE", until: null };
  if (live.endsAt <= now) return { state: "EXPIRED", until: null };
  if (live.status === MEMBERSHIP_STATUS.FROZEN) return { state: "FROZEN", until: live.endsAt };
  if (live.startsAt > now) return { state: "NONE", until: live.startsAt };
  return { state: "VALID", until: live.endsAt };
}

/** Valid from now until after `until`. Status alone never grants access. */
export const validMembershipCovering = (memberId: string, now: Date, until: Date) =>
  and(
    eq(memberships.memberId, memberId),
    eq(memberships.status, MEMBERSHIP_STATUS.ACTIVE),
    lte(memberships.startsAt, now),
    gt(memberships.endsAt, until),
  );

export const listMemberships = operation({
  action: "memberships.list",
  mutates: false,
  input: z.object({}),
  run: (user) =>
    selectMemberships()
      .where(membershipScope(user))
      .orderBy(desc(memberships.startsAt))
      .limit(100),
});

export const getMembership = operation({
  action: "memberships.read",
  mutates: false,
  input: z.object({ id: z.uuid() }),
  run: async (user, { id }) => {
    const [row] = await selectMemberships().where(and(eq(memberships.id, id), membershipScope(user)));
    if (!row) throw new AppError("NOT_FOUND");
    return row;
  },
});

const PLAN_MONTHS = {
  [MEMBERSHIP_PLAN.MONTHLY]: 1,
  [MEMBERSHIP_PLAN.QUARTERLY]: 3,
  [MEMBERSHIP_PLAN.ANNUAL]: 12,
} as const;

/**
 * One admin change to one membership: row lock, change and audit entry in one transaction, then the
 * gate cache is invalidated. Only the membership lock is taken, which fits the order
 * key, class, membership.
 */
async function changeMembership(
  actorId: string,
  membershipId: string,
  action: AuditAction,
  change: (tx: Transaction, row: typeof memberships.$inferSelect) => Promise<boolean>,
) {
  const memberId = await db.transaction(
    async (tx) => {
      const [row] = await tx.select().from(memberships).where(eq(memberships.id, membershipId)).for("update");
      if (!row) throw new AppError("NOT_FOUND");
      if (await change(tx, row)) {
        await tx.insert(auditLog).values({ actorId, action, targetId: row.id, memberId: row.memberId });
      }
      return row.memberId;
    },
    { isolationLevel: "read committed" },
  );
  // Also when nothing changed: a retry then repairs an invalidation that was lost the first time.
  await invalidateCachedMembership(memberId);
  return { id: membershipId };
}

const byId = z.object({ membershipId: z.uuid() });

export const freezeMembership = operation({
  action: "memberships.freeze",
  mutates: true,
  input: byId,
  run: (user, { membershipId }) =>
    changeMembership(user.id, membershipId, AUDIT_ACTION.MEMBERSHIP_FREEZE, async (tx, row) => {
      if (row.status === MEMBERSHIP_STATUS.FROZEN) return false;
      if (row.status !== MEMBERSHIP_STATUS.ACTIVE || row.endsAt <= new Date()) {
        throw new AppError("MEMBERSHIP_STATE_CONFLICT");
      }
      await tx.update(memberships).set({ status: MEMBERSHIP_STATUS.FROZEN }).where(eq(memberships.id, row.id));
      return true;
    }),
});

/** Freezing does not move the end date. */
export const unfreezeMembership = operation({
  action: "memberships.unfreeze",
  mutates: true,
  input: byId,
  run: (user, { membershipId }) =>
    changeMembership(user.id, membershipId, AUDIT_ACTION.MEMBERSHIP_UNFREEZE, async (tx, row) => {
      if (row.status === MEMBERSHIP_STATUS.ACTIVE) return false;
      if (row.status !== MEMBERSHIP_STATUS.FROZEN) throw new AppError("MEMBERSHIP_STATE_CONFLICT");
      await tx.update(memberships).set({ status: MEMBERSHIP_STATUS.ACTIVE }).where(eq(memberships.id, row.id));
      return true;
    }),
});

/**
 * Adds one plan period, computed here. A running membership is extended; a lapsed one is closed and a
 * new row starts now. `expectedEndsAt` is only a precondition, never stored: it makes a double
 * submit fail instead of adding two periods.
 */
export const renewMembership = operation({
  action: "memberships.renew",
  mutates: true,
  input: byId.extend({ expectedEndsAt: z.iso.datetime() }),
  run: (user, { membershipId, expectedEndsAt }) =>
    changeMembership(user.id, membershipId, AUDIT_ACTION.MEMBERSHIP_RENEW, async (tx, row) => {
      const renewable = row.status === MEMBERSHIP_STATUS.ACTIVE || row.status === MEMBERSHIP_STATUS.EXPIRED;
      if (!renewable || row.endsAt.getTime() !== Date.parse(expectedEndsAt)) {
        throw new AppError("MEMBERSHIP_STATE_CONFLICT");
      }
      const period = sql`make_interval(months => ${PLAN_MONTHS[row.plan]})`;
      if (row.status === MEMBERSHIP_STATUS.ACTIVE && row.endsAt > new Date()) {
        await tx
          .update(memberships)
          .set({ endsAt: sql`${memberships.endsAt} + ${period}` })
          .where(eq(memberships.id, row.id));
        return true;
      }
      await tx.update(memberships).set({ status: MEMBERSHIP_STATUS.EXPIRED }).where(eq(memberships.id, row.id));
      // Nothing is inserted if the member already has another live membership.
      const [created] = await tx
        .insert(memberships)
        .values({ memberId: row.memberId, plan: row.plan, startsAt: sql`now()`, endsAt: sql`now() + ${period}` })
        .onConflictDoNothing()
        .returning({ id: memberships.id });
      if (!created) throw new AppError("MEMBERSHIP_STATE_CONFLICT");
      return true;
    }),
});
