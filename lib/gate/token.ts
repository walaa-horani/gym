import "server-only";
import { createCipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

/**
 * Gate QR token: `g1.<issuedAt>.<nonce>.<member>.<mac>`.
 * The member ID is encrypted (AES-256-CTR, the random nonce is the counter block), so the QR shows
 * nothing that identifies or can be guessed. HMAC-SHA256 then covers everything, including the
 * encrypted member ID. Both keys are derived from one secret.
 */
export const TOKEN_TTL_SECONDS = 45;
export const TOKEN_ROTATE_SECONDS = 30;
/** Tolerated clock difference between app instances. */
export const TOKEN_SKEW_SECONDS = 5;

const PREFIX = "g1";
const TOKEN = /^g1\.(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

export type Keyring = { current: string; previous?: { secret: string; until: Date } };

const envKeyring = (): Keyring => ({
  current: env.GATE_TOKEN_SECRET,
  previous: env.GATE_TOKEN_SECRET_PREVIOUS
    ? { secret: env.GATE_TOKEN_SECRET_PREVIOUS, until: env.GATE_TOKEN_SECRET_PREVIOUS_UNTIL! }
    : undefined,
});

const derive = (secret: string, purpose: string) => createHmac("sha256", secret).update(purpose).digest();
const sign = (secret: string, payload: string) =>
  createHmac("sha256", derive(secret, "gate-token-mac")).update(payload).digest();
// CTR is its own inverse.
const crypt = (secret: string, nonce: Buffer, data: Buffer) =>
  createCipheriv("aes-256-ctr", derive(secret, "gate-token-encryption"), nonce).update(data);

export function mintToken(memberId: string, now = Date.now(), keys = envKeyring()) {
  const issuedAt = Math.floor(now / 1000);
  const nonce = randomBytes(16);
  const member = crypt(keys.current, nonce, Buffer.from(memberId.replaceAll("-", ""), "hex"));
  const payload = `${PREFIX}.${issuedAt}.${nonce.toString("base64url")}.${member.toString("base64url")}`;
  return {
    token: `${payload}.${sign(keys.current, payload).toString("base64url")}`,
    expiresAt: new Date((issuedAt + TOKEN_TTL_SECONDS) * 1000),
  };
}

export type VerifiedToken =
  | { status: "INVALID" }
  | { status: "OK" | "EXPIRED"; memberId: string; nonce: string };

const INVALID: VerifiedToken = { status: "INVALID" };
// One spelling per value: the decoder would otherwise accept several strings for the same bytes.
const canonical = (part: string) => Buffer.from(part, "base64url").toString("base64url") === part;

export function verifyToken(token: string, now = Date.now(), keys = envKeyring()): VerifiedToken {
  const match = TOKEN.exec(token);
  if (!match) return INVALID;
  const [, issuedAt, nonce, member, mac] = match;
  if (![nonce, member, mac].every(canonical)) return INVALID;

  const payload = token.slice(0, token.lastIndexOf("."));
  const given = Buffer.from(mac, "base64url");
  const secrets = [keys.current];
  if (keys.previous && now < keys.previous.until.getTime()) secrets.push(keys.previous.secret);
  // Constant-time comparison. Both lengths are 32, as the pattern guarantees.
  const secret = secrets.find((candidate) => timingSafeEqual(sign(candidate, payload), given));
  if (!secret) return INVALID;

  const age = now / 1000 - Number(issuedAt);
  if (age < -TOKEN_SKEW_SECONDS) return INVALID;
  const hex = crypt(secret, Buffer.from(nonce, "base64url"), Buffer.from(member, "base64url")).toString("hex");
  const memberId = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  return { status: age >= TOKEN_TTL_SECONDS ? "EXPIRED" : "OK", memberId, nonce };
}
