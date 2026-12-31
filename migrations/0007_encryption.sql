-- CSE447: tables and columns for encryption, sessions and two-step login (task P2).
-- Only adds things and lets old plaintext columns be empty. No data is changed.
-- (totp_mac was made by an earlier version of this file, and was never used.)
-- Safe to run twice. Apply with: npm run db:apply-encryption

DO $$ BEGIN
  CREATE TYPE "public"."key_status" AS ENUM('active', 'retired');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crypto_keys" (
  "crypto_key_id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "crypto_keys_crypto_key_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
  "owner" text NOT NULL,
  "purpose" text NOT NULL,
  "algorithm" text NOT NULL,
  "version" integer NOT NULL,
  "public_key" text NOT NULL,
  "encrypted_private_key" text NOT NULL,
  "mac" text NOT NULL,
  "status" "key_status" DEFAULT 'active' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "retired_at" timestamp with time zone,
  CONSTRAINT "crypto_keys_owner_purpose_version_unique" UNIQUE("owner","purpose","version")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "crypto_keys_one_active" ON "crypto_keys" USING btree ("owner","purpose") WHERE status = 'active';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sessions" (
  "session_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL CONSTRAINT "sessions_user_id_users_user_id_fk" REFERENCES "public"."users"("user_id") ON DELETE cascade,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_user_id_index" ON "sessions" USING btree ("user_id");
--> statement-breakpoint
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "email_index" text CONSTRAINT "users_email_index_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "totp_secret" text,
  ADD COLUMN IF NOT EXISTS "totp_backup_codes" text[],
  ADD COLUMN IF NOT EXISTS "totp_enabled" boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS "totp_last_step" bigint,
  ADD COLUMN IF NOT EXISTS "totp_tries" integer DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS "totp_tried_at" timestamp with time zone,
  DROP COLUMN IF EXISTS "totp_mac",
  ALTER COLUMN "email" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "users_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer;
--> statement-breakpoint
ALTER TABLE "doctor_profiles"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "doctor_profiles_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer;
--> statement-breakpoint
ALTER TABLE "cycle_logs"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "cycle_logs_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer,
  ALTER COLUMN "start_date" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "symptom_logs"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "symptom_logs_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer,
  ALTER COLUMN "log_date" DROP NOT NULL,
  ALTER COLUMN "symptoms" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "user_cycle_onboarding"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "user_cycle_onboarding_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer;
--> statement-breakpoint
ALTER TABLE "forum_posts"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "forum_posts_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer,
  ALTER COLUMN "title" DROP NOT NULL,
  ALTER COLUMN "content" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "forum_post_media"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "forum_post_media_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer,
  ALTER COLUMN "url" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "comments"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "comments_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer,
  ALTER COLUMN "content" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "reports"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "reports_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer,
  ALTER COLUMN "reason" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "doctor_questions"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "doctor_questions_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer,
  ALTER COLUMN "question_text" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "doctor_answers"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "doctor_answers_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer,
  ALTER COLUMN "answer_text" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "doctor_ratings"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "doctor_ratings_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer;
--> statement-breakpoint
ALTER TABLE "alerts"
  ADD COLUMN IF NOT EXISTS "record_uid" uuid CONSTRAINT "alerts_record_uid_unique" UNIQUE,
  ADD COLUMN IF NOT EXISTS "encrypted_data" text,
  ADD COLUMN IF NOT EXISTS "mac" text,
  ADD COLUMN IF NOT EXISTS "key_version" integer,
  ALTER COLUMN "title" DROP NOT NULL,
  ALTER COLUMN "message" DROP NOT NULL;
