CREATE TABLE IF NOT EXISTS "public"."internship_reports" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY NOT NULL,
  "user_id" varchar(50) NOT NULL,
  "pathway_id" varchar(50) NOT NULL,
  "batch_id" varchar(50),
  "report_title" varchar(250),
  "work_profile" text,
  "learning_summary" text,
  "challenges_faced" text,
  "draft_file_url" varchar(1000),
  "status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
  "report_marks" numeric(5, 2),
  "viva_marks" numeric(5, 2),
  "external_mentor_marks" numeric(5, 2),
  "total_marks" numeric(5, 2),
  "reviewer_note" text,
  "evaluated_by" varchar(50),
  "evaluated_at" timestamp with time zone,
  "submitted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "uq_internship_reports_user_pathway" UNIQUE ("user_id", "pathway_id"),
  CONSTRAINT "fk_internship_reports_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_internship_reports_pathway" FOREIGN KEY ("pathway_id") REFERENCES "public"."pathways"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_internship_reports_evaluated_by" FOREIGN KEY ("evaluated_by") REFERENCES "public"."users"("id") ON DELETE SET NULL,
  CONSTRAINT "chk_internship_reports_status" CHECK ("status" IN ('DRAFT', 'SUBMITTED', 'NEEDS_REVISION', 'APPROVED')),
  CONSTRAINT "chk_internship_reports_report_marks" CHECK ("report_marks" IS NULL OR ("report_marks" >= 0 AND "report_marks" <= 50)),
  CONSTRAINT "chk_internship_reports_viva_marks" CHECK ("viva_marks" IS NULL OR ("viva_marks" >= 0 AND "viva_marks" <= 50)),
  CONSTRAINT "chk_internship_reports_external_marks" CHECK ("external_mentor_marks" IS NULL OR ("external_mentor_marks" >= 0 AND "external_mentor_marks" <= 100)),
  CONSTRAINT "chk_internship_reports_total_marks" CHECK ("total_marks" IS NULL OR ("total_marks" >= 0 AND "total_marks" <= 100))
);

CREATE INDEX IF NOT EXISTS "idx_internship_reports_status"
  ON "public"."internship_reports" ("status");
CREATE INDEX IF NOT EXISTS "idx_internship_reports_pathway"
  ON "public"."internship_reports" ("pathway_id");
CREATE INDEX IF NOT EXISTS "idx_internship_reports_batch"
  ON "public"."internship_reports" ("batch_id");
