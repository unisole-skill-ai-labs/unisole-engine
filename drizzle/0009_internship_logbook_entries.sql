CREATE TABLE IF NOT EXISTS "public"."internship_logbook_entries" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY NOT NULL,
  "user_id" varchar(50) NOT NULL,
  "pathway_id" varchar(50) NOT NULL,
  "batch_id" varchar(50),
  "week_number" smallint NOT NULL,
  "entry_date" date NOT NULL,
  "hours_completed" numeric(5, 2) NOT NULL,
  "summary" text NOT NULL,
  "proof_url" text,
  "status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
  "verified_by" varchar(50),
  "verified_at" timestamp with time zone,
  "reviewer_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "fk_internship_logbook_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_internship_logbook_pathway" FOREIGN KEY ("pathway_id") REFERENCES "public"."pathways"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_internship_logbook_verified_by" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE SET NULL,
  CONSTRAINT "chk_internship_logbook_week" CHECK (week_number >= 1 AND week_number <= 52),
  CONSTRAINT "chk_internship_logbook_hours" CHECK (hours_completed > 0 AND hours_completed <= 168),
  CONSTRAINT "chk_internship_logbook_status" CHECK (status IN ('DRAFT', 'SUBMITTED', 'VERIFIED', 'NEEDS_REVISION'))
);

CREATE INDEX IF NOT EXISTS "idx_internship_logbook_user_pathway"
  ON "public"."internship_logbook_entries" ("user_id", "pathway_id", "week_number", "entry_date");

CREATE INDEX IF NOT EXISTS "idx_internship_logbook_status"
  ON "public"."internship_logbook_entries" ("status", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_internship_logbook_batch"
  ON "public"."internship_logbook_entries" ("batch_id");
