import "server-only";
import { and, desc, eq, gt, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { MEMBERSHIP_STATUS } from "@/db/enums";
import { memberships } from "@/db/schema";
import { operation } from "@/lib/auth/operation";
import { AppError } from "@/lib/errors";
import { membershipScope } from "./scopes";

const membershipDto = {
  id: memberships.id,
  plan: memberships.plan,
  status: memberships.status,
  startsAt: memberships.startsAt,
  endsAt: memberships.endsAt,
};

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
    db
      .select(membershipDto)
      .from(memberships)
      .where(membershipScope(user))
      .orderBy(desc(memberships.startsAt))
      .limit(100),
});

export const getMembership = operation({
  action: "memberships.read",
  mutates: false,
  input: z.object({ id: z.uuid() }),
  run: async (user, { id }) => {
    const [row] = await db
      .select(membershipDto)
      .from(memberships)
      .where(and(eq(memberships.id, id), membershipScope(user)));
    if (!row) throw new AppError("NOT_FOUND");
    return row;
  },
});
