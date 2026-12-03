import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, gt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { CHECK_IN_OUTCOME, ROLE, USER_STATUS, type CheckInOutcome } from "@/db/enums";
import { checkIns, gateScanKeys, users } from "@/db/schema";
import { requireGate } from "@/lib/auth/gate";
import { operation } from "@/lib/auth/operation";
import { gateSourceIp } from "@/lib/auth/request";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { fillCachedMembership, readCachedMembership, type MembershipState } from "@/lib/gate/membership-cache";
import { GATE_LIMITS, hitGateLimit } from "@/lib/gate/rate-limit";
import {
  mintToken,
  TOKEN_ROTATE_SECONDS,
  TOKEN_SKEW_SECONDS,
  TOKEN_TTL_SECONDS,
  verifyToken,
  type VerifiedToken,
} from "@/lib/gate/token";
import { redisKeys } from "@/lib/redis";
import { guarded } from "@/lib/redis-guard";
import type { Transaction } from "./idempotency";
import { lockMembershipState } from "./memberships";
import { checkInScope } from "./scopes";

/** No unbounded waits on the ten-connection pool. */
const SCAN_LOCK_TIMEOUT = "1500ms";
const SCAN_STATEMENT_TIMEOUT = "3000ms";

const REASON: Record<CheckInOutcome, string> = {
  ALLOWED: "Welcome.",
  DENIED_QR_INVALID: "This code is not valid.",
  DENIED_QR_EXPIRED: "This code has expired. Show the current one.",
  DENIED_REPLAY: "This code was already used.",
  DENIED_NO_MEMBERSHIP: "No active membership.",
  DENIED_FROZEN: "The membership is frozen.",
  DENIED_EXPIRED: "The membership has expired.",
  DENIED_ALREADY_CHECKED_IN: "Already checked in a moment ago.",
  RATE_LIMITED: "Too many scans. Wait and try again.",
};

const DENIAL: Record<Exclude<MembershipState, "VALID">, CheckInOutcome> = {
  FROZEN: CHECK_IN_OUTCOME.DENIED_FROZEN,
  EXPIRED: CHECK_IN_OUTCOME.DENIED_EXPIRED,
  NONE: CHECK_IN_OUTCOME.DENIED_NO_MEMBERSHIP,
};

/** Everything gate staff may see. */
export type ScanResult = {
  outcome: CheckInOutcome;
  reason: string;
  firstName: string | null;
  retryAfter?: number;
};

const toResult = (outcome: CheckInOutcome, name: string | null, retryAfter?: number): ScanResult => ({
  outcome,
  reason: REASON[outcome],
  firstName: name?.trim().split(/\s+/)[0] ?? null,
  retryAfter,
});

type Member = { id: string; name: string; active: boolean };

async function findMember(token: VerifiedToken): Promise<Member | null> {
  if (token.status === "INVALID") return null;
  const [row] = await db
    .select({ id: users.id, name: users.name, status: users.status })
    .from(users)
    .where(and(eq(users.id, token.memberId), eq(users.role, ROLE.MEMBER)));
  return row ? { id: row.id, name: row.name, active: row.status === USER_STATUS.ACTIVE } : null;
}

/** Seconds to wait, or null. Invalid codes have their own bucket, so a flood of them blocks no member. */
async function scanLimit(gateId: string, member: Member | null): Promise<number | null> {
  if (!member) return hitGateLimit(redisKeys.gateInvalidByGate(gateId), GATE_LIMITS.invalidPerGate);
  // One at a time: a member over their own limit does not use up the gate's.
  const own = await hitGateLimit(redisKeys.gateScanByMember(member.id), GATE_LIMITS.scanPerMember);
  if (own) return own;
  const gate = await hitGateLimit(redisKeys.gateScanByGate(gateId), GATE_LIMITS.scanPerGate);
  if (gate) return gate;
  const ip = await gateSourceIp();
  return ip ? hitGateLimit(redisKeys.gateScanBySource(ip), GATE_LIMITS.scanPerSource) : null;
}

async function recentlyAdmitted(tx: Transaction, memberId: string): Promise<boolean> {
  if (env.GATE_COOLDOWN_SECONDS === 0) return false;
  const [row] = await tx
    .select({ id: checkIns.id })
    .from(checkIns)
    .where(
      and(
        eq(checkIns.memberId, memberId),
        eq(checkIns.outcome, CHECK_IN_OUTCOME.ALLOWED),
        gt(checkIns.createdAt, sql`now() - make_interval(secs => ${env.GATE_COOLDOWN_SECONDS})`),
      ),
    )
    .limit(1);
  return row !== undefined;
}

type Attempt = { gateId: string; memberId: string | null; outcome: CheckInOutcome; nonce: string | null };

/**
 * Writes the attempt. The unique nonce is what makes a QR single-use: if another scan already stored
 * it, this one is a replay, whatever it was about to decide. A concurrent insert of the same nonce
 * waits here until the first one commits or rolls back.
 */
async function record(tx: Transaction, attempt: Attempt) {
  const columns = { id: checkIns.id, outcome: checkIns.outcome };
  const [row] = await tx.insert(checkIns).values(attempt).onConflictDoNothing().returning(columns);
  if (row) return { ...row, consumed: attempt.nonce !== null };
  const [replay] = await tx
    .insert(checkIns)
    .values({ ...attempt, outcome: CHECK_IN_OUTCOME.DENIED_REPLAY, nonce: null })
    .returning(columns);
  return { ...replay, consumed: false };
}

const scanInput = z.object({
  // Any string is a scan: what is wrong with it is answered as DENIED_QR_INVALID.
  token: z.string().min(1).max(512),
  idempotencyKey: z.uuid().toLowerCase(),
});

async function decide(gateId: string, token: string, idempotencyKey: string): Promise<ScanResult> {
  const verified = verifyToken(token);
  const member = await findMember(verified);

  const retryAfter = await scanLimit(gateId, member);
  if (retryAfter) {
    // Not stored under the key: the same request is decided properly once the window has passed.
    await db.insert(checkIns).values({ gateId, memberId: member?.id, outcome: CHECK_IN_OUTCOME.RATE_LIMITED });
    return toResult(CHECK_IN_OUTCOME.RATE_LIMITED, null, retryAfter);
  }

  const current = member && verified.status === "OK" ? { member, nonce: verified.nonce } : null;
  // Both only save work. Without Redis the same answers come from PostgreSQL.
  const seen = current ? await guarded((redis) => redis.exists(redisKeys.gateNonce(current.nonce))) : null;
  const replayed = seen?.ok === true && seen.value === 1;
  const cached = current && !replayed ? await readCachedMembership(current.member.id) : null;

  const fingerprint = createHash("sha256").update(token).digest("hex");
  const thisKey = and(eq(gateScanKeys.gateId, gateId), eq(gateScanKeys.key, idempotencyKey));

  const result = await db.transaction(
    async (tx) => {
      // set_config takes parameters, unlike SET. `true` limits both to this transaction.
      await tx.execute(
        sql`select set_config('lock_timeout', ${SCAN_LOCK_TIMEOUT}, true), set_config('statement_timeout', ${SCAN_STATEMENT_TIMEOUT}, true)`,
      );

      // The same pattern as oncePerKey: the insert is the check, and it comes before any decision.
      const newExpiry = sql`now() + interval '24 hours'`;
      const [claimed] = await tx
        .insert(gateScanKeys)
        .values({ gateId, key: idempotencyKey, fingerprint, expiresAt: newExpiry })
        .onConflictDoUpdate({
          target: [gateScanKeys.gateId, gateScanKeys.key],
          set: { fingerprint, checkInId: null, createdAt: sql`now()`, expiresAt: newExpiry },
          setWhere: lte(gateScanKeys.expiresAt, sql`now()`),
        })
        .returning({ key: gateScanKeys.key });

      if (!claimed) {
        const [stored] = await tx
          .select({ fingerprint: gateScanKeys.fingerprint, outcome: checkIns.outcome, name: users.name })
          .from(gateScanKeys)
          .innerJoin(checkIns, eq(checkIns.id, gateScanKeys.checkInId))
          .leftJoin(users, eq(users.id, checkIns.memberId))
          .where(thisKey);
        if (stored.fingerprint !== fingerprint) throw new AppError("IDEMPOTENCY_KEY_REUSED");
        return { outcome: stored.outcome, name: stored.name, consumed: false, fill: null };
      }

      let outcome: CheckInOutcome;
      let nonce: string | null = null;
      let fill: { state: MembershipState; until: Date | null } | null = null;

      if (!member) outcome = CHECK_IN_OUTCOME.DENIED_QR_INVALID;
      else if (!current) outcome = CHECK_IN_OUTCOME.DENIED_QR_EXPIRED;
      else if (replayed) outcome = CHECK_IN_OUTCOME.DENIED_REPLAY;
      else {
        nonce = current.nonce;
        let state = cached?.state;
        // A cached refusal is used as it is. A cached "valid" never admits anyone: an admission is
        // always checked in PostgreSQL, under lock, in the transaction that records it.
        if (!state || state === "VALID") {
          fill = await lockMembershipState(tx, current.member.id);
          if (!current.member.active) fill = { state: "NONE", until: null };
          state = fill.state;
        }
        if (state !== "VALID") outcome = DENIAL[state];
        else if (await recentlyAdmitted(tx, current.member.id)) outcome = CHECK_IN_OUTCOME.DENIED_ALREADY_CHECKED_IN;
        else outcome = CHECK_IN_OUTCOME.ALLOWED;
      }

      const stored = await record(tx, { gateId, memberId: member?.id ?? null, outcome, nonce });
      await tx.update(gateScanKeys).set({ checkInId: stored.id }).where(thisKey);
      return { outcome: stored.outcome, name: member?.name ?? null, consumed: stored.consumed, fill };
    },
    { isolationLevel: "read committed" },
  );

  // Only after the commit, so a rolled back scan neither burns the code nor leaves a cache entry.
  if (result.consumed && current) {
    const ttl = TOKEN_TTL_SECONDS + TOKEN_SKEW_SECONDS;
    await guarded((redis) => redis.set(redisKeys.gateNonce(current.nonce), "1", "EX", ttl, "NX"));
  }
  if (result.fill && cached && current) {
    await fillCachedMembership(current.member.id, cached.stamp, result.fill.state, result.fill.until);
  }
  return toResult(result.outcome, result.name);
}

// Lock timeout, statement timeout, deadlock.
const BUSY_CODES = new Set(["55P03", "57014", "40P01"]);

function isBusy(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { code } = (error.cause ?? error) as { code?: string };
  return BUSY_CODES.has(code ?? "") || /timeout exceeded when trying to connect/.test(error.message);
}

/**
 * One scan at a gate. Authorized by requireGate() instead of operation(), because the caller is a
 * device, not a user. Every business answer is a ScanResult; only broken requests throw.
 * Lock order: scan key, then membership.
 */
export async function scanAtGate(readInput: () => Promise<unknown>): Promise<ScanResult> {
  try {
    const gate = await requireGate();
    const input = scanInput.safeParse(await readInput());
    if (!input.success) throw new AppError("INVALID_INPUT");
    return await decide(gate.id, input.data.token, input.data.idempotencyKey);
  } catch (error) {
    if (isBusy(error)) throw new AppError("GATE_BUSY", 1);
    throw error;
  }
}

/** A QR for the signed-in member. There is no input, so nobody can mint one for someone else. */
export const mintGateToken = operation({
  action: "gate.mintToken",
  mutates: false,
  input: z.object({}),
  run: async (user) => {
    const retryAfter = await hitGateLimit(redisKeys.gateMintByMember(user.id), GATE_LIMITS.mintPerMember);
    if (retryAfter) throw new AppError("RATE_LIMITED", retryAfter);
    // Durations as well: a member's phone clock may be wrong.
    return { ...mintToken(user.id), refreshInSeconds: TOKEN_ROTATE_SECONDS, expiresInSeconds: TOKEN_TTL_SECONDS };
  },
});

export const listCheckIns = operation({
  action: "checkIns.list",
  mutates: false,
  input: z.object({}),
  run: (user) =>
    db
      .select({ id: checkIns.id, outcome: checkIns.outcome, createdAt: checkIns.createdAt })
      .from(checkIns)
      .where(checkInScope(user))
      .orderBy(desc(checkIns.createdAt))
      .limit(20),
});

/** Run by `pnpm db:cleanup`. The check-ins themselves are never deleted. */
export async function deleteExpiredGateScanKeys(): Promise<number> {
  const { rowCount } = await db.delete(gateScanKeys).where(lte(gateScanKeys.expiresAt, sql`now()`));
  return rowCount ?? 0;
}
