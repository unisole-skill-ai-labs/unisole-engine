ALTER TABLE "public"."batch_messages"
  ADD COLUMN IF NOT EXISTS "channel" varchar(20) NOT NULL DEFAULT 'MENTOR';

CREATE INDEX IF NOT EXISTS "idx_batch_messages_channel"
  ON "public"."batch_messages" ("batch_id", "channel", "student_id", "created_at");
