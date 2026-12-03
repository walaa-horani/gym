import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import { mintToken, TOKEN_SKEW_SECONDS, TOKEN_TTL_SECONDS, verifyToken, type Keyring } from "@/lib/gate/token";

const OLD = "old-secret-0123456789-0123456789-ab";
const NEW = "new-secret-0123456789-0123456789-ab";
const keys: Keyring = { current: NEW };
const NOW = Date.parse("2030-01-01T10:00:00Z");
const mint = (memberId: string, secret = NEW) => mintToken(memberId, NOW, { current: secret }).token;
const status = (token: string, now = NOW, ring = keys) => verifyToken(token, now, ring).status;

describe("gate token", () => {
  test("carries the member for the server only", () => {
    const id = randomUUID();
    const token = mint(id);
    expect(verifyToken(token, NOW, keys)).toMatchObject({ status: "OK", memberId: id });
    const decoded = token.split(".").map((part) => Buffer.from(part, "base64url").toString("hex"));
    expect(token).not.toContain(id);
    expect(decoded.join("")).not.toContain(id.replaceAll("-", ""));
    expect(mint(id)).not.toBe(token);
  });

  test("any changed part is rejected", () => {
    const parts = mint(randomUUID()).split(".");
    for (let index = 1; index < parts.length; index++) {
      const changed = [...parts];
      changed[index] = (changed[index][0] === "1" ? "2" : "1") + changed[index].slice(1);
      expect(status(changed.join(".")), `part ${index}`).toBe("INVALID");
    }
  });

  test("the encrypted member of one token cannot be moved into another", () => {
    const [a, b] = [mint(randomUUID()).split("."), mint(randomUUID()).split(".")];
    expect(status([a[0], a[1], a[2], b[3], a[4]].join("."))).toBe("INVALID");
  });

  test.each(["", "g1", "g1.1.2.3.4", "x".repeat(500), randomUUID(), "g2." + "a".repeat(80)])(
    "malformed %#",
    (token) => expect(status(token)).toBe("INVALID"),
  );

  test("a second spelling of the same signature is rejected", () => {
    const token = mint(randomUUID());
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    // The last of 43 characters has two unused bits.
    const twin = token.slice(0, -1) + alphabet[alphabet.indexOf(token.at(-1)!) + 1];
    expect(Buffer.from(twin.split(".")[4], "base64url")).toEqual(Buffer.from(token.split(".")[4], "base64url"));
    expect(status(twin)).toBe("INVALID");
  });

  test("expires, and a token from the future is invalid", () => {
    const token = mint(randomUUID());
    expect(status(token, NOW + (TOKEN_TTL_SECONDS - 1) * 1000)).toBe("OK");
    expect(status(token, NOW + TOKEN_TTL_SECONDS * 1000)).toBe("EXPIRED");
    expect(status(token, NOW - (TOKEN_SKEW_SECONDS + 1) * 1000)).toBe("INVALID");
  });

  test("a wrong secret is rejected, the previous one only until its end date", () => {
    const id = randomUUID();
    const token = mint(id, OLD);
    expect(status(token)).toBe("INVALID");
    const rotating: Keyring = { current: NEW, previous: { secret: OLD, until: new Date(NOW + 10_000) } };
    expect(verifyToken(token, NOW, rotating)).toMatchObject({ status: "OK", memberId: id });
    expect(status(token, NOW + 10_000, rotating)).toBe("INVALID");
  });
});
