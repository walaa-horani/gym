import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import { USER_STATUS } from "@/db/enums";
import { sessions, users } from "@/db/schema";
import { isProduction } from "@/lib/env";
import { AppError } from "@/lib/errors";
import type { SessionUser } from "./policy";

export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

// The __Host- prefix makes browsers insist on Secure, Path=/ and no Domain.
export const sessionCookieName = (production: boolean) => (production ? "__Host-gym_session" : "gym_session");

export const sessionCookieOptions = (production: boolean) =>
  ({
    httpOnly: true,
    secure: production,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
    expires: new Date(Date.now() + SESSION_TTL_SECONDS * 1000),
  }) as const;

const COOKIE = sessionCookieName(isProduction);
// Only the hash is stored, so a database leak does not hand out sessions.
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const deleteSession = (token: string) => db.delete(sessions).where(eq(sessions.tokenHash, hashOf(token)));

/** Starts a session under a new random token and drops the one the browser had (no fixation). */
export async function startSession(user: { id: string; sessionVersion: number }): Promise<void> {
  const jar = await cookies();
  const previous = jar.get(COOKIE)?.value;
  if (previous) await deleteSession(previous);

  const token = randomBytes(32).toString("base64url");
  await db.insert(sessions).values({
    tokenHash: hashOf(token),
    userId: user.id,
    version: user.sessionVersion,
    // The database clock decides expiry, here and in getSession.
    expiresAt: sql`now() + make_interval(secs => ${SESSION_TTL_SECONDS})`,
  });
  jar.set(COOKIE, token, sessionCookieOptions(isProduction));
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await deleteSession(token);
  jar.set(COOKIE, "", { ...sessionCookieOptions(isProduction), maxAge: 0, expires: new Date(0) });
}

/**
 * Sessions live in PostgreSQL, so signed-in users stay signed in while Redis is down. The query joins
 * the user, so a role change or a disabled account takes effect immediately.
 */
export async function getSession(): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;

  const [user] = await db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, hashOf(token)),
        gt(sessions.expiresAt, sql`now()`),
        eq(users.status, USER_STATUS.ACTIVE),
        eq(users.sessionVersion, sessions.version),
      ),
    );
  return user ?? null;
}

/** Run by `pnpm db:cleanup`. */
export async function deleteExpiredSessions(): Promise<number> {
  const { rowCount } = await db.delete(sessions).where(lte(sessions.expiresAt, sql`now()`));
  return rowCount ?? 0;
}

export async function requireSession(): Promise<SessionUser> {
  const user = await getSession();
  if (!user) throw new AppError("UNAUTHENTICATED");
  return user;
}
