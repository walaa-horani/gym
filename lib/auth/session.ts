import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { z } from "zod";
import { db } from "@/db";
import { USER_STATUS } from "@/db/enums";
import { users } from "@/db/schema";
import { isProduction } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { redis, redisKeys } from "@/lib/redis";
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
const storedSession = z.object({ userId: z.uuid(), version: z.number().int() });

/** Starts a session under a new random token and drops the one the browser had (no fixation). */
export async function startSession(user: { id: string; sessionVersion: number }): Promise<void> {
  const jar = await cookies();
  const previous = jar.get(COOKIE)?.value;
  if (previous) await redis.del(redisKeys.session(previous));

  const token = randomBytes(32).toString("base64url");
  const value = JSON.stringify({ userId: user.id, version: user.sessionVersion });
  await redis.set(redisKeys.session(token), value, "EX", SESSION_TTL_SECONDS);
  jar.set(COOKIE, token, sessionCookieOptions(isProduction));
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await redis.del(redisKeys.session(token));
  jar.set(COOKIE, "", { ...sessionCookieOptions(isProduction), maxAge: 0, expires: new Date(0) });
}

/**
 * Redis only says which user a token belongs to. Role, status and session version come from
 * PostgreSQL on every request, so a role change or a disabled account takes effect immediately.
 */
export async function getSession(): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;

  const raw = await redis.get(redisKeys.session(token));
  if (!raw) return null;
  const session = storedSession.parse(JSON.parse(raw));

  const [user] = await db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.id, session.userId),
        eq(users.status, USER_STATUS.ACTIVE),
        eq(users.sessionVersion, session.version),
      ),
    );
  if (!user) await redis.del(redisKeys.session(token));
  return user ?? null;
}

export async function requireSession(): Promise<SessionUser> {
  const user = await getSession();
  if (!user) throw new AppError("UNAUTHENTICATED");
  return user;
}
