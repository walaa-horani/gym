import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import * as actions from "@/app/actions";
import * as bookingOps from "@/db/dal/bookings";
import * as checkInOps from "@/db/dal/check-ins";
import * as classOps from "@/db/dal/classes";
import * as gateOps from "@/db/dal/gates";
import * as membershipOps from "@/db/dal/memberships";
import * as userOps from "@/db/dal/users";
import { ROLE, type Role } from "@/db/enums";
import { Client } from "./support/client";
import { createClass, createGateDevice, createMembership, createUser, insertBooking, outcome, signedIn } from "./support/fixtures";

type Operation = ((input: unknown) => Promise<unknown>) & { action: string; mutates: boolean };

const operations = [bookingOps, checkInOps, classOps, gateOps, membershipOps, userOps]
  .flatMap((module) => Object.values(module) as unknown[])
  .filter((value): value is Operation => typeof value === "function" && "action" in value);

// Written out by hand on purpose: it must not be derived from the policy it checks.
const ALLOWED: Record<string, Role[]> = {
  "memberships.list": ["ADMIN", "MEMBER"],
  "memberships.read": ["ADMIN", "MEMBER"],
  "classes.list": ["ADMIN", "TRAINER", "MEMBER"],
  "classes.listBookings": ["ADMIN", "TRAINER"],
  "bookings.list": ["ADMIN", "TRAINER", "MEMBER"],
  "bookings.read": ["ADMIN", "TRAINER", "MEMBER"],
  "bookings.create": ["MEMBER"],
  "bookings.cancel": ["ADMIN", "MEMBER"],
  "profile.read": ["ADMIN", "TRAINER", "MEMBER"],
  "users.list": ["ADMIN"],
  "users.setRole": ["ADMIN"],
  "users.setStatus": ["ADMIN"],
  "memberships.freeze": ["ADMIN"],
  "memberships.unfreeze": ["ADMIN"],
  "memberships.renew": ["ADMIN"],
  "gates.list": ["ADMIN"],
  "gates.create": ["ADMIN"],
  "gates.revoke": ["ADMIN"],
  "gate.health": ["ADMIN"],
  "gate.mintToken": ["MEMBER"],
  "checkIns.list": ["ADMIN", "MEMBER"],
};

/** Valid input that the given user owns, so a denial can only come from the role check. */
async function ownInputs(userId: string): Promise<Record<string, unknown>> {
  const [other, trainer] = [await createUser(), await createUser(ROLE.TRAINER)];
  const taught = await createClass(userId);
  const open = await createClass(trainer.id);
  const membership = await createMembership(userId);
  const booking = await insertBooking(taught.id, userId);
  const { id: gateId } = await createGateDevice();
  // Separate members: one live membership each, in the state the operation needs.
  const running = await createMembership(other.id);
  const frozen = await createMembership((await createUser()).id, { status: "FROZEN" });
  const renewable = await createMembership((await createUser()).id);
  return {
    "memberships.read": { id: membership.id },
    "classes.listBookings": { id: taught.id },
    "bookings.read": { id: booking.id },
    "bookings.create": { classId: open.id, idempotencyKey: randomUUID() },
    "bookings.cancel": { bookingId: booking.id },
    "users.setRole": { userId: other.id, role: ROLE.TRAINER },
    "users.setStatus": { userId: other.id, status: "DISABLED" },
    "memberships.freeze": { membershipId: running.id },
    "memberships.unfreeze": { membershipId: frozen.id },
    "memberships.renew": { membershipId: renewable.id, expectedEndsAt: renewable.endsAt.toISOString() },
    "gates.create": { name: "Side door" },
    "gates.revoke": { gateId },
  };
}

test("every protected operation is in the matrix", () => {
  expect(operations.map((op) => op.action).sort()).toEqual(Object.keys(ALLOWED).sort());
});

describe.each(Object.values(ROLE))("%s", (role) => {
  let client: Client;
  let inputs: Record<string, unknown>;

  beforeEach(async () => {
    const user = await signedIn(role);
    client = user.client;
    inputs = await ownInputs(user.id);
  });

  test.each(operations.map((op) => [op.action, op] as const))("%s", async (action, op) => {
    const result = await outcome(client.run(() => op(inputs[action] ?? {})));
    expect(result).toBe(ALLOWED[action].includes(role) ? "OK" : "FORBIDDEN");
  });
});

describe("anonymous", () => {
  test.each(operations.map((op) => [op.action, op] as const))("%s is denied", async (_, op) => {
    expect(await outcome(new Client().run(() => op({})))).toBe("UNAUTHENTICATED");
  });

  test.each([
    ["cancelAction", actions.cancelAction],
    ["setRoleAction", actions.setRoleAction],
    ["setStatusAction", actions.setStatusAction],
    ["freezeAction", actions.freezeAction],
    ["unfreezeAction", actions.unfreezeAction],
    ["renewAction", actions.renewAction],
    ["revokeGateAction", actions.revokeGateAction],
    ["createGateAction", actions.createGateAction],
  ])("Server Action %s is denied", async (_, action) => {
    const state = await new Client().run(() => action(null, new FormData()));
    expect(state).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  });
});

describe("cross-site requests", () => {
  const mutations = operations.filter((op) => op.mutates).map((op) => [op.action, op] as const);

  test("the operations marked as mutating are exactly the writes", () => {
    const names = mutations.map(([action]) => action).sort();
    expect(names).toEqual([
      "bookings.cancel",
      "bookings.create",
      "gates.create",
      "gates.revoke",
      "memberships.freeze",
      "memberships.renew",
      "memberships.unfreeze",
      "users.setRole",
      "users.setStatus",
    ]);
  });

  test.each(mutations)("%s rejects a foreign or missing Origin", async (action, op) => {
    const { client } = await signedIn(ALLOWED[action][0]);
    client.headers.set("origin", "http://evil.test");
    expect(await outcome(client.run(() => op({})))).toBe("BAD_ORIGIN");
    client.headers.delete("origin");
    expect(await outcome(client.run(() => op({})))).toBe("BAD_ORIGIN");
  });
});
