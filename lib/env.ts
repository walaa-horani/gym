import "server-only";
import { z } from "zod";

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  // Public origin of the app, e.g. https://gym.example.com. Mutations must come from it.
  APP_URL: z.url({ protocol: /^https?$/ }).transform((url) => new URL(url).origin),
  // Proxies in front of the app that append to X-Forwarded-For. The client IP is read this many
  // entries from the right. With no proxy at all the header can be spoofed.
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(1).default(1),
  // Signs and encrypts gate QR tokens. At least 32 random characters.
  GATE_TOKEN_SECRET: z.string().min(32),
  // During rotation: the old secret, accepted only until GATE_TOKEN_SECRET_PREVIOUS_UNTIL.
  GATE_TOKEN_SECRET_PREVIOUS: z.preprocess((v) => v || undefined, z.string().min(32).optional()),
  GATE_TOKEN_SECRET_PREVIOUS_UNTIL: z.preprocess((v) => v || undefined, z.coerce.date().optional()),
  // After an admission the same member is refused for this long (anti-passback). 0 turns it off.
  GATE_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(86_400).default(300),
  // Like TRUSTED_PROXY_HOPS, but for gate limits. 0 (default) ignores X-Forwarded-For completely.
  GATE_TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  // IANA name, e.g. Europe/Berlin. Class days and times are shown in it.
  GYM_TIME_ZONE: z.string().refine(isTimeZone).default("UTC"),
});

const parsed = schema
  .refine((e) => !e.GATE_TOKEN_SECRET_PREVIOUS === !e.GATE_TOKEN_SECRET_PREVIOUS_UNTIL, {
    path: ["GATE_TOKEN_SECRET_PREVIOUS_UNTIL"],
  })
  .safeParse(process.env);
if (!parsed.success) {
  // Names only: values may be secrets.
  const names = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
  throw new Error(`Invalid or missing environment variables: ${names}`);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production";
