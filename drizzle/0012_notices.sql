CREATE TABLE IF NOT EXISTS "public"."notices" (
  "id" varchar(64) PRIMARY KEY NOT NULL,
  "sender_id" varchar(50) NOT NULL,
  "sender_role" varchar(32) NOT NULL,
  "title" varchar(200) NOT NULL,
  "body" text NOT NULL,
  "priority" varchar(16) DEFAULT 'NORMAL' NOT NULL,
  "target_roles" text[] NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "fk_notices_sender" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
  CONSTRAINT "chk_notices_priority" CHECK ("priority" IN ('NORMAL', 'IMPORTANT', 'URGENT'))
);

CREATE INDEX IF NOT EXISTS "idx_notices_sender_created"
  ON "public"."notices" ("sender_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_notices_active_created"
  ON "public"."notices" ("is_active", "created_at");
CREATE INDEX IF NOT EXISTS "idx_notices_target_roles_gin"
  ON "public"."notices" USING gin ("target_roles");

CREATE TABLE IF NOT EXISTS "public"."notice_reads" (
  "notice_id" varchar(64) NOT NULL,
  "user_id" varchar(50) NOT NULL,
  "read_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pk_notice_reads" PRIMARY KEY ("notice_id", "user_id"),
  CONSTRAINT "fk_notice_reads_notice" FOREIGN KEY ("notice_id") REFERENCES "public"."notices"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_notice_reads_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_notice_reads_user"
  ON "public"."notice_reads" ("user_id");
