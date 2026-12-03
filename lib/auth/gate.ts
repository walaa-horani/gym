import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { gateDevices } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { GATE_LIMITS, hitGateLimit } from "@/lib/gate/rate-limit";
import { redisKeys } from "@/lib/redis";
import { gateSourceIp } from "./request";
import { getSession } from "./session";

export type Gate = { id: string };

const BEARER = /^Bearer (gk_[A-Za-z0-9_-]{43})$/;

/** The key is 256 random bits, so a fast hash is enough: there is nothing to guess. */
export const hashGateKey = (key: string) => createHash("sha256").update(key).digest("hex");
export const newGateKey = () => `gk_${randomBytes(32).toString("base64url")}`;

/**
 * The only way a scan is authorized: a gate device key in the Authorization header. No user session
 * qualifies, so no privileged login has to stay open on a machine at the door. A browser never sends
 * this header on its own, so there is nothing for cross-site requests to abuse.
 * A signed-in user gets 403, everyone else 401.
 */
export async function requireGate(): Promise<Gate> {
  const authorization = (await headers()).get("authorization");
  const key = authorization ? BEARER.exec(authorization)?.[1] : undefined;
  if (key) {
    const [gate] = await db
      .select({ id: gateDevices.id })
      .from(gateDevices)
      .where(and(eq(gateDevices.keyHash, hashGateKey(key)), isNull(gateDevices.revokedAt)));
    if (gate) return gate;
  } else if (!authorization && (await getSession())) {
    throw new AppError("FORBIDDEN");
  }
  // Counts failures only, so a flood of bad keys never slows down a gate with a good one.
  const source = (await gateSourceIp()) ?? "unknown";
  const retryAfter = await hitGateLimit(redisKeys.gateUnauthenticated(source), GATE_LIMITS.unauthenticatedPerSource);
  if (retryAfter) throw new AppError("RATE_LIMITED", retryAfter);
  throw new AppError("UNAUTHENTICATED");
}
