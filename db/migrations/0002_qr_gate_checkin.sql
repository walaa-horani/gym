CREATE TYPE "public"."audit_action" AS ENUM('MEMBERSHIP_FREEZE', 'MEMBERSHIP_UNFREEZE', 'MEMBERSHIP_RENEW', 'GATE_CREATE', 'GATE_REVOKE');--> statement-breakpoint
CREATE TYPE "public"."check_in_outcome" AS ENUM('ALLOWED', 'DENIED_QR_INVALID', 'DENIED_QR_EXPIRED', 'DENIED_REPLAY', 'DENIED_NO_MEMBERSHIP', 'DENIED_FROZEN', 'DENIED_EXPIRED', 'DENIED_ALREADY_CHECKED_IN', 'RATE_LIMITED');--> statement-breakpoint
ALTER TYPE "public"."membership_status" ADD VALUE 'FROZEN';--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"action" "audit_action" NOT NULL,
	"target_id" uuid NOT NULL,
	"member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "check_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid,
	"gate_id" uuid NOT NULL,
	"outcome" "check_in_outcome" NOT NULL,
	"nonce" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "check_ins_allowed_has_member_and_nonce" CHECK ("check_ins"."outcome" <> 'ALLOWED' OR ("check_ins"."member_id" IS NOT NULL AND "check_ins"."nonce" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "gate_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "gate_scan_keys" (
	"gate_id" uuid NOT NULL,
	"key" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"check_in_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "gate_scan_keys_gate_id_key_pk" PRIMARY KEY("gate_id","key")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
DROP INDEX "memberships_one_active_per_member";--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_gate_id_gate_devices_id_fk" FOREIGN KEY ("gate_id") REFERENCES "public"."gate_devices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_scan_keys" ADD CONSTRAINT "gate_scan_keys_gate_id_gate_devices_id_fk" FOREIGN KEY ("gate_id") REFERENCES "public"."gate_devices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_scan_keys" ADD CONSTRAINT "gate_scan_keys_check_in_id_check_ins_id_fk" FOREIGN KEY ("check_in_id") REFERENCES "public"."check_ins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_member_created_idx" ON "audit_log" USING btree ("member_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_actor_idx" ON "audit_log" USING btree ("actor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "check_ins_nonce_unique" ON "check_ins" USING btree ("nonce");--> statement-breakpoint
CREATE INDEX "check_ins_member_created_idx" ON "check_ins" USING btree ("member_id","created_at");--> statement-breakpoint
CREATE INDEX "check_ins_member_allowed_idx" ON "check_ins" USING btree ("member_id","created_at") WHERE "check_ins"."outcome" = 'ALLOWED';--> statement-breakpoint
CREATE INDEX "check_ins_gate_created_idx" ON "check_ins" USING btree ("gate_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "gate_devices_key_hash_unique" ON "gate_devices" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "gate_scan_keys_expires_idx" ON "gate_scan_keys" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "gate_scan_keys_check_in_idx" ON "gate_scan_keys" USING btree ("check_in_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_one_live_per_member" ON "memberships" USING btree ("member_id") WHERE "memberships"."status" NOT IN ('EXPIRED', 'CANCELLED');