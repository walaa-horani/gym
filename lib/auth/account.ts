import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { USER_STATUS } from "@/db/enums";
import { users } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { redis, redisKeys } from "@/lib/redis";
import { hashPassword, verifyPassword } from "./password";
import { enforceRateLimits } from "./rate-limit";
import { assertSameOrigin, clientIp } from "./request";
import { endSession, startSession } from "./session";

// Public operations: no session exists yet, so each one checks origin, input and rate limits itself.

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
// The upper bound keeps a huge password from tying up the hasher.
const loginInput = z.object({ email, password: z.string().min(1).max(128) });
// Only these fields exist. A submitted `role` or `status` is dropped here.
const registerInput = z.object({
  name: z.string().trim().min(1).max(100),
  email,
  password: z.string().min(12).max(128),
});

export const LOGIN_LIMITS = { perIpAndEmail: 5, perIp: 30, perEmail: 50 };
const REGISTER_LIMIT_PER_IP = 10;

export async function login(rawInput: unknown): Promise<void> {
  await assertSameOrigin();
  const input = loginInput.safeParse(rawInput);
  if (!input.success) throw new AppError("INVALID_CREDENTIALS");

  const ip = await clientIp();
  const pairKey = redisKeys.loginByIpAndEmail(ip, input.data.email);
  await enforceRateLimits([
    { key: pairKey, max: LOGIN_LIMITS.perIpAndEmail },
    { key: redisKeys.loginByIp(ip), max: LOGIN_LIMITS.perIp },
    { key: redisKeys.loginByEmail(input.data.email), max: LOGIN_LIMITS.perEmail },
  ]);

  const [user] = await db
    .select({
      id: users.id,
      passwordHash: users.passwordHash,
      status: users.status,
      sessionVersion: users.sessionVersion,
    })
    .from(users)
    .where(eq(sql`lower(${users.email})`, input.data.email));

  // Unknown email, wrong password and disabled account take the same time and give the same error.
  const matches = await verifyPassword(user?.passwordHash, input.data.password);
  if (!user || !matches || user.status !== USER_STATUS.ACTIVE) throw new AppError("INVALID_CREDENTIALS");

  await redis.del(pairKey);
  await startSession(user);
}

/** Always creates a MEMBER (the column default). Resolves the same way when the email is taken. */
export async function register(rawInput: unknown): Promise<void> {
  await assertSameOrigin();
  const input = registerInput.safeParse(rawInput);
  if (!input.success) throw new AppError("INVALID_INPUT");
  await enforceRateLimits([{ key: redisKeys.registerByIp(await clientIp()), max: REGISTER_LIMIT_PER_IP }]);

  const { name, email, password } = input.data;
  const passwordHash = await hashPassword(password);
  await db.insert(users).values({ name, email, passwordHash }).onConflictDoNothing();
}

export async function logout(): Promise<void> {
  await assertSameOrigin();
  await endSession();
}
