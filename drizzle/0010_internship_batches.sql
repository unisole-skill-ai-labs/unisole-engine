CREATE TABLE IF NOT EXISTS "public"."internship_batches" (
  "id" varchar(50) PRIMARY KEY NOT NULL,
  "name" varchar(160) NOT NULL,
  "grouping_level" varchar(24) DEFAULT 'PROJECT' NOT NULL,
  "pathway_id" varchar(50),
  "college_id" varchar(50),
  "mentor_id" varchar(50),
  "supervisor_id" varchar(50),
  "capacity" smallint DEFAULT 45 NOT NULL,
  "meeting_link" varchar(500),
  "schedule_text" varchar(250),
  "status" varchar(24) DEFAULT 'ACTIVE' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "fk_internship_batches_pathway" FOREIGN KEY ("pathway_id") REFERENCES "public"."pathways"("id") ON DELETE SET NULL,
  CONSTRAINT "fk_internship_batches_college" FOREIGN KEY ("college_id") REFERENCES "public"."colleges"("id") ON DELETE SET NULL,
  CONSTRAINT "fk_internship_batches_mentor" FOREIGN KEY ("mentor_id") REFERENCES "public"."users"("id") ON DELETE SET NULL,
  CONSTRAINT "fk_internship_batches_supervisor" FOREIGN KEY ("supervisor_id") REFERENCES "public"."users"("id") ON DELETE SET NULL,
  CONSTRAINT "chk_internship_batches_grouping" CHECK ("grouping_level" IN ('PROJECT', 'DOMAIN')),
  CONSTRAINT "chk_internship_batches_status" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED')),
  CONSTRAINT "chk_internship_batches_capacity" CHECK ("capacity" >= 1 AND "capacity" <= 200)
);

CREATE INDEX IF NOT EXISTS "idx_internship_batches_pathway"
  ON "public"."internship_batches" ("pathway_id");
CREATE INDEX IF NOT EXISTS "idx_internship_batches_college"
  ON "public"."internship_batches" ("college_id");
CREATE INDEX IF NOT EXISTS "idx_internship_batches_mentor"
  ON "public"."internship_batches" ("mentor_id");
CREATE INDEX IF NOT EXISTS "idx_internship_batches_supervisor"
  ON "public"."internship_batches" ("supervisor_id");
CREATE INDEX IF NOT EXISTS "idx_internship_batches_status"
  ON "public"."internship_batches" ("status");

CREATE TABLE IF NOT EXISTS "public"."internship_batch_members" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY NOT NULL,
  "batch_id" varchar(50) NOT NULL,
  "user_id" varchar(50) NOT NULL,
  "assigned_by" varchar(50),
  "assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "uq_internship_batch_member" UNIQUE ("batch_id", "user_id"),
  CONSTRAINT "fk_internship_batch_members_batch" FOREIGN KEY ("batch_id") REFERENCES "public"."internship_batches"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_internship_batch_members_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_internship_batch_members_assigned_by" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "idx_internship_batch_members_batch"
  ON "public"."internship_batch_members" ("batch_id");
CREATE INDEX IF NOT EXISTS "idx_internship_batch_members_user"
  ON "public"."internship_batch_members" ("user_id");
