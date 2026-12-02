import "server-only";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  // Public origin of the app, e.g. https://gym.example.com. Mutations must come from it.
  APP_URL: z.url({ protocol: /^https?$/ }).transform((url) => new URL(url).origin),
  // Proxies in front of the app that append to X-Forwarded-For. The client IP is read this many
  // entries from the right. With no proxy at all the header can be spoofed.
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(1).default(1),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Names only: values may be secrets.
  const names = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
  throw new Error(`Invalid or missing environment variables: ${names}`);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production";
