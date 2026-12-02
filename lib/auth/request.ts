import "server-only";
import { isIP } from "node:net";
import { headers } from "next/headers";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";

/**
 * CSRF check for every mutation. Stricter than Next's built-in one, which skips requests without an
 * Origin header and trusts the Host header: here Origin must be present and equal APP_URL.
 */
export async function assertSameOrigin(): Promise<void> {
  if ((await headers()).get("origin") !== env.APP_URL) throw new AppError("BAD_ORIGIN");
}

/** The address added by the outermost trusted proxy. Entries further left are client-controlled. */
export async function clientIp(): Promise<string> {
  const forwarded = (await headers()).get("x-forwarded-for")?.split(",") ?? [];
  const ip = forwarded.at(-env.TRUSTED_PROXY_HOPS)?.trim() ?? "";
  return isIP(ip) ? ip : "unknown";
}
