// The only place role and status values are spelled out. Import these, never the raw strings.
export const ROLE = { ADMIN: "ADMIN", TRAINER: "TRAINER", MEMBER: "MEMBER" } as const;
export type Role = keyof typeof ROLE;

export const USER_STATUS = { ACTIVE: "ACTIVE", DISABLED: "DISABLED" } as const;
export type UserStatus = keyof typeof USER_STATUS;

export const MEMBERSHIP_PLAN = { MONTHLY: "MONTHLY", QUARTERLY: "QUARTERLY", ANNUAL: "ANNUAL" } as const;

// FROZEN is paused by an admin: it still counts as the member's one live membership, but admits nobody.
export const MEMBERSHIP_STATUS = {
  ACTIVE: "ACTIVE",
  EXPIRED: "EXPIRED",
  CANCELLED: "CANCELLED",
  FROZEN: "FROZEN",
} as const;

export const CLASS_STATUS = { SCHEDULED: "SCHEDULED", CANCELLED: "CANCELLED" } as const;

export const BOOKING_STATUS = { CONFIRMED: "CONFIRMED", CANCELLED: "CANCELLED" } as const;

/** Every definitive answer to a booking request. These are stored with the idempotency key and replayed. */
export const BOOKING_OUTCOME = {
  CONFIRMED: "CONFIRMED",
  SEAT_TAKEN: "SEAT_TAKEN",
  ALREADY_BOOKED: "ALREADY_BOOKED",
  MEMBERSHIP_INVALID: "MEMBERSHIP_INVALID",
  CLASS_UNAVAILABLE: "CLASS_UNAVAILABLE",
} as const;
export type BookingOutcome = keyof typeof BOOKING_OUTCOME;

/** Every definitive answer to a gate scan. */
export const CHECK_IN_OUTCOME = {
  ALLOWED: "ALLOWED",
  DENIED_QR_INVALID: "DENIED_QR_INVALID",
  DENIED_QR_EXPIRED: "DENIED_QR_EXPIRED",
  DENIED_REPLAY: "DENIED_REPLAY",
  DENIED_NO_MEMBERSHIP: "DENIED_NO_MEMBERSHIP",
  DENIED_FROZEN: "DENIED_FROZEN",
  DENIED_EXPIRED: "DENIED_EXPIRED",
  DENIED_ALREADY_CHECKED_IN: "DENIED_ALREADY_CHECKED_IN",
  RATE_LIMITED: "RATE_LIMITED",
} as const;
export type CheckInOutcome = keyof typeof CHECK_IN_OUTCOME;

export const AUDIT_ACTION = {
  MEMBERSHIP_FREEZE: "MEMBERSHIP_FREEZE",
  MEMBERSHIP_UNFREEZE: "MEMBERSHIP_UNFREEZE",
  MEMBERSHIP_RENEW: "MEMBERSHIP_RENEW",
  GATE_CREATE: "GATE_CREATE",
  GATE_REVOKE: "GATE_REVOKE",
} as const;
export type AuditAction = keyof typeof AUDIT_ACTION;
