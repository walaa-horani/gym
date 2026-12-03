import "server-only";
import { createHash } from "node:crypto";
import { Redis } from "ioredis";
import { env } from "./env";

const globalStore = globalThis as unknown as { gymRedis?: Redis };
// Fail fast when Redis is down: login, register and booking rate limits then fail closed.
// The gate does not use this client, see lib/redis-guard.ts.
export const redis = (globalStore.gymRedis ??= new Redis(env.REDIS_URL, {
  lazyConnect: true,
  maxRetriesPerRequest: 2,
}));
// Failed commands reject on their own. Without a listener ioredis prints connection errors itself.
if (redis.listenerCount("error") === 0) redis.on("error", () => {});

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

// Every key is built here. Emails are hashed, so keys never contain one.
export const redisKeys = {
  loginByIpAndEmail: (ip: string, email: string) => `gym:ratelimit:login-ip-email:${ip}:${sha256(email)}`,
  loginByIp: (ip: string) => `gym:ratelimit:login-ip:${ip}`,
  loginByEmail: (email: string) => `gym:ratelimit:login-email:${sha256(email)}`,
  bookingByUser: (userId: string) => `gym:ratelimit:booking-user:${userId}`,
  registerByIp: (ip: string) => `gym:ratelimit:register-ip:${ip}`,
  gateEpoch: () => "gym:gate:epoch",
  gateMemberVersion: (memberId: string) => `gym:gate:version:${memberId}`,
  gateMembership: (memberId: string) => `gym:gate:membership:${memberId}`,
  gateNonce: (nonce: string) => `gym:gate:nonce:${nonce}`,
  gateScanByMember: (memberId: string) => `gym:ratelimit:gate-scan-member:${memberId}`,
  gateScanByGate: (gateId: string) => `gym:ratelimit:gate-scan-gate:${gateId}`,
  gateScanBySource: (ip: string) => `gym:ratelimit:gate-scan-source:${ip}`,
  gateInvalidByGate: (gateId: string) => `gym:ratelimit:gate-invalid:${gateId}`,
  gateUnauthenticated: (source: string) => `gym:ratelimit:gate-unauthenticated:${source}`,
  gateMintByMember: (memberId: string) => `gym:ratelimit:gate-mint:${memberId}`,
};
