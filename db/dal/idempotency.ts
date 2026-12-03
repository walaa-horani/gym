import "server-only";
import { createHash } from "node:crypto";
import { and, eq, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import type { BookingOutcome } from "@/db/enums";
import { idempotencyKeys } from "@/db/schema";
import { AppError } from "@/lib/errors";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type BookingResult =
  | { outcome: "CONFIRMED"; bookingId: string }
  | { outcome: Exclude<BookingOutcome, "CONFIRMED">; bookingId: null };

// The database clock decides expiry everywhere, so app servers with skewed clocks cannot disagree.
const expired = lte(idempotencyKeys.expiresAt, sql`now()`);
const newExpiry = sql`now() + interval '24 hours'`;

/**
 * Runs `work` at most once per (user, key) and returns the stored result to every later request.
 * Must be the first statement of the transaction that does the work, so key and work commit together.
 *
 * The insert is the check: a concurrent request with the same key waits here until the first one ends.
 * If that one committed, its result is replayed. If it rolled back, this request runs instead.
 * An expired row is taken over in the same statement. `work` must return business failures, not throw
 * them: a throw rolls back the key as well, which is right only for unexpected errors.
 */
export async function oncePerKey(
  tx: Transaction,
  request: { userId: string; key: string; action: string; target: string },
  work: () => Promise<BookingResult>,
): Promise<BookingResult> {
  const { userId, key } = request;
  const fingerprint = createHash("sha256").update(`${request.action}:${request.target}`).digest("hex");
  const thisKey = and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key));

  const [claimed] = await tx
    .insert(idempotencyKeys)
    .values({ userId, key, fingerprint, expiresAt: newExpiry })
    .onConflictDoUpdate({
      target: [idempotencyKeys.userId, idempotencyKeys.key],
      set: { fingerprint, outcome: null, bookingId: null, createdAt: sql`now()`, expiresAt: newExpiry },
      setWhere: expired,
    })
    .returning({ key: idempotencyKeys.key });

  if (!claimed) {
    // The conflict clause locked the row even though it changed nothing, so cleanup cannot remove it here.
    const [stored] = await tx
      .select({
        fingerprint: idempotencyKeys.fingerprint,
        outcome: idempotencyKeys.outcome,
        bookingId: idempotencyKeys.bookingId,
      })
      .from(idempotencyKeys)
      .where(thisKey);
    if (stored.fingerprint !== fingerprint) throw new AppError("IDEMPOTENCY_KEY_REUSED");
    return stored as BookingResult; // The CHECK constraint ties booking_id to the outcome.
  }

  const result = await work();
  await tx.update(idempotencyKeys).set({ outcome: result.outcome, bookingId: result.bookingId }).where(thisKey);
  return result;
}

/**
 * Deletes expired keys only; run by `pnpm db:cleanup`. If a request is taking over an expired key at
 * the same moment, PostgreSQL waits for it and checks the condition again, so the live key survives.
 */
export async function deleteExpiredIdempotencyKeys(): Promise<number> {
  const { rowCount } = await db.delete(idempotencyKeys).where(expired);
  return rowCount ?? 0;
}
