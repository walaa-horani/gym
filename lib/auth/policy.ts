import "server-only";
import { ROLE, type Role } from "@/db/enums";

/**
 * Single source of truth for who may do what. Every protected operation names one of these actions.
 * Row-level ownership is the other half: see db/dal/scopes.ts.
 */
const POLICY = {
  "memberships.list": [ROLE.ADMIN, ROLE.MEMBER],
  "memberships.read": [ROLE.ADMIN, ROLE.MEMBER],
  "classes.list": [ROLE.ADMIN, ROLE.TRAINER, ROLE.MEMBER],
  "classes.listBookings": [ROLE.ADMIN, ROLE.TRAINER],
  "bookings.list": [ROLE.ADMIN, ROLE.TRAINER, ROLE.MEMBER],
  "bookings.read": [ROLE.ADMIN, ROLE.TRAINER, ROLE.MEMBER],
  "bookings.create": [ROLE.MEMBER],
  "bookings.cancel": [ROLE.ADMIN, ROLE.MEMBER],
  "bookings.cancelAfterCutoff": [ROLE.ADMIN],
  "profile.read": [ROLE.ADMIN, ROLE.TRAINER, ROLE.MEMBER],
  "users.list": [ROLE.ADMIN],
  "users.setRole": [ROLE.ADMIN],
  "users.setStatus": [ROLE.ADMIN],
  "memberships.freeze": [ROLE.ADMIN],
  "memberships.unfreeze": [ROLE.ADMIN],
  "memberships.renew": [ROLE.ADMIN],
  "gates.list": [ROLE.ADMIN],
  "gates.create": [ROLE.ADMIN],
  "gates.revoke": [ROLE.ADMIN],
  "gate.health": [ROLE.ADMIN],
  // A QR is minted only for the caller: there is no member ID in the input.
  "gate.mintToken": [ROLE.MEMBER],
  "checkIns.list": [ROLE.ADMIN, ROLE.MEMBER],
} as const satisfies Record<string, readonly Role[]>;

export type Action = keyof typeof POLICY;
export type SessionUser = { id: string; name: string; role: Role };

export function can(user: SessionUser, action: Action): boolean {
  const allowed: readonly Role[] = POLICY[action];
  return allowed.includes(user.role);
}
