import "server-only";
import { createHash } from "node:crypto";
import { Redis } from "ioredis";
import { env } from "./env";

const globalStore = globalThis as unknown as { gymRedis?: Redis };
// Fail fast when Redis is down: sessions and rate limits then fail closed.
export const redis = (globalStore.gymRedis ??= new Redis(env.REDIS_URL, {
  lazyConnect: true,
  maxRetriesPerRequest: 2,
}));

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

// Every key is built here. Tokens and emails are hashed, so keys never contain either.
export const redisKeys = {
  session: (token: string) => `gym:session:token:${sha256(token)}`,
  loginByIpAndEmail: (ip: string, email: string) => `gym:ratelimit:login-ip-email:${ip}:${sha256(email)}`,
  loginByIp: (ip: string) => `gym:ratelimit:login-ip:${ip}`,
  loginByEmail: (email: string) => `gym:ratelimit:login-email:${sha256(email)}`,
  bookingByUser: (userId: string) => `gym:ratelimit:booking-user:${userId}`,
  registerByIp: (ip: string) => `gym:ratelimit:register-ip:${ip}`,
};
