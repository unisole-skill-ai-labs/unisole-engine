import { pool, db } from "../db";
import { seedProgramsAndStreams } from "./seed-programs";
import { syncVerifiedColleges } from "./seed-verified-colleges";
import { syncInternshipCourses } from "./seed-internship-courses";
import path from "path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { studentSurveySchema } from "../constants/defaultSurvey";
import { pricingService } from "../services/pricing.service";
import { ensureAnalyticsPartitions } from "../services/analytics.service";
import { seedLmsDemoData } from "../scripts/seed-lms-demo";
import { LEGACY_BACKFILL_UPDATE_SQL } from "./legacy-backfill";

async function addEnumValueSafely(typeName: string, value: string) {
  try {
    await pool.query(`ALTER TYPE "public"."${typeName}" ADD VALUE IF NOT EXISTS '${value}'`);
  } catch (err: any) {
    // Ignore if already exists or undefined
  }
}

async function execSqlSafe(label: string, sqlQuery: string) {
  try {
    await pool.query(sqlQuery);
  } catch (err: any) {
    console.log(`[DB-INIT] Notice on ${label}:`, err?.message || err);
  }
}

export async function initializeDatabase() {
  try {
    console.log("[DB-INIT] Checking database connectivity and schema integrity...");
    const connCheck = await pool.query("SELECT current_database(), current_user, version()");
    console.log("[DB-INIT] Connected to database:", connCheck.rows[0]?.current_database);

    // 1. Ensure Base Enums Exist
    await execSqlSafe("base_enums", `
      DO $$ BEGIN
        CREATE TYPE "public"."user_role" AS ENUM('STUDENT', 'MEMBER', 'MENTOR', 'PROGRAM_MANAGER', 'ADMIN', 'SUPER_ADMIN', 'SALES');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."pathway_status" AS ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."content_status" AS ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."task_status" AS ENUM('TODO', 'IN_PROGRESS', 'BLOCKED', 'SUBMITTED_FOR_REVIEW', 'CHANGES_REQUESTED', 'COMPLETED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."task_priority" AS ENUM('LOW', 'MEDIUM', 'HIGH', 'URGENT');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."task_activity_type" AS ENUM('COMMENT', 'STATUS_CHANGE', 'SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED', 'BLOCKED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."enrollment_status" AS ENUM('PENDING', 'ACTIVE', 'CANCELLED', 'EXPIRED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."enrollment_source" AS ENUM('PURCHASE', 'ADMIN_MANUAL', 'CAMPUS_SPONSORED', 'FREE', 'INVITE');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."payment_status" AS ENUM('CREATED', 'PENDING', 'SUCCESS', 'FAILED', 'REFUNDED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."order_status" AS ENUM('PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."item_type" AS ENUM('PATHWAY', 'COURSE', 'WORKSHOP', 'PROGRAM', 'EVENT', 'BUNDLE', 'MERCHANDISE');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."discount_type" AS ENUM('PERCENTAGE', 'FLAT');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."otp_channel" AS ENUM('SMS', 'WHATSAPP');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."otp_status" AS ENUM('PENDING', 'VERIFIED', 'EXPIRED', 'FAILED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."session_status" AS ENUM('DRAFT', 'LIVE', 'PAUSED', 'ENDED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."project_status" AS ENUM('PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."sub_project_status" AS ENUM('TODO', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."lead_quality" AS ENUM('HOT', 'WARM', 'COLD', 'POOR', 'UNQUALIFIED');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."lead_status" AS ENUM('NEW', 'ATTEMPTED', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP_SCHEDULED', 'DEMO_GIVEN', 'CONVERTED', 'LOST', 'JUNK', 'NOT_A_LEAD');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."lead_source" AS ENUM('PRESENTATION_SESSION', 'COLLEGE_DRIVE', 'PAMPHLET_SCAN', 'PAMPHLET_QR', 'SESSION_QR', 'IAPT', 'AI_WORKSHOP', 'PROFESSOR_NETWORK', 'NON_PAMPHLET', 'ORGANIC', 'DIRECT_WEB', 'WEBSITE_INQUIRY', 'REFERRAL', 'MANUAL_IMPORT', 'OTHER', 'SURVEY');
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "public"."lead_call_outcome" AS ENUM('CONNECTED_INTERESTED', 'CONNECTED_FOLLOW_UP', 'CONNECTED_NOT_INTERESTED', 'CONNECTED_CONVERTED', 'BUSY_NO_ANSWER', 'WRONG_NUMBER', 'CALL_BACK_REQUESTED', 'VOICEMAIL');
      EXCEPTION WHEN OTHERS THEN null; END $$;
    `);

    // 2. Safe standalone enum additions (outside PL/pgSQL transaction blocks)
    await addEnumValueSafely("user_role", "MENTOR");
    await addEnumValueSafely("user_role", "COURSE_MANAGER");
    await addEnumValueSafely("user_role", "PROGRAM_MANAGER");
    await addEnumValueSafely("enrollment_source", "SURVEY");
    await addEnumValueSafely("lead_source", "SURVEY");
    await addEnumValueSafely("item_type", "PATHWAY");
    await addEnumValueSafely("item_type", "COURSE");
    await addEnumValueSafely("item_type", "WORKSHOP");
    await addEnumValueSafely("item_type", "PROGRAM");
    await addEnumValueSafely("item_type", "EVENT");
    await addEnumValueSafely("item_type", "BUNDLE");
    await addEnumValueSafely("item_type", "MERCHANDISE");

    await addEnumValueSafely("enrollment_source", "PURCHASE");
    await addEnumValueSafely("enrollment_source", "ADMIN_MANUAL");
    await addEnumValueSafely("enrollment_source", "CAMPUS_SPONSORED");
    await addEnumValueSafely("enrollment_source", "FREE");
    await addEnumValueSafely("enrollment_source", "INVITE");
    await addEnumValueSafely("enrollment_source", "PAYMENT");
    await addEnumValueSafely("enrollment_source", "SCHOLARSHIP");
    await addEnumValueSafely("enrollment_source", "PROMOTION");
    await addEnumValueSafely("enrollment_source", "BATCH_IMPORT");

    await addEnumValueSafely("lead_source", "IAPT");
    await addEnumValueSafely("lead_source", "AI_WORKSHOP");
    await addEnumValueSafely("lead_source", "PROFESSOR_NETWORK");
    await addEnumValueSafely("lead_source", "PAMPHLET_QR");
    await addEnumValueSafely("lead_source", "SESSION_QR");
    await addEnumValueSafely("lead_source", "NON_PAMPHLET");
    await addEnumValueSafely("lead_source", "ORGANIC");
    await addEnumValueSafely("lead_source", "DIRECT_WEB");

    await addEnumValueSafely("lead_status", "NOT_A_LEAD");

    await addEnumValueSafely("user_role", "SALES");
    await addEnumValueSafely("user_role", "MENTOR");
    await addEnumValueSafely("user_role", "COURSE_MANAGER");
    await addEnumValueSafely("user_role", "PROGRAM_MANAGER");

    // 3. Sequences
    await execSqlSafe("sequences", `
      CREATE SEQUENCE IF NOT EXISTS "public"."projects_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE SEQUENCE IF NOT EXISTS "public"."sub_projects_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE SEQUENCE IF NOT EXISTS "public"."iapt_nain_registrations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE SEQUENCE IF NOT EXISTS "public"."leads_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE SEQUENCE IF NOT EXISTS "public"."lead_call_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE SEQUENCE IF NOT EXISTS "public"."orders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE SEQUENCE IF NOT EXISTS "public"."order_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE SEQUENCE IF NOT EXISTS "public"."offerings_pricing_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE SEQUENCE IF NOT EXISTS "public"."coupons_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
    `);

    // 4. CRITICAL: Polymorphic Enrollments, Users & Payments Alterations (Runs first so core queries never fail)
    await execSqlSafe("users_columns", `
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "username" varchar(100);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "password" varchar(255);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "college_id" varchar(50);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "college_name" varchar(200);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "branch" varchar(100);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "department_id" varchar(50);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "designation" varchar(150);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "signup_source" varchar(50) DEFAULT 'NON_PAMPHLET' NOT NULL;
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "signup_session_code" varchar(50);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "signup_college_id" varchar(50);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "signup_college_name" varchar(200);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "email" varchar(255);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "avatar" text;
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;
    `);

    await execSqlSafe("enrollments_alterations", `
      DO $$ BEGIN
        ALTER TABLE "public"."enrollments" ALTER COLUMN "pathway_id" DROP NOT NULL;
        ALTER TABLE "public"."enrollments" ALTER COLUMN "course_id" DROP NOT NULL;
        ALTER TABLE "public"."enrollments" DROP CONSTRAINT IF EXISTS "fk_enrollments_pathway";
      EXCEPTION WHEN OTHERS THEN null; END $$;

      ALTER TABLE "public"."enrollments" ADD COLUMN IF NOT EXISTS "item_type" "public"."item_type" DEFAULT 'PATHWAY' NOT NULL;
      ALTER TABLE "public"."enrollments" ADD COLUMN IF NOT EXISTS "item_id" varchar(100);
      ALTER TABLE "public"."enrollments" ADD COLUMN IF NOT EXISTS "order_id" varchar(50);
      ALTER TABLE "public"."enrollments" ADD COLUMN IF NOT EXISTS "payment_id" varchar(50);
      ALTER TABLE "public"."enrollments" ADD COLUMN IF NOT EXISTS "source" "public"."enrollment_source" DEFAULT 'PURCHASE' NOT NULL;
      ALTER TABLE "public"."enrollments" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;
      ALTER TABLE "public"."enrollments" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
      ALTER TABLE "public"."enrollments" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;

      -- Backfill legacy enrollments item_id from pathway_id if null
      UPDATE "public"."enrollments" SET "item_id" = "pathway_id" WHERE "item_id" IS NULL AND "pathway_id" IS NOT NULL;

      CREATE INDEX IF NOT EXISTS "idx_enrollments_item" ON "public"."enrollments" ("item_type", "item_id");
      CREATE INDEX IF NOT EXISTS "idx_enrollments_order" ON "public"."enrollments" ("order_id");
    `);

    await execSqlSafe("payments_alterations", `
      DO $$ BEGIN
        ALTER TYPE "public"."payment_status" ADD VALUE IF NOT EXISTS 'CANCELLED';
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."payments" ALTER COLUMN "pathway_id" DROP NOT NULL;
        ALTER TABLE "public"."payments" DROP CONSTRAINT IF EXISTS "fk_payments_pathway";
      EXCEPTION WHEN OTHERS THEN null; END $$;

      ALTER TABLE "public"."payments" ADD COLUMN IF NOT EXISTS "order_id" varchar(50);
      ALTER TABLE "public"."payments" ADD COLUMN IF NOT EXISTS "enrollment_id" varchar(50);
      ALTER TABLE "public"."payments" ADD COLUMN IF NOT EXISTS "item_type" "public"."item_type" DEFAULT 'PATHWAY';
      ALTER TABLE "public"."payments" ADD COLUMN IF NOT EXISTS "item_id" varchar(100);
      ALTER TABLE "public"."payments" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;

      UPDATE "public"."payments" SET "item_id" = "pathway_id" WHERE "item_id" IS NULL AND "pathway_id" IS NOT NULL;

      CREATE INDEX IF NOT EXISTS "idx_payments_order" ON "public"."payments" ("order_id");
    `);

    await execSqlSafe("pathways_table_creation", `
      CREATE SEQUENCE IF NOT EXISTS "public"."pathways_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE TABLE IF NOT EXISTS "public"."pathways" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('pwy_'::text || nextval('public.pathways_id_seq'::regclass)) NOT NULL,
        "title" varchar(250) NOT NULL,
        "slug" varchar(280) NOT NULL,
        "short_description" varchar(500),
        "description" text,
        "price_paise" bigint DEFAULT 0 NOT NULL,
        "status" "public"."pathway_status" DEFAULT 'DRAFT' NOT NULL,
        "is_active" boolean DEFAULT true NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_pathways_slug" ON "public"."pathways" ("slug");
    `);

    await execSqlSafe("courses_alterations", `
      ALTER TABLE "public"."courses" ADD COLUMN IF NOT EXISTS "short_description" varchar(500);
      ALTER TABLE "public"."courses" ADD COLUMN IF NOT EXISTS "description" text;
      ALTER TABLE "public"."courses" ADD COLUMN IF NOT EXISTS "status" "public"."content_status" DEFAULT 'DRAFT' NOT NULL;
      ALTER TABLE "public"."courses" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;
      ALTER TABLE "public"."courses" ADD COLUMN IF NOT EXISTS "price_paise" bigint DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."courses" ADD COLUMN IF NOT EXISTS "mrp_paise" bigint DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."courses" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;
    `);

    await execSqlSafe("curriculum_tables_alterations", `
      CREATE SEQUENCE IF NOT EXISTS "public"."modules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE TABLE IF NOT EXISTS "public"."modules" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('mod_'::text || nextval('public.modules_id_seq'::regclass)) NOT NULL,
        "title" varchar(250) NOT NULL,
        "slug" varchar(280) NOT NULL,
        "description" text,
        "status" "public"."content_status" DEFAULT 'DRAFT' NOT NULL,
        "is_active" boolean DEFAULT true NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      ALTER TABLE "public"."modules" ADD COLUMN IF NOT EXISTS "slug" varchar(280);
      ALTER TABLE "public"."modules" ADD COLUMN IF NOT EXISTS "description" text;
      ALTER TABLE "public"."modules" ADD COLUMN IF NOT EXISTS "status" "public"."content_status" DEFAULT 'DRAFT' NOT NULL;
      ALTER TABLE "public"."modules" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;
      ALTER TABLE "public"."modules" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL;
      ALTER TABLE "public"."modules" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
      ALTER TABLE "public"."modules" ADD COLUMN IF NOT EXISTS "unlock_at" timestamp with time zone;
      ALTER TABLE "public"."modules" ADD COLUMN IF NOT EXISTS "lock_at" timestamp with time zone;

      CREATE SEQUENCE IF NOT EXISTS "public"."lessons_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
      CREATE TABLE IF NOT EXISTS "public"."lessons" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('les_'::text || nextval('public.lessons_id_seq'::regclass)) NOT NULL,
        "title" varchar(250) NOT NULL,
        "slug" varchar(280) NOT NULL,
        "description" text,
        "content" text,
        "video_url" text,
        "duration_minutes" integer,
        "status" "public"."content_status" DEFAULT 'DRAFT' NOT NULL,
        "is_active" boolean DEFAULT true NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "slug" varchar(280);
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "description" text;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "content" text;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "video_url" text;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "duration_minutes" integer;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "status" "public"."content_status" DEFAULT 'DRAFT' NOT NULL;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "unlock_at" timestamp with time zone;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "lock_at" timestamp with time zone;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "video_provider" varchar(20) DEFAULT 'YOUTUBE' NOT NULL;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "video_status" varchar(20) DEFAULT 'NONE' NOT NULL;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "video_hls_path" text;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "video_error" text;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "video_updated_at" timestamp with time zone;

      DO $$ BEGIN
        ALTER TABLE "public"."modules" ALTER COLUMN "id" TYPE varchar(50) USING id::text;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      CREATE TABLE IF NOT EXISTS "public"."course_modules" (
        "course_id" varchar(50) NOT NULL,
        "module_id" varchar(50) NOT NULL,
        "position" integer NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        PRIMARY KEY ("course_id", "module_id")
      );
      ALTER TABLE "public"."course_modules" ADD COLUMN IF NOT EXISTS "position" integer;
      ALTER TABLE "public"."course_modules" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL;

      CREATE TABLE IF NOT EXISTS "public"."module_lessons" (
        "module_id" varchar(50) NOT NULL,
        "lesson_id" varchar(50) NOT NULL,
        "position" integer NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        PRIMARY KEY ("module_id", "lesson_id")
      );
      DO $$ BEGIN
        ALTER TABLE "public"."module_lessons" ALTER COLUMN "module_id" TYPE varchar(50) USING module_id::text;
      EXCEPTION WHEN OTHERS THEN null; END $$;
      DO $$ BEGIN
        ALTER TABLE "public"."module_lessons" ALTER COLUMN "module_item_id" DROP NOT NULL;
      EXCEPTION WHEN OTHERS THEN null; END $$;
      DO $$ BEGIN
        ALTER TABLE "public"."module_lessons" ALTER COLUMN "order_index" DROP NOT NULL;
      EXCEPTION WHEN OTHERS THEN null; END $$;
      ALTER TABLE "public"."module_lessons" ADD COLUMN IF NOT EXISTS "lesson_id" varchar(50);
      ALTER TABLE "public"."module_lessons" ADD COLUMN IF NOT EXISTS "position" integer;
      ALTER TABLE "public"."module_lessons" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL;
      CREATE INDEX IF NOT EXISTS "idx_module_lessons_lesson" ON "public"."module_lessons" USING btree ("lesson_id");
    `);

    // 4b. Reconcile module_lessons constraints safely (additive, idempotent, non-blocking)
    const ensureModuleLessonsConstraint = async (
      constraintName: string,
      violationCheckSql: string,
      addConstraintSql: string
    ) => {
      try {
        const existsRes = await pool.query(
          `SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = 'public.module_lessons'::regclass LIMIT 1`,
          [constraintName]
        );
        if (existsRes.rows.length > 0) return;

        const violRes = await pool.query(violationCheckSql);
        if (violRes.rows.length > 0) {
          console.warn(`[DB-INIT] ⚠️ Skipping constraint "${constraintName}" on module_lessons: existing rows violate it.`);
          return;
        }
        await pool.query(addConstraintSql);
        console.log(`[DB-INIT] ✅ Applied missing constraint "${constraintName}" on module_lessons.`);
      } catch (err: any) {
        console.warn(`[DB-INIT] ⚠️ Could not apply constraint "${constraintName}" on module_lessons:`, err.message);
      }
    };

    await ensureModuleLessonsConstraint(
      "uq_module_lessons_position",
      `SELECT 1 FROM public.module_lessons GROUP BY module_id, position HAVING count(*) > 1 OR position IS NULL LIMIT 1`,
      `ALTER TABLE "public"."module_lessons" ADD CONSTRAINT "uq_module_lessons_position" UNIQUE ("module_id", "position")`
    );
    await ensureModuleLessonsConstraint(
      "chk_module_lessons_position",
      `SELECT 1 FROM public.module_lessons WHERE position IS NULL OR position <= 0 LIMIT 1`,
      `ALTER TABLE "public"."module_lessons" ADD CONSTRAINT "chk_module_lessons_position" CHECK ("position" > 0)`
    );
    await ensureModuleLessonsConstraint(
      "fk_module_lessons_module",
      `SELECT 1 FROM public.module_lessons ml LEFT JOIN public.modules m ON m.id = ml.module_id WHERE m.id IS NULL LIMIT 1`,
      `ALTER TABLE "public"."module_lessons" ADD CONSTRAINT "fk_module_lessons_module" FOREIGN KEY ("module_id") REFERENCES "public"."modules"("id") ON DELETE CASCADE`
    );
    await ensureModuleLessonsConstraint(
      "fk_module_lessons_lesson",
      `SELECT 1 FROM public.module_lessons ml LEFT JOIN public.lessons l ON l.id = ml.lesson_id WHERE l.id IS NULL LIMIT 1`,
      `ALTER TABLE "public"."module_lessons" ADD CONSTRAINT "fk_module_lessons_lesson" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE RESTRICT`
    );

    // 5. Commercial Orders, Pricing Catalog & Coupons Tables
    await execSqlSafe("orders_tables", `
      CREATE TABLE IF NOT EXISTS "public"."orders" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('ord_'::text || nextval('public.orders_id_seq'::regclass)) NOT NULL,
        "order_number" varchar(60),
        "razorpay_order_id" varchar(150),
        "user_id" varchar(50),
        "customer_name" varchar(150),
        "customer_phone" varchar(20),
        "customer_email" varchar(255),
        "subtotal_paise" bigint DEFAULT 0 NOT NULL,
        "discount_paise" bigint DEFAULT 0 NOT NULL,
        "coupon_code" varchar(50),
        "total_paise" bigint DEFAULT 0 NOT NULL,
        "currency" varchar(3) DEFAULT 'INR' NOT NULL,
        "status" "public"."order_status" DEFAULT 'PENDING' NOT NULL,
        "notes" text,
        "metadata" jsonb DEFAULT '{}'::jsonb,
        "paid_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE TABLE IF NOT EXISTS "public"."order_items" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('ord_item_'::text || nextval('public.order_items_id_seq'::regclass)) NOT NULL,
        "order_id" varchar(50) NOT NULL,
        "item_type" "public"."item_type" NOT NULL,
        "item_id" varchar(100) NOT NULL,
        "item_title" varchar(255) NOT NULL,
        "unit_price_paise" bigint DEFAULT 0 NOT NULL,
        "quantity" integer DEFAULT 1 NOT NULL,
        "total_price_paise" bigint DEFAULT 0 NOT NULL,
        "metadata" jsonb DEFAULT '{}'::jsonb,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE TABLE IF NOT EXISTS "public"."offerings_pricing" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('prc_'::text || nextval('public.offerings_pricing_id_seq'::regclass)) NOT NULL,
        "item_type" "public"."item_type" NOT NULL,
        "item_id" varchar(100) NOT NULL,
        "title" varchar(255) NOT NULL,
        "description" text,
        "slug" varchar(220),
        "price_paise" bigint DEFAULT 0 NOT NULL,
        "mrp_paise" bigint DEFAULT 0 NOT NULL,
        "currency" varchar(3) DEFAULT 'INR' NOT NULL,
        "is_free" boolean DEFAULT false NOT NULL,
        "is_active" boolean DEFAULT true NOT NULL,
        "is_public" boolean DEFAULT true NOT NULL,
        "metadata" jsonb DEFAULT '{}'::jsonb,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE TABLE IF NOT EXISTS "public"."coupons" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('cpn_'::text || nextval('public.coupons_id_seq'::regclass)) NOT NULL,
        "code" varchar(50) NOT NULL,
        "description" text,
        "discount_type" "public"."discount_type" DEFAULT 'PERCENTAGE' NOT NULL,
        "discount_value" integer NOT NULL,
        "max_discount_paise" bigint,
        "min_order_paise" bigint DEFAULT 0 NOT NULL,
        "max_uses" integer,
        "used_count" integer DEFAULT 0 NOT NULL,
        "applicable_item_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "applicable_item_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "valid_from" timestamp with time zone,
        "valid_until" timestamp with time zone,
        "is_active" boolean DEFAULT true NOT NULL,
        "created_by_id" varchar(50),
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "applicable_item_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;

      -- Ensure columns on existing offerings_pricing table if created in earlier runs
      ALTER TABLE "public"."offerings_pricing" ADD COLUMN IF NOT EXISTS "slug" varchar(220);
      ALTER TABLE "public"."offerings_pricing" ADD COLUMN IF NOT EXISTS "is_free" boolean DEFAULT false NOT NULL;
      ALTER TABLE "public"."offerings_pricing" ADD COLUMN IF NOT EXISTS "price_paise" bigint DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."offerings_pricing" ADD COLUMN IF NOT EXISTS "mrp_paise" bigint DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."offerings_pricing" ADD COLUMN IF NOT EXISTS "currency" varchar(3) DEFAULT 'INR' NOT NULL;
      ALTER TABLE "public"."offerings_pricing" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;
      ALTER TABLE "public"."offerings_pricing" ADD COLUMN IF NOT EXISTS "is_public" boolean DEFAULT true NOT NULL;
      ALTER TABLE "public"."offerings_pricing" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;
      ALTER TABLE "public"."offerings_pricing" ADD COLUMN IF NOT EXISTS "description" text;
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_offerings_pricing_item" ON "public"."offerings_pricing" ("item_type", "item_id");
      CREATE INDEX IF NOT EXISTS "idx_offerings_pricing_item" ON "public"."offerings_pricing" ("item_type", "item_id");
      CREATE INDEX IF NOT EXISTS "idx_offerings_pricing_is_active" ON "public"."offerings_pricing" ("is_active");

      -- Ensure columns on existing orders table if created in earlier runs
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "order_number" varchar(60);
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "razorpay_order_id" varchar(150);
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "user_id" varchar(50);
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "customer_name" varchar(150);
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "customer_phone" varchar(20);
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "customer_email" varchar(255);
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "subtotal_paise" bigint DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "discount_paise" bigint DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "coupon_code" varchar(50);
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "total_paise" bigint DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "currency" varchar(3) DEFAULT 'INR' NOT NULL;
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "status" "public"."order_status" DEFAULT 'PENDING' NOT NULL;
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "notes" text;
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "paid_at" timestamp with time zone;
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL;
      ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;

      -- Drop NOT NULL on legacy column names if they exist from older schema
      DO $$ BEGIN
        ALTER TABLE "public"."orders" ALTER COLUMN "total_amount_paise" DROP NOT NULL;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."orders" ALTER COLUMN "final_amount_paise" DROP NOT NULL;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."orders" ALTER COLUMN "discount_amount_paise" DROP NOT NULL;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."orders" ALTER COLUMN "user_id" DROP NOT NULL;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      -- Ensure id and order_id columns are varchar(50) with correct defaults
      DO $$ BEGIN
        ALTER TABLE "public"."orders" ALTER COLUMN "id" TYPE varchar(50) USING id::varchar(50);
        ALTER TABLE "public"."orders" ALTER COLUMN "id" SET DEFAULT ('ord_'::text || nextval('public.orders_id_seq'::regclass));
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."order_items" ALTER COLUMN "id" TYPE varchar(50) USING id::varchar(50);
        ALTER TABLE "public"."order_items" ALTER COLUMN "id" SET DEFAULT ('ord_item_'::text || nextval('public.order_items_id_seq'::regclass));
        ALTER TABLE "public"."order_items" ALTER COLUMN "order_id" TYPE varchar(50) USING order_id::varchar(50);
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."offerings_pricing" ALTER COLUMN "id" TYPE varchar(50) USING id::varchar(50);
        ALTER TABLE "public"."offerings_pricing" ALTER COLUMN "id" SET DEFAULT ('prc_'::text || nextval('public.offerings_pricing_id_seq'::regclass));
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."coupons" ALTER COLUMN "id" TYPE varchar(50) USING id::varchar(50);
        ALTER TABLE "public"."coupons" ALTER COLUMN "id" SET DEFAULT ('cpn_'::text || nextval('public.coupons_id_seq'::regclass));
      EXCEPTION WHEN OTHERS THEN null; END $$;

      -- Ensure columns on existing coupons table if created in earlier runs
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "created_by_id" varchar(50);
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "description" text;
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "max_discount_paise" bigint;
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "min_order_paise" bigint DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "max_uses" integer;
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "used_count" integer DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "applicable_item_types" jsonb DEFAULT '[]'::jsonb NOT NULL;
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "valid_from" timestamp with time zone;
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "valid_until" timestamp with time zone;
      ALTER TABLE "public"."coupons" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;

      DO $$ BEGIN
        ALTER TABLE "public"."coupons" ADD CONSTRAINT "uq_coupons_code" UNIQUE ("code");
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."offerings_pricing" ADD CONSTRAINT "uq_offerings_pricing_item" UNIQUE ("item_type", "item_id");
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."orders" ADD CONSTRAINT "fk_orders_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."order_items" ADD CONSTRAINT "fk_order_items_order" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."coupons" ADD CONSTRAINT "fk_coupons_creator" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      CREATE INDEX IF NOT EXISTS "idx_orders_user" ON "public"."orders" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_orders_status" ON "public"."orders" ("status");
      CREATE INDEX IF NOT EXISTS "idx_orders_number" ON "public"."orders" ("order_number");
      CREATE INDEX IF NOT EXISTS "idx_orders_rzp" ON "public"."orders" ("razorpay_order_id");
      CREATE INDEX IF NOT EXISTS "idx_orders_created_at" ON "public"."orders" ("created_at" DESC);
      CREATE INDEX IF NOT EXISTS "idx_order_items_order" ON "public"."order_items" ("order_id");
      CREATE INDEX IF NOT EXISTS "idx_order_items_item" ON "public"."order_items" ("item_type", "item_id");
      CREATE INDEX IF NOT EXISTS "idx_offerings_pricing_item" ON "public"."offerings_pricing" ("item_type", "item_id");
      CREATE INDEX IF NOT EXISTS "idx_offerings_pricing_is_active" ON "public"."offerings_pricing" ("is_active");
      CREATE INDEX IF NOT EXISTS "idx_coupons_code" ON "public"."coupons" ("code");
      CREATE INDEX IF NOT EXISTS "idx_coupons_is_active" ON "public"."coupons" ("is_active");
    `);

    // 6. Projects, Sub-Projects & Tasks DDL
    await execSqlSafe("projects_tasks", `
      CREATE TABLE IF NOT EXISTS "public"."projects" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('proj_'::text || nextval('public.projects_id_seq'::regclass)) NOT NULL,
        "code" varchar(50) NOT NULL,
        "name" varchar(255) NOT NULL,
        "description" text,
        "department_id" varchar(50),
        "lead_id" varchar(50),
        "created_by_id" varchar(50),
        "status" "public"."project_status" DEFAULT 'ACTIVE' NOT NULL,
        "priority" "public"."task_priority" DEFAULT 'MEDIUM' NOT NULL,
        "is_hidden" boolean DEFAULT false NOT NULL,
        "start_date" timestamp with time zone,
        "target_end_date" timestamp with time zone,
        "completed_at" timestamp with time zone,
        "color" varchar(30) DEFAULT '#6366f1' NOT NULL,
        "icon" varchar(50) DEFAULT 'folder' NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "uq_projects_code" UNIQUE("code")
      );

      ALTER TABLE "public"."projects" ADD COLUMN IF NOT EXISTS "is_hidden" boolean DEFAULT false NOT NULL;
      CREATE INDEX IF NOT EXISTS "idx_projects_is_hidden" ON "public"."projects" ("is_hidden");

      CREATE TABLE IF NOT EXISTS "public"."sub_projects" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('sproj_'::text || nextval('public.sub_projects_id_seq'::regclass)) NOT NULL,
        "project_id" varchar(50) NOT NULL,
        "name" varchar(255) NOT NULL,
        "description" text,
        "lead_id" varchar(50),
        "status" "public"."sub_project_status" DEFAULT 'TODO' NOT NULL,
        "order_index" integer DEFAULT 0 NOT NULL,
        "start_date" timestamp with time zone,
        "target_end_date" timestamp with time zone,
        "completed_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      ALTER TABLE "public"."tasks" ADD COLUMN IF NOT EXISTS "project_id" varchar(50);
      ALTER TABLE "public"."tasks" ADD COLUMN IF NOT EXISTS "sub_project_id" varchar(50);

      DO $$ BEGIN
        ALTER TABLE "public"."projects" ADD CONSTRAINT "fk_projects_department" FOREIGN KEY ("department_id") REFERENCES "public"."team_departments"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."projects" ADD CONSTRAINT "fk_projects_lead" FOREIGN KEY ("lead_id") REFERENCES "public"."users"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."projects" ADD CONSTRAINT "fk_projects_creator" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."sub_projects" ADD CONSTRAINT "fk_sub_projects_project" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."sub_projects" ADD CONSTRAINT "fk_sub_projects_lead" FOREIGN KEY ("lead_id") REFERENCES "public"."users"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."tasks" ADD CONSTRAINT "fk_tasks_project" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."tasks" ADD CONSTRAINT "fk_tasks_sub_project" FOREIGN KEY ("sub_project_id") REFERENCES "public"."sub_projects"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      CREATE INDEX IF NOT EXISTS "idx_projects_dept" ON "public"."projects" ("department_id");
      CREATE INDEX IF NOT EXISTS "idx_projects_status" ON "public"."projects" ("status");
      CREATE INDEX IF NOT EXISTS "idx_projects_lead" ON "public"."projects" ("lead_id");
      CREATE INDEX IF NOT EXISTS "idx_sub_projects_project" ON "public"."sub_projects" ("project_id");
      CREATE INDEX IF NOT EXISTS "idx_sub_projects_status" ON "public"."sub_projects" ("status");
      CREATE INDEX IF NOT EXISTS "idx_tasks_project" ON "public"."tasks" ("project_id");
      CREATE INDEX IF NOT EXISTS "idx_tasks_sub_project" ON "public"."tasks" ("sub_project_id");
    `);

    // 6B. Roadshow Presentations & Live Sessions DDL
    await execSqlSafe("presentations_and_sessions", `
      CREATE SEQUENCE IF NOT EXISTS "public"."presentations_id_seq";
      CREATE SEQUENCE IF NOT EXISTS "public"."presentation_sessions_id_seq";
      CREATE SEQUENCE IF NOT EXISTS "public"."presentation_leads_id_seq";

      CREATE TABLE IF NOT EXISTS "public"."presentations" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('pres_'::text || nextval('public.presentations_id_seq'::regclass)) NOT NULL,
        "college_id" varchar(50),
        "college_name" varchar(200),
        "title" varchar(255) NOT NULL,
        "description" text,
        "theme" varchar(50) DEFAULT 'dark' NOT NULL,
        "slides" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "is_active" boolean DEFAULT true NOT NULL,
        "created_by_id" varchar(50),
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE TABLE IF NOT EXISTS "public"."presentation_sessions" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('sess_'::text || nextval('public.presentation_sessions_id_seq'::regclass)) NOT NULL,
        "presentation_id" varchar(50) NOT NULL,
        "college_id" varchar(50) NOT NULL,
        "college_name" varchar(200),
        "session_code" varchar(20) NOT NULL,
        "status" "public"."session_status" DEFAULT 'DRAFT' NOT NULL,
        "current_slide_index" integer DEFAULT 0 NOT NULL,
        "is_quiz_active" boolean DEFAULT false NOT NULL,
        "is_answer_revealed" boolean DEFAULT false NOT NULL,
        "is_leaderboard_active" boolean DEFAULT false NOT NULL,
        "quiz_started_at" timestamp with time zone,
        "quiz_time_limit" integer DEFAULT 30 NOT NULL,
        "active_attendees_count" integer DEFAULT 0 NOT NULL,
        "started_at" timestamp with time zone,
        "ended_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE TABLE IF NOT EXISTS "public"."presentation_leads" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('lead_'::text || nextval('public.presentation_leads_id_seq'::regclass)) NOT NULL,
        "session_id" varchar(50) NOT NULL,
        "college_id" varchar(50),
        "user_id" varchar(50),
        "phone" varchar(20) NOT NULL,
        "name" varchar(150),
        "email" varchar(255),
        "branch" varchar(100),
        "year_of_study" varchar(50),
        "total_score" integer DEFAULT 0 NOT NULL,
        "rank" integer,
        "streak" integer DEFAULT 0 NOT NULL,
        "responses" jsonb DEFAULT '{}'::jsonb NOT NULL,
        "joined_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE INDEX IF NOT EXISTS "idx_presentations_is_active" ON "public"."presentations" ("is_active");
      CREATE INDEX IF NOT EXISTS "idx_presentations_college" ON "public"."presentations" ("college_id");
      CREATE INDEX IF NOT EXISTS "idx_sessions_code" ON "public"."presentation_sessions" ("session_code");
      CREATE INDEX IF NOT EXISTS "idx_sessions_presentation" ON "public"."presentation_sessions" ("presentation_id");
      CREATE INDEX IF NOT EXISTS "idx_sessions_college" ON "public"."presentation_sessions" ("college_id");
      CREATE INDEX IF NOT EXISTS "idx_presentation_leads_session" ON "public"."presentation_leads" ("session_id");
      CREATE INDEX IF NOT EXISTS "idx_presentation_leads_phone" ON "public"."presentation_leads" ("phone");
    `);

    // 7. IAPT NAIN & CRM Leads
    await execSqlSafe("iapt_and_leads", `
      CREATE TABLE IF NOT EXISTS "public"."iapt_nain_registrations" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('nain_'::text || nextval('public.iapt_nain_registrations_id_seq'::regclass)) NOT NULL,
        "user_id" varchar(50) NOT NULL,
        "name" varchar(150) NOT NULL,
        "phone" varchar(20) NOT NULL,
        "category" varchar(100) NOT NULL,
        "institution" varchar(255) NOT NULL,
        "city_state" varchar(150) NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "uq_iapt_nain_user_id" UNIQUE("user_id")
      );

      DO $$ BEGIN
        ALTER TABLE "public"."iapt_nain_registrations" ADD CONSTRAINT "fk_iapt_nain_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      CREATE INDEX IF NOT EXISTS "idx_iapt_nain_phone" ON "public"."iapt_nain_registrations" ("phone");
      CREATE INDEX IF NOT EXISTS "idx_iapt_nain_institution" ON "public"."iapt_nain_registrations" ("institution");

      CREATE TABLE IF NOT EXISTS "public"."leads" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('lead_'::text || nextval('public.leads_id_seq'::regclass)) NOT NULL,
        "name" varchar(150) NOT NULL,
        "phone" varchar(20) NOT NULL,
        "email" varchar(255),
        "user_id" varchar(50),
        "college_id" varchar(50),
        "college_name" varchar(200),
        "branch" varchar(100),
        "year_of_study" varchar(50),
        "assigned_to_user_id" varchar(50),
        "quality" "public"."lead_quality" DEFAULT 'WARM' NOT NULL,
        "status" "public"."lead_status" DEFAULT 'NEW' NOT NULL,
        "source" "public"."lead_source" DEFAULT 'COLLEGE_DRIVE' NOT NULL,
        "source_details" jsonb DEFAULT '{}'::jsonb NOT NULL,
        "call_count" integer DEFAULT 0 NOT NULL,
        "last_call_at" timestamp with time zone,
        "next_call_at" timestamp with time zone,
        "converted_at" timestamp with time zone,
        "conversion_value_paise" bigint DEFAULT 0 NOT NULL,
        "notes" text,
        "tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "created_by_id" varchar(50),
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      ALTER TABLE "public"."leads" ADD COLUMN IF NOT EXISTS "user_id" varchar(50);
      ALTER TABLE "public"."leads" ADD COLUMN IF NOT EXISTS "sub_status" varchar(100);
      CREATE INDEX IF NOT EXISTS "idx_leads_sub_status" ON "public"."leads" ("sub_status");

      CREATE TABLE IF NOT EXISTS "public"."lead_call_logs" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('clog_'::text || nextval('public.lead_call_logs_id_seq'::regclass)) NOT NULL,
        "lead_id" varchar(50) NOT NULL,
        "caller_user_id" varchar(50) NOT NULL,
        "caller_name" varchar(150) NOT NULL,
        "call_duration_seconds" integer DEFAULT 0 NOT NULL,
        "outcome" "public"."lead_call_outcome" NOT NULL,
        "sub_status" varchar(100),
        "notes" text NOT NULL,
        "previous_quality" "public"."lead_quality",
        "new_quality" "public"."lead_quality",
        "previous_status" "public"."lead_status",
        "new_status" "public"."lead_status",
        "scheduled_next_call_at" timestamp with time zone,
        "recording_url" text,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      ALTER TABLE "public"."lead_call_logs" ADD COLUMN IF NOT EXISTS "sub_status" varchar(100);

      DO $$ BEGIN
        ALTER TABLE "public"."leads" ADD CONSTRAINT "fk_leads_user_account" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."leads" ADD CONSTRAINT "fk_leads_college_ref" FOREIGN KEY ("college_id") REFERENCES "public"."colleges"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."leads" ADD CONSTRAINT "fk_leads_assigned_user" FOREIGN KEY ("assigned_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."leads" ADD CONSTRAINT "fk_leads_creator_user" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."lead_call_logs" ADD CONSTRAINT "fk_call_logs_lead" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      DO $$ BEGIN
        ALTER TABLE "public"."lead_call_logs" ADD CONSTRAINT "fk_call_logs_caller" FOREIGN KEY ("caller_user_id") REFERENCES "public"."users"("id") ON DELETE cascade;
      EXCEPTION WHEN OTHERS THEN null; END $$;

      CREATE INDEX IF NOT EXISTS "idx_leads_phone" ON "public"."leads" ("phone");
      CREATE INDEX IF NOT EXISTS "idx_leads_user" ON "public"."leads" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_leads_college" ON "public"."leads" ("college_id");
      CREATE INDEX IF NOT EXISTS "idx_leads_branch" ON "public"."leads" ("branch");
      CREATE INDEX IF NOT EXISTS "idx_leads_assigned_to" ON "public"."leads" ("assigned_to_user_id");
      CREATE INDEX IF NOT EXISTS "idx_leads_quality" ON "public"."leads" ("quality");
      CREATE INDEX IF NOT EXISTS "idx_leads_status" ON "public"."leads" ("status");
      CREATE INDEX IF NOT EXISTS "idx_leads_next_call" ON "public"."leads" ("next_call_at");
      CREATE INDEX IF NOT EXISTS "idx_leads_created_at" ON "public"."leads" ("created_at" DESC);
      CREATE INDEX IF NOT EXISTS "idx_call_logs_lead" ON "public"."lead_call_logs" ("lead_id");
      CREATE INDEX IF NOT EXISTS "idx_call_logs_caller" ON "public"."lead_call_logs" ("caller_user_id");
      CREATE INDEX IF NOT EXISTS "idx_call_logs_created_at" ON "public"."lead_call_logs" ("created_at" DESC);

      -- EOD Logs
      CREATE SEQUENCE IF NOT EXISTS "public"."daily_eod_logs_id_seq";
      CREATE TABLE IF NOT EXISTS "public"."daily_eod_logs" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('eod_'::text || nextval('public.daily_eod_logs_id_seq'::regclass)) NOT NULL,
        "user_id" varchar(50) NOT NULL,
        "log_date" varchar(10) NOT NULL,
        "completed_summary" text NOT NULL,
        "plan_tomorrow" text NOT NULL,
        "blockers" text,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      ALTER TABLE "public"."daily_eod_logs" ADD COLUMN IF NOT EXISTS "completed_summary" text;
      ALTER TABLE "public"."daily_eod_logs" ADD COLUMN IF NOT EXISTS "plan_tomorrow" text;
      ALTER TABLE "public"."daily_eod_logs" ADD COLUMN IF NOT EXISTS "blockers" text;
    `);

    const isProd = process.env.NODE_ENV === "production";
    const defaultCourseStatus = isProd ? "DRAFT" : "PUBLISHED";
    const defaultIsPublic = !isProd;

    // 8. Canonical SEO Offerings Seed (offerings_pricing)
    await execSqlSafe("seed_offerings_pricing", `
      DELETE FROM "public"."offerings_pricing" WHERE "item_id" IN ('mgmt-p2', 'mgmt-p3', 'mgmt-common');
      
      INSERT INTO "public"."offerings_pricing" (
        "item_type", "item_id", "title", "description", "price_paise", "mrp_paise", "is_active", "is_public"
      ) VALUES 
        ('WORKSHOP', 'AI_MASTERCLASS_2026', 'AI Revolution & Agentic Engineering Masterclass', 'Comprehensive workshop on AI Agents, Deep Learning & Autonomous systems', 3900, 99900, true, ${defaultIsPublic}),
        ('PATHWAY', 'cs-genai', 'Generative AI Engineering', 'From data handling and backend engineering through classical NLP, sequence models, Transformers, and RAG into LLMOps and Agentic AI systems.', 299900, 999900, true, ${defaultIsPublic}),
        ('PATHWAY', 'cs-agentic', 'AI Agent Engineering', 'From fundamentals of AI agents to designing, building, evaluating, and deploying a production-grade multi-agent system through a single progressive build.', 299900, 999900, true, ${defaultIsPublic}),
        ('PATHWAY', 'cs-p1', 'Machine Learning in Production: MLOps Engineering', 'Production ML pipelines, PyTorch deep learning, FastAPI model serving, Docker MLOps, and Generative AI/RAG.', 299900, 999900, true, ${defaultIsPublic}),
        ('PATHWAY', 'cs-common', 'AI Entrepreneurship & Business Innovation', 'Structured incubator track teaching students how to convert AI technical capability into commercial startups.', 59900, 299900, true, ${defaultIsPublic}),
        ('PATHWAY', 'sci-p1', 'Scientific Machine Learning for Basic Sciences (BSc Physics | BSc Maths)', 'Core progression: Mathematics → Python → Scientific Computing → Machine Learning → Deep Learning → Scientific AI → Capstone. Physics-Informed Neural Networks.', 299900, 899900, true, ${defaultIsPublic}),
        ('PATHWAY', 'sci-p2', 'Mathematics + AI / Computational Intelligence', 'Mathematics-oriented pathway focusing on optimization theory, statistical learning, and computational algorithms.', 150000, 599900, true, ${defaultIsPublic}),
        ('PATHWAY', 'mgmt-p1', 'Business Analytics & Data Engineering', 'Advanced Excel, SQL, modern data engineering (ETL, Parquet, DuckDB), Power BI, and Generative AI.', 200000, 699900, true, ${defaultIsPublic}),
        ('PATHWAY', 'arts-p1', 'Applied AI for Humanities, Research & Careers', 'Prompt engineering, AI research methods, automated content, executive communication, and career acceleration.', 99900, 399900, true, ${defaultIsPublic})
      ON CONFLICT ("item_type", "item_id") DO NOTHING;
    `);

    // 9. Foundational Flagship Courses Sync & Legacy Clean
    await execSqlSafe("seed_foundational_courses", `
      DELETE FROM "public"."pathway_categories" WHERE "pathway_id" IN ('pwy_1', 'pwy_2', 'pwy_3');
      DELETE FROM "public"."pathway_colleges" WHERE "pathway_id" IN ('pwy_1', 'pwy_2', 'pwy_3');
      DELETE FROM "public"."pathway_courses" WHERE "pathway_id" IN ('pwy_1', 'pwy_2', 'pwy_3');
      UPDATE "public"."enrollments" SET "pathway_id" = NULL WHERE "pathway_id" IN ('pwy_1', 'pwy_2', 'pwy_3');
      UPDATE "public"."payments" SET "pathway_id" = NULL WHERE "pathway_id" IN ('pwy_1', 'pwy_2', 'pwy_3');
      DELETE FROM "public"."pathways" WHERE "id" IN ('pwy_1', 'pwy_2', 'pwy_3');

      DELETE FROM "public"."pathway_courses" WHERE "course_id" IN ('crs_1', 'crs_2', 'crs_3', 'crs_4', 'crs_5', 'crs_6', 'crs_cs_ai', 'crs_sci_math', 'crs_commerce_mgmt', 'crs_humanities_arts', 'mgmt-p2', 'mgmt-p3', 'mgmt-common', 'cs-p2', 'cs-p3', 'crs_cs-genai', 'crs_cs-agentic', 'crs_cs-p1', 'crs_cs-common', 'crs_sci-p1', 'crs_sci-p2', 'crs_mgmt-p1', 'crs_arts-p1');
      DELETE FROM "public"."course_modules" WHERE "course_id" IN ('crs_1', 'crs_2', 'crs_3', 'crs_4', 'crs_5', 'crs_6', 'crs_cs_ai', 'crs_sci_math', 'crs_commerce_mgmt', 'crs_humanities_arts', 'mgmt-p2', 'mgmt-p3', 'mgmt-common', 'cs-p2', 'cs-p3', 'crs_cs-genai', 'crs_cs-agentic', 'crs_cs-p1', 'crs_cs-common', 'crs_sci-p1', 'crs_sci-p2', 'crs_mgmt-p1', 'crs_arts-p1') OR "module_id" IN ('mod_1', 'mod_2', 'mod_3', 'mod_4', 'mod_5', 'mod_6', 'mod_7', 'mod_8');
      DELETE FROM "public"."module_lessons" WHERE "module_id" IN ('mod_1', 'mod_2', 'mod_3', 'mod_4', 'mod_5', 'mod_6', 'mod_7', 'mod_8') OR "lesson_id" IN ('les_1', 'les_2', 'les_3', 'les_4', 'les_5', 'les_6', 'les_7', 'les_8');
      DELETE FROM "public"."lessons" WHERE "id" IN ('les_1', 'les_2', 'les_3', 'les_4', 'les_5', 'les_6', 'les_7', 'les_8');
      UPDATE "public"."modules"
      SET "title" = 'Week 1: What is an AI Agent?'
      WHERE ("title" ILIKE '%What is Agent%' OR "title" ILIKE '%What is an Agent%')
        AND "title" != 'Week 1: What is an AI Agent?';

      INSERT INTO "public"."courses" ("id", "title", "slug", "short_description", "price_paise", "mrp_paise", "status", "metadata", "is_active")
      VALUES 
        ('cs-agentic', 'AI Agent Engineering', 'cs-agentic', 'Design and deploy autonomous AI agents with reasoning loops, dynamic tool calling, stateful graphs in LangGraph, multi-agent swarms with CrewAI, and Model Context Protocol (MCP).', 299900, 999900, '${defaultCourseStatus}'::content_status, '{"group": "group-1", "pathwayId": "cs-agentic", "badge": "GROUP 01 • PATHWAY 02", "shortName": "CS & IT: Agentic AI"}'::jsonb, TRUE),
        ('cs-genai', 'Generative AI Engineering', 'cs-genai', 'From Foundations to Agentic AI: Data Engineering, AI Backend Systems, Modern NLP, Transformer Architectures, RAG Systems, and Production Multi-Agent Swarms.', 299900, 999900, '${defaultCourseStatus}'::content_status, '{"group": "group-1", "pathwayId": "cs-genai", "badge": "GROUP 01 • PATHWAY 01", "shortName": "CS & IT: Gen AI"}'::jsonb, TRUE)
      ON CONFLICT ("id") DO NOTHING;

      INSERT INTO "public"."coupons" ("code", "description", "discount_type", "discount_value", "min_order_paise", "max_discount_paise", "max_uses", "applicable_item_ids", "is_active")
      VALUES 
        ('UNISOLE20', 'Official Campus Launch 20% Discount (All Courses)', 'PERCENTAGE'::discount_type, 20, 0, 200000, 1000, '[]'::jsonb, TRUE),
        ('EARLYBIRD500', 'Early Bird Flat ₹500 Discount on Flagship Engineering & Analytics Tracks', 'FLAT'::discount_type, 50000, 100000, NULL, 500, '["cs-p1", "cs-p2", "cs-p3", "mgmt-p1", "mgmt-p3"]'::jsonb, TRUE)
      ON CONFLICT ("code") DO NOTHING;
    `);

    // 14. Forms and Form Responses (idempotently migrate legacy surveys -> forms)
    await execSqlSafe("form_tables_migrate_and_create", `
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'surveys')
           AND NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'forms') THEN
          ALTER TABLE "public"."surveys" RENAME TO "forms";
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'survey_responses')
           AND NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'form_responses') THEN
          ALTER TABLE "public"."survey_responses" RENAME TO "form_responses";
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'form_responses' AND column_name = 'survey_id') THEN
          ALTER TABLE "public"."form_responses" RENAME COLUMN "survey_id" TO "form_id";
        END IF;
      END $$;

      CREATE TABLE IF NOT EXISTS "public"."forms" (
        "id" VARCHAR(50) PRIMARY KEY,
        "slug" VARCHAR(100) UNIQUE NOT NULL,
        "title" VARCHAR(255) NOT NULL,
        "description" TEXT,
        "schema" JSONB DEFAULT '{}'::jsonb NOT NULL,
        "is_active" BOOLEAN DEFAULT true NOT NULL,
        "metadata" JSONB DEFAULT '{}'::jsonb,
        "created_at" TIMESTAMPTZ DEFAULT NOW() NOT NULL,
        "updated_at" TIMESTAMPTZ DEFAULT NOW() NOT NULL
      );

      CREATE TABLE IF NOT EXISTS "public"."form_responses" (
        "id" VARCHAR(50) PRIMARY KEY,
        "form_id" VARCHAR(50) NOT NULL REFERENCES "public"."forms"("id") ON DELETE CASCADE,
        "user_id" VARCHAR(50),
        "lead_id" VARCHAR(50),
        "name" VARCHAR(255),
        "phone" VARCHAR(50),
        "email" VARCHAR(255),
        "college_name" VARCHAR(255),
        "college_id" VARCHAR(50),
        "stream" VARCHAR(100),
        "year_of_study" VARCHAR(50),
        "answers" JSONB DEFAULT '{}'::jsonb NOT NULL,
        "metadata" JSONB DEFAULT '{}'::jsonb,
        "created_at" TIMESTAMPTZ DEFAULT NOW() NOT NULL,
        "updated_at" TIMESTAMPTZ DEFAULT NOW() NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_forms_slug ON "public"."forms"("slug");
      CREATE INDEX IF NOT EXISTS idx_form_responses_form ON "public"."form_responses"("form_id");
      CREATE INDEX IF NOT EXISTS idx_form_responses_user ON "public"."form_responses"("user_id");
      CREATE INDEX IF NOT EXISTS idx_form_responses_lead ON "public"."form_responses"("lead_id");
      CREATE INDEX IF NOT EXISTS idx_form_responses_phone ON "public"."form_responses"("phone");
      CREATE INDEX IF NOT EXISTS idx_form_responses_college ON "public"."form_responses"("college_name");
      CREATE INDEX IF NOT EXISTS idx_form_responses_stream ON "public"."form_responses"("stream");
      CREATE INDEX IF NOT EXISTS idx_form_responses_created ON "public"."form_responses"("created_at" DESC);
    `);

    // 15. Auto-seed Student Skills Form definition if not already present
    try {
      const surveyJson = JSON.stringify(studentSurveySchema).replace(/'/g, "''");
      await execSqlSafe("form_default_seed", `
        INSERT INTO "public"."forms" ("id", "slug", "title", "description", "schema", "is_active", "metadata", "created_at", "updated_at")
        VALUES (
          'srv_student_skills_2026',
          '${studentSurveySchema.slug}',
          '${studentSurveySchema.title.replace(/'/g, "''")}',
          '${studentSurveySchema.description.replace(/'/g, "''")}',
          '${surveyJson}'::jsonb,
          TRUE,
          '{"category": "CAREER_ASPIRATIONS", "origin": "GOOGLE_FORM_MIGRATION", "formType": "LEGACY_SURVEY"}'::jsonb,
          NOW(),
          NOW()
        )
        ON CONFLICT ("slug") DO NOTHING
      `);
    } catch (e) {
      console.warn("[DB-INIT] Warning seeding default survey:", e);
    }

    // 16. Backfill existing survey responders to SURVEY acquisition source
    try {
      await execSqlSafe("survey_responders_sync", `
        UPDATE "public"."users"
        SET "signup_source" = 'SURVEY'
        WHERE "id" IN (SELECT DISTINCT "user_id" FROM "public"."survey_responses" WHERE "user_id" IS NOT NULL)
           OR "phone" IN (SELECT DISTINCT "phone" FROM "public"."survey_responses" WHERE "phone" IS NOT NULL);

        UPDATE "public"."leads"
        SET "source" = 'SURVEY'
        WHERE "phone" IN (SELECT DISTINCT "phone" FROM "public"."survey_responses" WHERE "phone" IS NOT NULL);
      `);
    } catch (e) {
      console.warn("[DB-INIT] Warning syncing survey responders:", e);
    }

    // 17. Seed & Sync Canonical SEO Course Offerings into offerings_pricing table
    try {
      const syncResult = await pricingService.syncCanonicalOfferings();
      console.log(`[DB-INIT] ✅ Seeded & synchronized canonical SEO offerings: ${syncResult.total} total (${syncResult.inserted} newly added, ${syncResult.updated} verified).`);
    } catch (e) {
      console.warn("[DB-INIT] Warning syncing canonical offerings:", e);
    }

    // 18. LMS Tables (lesson_progress, submissions, notes)
    await execSqlSafe("lms_tables", `
      CREATE TABLE IF NOT EXISTS "public"."lesson_progress" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('prog_'::text || gen_random_uuid()),
        "user_id" varchar(50) NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
        "pathway_id" varchar(100) NOT NULL,
        "lesson_id" varchar(100) NOT NULL,
        "completed" boolean DEFAULT false NOT NULL,
        "watched_duration_seconds" integer DEFAULT 0 NOT NULL,
        "completed_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "uq_user_lesson" UNIQUE("user_id", "lesson_id")
      );

      ALTER TABLE "public"."lesson_progress" ADD COLUMN IF NOT EXISTS "pathway_id" varchar(50);
      ALTER TABLE "public"."lesson_progress" ADD COLUMN IF NOT EXISTS "is_completed" boolean DEFAULT true;
      ALTER TABLE "public"."lesson_progress" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;
      UPDATE "public"."lesson_progress" SET "is_completed" = "completed" WHERE "is_completed" IS NULL;

      CREATE TABLE IF NOT EXISTS "public"."submissions" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('sub_'::text || gen_random_uuid()),
        "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
        "lesson_id" varchar(50),
        "assignment_id" varchar(50),
        "pathway_id" varchar(50),
        "mentor_id" varchar(50),
        "type" varchar(50) DEFAULT 'assignment' NOT NULL,
        "title" varchar(255),
        "submission_url" text,
        "submission_text" text,
        "code_snippet" text,
        "video_url" text,
        "score" integer,
        "max_score" integer DEFAULT 100,
        "status" varchar(50) DEFAULT 'SUBMITTED' NOT NULL,
        "mentor_feedback" text,
        "evaluated_at" timestamp with time zone,
        "metadata" jsonb DEFAULT '{}'::jsonb,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "lesson_id" varchar(50);
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "assignment_id" varchar(50);
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "pathway_id" varchar(50);
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "mentor_id" varchar(50);
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "title" varchar(255);
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "submission_url" text;
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "submission_text" text;
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "code_snippet" text;
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "video_url" text;
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "mentor_feedback" text;
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "evaluated_at" timestamp with time zone;
      ALTER TABLE "public"."submissions" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;

      CREATE TABLE IF NOT EXISTS "public"."notes" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('note_'::text || gen_random_uuid()),
        "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
        "pathway_id" varchar(100) NOT NULL,
        "lesson_id" varchar(100),
        "lesson_title" varchar(255),
        "content" text NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE INDEX IF NOT EXISTS "idx_lesson_progress_user" ON "public"."lesson_progress" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_lesson_progress_pathway" ON "public"."lesson_progress" ("pathway_id");
      CREATE INDEX IF NOT EXISTS "idx_lesson_progress_user_pathway" ON "public"."lesson_progress" ("user_id", "pathway_id");
      CREATE INDEX IF NOT EXISTS "idx_submissions_user" ON "public"."submissions" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_submissions_pathway" ON "public"."submissions" ("pathway_id");
      CREATE INDEX IF NOT EXISTS "idx_submissions_user_pathway" ON "public"."submissions" ("user_id", "pathway_id");
      CREATE INDEX IF NOT EXISTS "idx_submissions_created_at" ON "public"."submissions" ("created_at" DESC);
      CREATE INDEX IF NOT EXISTS "idx_enrollments_user_pathway" ON "public"."enrollments" ("user_id", "pathway_id");
      CREATE INDEX IF NOT EXISTS "idx_users_role_created" ON "public"."users" ("role", "created_at" DESC);
      CREATE INDEX IF NOT EXISTS "idx_calendar_events_time_range" ON "public"."calendar_events" ("start_time", "end_time");
      CREATE INDEX IF NOT EXISTS "idx_notes_user" ON "public"."notes" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_notes_pathway" ON "public"."notes" ("pathway_id");

      -- Users email & avatar extension
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "email" varchar(255);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "avatar" text;

      -- Mentorship and Cohort tables
      CREATE TABLE IF NOT EXISTS "public"."mentors" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('mnt_'::text || gen_random_uuid()),
        "user_id" varchar(50) NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
        "specialization" varchar(255),
        "bio" text,
        "office_hours" varchar(255),
        "is_active" boolean DEFAULT true NOT NULL,
        "metadata" jsonb DEFAULT '{}'::jsonb,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE TABLE IF NOT EXISTS "public"."mentor_mentees" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('mm_'::text || gen_random_uuid()),
        "mentor_id" varchar(50) NOT NULL,
        "mentee_id" varchar(50) NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
        "course_id" varchar(50),
        "pathway_id" varchar(50),
        "status" varchar(50) DEFAULT 'ACTIVE' NOT NULL,
        "metadata" jsonb DEFAULT '{}'::jsonb,
        "assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE INDEX IF NOT EXISTS "idx_mentors_user" ON "public"."mentors" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_mentor_mentees_mentor" ON "public"."mentor_mentees" ("mentor_id");
      CREATE INDEX IF NOT EXISTS "idx_mentor_mentees_mentee" ON "public"."mentor_mentees" ("mentee_id");

      -- 19. SSO Codes for single-use secure cross-portal session handoff
      CREATE TABLE IF NOT EXISTS "public"."sso_codes" (
        "id" varchar(50) PRIMARY KEY DEFAULT ('sso_'::text || gen_random_uuid()),
        "code_hash" varchar(64) NOT NULL,
        "user_id" varchar(50) NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
        "expires_at" timestamp with time zone NOT NULL,
        "used_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS "uq_sso_codes_code_hash" ON "public"."sso_codes" ("code_hash");
      CREATE INDEX IF NOT EXISTS "idx_sso_codes_user_id" ON "public"."sso_codes" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_sso_codes_expires_at" ON "public"."sso_codes" ("expires_at");

      CREATE TABLE IF NOT EXISTS "public"."student_course_state" (
        "id" varchar(120) PRIMARY KEY,
        "user_id" varchar(50) NOT NULL,
        "pathway_id" varchar(100) NOT NULL,
        "last_module_id" varchar(50),
        "last_opened_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS "uq_student_course_state_user_pathway"
        ON "public"."student_course_state" ("user_id", "pathway_id");
    `);

    // 18a. Google Drive Storage & Assignment Submissions Tables
    await execSqlSafe("drive_storage_columns", `
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "drive_folder_id" varchar(120);
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "assignment_attachment" jsonb;
      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "lesson_resources" jsonb DEFAULT '[]'::jsonb NOT NULL;
    `);

    await execSqlSafe("lesson_assignment_submissions_table", `
      CREATE TABLE IF NOT EXISTS "public"."lesson_assignment_submissions" (
        "id" varchar(50) PRIMARY KEY,
        "student_id" varchar(50) NOT NULL,
        "assignment_id" varchar(50) NOT NULL,
        "text" text,
        "attempt_count" integer DEFAULT 1 NOT NULL,
        "files" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "review_status" varchar(20) DEFAULT 'NOT_REVIEWED' NOT NULL,
        "admin_comment" text,
        "reviewed_by" varchar(50),
        "reviewed_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_lesson_assignment_submissions_student_assignment"
        ON "public"."lesson_assignment_submissions" ("student_id", "assignment_id");
      CREATE INDEX IF NOT EXISTS "idx_lesson_assignment_submissions_assignment"
        ON "public"."lesson_assignment_submissions" ("assignment_id");
      CREATE INDEX IF NOT EXISTS "idx_lesson_assignment_submissions_student"
        ON "public"."lesson_assignment_submissions" ("student_id");
      CREATE INDEX IF NOT EXISTS "idx_lesson_assignment_submissions_status"
        ON "public"."lesson_assignment_submissions" ("review_status");
      CREATE INDEX IF NOT EXISTS "idx_lesson_assignment_submissions_assignment_status_updated"
        ON "public"."lesson_assignment_submissions" ("assignment_id", "review_status", "updated_at" DESC);
      CREATE INDEX IF NOT EXISTS "idx_submissions_status_created"
        ON "public"."submissions" ("status", "created_at" DESC);
      ALTER TABLE "public"."lesson_assignment_submissions"
        ADD COLUMN IF NOT EXISTS "links" jsonb DEFAULT '[]'::jsonb NOT NULL;
    `);

    // 18c. Lesson Transcripts & AI Generations (idempotent, additive)
    await execSqlSafe("lesson_transcripts_and_ai_generations", `
      CREATE TABLE IF NOT EXISTS "public"."lesson_transcripts" (
        "id" varchar(64) PRIMARY KEY NOT NULL,
        "lesson_id" varchar(50) NOT NULL REFERENCES "public"."lessons"("id") ON DELETE CASCADE,
        "version" integer NOT NULL,
        "is_active" boolean DEFAULT true NOT NULL,
        "source_format" varchar(16) NOT NULL,
        "language" varchar(16) DEFAULT 'en' NOT NULL,
        "raw_text" text NOT NULL,
        "normalized_text" text NOT NULL,
        "segments" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "content_hash" varchar(64) NOT NULL,
        "token_estimate" integer NOT NULL,
        "word_count" integer DEFAULT 0 NOT NULL,
        "processed_chunks" jsonb,
        "processing_status" varchar(24) DEFAULT 'PENDING' NOT NULL,
        "processing_error" text,
        "processed_at" timestamptz,
        "created_by" varchar(64),
        "created_at" timestamptz DEFAULT now() NOT NULL,
        CONSTRAINT "uq_lesson_transcripts_lesson_version" UNIQUE ("lesson_id", "version")
      );
      ALTER TABLE "public"."lesson_transcripts" ADD COLUMN IF NOT EXISTS "processed_chunks" jsonb;
      ALTER TABLE "public"."lesson_transcripts" ADD COLUMN IF NOT EXISTS "processing_status" varchar(24) DEFAULT 'PENDING' NOT NULL;
      ALTER TABLE "public"."lesson_transcripts" ADD COLUMN IF NOT EXISTS "processing_error" text;
      ALTER TABLE "public"."lesson_transcripts" ADD COLUMN IF NOT EXISTS "processed_at" timestamptz;
      CREATE INDEX IF NOT EXISTS "idx_lesson_transcripts_lesson"
        ON "public"."lesson_transcripts" ("lesson_id");
      CREATE INDEX IF NOT EXISTS "idx_lesson_transcripts_hash"
        ON "public"."lesson_transcripts" ("content_hash");
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_lesson_transcripts_active_per_lesson"
        ON "public"."lesson_transcripts" ("lesson_id")
        WHERE "is_active" = true;

      CREATE TABLE IF NOT EXISTS "public"."lesson_ai_generations" (
        "id" varchar(64) PRIMARY KEY NOT NULL,
        "lesson_id" varchar(50) NOT NULL REFERENCES "public"."lessons"("id") ON DELETE CASCADE,
        "transcript_id" varchar(64) NOT NULL REFERENCES "public"."lesson_transcripts"("id") ON DELETE CASCADE,
        "content_hash" varchar(64) NOT NULL,
        "generation_type" varchar(32) NOT NULL,
        "status" varchar(24) DEFAULT 'QUEUED' NOT NULL,
        "provider" varchar(32),
        "model" varchar(100),
        "prompt_version" varchar(32) NOT NULL,
        "params" jsonb DEFAULT '{}'::jsonb NOT NULL,
        "params_hash" varchar(64) NOT NULL,
        "output_json" jsonb,
        "edited_json" jsonb,
        "token_usage" jsonb,
        "error_message" text,
        "published_lesson_id" varchar(50),
        "created_by" varchar(64),
        "created_at" timestamptz DEFAULT now() NOT NULL,
        "updated_at" timestamptz DEFAULT now() NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_lesson_ai_gen_lesson"
        ON "public"."lesson_ai_generations" ("lesson_id", "created_at" DESC);
      CREATE INDEX IF NOT EXISTS "idx_lesson_ai_gen_cache"
        ON "public"."lesson_ai_generations" ("content_hash", "generation_type", "prompt_version", "model", "params_hash");
      CREATE INDEX IF NOT EXISTS "idx_lesson_ai_gen_created_at"
        ON "public"."lesson_ai_generations" ("created_at");

      ALTER TABLE "public"."lesson_ai_generations"
        ADD COLUMN IF NOT EXISTS "allow_student_download" boolean DEFAULT false NOT NULL,
        ADD COLUMN IF NOT EXISTS "published_by" varchar(64),
        ADD COLUMN IF NOT EXISTS "published_at" timestamptz,
        ADD COLUMN IF NOT EXISTS "updated_by" varchar(64),
        ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz;

      CREATE INDEX IF NOT EXISTS "idx_lesson_ai_gen_published"
        ON "public"."lesson_ai_generations" ("lesson_id", "generation_type", "status")
        WHERE "status" = 'PUBLISHED' AND "deleted_at" IS NULL;

      CREATE TABLE IF NOT EXISTS "public"."lesson_ai_audit_logs" (
        "id" varchar(64) PRIMARY KEY NOT NULL,
        "lesson_id" varchar(50) NOT NULL,
        "generation_id" varchar(64),
        "generation_type" varchar(32) NOT NULL,
        "action" varchar(24) NOT NULL,
        "actor_id" varchar(64),
        "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
        "created_at" timestamptz DEFAULT now() NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_lesson_ai_audit_lesson"
        ON "public"."lesson_ai_audit_logs" ("lesson_id", "created_at" DESC);
      CREATE INDEX IF NOT EXISTS "idx_lesson_ai_audit_gen"
        ON "public"."lesson_ai_audit_logs" ("generation_id");
    `);

    // 18d. Certificates Verification Registry
    await execSqlSafe("certificates_table", `
      CREATE TABLE IF NOT EXISTS "public"."certificates" (
        "id" varchar(64) PRIMARY KEY NOT NULL,
        "certificate_number" varchar(80) NOT NULL,
        "recipient_name" varchar(200) NOT NULL,
        "description" text NOT NULL,
        "program_name" varchar(200),
        "issued_at" varchar(32),
        "status" varchar(24) DEFAULT 'ACTIVE' NOT NULL,
        "created_by" varchar(64),
        "created_at" timestamptz DEFAULT now() NOT NULL,
        "updated_at" timestamptz DEFAULT now() NOT NULL,
        CONSTRAINT "uq_certificates_number" UNIQUE ("certificate_number")
      );
      CREATE INDEX IF NOT EXISTS "idx_certificates_number"
        ON "public"."certificates" (UPPER("certificate_number"));
    `);

    // 18a. Live Class Attendance Sessions & Records
    await execSqlSafe("live_attendance_tables", `
      CREATE TABLE IF NOT EXISTS "public"."live_attendance_sessions" (
        "id" varchar(50) PRIMARY KEY,
        "pathway_id" varchar(50) NOT NULL,
        "title" varchar(255) NOT NULL,
        "meeting_code" varchar(120),
        "session_date" timestamp with time zone NOT NULL,
        "duration_seconds" integer DEFAULT 0 NOT NULL,
        "source_file_name" varchar(255),
        "source_format" varchar(20) DEFAULT 'CSV' NOT NULL,
        "total_participants_raw" integer DEFAULT 0 NOT NULL,
        "matched_count" integer DEFAULT 0 NOT NULL,
        "unmatched_count" integer DEFAULT 0 NOT NULL,
        "uploaded_by" varchar(50),
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_live_attendance_sessions_pathway"
        ON "public"."live_attendance_sessions" ("pathway_id");
      CREATE INDEX IF NOT EXISTS "idx_live_attendance_sessions_date"
        ON "public"."live_attendance_sessions" ("session_date" DESC);

      CREATE TABLE IF NOT EXISTS "public"."live_attendance_records" (
        "id" varchar(50) PRIMARY KEY,
        "session_id" varchar(50) NOT NULL REFERENCES "public"."live_attendance_sessions" ("id") ON DELETE CASCADE,
        "pathway_id" varchar(50) NOT NULL,
        "student_id" varchar(50) NOT NULL REFERENCES "public"."users" ("id") ON DELETE CASCADE,
        "raw_name" varchar(255),
        "cleaned_name" varchar(255),
        "status" varchar(20) DEFAULT 'PRESENT' NOT NULL,
        "first_seen_at" varchar(64),
        "attended_duration_seconds" integer DEFAULT 0 NOT NULL,
        "attended_percentage" integer DEFAULT 0 NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_live_attendance_session_student"
        ON "public"."live_attendance_records" ("session_id", "student_id");
      CREATE INDEX IF NOT EXISTS "idx_live_attendance_records_student"
        ON "public"."live_attendance_records" ("student_id");
      CREATE INDEX IF NOT EXISTS "idx_live_attendance_records_pathway"
        ON "public"."live_attendance_records" ("pathway_id");

      CREATE TABLE IF NOT EXISTS "public"."smartboard_notes" (
        "id" varchar(64) PRIMARY KEY,
        "student_id" varchar(50) NOT NULL REFERENCES "public"."users" ("id") ON DELETE CASCADE,
        "topic_id" varchar(120),
        "title" varchar(255) NOT NULL,
        "subject" varchar(120),
        "diagram_spec" jsonb DEFAULT '{}'::jsonb NOT NULL,
        "steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "tip" text,
        "summary" text,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_smartboard_notes_student"
        ON "public"."smartboard_notes" ("student_id");

      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "must_change_password" boolean DEFAULT false NOT NULL;
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "password_updated_at" timestamp with time zone;
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "failed_login_count" integer DEFAULT 0 NOT NULL;
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "locked_until" timestamp with time zone;
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "password_expires_at" timestamp with time zone;

      CREATE TABLE IF NOT EXISTS "public"."auth_audit_logs" (
        "id" varchar(64) PRIMARY KEY,
        "actor_user_id" varchar(50),
        "target_user_id" varchar(50),
        "action" varchar(64) NOT NULL,
        "ip" varchar(64),
        "created_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_auth_audit_target"
        ON "public"."auth_audit_logs" ("target_user_id");
      CREATE INDEX IF NOT EXISTS "idx_auth_audit_created"
        ON "public"."auth_audit_logs" ("created_at");

      ALTER TABLE "public"."lessons" ADD COLUMN IF NOT EXISTS "deadline_at" timestamp with time zone;
      ALTER TABLE "public"."lesson_ai_generations" ADD COLUMN IF NOT EXISTS "deadline_at" timestamp with time zone;

      -- One-time idempotent 2-day deadline backfill for existing published assignments & quizzes/MCQs
      UPDATE "public"."lessons"
      SET "deadline_at" = NOW() + INTERVAL '2 days'
      WHERE "status" = 'PUBLISHED'
        AND "is_active" = true
        AND "deadline_at" IS NULL
        AND "created_at" < '2026-12-04T14:00:00Z'::timestamptz
        AND "content" ~* '"(type|contentType)"\s*:\s*"(quiz|mcq|assignment|project|subjective_test|coding_test|video_test)"';

      UPDATE "public"."lesson_ai_generations" g
      SET "deadline_at" = l."deadline_at"
      FROM "public"."lessons" l
      WHERE g."published_lesson_id" = l."id"
        AND g."deadline_at" IS NULL
        AND l."deadline_at" IS NOT NULL;

      CREATE TABLE IF NOT EXISTS "public"."notifications" (
        "id" varchar(64) PRIMARY KEY NOT NULL,
        "user_id" varchar(50) NOT NULL,
        "lesson_id" varchar(50),
        "course_id" varchar(50),
        "type" varchar(40) DEFAULT 'DEADLINE_REMINDER' NOT NULL,
        "milestone" varchar(24) NOT NULL,
        "title" varchar(200) NOT NULL,
        "message" text NOT NULL,
        "is_read" boolean DEFAULT false NOT NULL,
        "read_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "fk_notifications_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
        CONSTRAINT "fk_notifications_lesson" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE CASCADE
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_notifications_user_lesson_milestone"
        ON "public"."notifications" ("user_id", "lesson_id", "milestone");
      CREATE INDEX IF NOT EXISTS "idx_notifications_user_read_created"
        ON "public"."notifications" ("user_id", "is_read", "created_at");

      CREATE TABLE IF NOT EXISTS "public"."programs" (
        "id" varchar(50) PRIMARY KEY NOT NULL,
        "code" varchar(30) NOT NULL,
        "name" varchar(100) NOT NULL,
        "aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "sort_order" integer DEFAULT 0 NOT NULL,
        "is_active" boolean DEFAULT true NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "uq_programs_code" UNIQUE ("code")
      );
      CREATE INDEX IF NOT EXISTS "idx_programs_active_sort"
        ON "public"."programs" ("is_active", "sort_order");

      CREATE TABLE IF NOT EXISTS "public"."program_streams" (
        "id" varchar(50) PRIMARY KEY NOT NULL,
        "program_id" varchar(50) NOT NULL,
        "name" varchar(120) NOT NULL,
        "aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "sort_order" integer DEFAULT 0 NOT NULL,
        "is_active" boolean DEFAULT true NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "uq_program_streams_program_name" UNIQUE ("program_id", "name"),
        CONSTRAINT "fk_program_streams_program" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS "idx_program_streams_program_active"
        ON "public"."program_streams" ("program_id", "is_active", "sort_order");

      CREATE TABLE IF NOT EXISTS "public"."internship_registrations" (
        "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY NOT NULL,
        "user_id" varchar(50) NOT NULL,
        "college_id" varchar(50),
        "college_name" varchar(200) NOT NULL,
        "program_id" varchar(50),
        "program_name" varchar(150) NOT NULL,
        "stream_id" varchar(50),
        "stream_name" varchar(150),
        "year_of_study" smallint NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "fk_internship_reg_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
        CONSTRAINT "fk_internship_reg_college" FOREIGN KEY ("college_id") REFERENCES "public"."colleges"("id") ON DELETE SET NULL,
        CONSTRAINT "fk_internship_reg_program" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE SET NULL,
        CONSTRAINT "fk_internship_reg_stream" FOREIGN KEY ("stream_id") REFERENCES "public"."program_streams"("id") ON DELETE SET NULL,
        CONSTRAINT "chk_internship_year_of_study" CHECK (year_of_study >= 0 AND year_of_study <= 6),
        CONSTRAINT "chk_internship_college_name" CHECK (college_id IS NOT NULL OR (length(trim(college_name)) BETWEEN 2 AND 150)),
        CONSTRAINT "chk_internship_program_name" CHECK (program_id IS NOT NULL OR (length(trim(program_name)) BETWEEN 2 AND 150))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_internship_registrations_user"
        ON "public"."internship_registrations" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_internship_reg_college"
        ON "public"."internship_registrations" ("college_id");
      CREATE INDEX IF NOT EXISTS "idx_internship_reg_program"
        ON "public"."internship_registrations" ("program_id");

      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "program_id" varchar(50);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "stream_id" varchar(50);
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "year_of_study" smallint;
      ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "program_source" varchar(30);
      CREATE INDEX IF NOT EXISTS "idx_users_college_id" ON "public"."users" ("college_id");
      CREATE INDEX IF NOT EXISTS "idx_users_program_id" ON "public"."users" ("program_id");

      DO $$ BEGIN
        ALTER TABLE "public"."users" ADD CONSTRAINT "fk_users_college" FOREIGN KEY ("college_id") REFERENCES "public"."colleges"("id") ON DELETE SET NULL;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN
        ALTER TABLE "public"."users" ADD CONSTRAINT "fk_users_program" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE SET NULL;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN
        ALTER TABLE "public"."users" ADD CONSTRAINT "fk_users_stream" FOREIGN KEY ("stream_id") REFERENCES "public"."program_streams"("id") ON DELETE SET NULL;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN
        ALTER TABLE "public"."users" ADD CONSTRAINT "chk_users_year_of_study" CHECK (year_of_study IS NULL OR (year_of_study >= 0 AND year_of_study <= 6));
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;

      ALTER TABLE "public"."branches" ADD COLUMN IF NOT EXISTS "program_id" varchar(50);
      ALTER TABLE "public"."branches" ADD COLUMN IF NOT EXISTS "stream_id" varchar(50);
      ALTER TABLE "public"."branches" ADD COLUMN IF NOT EXISTS "program_source" varchar(30);
      CREATE INDEX IF NOT EXISTS "idx_branches_program_id" ON "public"."branches" ("program_id");
      DO $$ BEGIN
        ALTER TABLE "public"."branches" ADD CONSTRAINT "fk_branches_program" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE SET NULL;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN
        ALTER TABLE "public"."branches" ADD CONSTRAINT "fk_branches_stream" FOREIGN KEY ("stream_id") REFERENCES "public"."program_streams"("id") ON DELETE SET NULL;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;

      CREATE TABLE IF NOT EXISTS "public"."assignment_doubts" (
        "id" varchar(64) PRIMARY KEY NOT NULL,
        "user_id" varchar(50) NOT NULL,
        "lesson_id" varchar(50) NOT NULL,
        "course_id" varchar(50),
        "question_numbers" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "doubt_text" text NOT NULL,
        "status" varchar(24) DEFAULT 'OPEN' NOT NULL,
        "admin_reply" text,
        "resolved_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "fk_assignment_doubts_user" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS "idx_assignment_doubts_user_lesson"
        ON "public"."assignment_doubts" ("user_id", "lesson_id", "created_at" DESC);
      CREATE INDEX IF NOT EXISTS "idx_assignment_doubts_lesson"
        ON "public"."assignment_doubts" ("lesson_id", "created_at" DESC);

      CREATE TABLE IF NOT EXISTS "public"."internship_logbook_entries" (
        "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY NOT NULL,
        "user_id" varchar(50) NOT NULL,
        "pathway_id" varchar(50) NOT NULL,
        "batch_id" varchar(50),
        "week_number" smallint NOT NULL,
        "entry_date" date NOT NULL,
        "hours_completed" numeric(5, 2) NOT NULL,
        "activity_type" varchar(24) DEFAULT 'PRACTICAL' NOT NULL,
        "title" varchar(200),
        "learning_outcome" text,
        "location" varchar(200),
        "start_time" varchar(16),
        "end_time" varchar(16),
        "lesson_id" varchar(50),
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

      ALTER TABLE "public"."internship_logbook_entries"
        ADD COLUMN IF NOT EXISTS "activity_type" varchar(24) DEFAULT 'PRACTICAL' NOT NULL,
        ADD COLUMN IF NOT EXISTS "title" varchar(200),
        ADD COLUMN IF NOT EXISTS "learning_outcome" text,
        ADD COLUMN IF NOT EXISTS "location" varchar(200),
        ADD COLUMN IF NOT EXISTS "start_time" varchar(16),
        ADD COLUMN IF NOT EXISTS "end_time" varchar(16),
        ADD COLUMN IF NOT EXISTS "lesson_id" varchar(50);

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
    `);

    await execSqlSafe("notices_tables", `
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
    `);

    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS "public"."college_pricing_overrides" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          "college_id" varchar(50) NOT NULL REFERENCES "public"."colleges"("id") ON DELETE CASCADE,
          "item_id" varchar(100),
          "price_paise" bigint NOT NULL CHECK ("price_paise" > 0),
          "label" varchar(160),
          "is_active" boolean NOT NULL DEFAULT true,
          "valid_from" timestamp with time zone,
          "valid_until" timestamp with time zone,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          "updated_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "uq_college_pricing_scope"
          ON "public"."college_pricing_overrides" ("college_id", COALESCE("item_id", '__ALL__'));
        CREATE INDEX IF NOT EXISTS "idx_college_pricing_active"
          ON "public"."college_pricing_overrides" ("college_id", "is_active");
      `);
      console.log("[DB-INIT] ✅ Verified college_pricing_overrides table.");
    } catch (cpErr) {
      console.warn("[DB-INIT] Warning creating college_pricing_overrides:", cpErr);
    }

    try {
      await pool.query(`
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
        ALTER TABLE "public"."batch_messages"
          ADD COLUMN IF NOT EXISTS "channel" varchar(20) NOT NULL DEFAULT 'MENTOR';
        CREATE INDEX IF NOT EXISTS "idx_batch_messages_channel"
          ON "public"."batch_messages" ("batch_id", "channel", "student_id", "created_at");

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

        ALTER TABLE "public"."notices"
          ADD COLUMN IF NOT EXISTS "batch_id" varchar(50) REFERENCES "public"."internship_batches"("id") ON DELETE CASCADE;
        ALTER TABLE "public"."notices"
          ADD COLUMN IF NOT EXISTS "channel" varchar(40) NOT NULL DEFAULT 'In-App Only';
        CREATE INDEX IF NOT EXISTS "idx_notices_batch_created"
          ON "public"."notices" ("batch_id", "created_at");

        ALTER TABLE "public"."lessons"
          ADD COLUMN IF NOT EXISTS "meeting_link" text,
          ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp with time zone;

        ALTER TABLE "public"."batch_messages"
          ADD COLUMN IF NOT EXISTS "delivered_at" timestamp with time zone,
          ADD COLUMN IF NOT EXISTS "read_at" timestamp with time zone,
          ADD COLUMN IF NOT EXISTS "telegram_message_id" bigint,
          ADD COLUMN IF NOT EXISTS "delivery_error" text;
        CREATE INDEX IF NOT EXISTS "idx_batch_messages_unread"
          ON "public"."batch_messages" ("batch_id", "student_id", "channel")
          WHERE "read_at" IS NULL;

        ALTER TABLE "public"."lesson_assignment_submissions"
          ADD COLUMN IF NOT EXISTS "marks" numeric;
      `);
      console.log("[DB-INIT] ✅ Verified v2 batch_messages, mentor_ratings, notices & mentor portal columns.");
    } catch (v2Err) {
      console.warn("[DB-INIT] Warning creating v2 tables:", v2Err);
    }

    await seedProgramsAndStreams();

    try {
      await pool.query(`
        ALTER TABLE "public"."users" ADD COLUMN IF NOT EXISTS "university_roll_number" varchar(64);
        ALTER TABLE "public"."internship_registrations" ADD COLUMN IF NOT EXISTS "university_roll_number" varchar(64);
        ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "is_pay_later" boolean DEFAULT false NOT NULL;
        ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "due_date" timestamp with time zone;
        ALTER TABLE "public"."internship_registrations" ADD COLUMN IF NOT EXISTS "selected_pathway_id" varchar(50);
        ALTER TABLE "public"."internship_registrations" ADD COLUMN IF NOT EXISTS "selected_pathway_title" varchar(250);
        DO $$ BEGIN
          ALTER TABLE "public"."internship_registrations"
            ADD CONSTRAINT "fk_internship_reg_pathway"
            FOREIGN KEY ("selected_pathway_id") REFERENCES "public"."pathways"("id") ON DELETE SET NULL;
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      `);
    } catch (colErr) {
      console.warn("[DB-INIT] Warning adding selected_pathway columns to internship_registrations:", colErr);
    }

    try {
      const colStats = await syncVerifiedColleges();
      console.log("[DB-INIT] ✅ Verified colleges synced:", colStats);
    } catch (colSyncErr) {
      console.warn("[DB-INIT] Warning running syncVerifiedColleges:", colSyncErr);
    }

    try {
      const courseStats = await syncInternshipCourses();
      console.log("[DB-INIT] ✅ Internship courses & ₹988 offerings synced:", courseStats);
    } catch (crsSyncErr) {
      console.warn("[DB-INIT] Warning running syncInternshipCourses:", crsSyncErr);
    }

    if (process.env.RUN_LEGACY_TYPE_BACKFILL === "true") {
      await execSqlSafe("backfill_legacy_lesson_types", LEGACY_BACKFILL_UPDATE_SQL);
      console.log("[DB-INIT] ✅ Ran opt-in legacy lesson type backfill (RUN_LEGACY_TYPE_BACKFILL=true).");
    }

    // 18b. Ensure Partial Unique Index on Active Enrollments (Catches duplicate errors safely without halting boot)
    try {
      await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS "uq_active_user_course_enrollment" 
        ON "public"."enrollments" ("user_id", COALESCE("pathway_id", "item_id")) 
        WHERE "status" = 'ACTIVE'
      `);
      console.log("[DB-INIT] ✅ Verified unique active enrollment index (uq_active_user_course_enrollment).");
    } catch (idxErr) {
      console.warn("[DB-INIT] ⚠️ Could not create uq_active_user_course_enrollment unique index (likely duplicate active enrollments exist):", idxErr);
    }

    // 18c. In-House Analytics System (Partitioned events + Sessions + Daily Rollups)
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS "public"."analytics_sessions" (
          "id" varchar(64) PRIMARY KEY,
          "user_id" varchar(64) NOT NULL,
          "actor_user_id" varchar(64),
          "is_impersonation" boolean NOT NULL DEFAULT false,
          "user_role" varchar(32) NOT NULL,
          "batch_id" varchar(64),
          "device_type" varchar(24),
          "os" varchar(64),
          "os_family" varchar(40),
          "browser" varchar(64),
          "browser_family" varchar(40),
          "screen_size" varchar(32),
          "language" varchar(24),
          "timezone" varchar(64),
          "ip" varchar(64),
          "user_agent" text,
          "entry_path" varchar(255),
          "exit_path" varchar(255),
          "event_count" integer NOT NULL DEFAULT 0,
          "started_at" timestamp with time zone NOT NULL DEFAULT now(),
          "last_seen_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "idx_analytics_sessions_user_seen"
          ON "public"."analytics_sessions" ("user_id", "last_seen_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_analytics_sessions_role_seen"
          ON "public"."analytics_sessions" ("user_role", "last_seen_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_analytics_sessions_batch_seen"
          ON "public"."analytics_sessions" ("batch_id", "last_seen_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_analytics_sessions_started"
          ON "public"."analytics_sessions" ("is_impersonation", "started_at" DESC);

        CREATE TABLE IF NOT EXISTS "public"."analytics_events" (
          "id" varchar(64) NOT NULL,
          "session_id" varchar(64) NOT NULL,
          "user_id" varchar(64) NOT NULL,
          "actor_user_id" varchar(64),
          "is_impersonation" boolean NOT NULL DEFAULT false,
          "user_role" varchar(32) NOT NULL,
          "batch_id" varchar(64),
          "event_name" varchar(80) NOT NULL,
          "event_category" varchar(40) NOT NULL DEFAULT 'engagement',
          "route_path" varchar(255),
          "target_label" varchar(120),
          "entity_type" varchar(40),
          "entity_id" varchar(80),
          "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
          "occurred_at" timestamp with time zone NOT NULL DEFAULT now(),
          PRIMARY KEY ("id", "occurred_at")
        ) PARTITION BY RANGE ("occurred_at");

        CREATE INDEX IF NOT EXISTS "idx_analytics_events_user_time"
          ON "public"."analytics_events" ("user_id", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_analytics_events_role_name_time"
          ON "public"."analytics_events" ("user_role", "event_name", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_analytics_events_batch_time"
          ON "public"."analytics_events" ("batch_id", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_analytics_events_session_time"
          ON "public"."analytics_events" ("session_id", "occurred_at" ASC);

        CREATE TABLE IF NOT EXISTS "public"."analytics_daily_metrics" (
          "metric_date" date NOT NULL,
          "user_role" varchar(32) NOT NULL,
          "batch_id" varchar(64) NOT NULL DEFAULT '__ALL__',
          "event_name" varchar(80) NOT NULL,
          "event_category" varchar(40) NOT NULL DEFAULT 'engagement',
          "total_count" integer NOT NULL DEFAULT 0,
          "unique_users" integer NOT NULL DEFAULT 0,
          "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
          PRIMARY KEY ("metric_date", "user_role", "batch_id", "event_name")
        );

        CREATE TABLE IF NOT EXISTS "public"."analytics_daily_devices" (
          "metric_date" date NOT NULL,
          "user_role" varchar(32) NOT NULL,
          "device_type" varchar(24) NOT NULL,
          "os_family" varchar(40) NOT NULL,
          "browser_family" varchar(40) NOT NULL,
          "session_count" integer NOT NULL DEFAULT 0,
          "unique_users" integer NOT NULL DEFAULT 0,
          "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
          PRIMARY KEY ("metric_date", "user_role", "device_type", "os_family", "browser_family")
        );

        CREATE TABLE IF NOT EXISTS "public"."analytics_daily_user_summary" (
          "metric_date" date NOT NULL,
          "user_id" varchar(64) NOT NULL,
          "user_role" varchar(32) NOT NULL,
          "batch_id" varchar(64) NOT NULL DEFAULT '__ALL__',
          "session_count" integer NOT NULL DEFAULT 0,
          "login_count" integer NOT NULL DEFAULT 0,
          "page_view_count" integer NOT NULL DEFAULT 0,
          "click_count" integer NOT NULL DEFAULT 0,
          "activity_count" integer NOT NULL DEFAULT 0,
          "last_seen_at" timestamp with time zone,
          PRIMARY KEY ("metric_date", "user_id", "batch_id")
        );
        CREATE INDEX IF NOT EXISTS "idx_analytics_daily_user_date"
          ON "public"."analytics_daily_user_summary" ("metric_date" DESC, "user_role");

        -- Rollbar / SigNoz-style observability tables (API calls + Universal error tracking)
        CREATE TABLE IF NOT EXISTS "public"."telemetry_api_logs" (
          "id" varchar(64) PRIMARY KEY,
          "session_id" varchar(64),
          "user_id" varchar(64),
          "actor_user_id" varchar(64),
          "is_impersonation" boolean NOT NULL DEFAULT false,
          "user_role" varchar(32) NOT NULL DEFAULT 'UNKNOWN',
          "batch_id" varchar(64),
          "method" varchar(10) NOT NULL,
          "endpoint" varchar(255) NOT NULL,
          "query_params" text,
          "route_path" varchar(255),
          "status_code" integer NOT NULL DEFAULT 0,
          "duration_ms" integer NOT NULL DEFAULT 0,
          "is_error" boolean NOT NULL DEFAULT false,
          "error_message" text,
          "request_body" jsonb,
          "response_body" jsonb,
          "occurred_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "idx_telemetry_api_user_time"
          ON "public"."telemetry_api_logs" ("user_id", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_api_session_time"
          ON "public"."telemetry_api_logs" ("session_id", "occurred_at" ASC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_api_error_time"
          ON "public"."telemetry_api_logs" ("is_error", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_api_status_time"
          ON "public"."telemetry_api_logs" ("status_code", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_api_endpoint_time"
          ON "public"."telemetry_api_logs" ("endpoint", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_api_occurred"
          ON "public"."telemetry_api_logs" ("occurred_at" DESC);

        CREATE TABLE IF NOT EXISTS "public"."telemetry_errors" (
          "id" varchar(64) PRIMARY KEY,
          "fingerprint" varchar(64) NOT NULL,
          "session_id" varchar(64),
          "user_id" varchar(64),
          "actor_user_id" varchar(64),
          "is_impersonation" boolean NOT NULL DEFAULT false,
          "user_role" varchar(32) NOT NULL DEFAULT 'UNKNOWN',
          "batch_id" varchar(64),
          "source" varchar(32) NOT NULL DEFAULT 'window_error',
          "severity" varchar(16) NOT NULL DEFAULT 'error',
          "error_name" varchar(120) NOT NULL DEFAULT 'Error',
          "message" text NOT NULL,
          "stack" text,
          "component_stack" text,
          "route_path" varchar(255),
          "user_agent" text,
          "browser" varchar(64),
          "os" varchar(64),
          "device_type" varchar(24),
          "screen_size" varchar(32),
          "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
          "status" varchar(16) NOT NULL DEFAULT 'unresolved',
          "occurred_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "idx_telemetry_errors_fp_time"
          ON "public"."telemetry_errors" ("fingerprint", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_errors_user_time"
          ON "public"."telemetry_errors" ("user_id", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_errors_status_time"
          ON "public"."telemetry_errors" ("status", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_errors_source_time"
          ON "public"."telemetry_errors" ("source", "occurred_at" DESC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_errors_session_time"
          ON "public"."telemetry_errors" ("session_id", "occurred_at" ASC);
        CREATE INDEX IF NOT EXISTS "idx_telemetry_errors_occurred"
          ON "public"."telemetry_errors" ("occurred_at" DESC);
      `);
      const createdParts = await ensureAnalyticsPartitions();
      console.log("[DB-INIT] ✅ In-house analytics tables & partitions ready:", createdParts.join(", "));
    } catch (analyticsInitErr) {
      console.warn("[DB-INIT] Warning initializing analytics tables:", analyticsInitErr);
    }

    // 18b. Fast composite index for Unisole Forms v2 spreadsheet response grid
    try {
      await pool.query(`
        CREATE INDEX IF NOT EXISTS "idx_form_responses_form_created"
          ON "public"."form_responses" ("form_id", "created_at" DESC);
      `);
    } catch (formsIdxErr) {
      console.warn("[DB-INIT] Warning ensuring form_responses index:", formsIdxErr);
    }

    // 18c. Lightweight Team Tasks v2 tables (members, audio, tasks, subtasks, updates)
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS "public"."team_task_v2_members" (
          "id" varchar(64) PRIMARY KEY,
          "name" varchar(120) NOT NULL,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          "updated_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "uq_ttv2_members_name_ci"
          ON "public"."team_task_v2_members" (LOWER("name"));

        CREATE TABLE IF NOT EXISTS "public"."team_task_v2_audio" (
          "id" varchar(64) PRIMARY KEY,
          "storage_provider" varchar(32) NOT NULL DEFAULT 'local',
          "storage_key" text NOT NULL,
          "mime_type" varchar(100) NOT NULL DEFAULT 'audio/webm',
          "duration_sec" integer NOT NULL DEFAULT 0,
          "size_bytes" integer NOT NULL DEFAULT 0,
          "transcript" text,
          "transcript_status" varchar(24) NOT NULL DEFAULT 'none',
          "transcribed_at" timestamp with time zone,
          "created_at" timestamp with time zone NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS "public"."team_task_v2_tasks" (
          "id" varchar(64) PRIMARY KEY,
          "title" text NOT NULL,
          "note" text,
          "assignee_id" varchar(64) REFERENCES "public"."team_task_v2_members"("id") ON DELETE SET NULL,
          "created_by_id" varchar(64) NOT NULL REFERENCES "public"."team_task_v2_members"("id") ON DELETE RESTRICT,
          "bucket" varchar(24) NOT NULL DEFAULT 'inbox',
          "is_done" boolean NOT NULL DEFAULT false,
          "sort_order" integer NOT NULL DEFAULT 0,
          "due_date" date,
          "audio_id" varchar(64) REFERENCES "public"."team_task_v2_audio"("id") ON DELETE SET NULL,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
          "completed_at" timestamp with time zone
        );
        CREATE INDEX IF NOT EXISTS "idx_ttv2_tasks_bucket_assignee_order"
          ON "public"."team_task_v2_tasks" ("bucket", "assignee_id", "sort_order" ASC);
        CREATE INDEX IF NOT EXISTS "idx_ttv2_tasks_created_at"
          ON "public"."team_task_v2_tasks" ("created_at" DESC);

        CREATE TABLE IF NOT EXISTS "public"."team_task_v2_subtasks" (
          "id" varchar(64) PRIMARY KEY,
          "task_id" varchar(64) NOT NULL REFERENCES "public"."team_task_v2_tasks"("id") ON DELETE CASCADE,
          "title" text NOT NULL,
          "is_done" boolean NOT NULL DEFAULT false,
          "sort_order" integer NOT NULL DEFAULT 0,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
          "completed_at" timestamp with time zone
        );
        CREATE INDEX IF NOT EXISTS "idx_ttv2_subtasks_task_order"
          ON "public"."team_task_v2_subtasks" ("task_id", "sort_order" ASC);

        CREATE TABLE IF NOT EXISTS "public"."team_task_v2_updates" (
          "id" varchar(64) PRIMARY KEY,
          "task_id" varchar(64) NOT NULL REFERENCES "public"."team_task_v2_tasks"("id") ON DELETE CASCADE,
          "author_id" varchar(64) NOT NULL REFERENCES "public"."team_task_v2_members"("id") ON DELETE RESTRICT,
          "text" text,
          "audio_id" varchar(64) REFERENCES "public"."team_task_v2_audio"("id") ON DELETE SET NULL,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          "updated_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "idx_ttv2_updates_task_created"
          ON "public"."team_task_v2_updates" ("task_id", "created_at" ASC);
      `);
      console.log("[DB-INIT] ✅ Team Tasks v2 tables verified.");
    } catch (ttErr) {
      console.warn("[DB-INIT] Warning initializing Team Tasks v2 tables:", ttErr);
    }

    // 18b. Central Schedule & Calendar tables (Phase 2 — Single Source of Truth for batch schedules)
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS "public"."batch_schedule_series" (
          "id" varchar(64) PRIMARY KEY,
          "batch_id" varchar(50) NOT NULL UNIQUE REFERENCES "public"."internship_batches"("id") ON DELETE CASCADE,
          "program" varchar(24) NOT NULL DEFAULT 'BCA',
          "days" smallint[] NOT NULL DEFAULT '{0,1,2,3,4}'::smallint[],
          "start_time" varchar(8) NOT NULL DEFAULT '18:00',
          "end_time" varchar(8) NOT NULL DEFAULT '19:00',
          "timezone" varchar(40) NOT NULL DEFAULT 'Asia/Kolkata',
          "status" varchar(20) NOT NULL DEFAULT 'tbd',
          "previous_time_label" varchar(80),
          "note" text,
          "meeting_hook_status" varchar(20) NOT NULL DEFAULT 'not_linked',
          "updated_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "idx_bss_batch_id" ON "public"."batch_schedule_series" ("batch_id");
        CREATE INDEX IF NOT EXISTS "idx_bss_status" ON "public"."batch_schedule_series" ("status");

        CREATE TABLE IF NOT EXISTS "public"."batch_schedule_exceptions" (
          "id" varchar(64) PRIMARY KEY,
          "series_id" varchar(64) NOT NULL REFERENCES "public"."batch_schedule_series"("id") ON DELETE CASCADE,
          "exception_date" varchar(10) NOT NULL,
          "day_index" smallint NOT NULL,
          "status" varchar(20) NOT NULL,
          "new_start_time" varchar(8),
          "new_end_time" varchar(8),
          "reason" text,
          "created_by" varchar(50),
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          CONSTRAINT "uq_bse_series_date" UNIQUE ("series_id", "exception_date")
        );
        CREATE INDEX IF NOT EXISTS "idx_bse_series_id" ON "public"."batch_schedule_exceptions" ("series_id");

        CREATE TABLE IF NOT EXISTS "public"."batch_schedule_history" (
          "id" varchar(64) PRIMARY KEY,
          "series_id" varchar(64) NOT NULL REFERENCES "public"."batch_schedule_series"("id") ON DELETE CASCADE,
          "actor_user_id" varchar(50),
          "actor_name" varchar(160) NOT NULL,
          "summary" text NOT NULL,
          "created_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "idx_bsh_series_created" ON "public"."batch_schedule_history" ("series_id", "created_at" DESC);
      `);
      console.log("[DB-INIT] ✅ Central Schedule & Calendar tables verified.");
    } catch (schErr) {
      console.warn("[DB-INIT] Warning initializing Central Schedule tables:", schErr);
    }

    // 19. Seed LMS Demo Data (categories, demo user Aarav Sharma, progress, submissions)
    // Strictly skipped in production to ensure mock data never pollutes live environments
    if (!isProd) {
      try {
        await seedLmsDemoData();
        console.log("[DB-INIT] ✅ Seeded LMS demo records (categories, Aarav Sharma student account, enrollments, quiz & lab submissions).");
      } catch (lmsSeedErr) {
        console.warn("[DB-INIT] Warning running seedLmsDemoData:", lmsSeedErr);
      }
    } else {
      console.log("[DB-INIT] Production environment detected: skipped demo user, demo enrollments, and demo submissions.");
    }

    console.log("[DB-INIT] ✅ WorkSole, CRM, Orders, Dynamic Pricing, Canonical SEO Courses, Promotional Coupons, Polymorphic Enrollment, LMS, and Survey tables verified successfully.");
  } catch (err) {
    console.error("[DB-INIT] ❌ Database initialization error:", err);
  }
}
