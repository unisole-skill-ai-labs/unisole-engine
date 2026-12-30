-- Additive tables for Unisole LMS v2 (Unified Batch Inbox & Mentor Ratings)
CREATE TABLE IF NOT EXISTS "public"."batch_messages" (
  "id" varchar(50) PRIMARY KEY NOT NULL,
  "batch_id" varchar(50) NOT NULL REFERENCES "public"."internship_batches"("id") ON DELETE CASCADE,
  "student_id" varchar(50) NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
  "sender_user_id" varchar(50) NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
  "sender_role" varchar(20) NOT NULL,
  "text" text NOT NULL,
  "attachment_label" varchar(500),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_batch_messages_thread"
  ON "public"."batch_messages" ("batch_id", "student_id", "created_at");

CREATE TABLE IF NOT EXISTS "public"."mentor_ratings" (
  "id" varchar(50) PRIMARY KEY NOT NULL,
  "mentor_user_id" varchar(50) NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
  "student_id" varchar(50) NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
  "batch_id" varchar(50) REFERENCES "public"."internship_batches"("id") ON DELETE SET NULL,
  "lecture_id" varchar(50),
  "rating" smallint NOT NULL CHECK ("rating" >= 1 AND "rating" <= 5),
  "feedback" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_mentor_ratings_mentor"
  ON "public"."mentor_ratings" ("mentor_user_id", "created_at");

