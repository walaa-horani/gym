// The only place role and status values are spelled out. Import these, never the raw strings.
export const ROLE = { ADMIN: "ADMIN", TRAINER: "TRAINER", MEMBER: "MEMBER" } as const;
export type Role = keyof typeof ROLE;

export const USER_STATUS = { ACTIVE: "ACTIVE", DISABLED: "DISABLED" } as const;
export type UserStatus = keyof typeof USER_STATUS;

export const MEMBERSHIP_PLAN = { MONTHLY: "MONTHLY", QUARTERLY: "QUARTERLY", ANNUAL: "ANNUAL" } as const;

export const MEMBERSHIP_STATUS = { ACTIVE: "ACTIVE", EXPIRED: "EXPIRED", CANCELLED: "CANCELLED" } as const;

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
