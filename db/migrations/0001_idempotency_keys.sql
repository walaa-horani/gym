CREATE TYPE "public"."booking_outcome" AS ENUM('CONFIRMED', 'SEAT_TAKEN', 'ALREADY_BOOKED', 'MEMBERSHIP_INVALID', 'CLASS_UNAVAILABLE');--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"user_id" uuid NOT NULL,
	"key" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"outcome" "booking_outcome",
	"booking_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_keys_user_id_key_pk" PRIMARY KEY("user_id","key"),
	CONSTRAINT "idempotency_keys_booking_matches_outcome" CHECK (("idempotency_keys"."outcome" IS NOT DISTINCT FROM 'CONFIRMED') = ("idempotency_keys"."booking_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "gym_classes" ADD COLUMN "location" text;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idempotency_keys_expires_idx" ON "idempotency_keys" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idempotency_keys_booking_idx" ON "idempotency_keys" USING btree ("booking_id");