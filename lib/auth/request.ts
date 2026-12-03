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
async function forwardedIp(hops: number): Promise<string | null> {
  const forwarded = (await headers()).get("x-forwarded-for")?.split(",") ?? [];
  const ip = forwarded.at(-hops)?.trim() ?? "";
  return isIP(ip) ? ip : null;
}

export async function clientIp(): Promise<string> {
  return (await forwardedIp(env.TRUSTED_PROXY_HOPS)) ?? "unknown";
}

/** For gate limits. Null unless a trusted proxy is configured: a bare header is client-controlled. */
export async function gateSourceIp(): Promise<string | null> {
  return env.GATE_TRUSTED_PROXY_HOPS ? forwardedIp(env.GATE_TRUSTED_PROXY_HOPS) : null;
}
