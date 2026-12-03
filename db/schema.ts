import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  AUDIT_ACTION,
  BOOKING_OUTCOME,
  BOOKING_STATUS,
  CHECK_IN_OUTCOME,
  CLASS_STATUS,
  MEMBERSHIP_PLAN,
  MEMBERSHIP_STATUS,
  ROLE,
  USER_STATUS,
} from "./enums";

export const userRole = pgEnum("user_role", ROLE);
export const userStatus = pgEnum("user_status", USER_STATUS);
export const membershipPlan = pgEnum("membership_plan", MEMBERSHIP_PLAN);
export const membershipStatus = pgEnum("membership_status", MEMBERSHIP_STATUS);
export const classStatus = pgEnum("class_status", CLASS_STATUS);
export const bookingStatus = pgEnum("booking_status", BOOKING_STATUS);
export const bookingOutcome = pgEnum("booking_outcome", BOOKING_OUTCOME);
export const checkInOutcome = pgEnum("check_in_outcome", CHECK_IN_OUTCOME);
export const auditAction = pgEnum("audit_action", AUDIT_ACTION);

const instant = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => instant("created_at").notNull().defaultNow();

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: userRole("role").notNull().default(ROLE.MEMBER),
    status: userStatus("status").notNull().default(USER_STATUS.ACTIVE),
    // Bumped with every role or status change. Sessions created under an older version are invalid.
    sessionVersion: integer("session_version").notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [
    // Query: find a user by email at login. Also makes email unique case-insensitively.
    uniqueIndex("users_email_lower_unique").on(sql`lower(${t.email})`),
    check("users_password_hash_argon2id", sql`${t.passwordHash} LIKE '$argon2id$%'`),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    plan: membershipPlan("plan").notNull(),
    // Never enough on its own: validity is this status AND starts_at <= t < ends_at.
    status: membershipStatus("status").notNull().default(MEMBERSHIP_STATUS.ACTIVE),
    startsAt: instant("starts_at").notNull(),
    endsAt: instant("ends_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // Query: my live membership (booking and gate). Also allows at most one active or frozen membership
    // per member. Written as an exclusion because a new enum value cannot be used by the migration adding it.
    uniqueIndex("memberships_one_live_per_member")
      .on(t.memberId)
      .where(sql`${t.status} NOT IN ('EXPIRED', 'CANCELLED')`),
    // Query: list my memberships, newest first.
    index("memberships_member_starts_idx").on(t.memberId, t.startsAt),
    check("memberships_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

export const gymClasses = pgTable(
  "gym_classes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    // Room shown to members. Optional: classes created before this column have none.
    location: text("location"),
    trainerId: uuid("trainer_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    startsAt: instant("starts_at").notNull(),
    endsAt: instant("ends_at").notNull(),
    capacity: integer("capacity").notNull(),
    status: classStatus("status").notNull().default(CLASS_STATUS.SCHEDULED),
    createdAt: createdAt(),
  },
  (t) => [
    // Query: upcoming scheduled classes by start time.
    index("gym_classes_upcoming_idx")
      .on(t.startsAt)
      .where(sql`${t.status} = 'SCHEDULED'`),
    // Query: a trainer's own classes by start time.
    index("gym_classes_trainer_starts_idx").on(t.trainerId, t.startsAt),
    check("gym_classes_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
    check("gym_classes_capacity_positive", sql`${t.capacity} > 0`),
  ],
);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    classId: uuid("class_id")
      .notNull()
      .references(() => gymClasses.id, { onDelete: "restrict" }),
    status: bookingStatus("status").notNull().default(BOOKING_STATUS.CONFIRMED),
    createdAt: createdAt(),
    cancelledAt: instant("cancelled_at"),
  },
  (t) => [
    // Query: count and list confirmed bookings of a class. Also blocks a second confirmed booking by the same member.
    uniqueIndex("bookings_one_confirmed_per_member_class")
      .on(t.classId, t.memberId)
      .where(sql`${t.status} = 'CONFIRMED'`),
    // Query: list my bookings, newest first.
    index("bookings_member_created_idx").on(t.memberId, t.createdAt),
    check(
      "bookings_cancelled_at_matches_status",
      sql`(${t.status} = 'CANCELLED') = (${t.cancelledAt} IS NOT NULL)`,
    ),
  ],
);

/** One row per booking request, written in the same transaction as the booking it describes. */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    // From the session, never from the client. Part of the primary key, so users cannot collide.
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    key: uuid("key").notNull(),
    // SHA-256 of the action and its target. The same key with another fingerprint is a client bug.
    fingerprint: text("fingerprint").notNull(),
    // Null only inside the transaction that claimed the key. Committed rows always have an outcome.
    outcome: bookingOutcome("outcome"),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    expiresAt: instant("expires_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.key] }),
    // Query: delete expired keys.
    index("idempotency_keys_expires_idx").on(t.expiresAt),
    // Foreign key index.
    index("idempotency_keys_booking_idx").on(t.bookingId),
    check(
      "idempotency_keys_booking_matches_outcome",
      sql`(${t.outcome} IS NOT DISTINCT FROM 'CONFIRMED') = (${t.bookingId} IS NOT NULL)`,
    ),
  ],
);

/** Server-side sessions. Only the SHA-256 of the cookie token is stored. */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    // The user's session_version at login. A newer version on the user makes this session invalid.
    version: integer("version").notNull(),
    createdAt: createdAt(),
    expiresAt: instant("expires_at").notNull(),
  },
  (t) => [
    // Foreign key index.
    index("sessions_user_idx").on(t.userId),
    // Query: delete expired sessions.
    index("sessions_expires_idx").on(t.expiresAt),
  ],
);

/** A gate scanner. It authenticates with a random key of which only the SHA-256 is stored. */
export const gateDevices = pgTable(
  "gate_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull(),
    createdAt: createdAt(),
    revokedAt: instant("revoked_at"),
  },
  (t) => [
    // Query: authenticate a scan by key hash.
    uniqueIndex("gate_devices_key_hash_unique").on(t.keyHash),
  ],
);

/** One row per scan attempt, allowed or denied. Append-only: never updated or deleted. */
export const checkIns = pgTable(
  "check_ins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Null when the QR could not be verified, so nobody is blamed for a forged code.
    memberId: uuid("member_id").references(() => users.id, { onDelete: "restrict" }),
    gateId: uuid("gate_id")
      .notNull()
      .references(() => gateDevices.id, { onDelete: "restrict" }),
    outcome: checkInOutcome("outcome").notNull(),
    // Set on the first decision about an authentic, unexpired QR. Later attempts store null.
    nonce: text("nonce"),
    createdAt: createdAt(),
  },
  (t) => [
    // Query: insert a redemption. This constraint is what makes a QR single-use.
    uniqueIndex("check_ins_nonce_unique").on(t.nonce),
    // Query: a member's own check-in history, newest first.
    index("check_ins_member_created_idx").on(t.memberId, t.createdAt),
    // Query: was this member admitted within the cooldown window?
    index("check_ins_member_allowed_idx")
      .on(t.memberId, t.createdAt)
      .where(sql`${t.outcome} = 'ALLOWED'`),
    // Foreign key index.
    index("check_ins_gate_created_idx").on(t.gateId, t.createdAt),
    check("check_ins_allowed_has_member_and_nonce", sql`${t.outcome} <> 'ALLOWED' OR (${t.memberId} IS NOT NULL AND ${t.nonce} IS NOT NULL)`),
  ],
);

/**
 * Idempotency keys of the gate, the same pattern as idempotency_keys. Separate because the caller is a
 * device, not a user, and the stored result is the check_ins row.
 */
export const gateScanKeys = pgTable(
  "gate_scan_keys",
  {
    gateId: uuid("gate_id")
      .notNull()
      .references(() => gateDevices.id, { onDelete: "restrict" }),
    key: uuid("key").notNull(),
    // SHA-256 of the scanned token. The same key with another token is a client bug.
    fingerprint: text("fingerprint").notNull(),
    // Null only inside the transaction that claimed the key.
    checkInId: uuid("check_in_id").references(() => checkIns.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    expiresAt: instant("expires_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.gateId, t.key] }),
    // Query: delete expired keys.
    index("gate_scan_keys_expires_idx").on(t.expiresAt),
    // Foreign key index.
    index("gate_scan_keys_check_in_idx").on(t.checkInId),
  ],
);

/** Who changed what. Written in the same transaction as the change. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    action: auditAction("action").notNull(),
    // The membership or gate device that changed.
    targetId: uuid("target_id").notNull(),
    // The affected member, for membership changes.
    memberId: uuid("member_id").references(() => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    // Query: what happened to this member, newest first.
    index("audit_log_member_created_idx").on(t.memberId, t.createdAt),
    // Foreign key index.
    index("audit_log_actor_idx").on(t.actorId),
  ],
);
