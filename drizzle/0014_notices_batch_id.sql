-- Additive non-breaking column to scope cohort broadcasts to a specific batch
ALTER TABLE "public"."notices"
  ADD COLUMN IF NOT EXISTS "batch_id" varchar(50) REFERENCES "public"."internship_batches"("id") ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS "idx_notices_batch_created"
  ON "public"."notices" ("batch_id", "created_at");
