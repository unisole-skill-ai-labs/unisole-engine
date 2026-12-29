import type { Pool } from "pg";

/**
 * Strictly additive, idempotent DDL for @unisole/telegram-bot.
 * - Never drops, alters types, or modifies existing engine rows.
 * - Safe to run on every boot; rolling back simply leaves unused nullable columns/tables.
 */
export async function ensureTelegramBotSchema(pool: Pool): Promise<void> {
  await pool.query(`
    ALTER TABLE "public"."users"
      ADD COLUMN IF NOT EXISTS "telegram_user_id" bigint,
      ADD COLUMN IF NOT EXISTS "telegram_chat_id" bigint,
      ADD COLUMN IF NOT EXISTS "telegram_username" varchar(100);

    CREATE UNIQUE INDEX IF NOT EXISTS "uq_users_telegram_user_id"
      ON "public"."users" ("telegram_user_id")
      WHERE "telegram_user_id" IS NOT NULL;

    ALTER TABLE "public"."internship_batches"
      ADD COLUMN IF NOT EXISTS "telegram_channel_id" varchar(64),
      ADD COLUMN IF NOT EXISTS "telegram_channel_title" varchar(200),
      ADD COLUMN IF NOT EXISTS "join_request_link" text,
      ADD COLUMN IF NOT EXISTS "telegram_discussion_group_id" varchar(64),
      ADD COLUMN IF NOT EXISTS "telegram_discussion_group_title" varchar(200),
      ADD COLUMN IF NOT EXISTS "pinned_summary_message_id" integer,
      ADD COLUMN IF NOT EXISTS "class_days" jsonb DEFAULT '[1,3,5]'::jsonb,
      ADD COLUMN IF NOT EXISTS "class_time_ist" varchar(8) DEFAULT '18:00';

    CREATE TABLE IF NOT EXISTS "public"."telegram_invites" (
      "id" varchar(64) PRIMARY KEY NOT NULL,
      "batch_id" varchar(50) NOT NULL,
      "student_id" varchar(50),
      "invite_link" text NOT NULL,
      "created_by" varchar(50) NOT NULL,
      "revoked" boolean DEFAULT false NOT NULL,
      "created_at" timestamptz DEFAULT now() NOT NULL
    );

    CREATE INDEX IF NOT EXISTS "idx_telegram_invites_batch_student"
      ON "public"."telegram_invites" ("batch_id", "student_id")
      WHERE "revoked" = false;

    CREATE TABLE IF NOT EXISTS "public"."telegram_pending_join_requests" (
      "telegram_user_id" bigint NOT NULL,
      "user_chat_id" bigint NOT NULL,
      "batch_id" varchar(50) NOT NULL,
      "channel_id" varchar(64) NOT NULL,
      "requested_at" timestamptz DEFAULT now() NOT NULL,
      PRIMARY KEY ("telegram_user_id", "channel_id")
    );

    CREATE TABLE IF NOT EXISTS "public"."telegram_reminder_state" (
      "key" varchar(160) PRIMARY KEY NOT NULL,
      "sent_at" timestamptz DEFAULT now() NOT NULL
    );

    CREATE TABLE IF NOT EXISTS "public"."telegram_bot_assignments" (
      "id" varchar(64) PRIMARY KEY NOT NULL,
      "batch_id" varchar(50) NOT NULL,
      "title" varchar(200) NOT NULL,
      "description" text NOT NULL,
      "due_at" timestamptz NOT NULL,
      "created_by" varchar(50) NOT NULL,
      "reminded_24h" boolean DEFAULT false NOT NULL,
      "reminded_3h" boolean DEFAULT false NOT NULL,
      "created_at" timestamptz DEFAULT now() NOT NULL
    );

    CREATE TABLE IF NOT EXISTS "public"."telegram_bot_assignment_submissions" (
      "assignment_id" varchar(64) NOT NULL REFERENCES "public"."telegram_bot_assignments"("id") ON DELETE CASCADE,
      "student_id" varchar(50) NOT NULL,
      "proof_url" text,
      "note" text,
      "submitted_at" timestamptz DEFAULT now() NOT NULL,
      PRIMARY KEY ("assignment_id", "student_id")
    );

    CREATE TABLE IF NOT EXISTS "public"."telegram_channel_schedules" (
      "channel_id" varchar(64) PRIMARY KEY NOT NULL,
      "days_of_week" jsonb DEFAULT '[1,3,5]'::jsonb NOT NULL,
      "time_ist" varchar(8) DEFAULT '18:00' NOT NULL,
      "custom_message" text,
      "enabled" boolean DEFAULT true NOT NULL,
      "updated_at" timestamptz DEFAULT now() NOT NULL
    );

    CREATE TABLE IF NOT EXISTS "public"."telegram_bot_settings" (
      "key" varchar(64) PRIMARY KEY NOT NULL,
      "value" jsonb NOT NULL,
      "updated_at" timestamptz DEFAULT now() NOT NULL
    );
  `);
}
