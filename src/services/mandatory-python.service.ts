import { pool } from "../db";

export const MANDATORY_PYTHON_PATHWAY_ID = "pwy_int_mandatory_python";
export const MANDATORY_PYTHON_COURSE_ID = "crs_int_mandatory_python";
export const MANDATORY_PYTHON_SLUG = "internship-mandatory-course";
export const MANDATORY_PYTHON_TITLE = "Internship Mandatory Course";
export const MANDATORY_PYTHON_SHORT_DESCRIPTION =
  "Prerequisite Python programming lectures, assignments, and quizzes for BCA internship learners.";
export const MANDATORY_PYTHON_DESCRIPTION =
  "Complete these foundational Python lectures, assignments, and practice quizzes alongside your BCA internship pathway.";
export const SHARED_PYTHON_MODULE_ID = "mod_16";

/**
 * Returns true if the given pathway/item ID belongs to a BCA internship pathway.
 * Only BCA ₹988 internship learners receive the mandatory Python prerequisite course.
 */
export function isBcaInternshipPathway(pathwayOrItemId: string | null | undefined): boolean {
  if (!pathwayOrItemId) return false;
  return pathwayOrItemId.trim().toLowerCase().startsWith("pwy_int_bca_");
}

/**
 * Idempotently ensures the hidden prerequisite pathway, course, pathway_courses link,
 * shared Python module link (mod_16), and non-public offerings_pricing row exist.
 */
export async function ensureMandatoryPythonCourseSetup(): Promise<{
  pathwayReady: boolean;
  moduleLinked: boolean;
}> {
  await pool.query(
    `
    INSERT INTO "public"."pathways" (
      "id", "title", "slug", "short_description", "description", "price_paise", "status", "is_active", "created_at", "updated_at"
    )
    VALUES ($1, $2, $3, $4, $5, 0, 'PUBLISHED', true, NOW(), NOW())
    ON CONFLICT ("id") DO UPDATE SET
      "title" = EXCLUDED."title",
      "slug" = EXCLUDED."slug",
      "short_description" = EXCLUDED."short_description",
      "description" = EXCLUDED."description",
      "is_active" = true,
      "updated_at" = NOW()
    `,
    [
      MANDATORY_PYTHON_PATHWAY_ID,
      MANDATORY_PYTHON_TITLE,
      MANDATORY_PYTHON_SLUG,
      MANDATORY_PYTHON_SHORT_DESCRIPTION,
      MANDATORY_PYTHON_DESCRIPTION,
    ]
  );

  await pool.query(
    `
    INSERT INTO "public"."courses" (
      "id", "title", "slug", "short_description", "description", "status", "is_active", "price_paise", "mrp_paise", "metadata", "created_at", "updated_at"
    )
    VALUES ($1, $2, $3, $4, $5, 'PUBLISHED', true, 0, 0, $6::jsonb, NOW(), NOW())
    ON CONFLICT ("id") DO UPDATE SET
      "title" = EXCLUDED."title",
      "slug" = EXCLUDED."slug",
      "short_description" = EXCLUDED."short_description",
      "description" = EXCLUDED."description",
      "is_active" = true,
      "metadata" = COALESCE("public"."courses"."metadata", '{}'::jsonb) || EXCLUDED."metadata",
      "updated_at" = NOW()
    `,
    [
      MANDATORY_PYTHON_COURSE_ID,
      MANDATORY_PYTHON_TITLE,
      MANDATORY_PYTHON_SLUG,
      MANDATORY_PYTHON_SHORT_DESCRIPTION,
      MANDATORY_PYTHON_DESCRIPTION,
      JSON.stringify({ isPrerequisite: true, autoGrantFor: "pwy_int_bca_" }),
    ]
  );

  await pool.query(
    `
    INSERT INTO "public"."pathway_courses" ("pathway_id", "course_id", "position", "created_at")
    VALUES ($1, $2, 1, NOW())
    ON CONFLICT ("pathway_id", "course_id") DO NOTHING
    `,
    [MANDATORY_PYTHON_PATHWAY_ID, MANDATORY_PYTHON_COURSE_ID]
  );

  // Link shared Python module (mod_16) if present in this DB
  let moduleLinked = false;
  const modCheck = await pool.query(
    `SELECT 1 FROM "public"."modules" WHERE "id" = $1 LIMIT 1`,
    [SHARED_PYTHON_MODULE_ID]
  );
  if ((modCheck.rowCount ?? 0) > 0) {
    await pool.query(
      `
      INSERT INTO "public"."course_modules" ("course_id", "module_id", "position", "created_at")
      VALUES ($1, $2, 1, NOW())
      ON CONFLICT ("course_id", "module_id") DO NOTHING
      `,
      [MANDATORY_PYTHON_COURSE_ID, SHARED_PYTHON_MODULE_ID]
    );
    moduleLinked = true;
  }

  // Keep non-public in offerings_pricing so it never appears in public checkout
  const existingOffering = await pool.query(
    `SELECT id FROM "public"."offerings_pricing" WHERE "item_type" = 'PATHWAY' AND "item_id" = $1 LIMIT 1`,
    [MANDATORY_PYTHON_PATHWAY_ID]
  );
  if ((existingOffering.rowCount ?? 0) === 0) {
    await pool.query(
      `
      INSERT INTO "public"."offerings_pricing" (
        "id", "item_type", "item_id", "title", "description", "price_paise", "mrp_paise",
        "currency", "is_active", "is_public", "slug", "is_free", "metadata", "created_at", "updated_at"
      )
      VALUES ($1, 'PATHWAY', $2, $3, $4, 0, 0, 'INR', true, false, $5, true, $6::jsonb, NOW(), NOW())
      ON CONFLICT DO NOTHING
      `,
      [
        "off_int_mandatory_python",
        MANDATORY_PYTHON_PATHWAY_ID,
        MANDATORY_PYTHON_TITLE,
        MANDATORY_PYTHON_SHORT_DESCRIPTION,
        MANDATORY_PYTHON_SLUG,
        JSON.stringify({ isPrerequisite: true, hiddenFromCheckout: true }),
      ]
    );
  }

  return { pathwayReady: true, moduleLinked };
}

/**
 * Grants Internship Mandatory Course to a user if they just enrolled in a BCA internship pathway.
 * Idempotent: does nothing if already actively enrolled.
 */
export async function grantMandatoryPythonIfEligible(
  userId: string,
  sourcePathwayId: string | null | undefined,
  opts?: { orderId?: string | null; paymentId?: string | null }
): Promise<boolean> {
  if (!userId || !isBcaInternshipPathway(sourcePathwayId)) return false;

  const existing = await pool.query(
    `
    SELECT id FROM "public"."enrollments"
    WHERE "user_id" = $1
      AND COALESCE("pathway_id", "item_id") = $2
      AND "status" = 'ACTIVE'
    LIMIT 1
    `,
    [userId, MANDATORY_PYTHON_PATHWAY_ID]
  );
  if ((existing.rowCount ?? 0) > 0) return false;

  const newId = `enr_mpy_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await pool.query(
    `
    INSERT INTO "public"."enrollments" (
      "id", "user_id", "pathway_id", "item_type", "item_id", "status", "source",
      "order_id", "payment_id", "metadata", "enrolled_at", "created_at", "updated_at"
    )
    VALUES ($1, $2, $3, 'PATHWAY', $3, 'ACTIVE', 'ADMIN_MANUAL', $4, $5, $6::jsonb, NOW(), NOW(), NOW())
    ON CONFLICT DO NOTHING
    `,
    [
      newId,
      userId,
      MANDATORY_PYTHON_PATHWAY_ID,
      opts?.orderId ?? null,
      opts?.paymentId ?? null,
      JSON.stringify({
        isPrerequisite: true,
        autoGranted: true,
        triggeredByPathwayId: sourcePathwayId,
      }),
    ]
  );
  return true;
}

/**
 * One-time & idempotent backfill: grants Internship Mandatory Course to all existing
 * students with an ACTIVE BCA internship pathway enrollment (pwy_int_bca_*).
 */
export async function backfillBcaInternshipMandatoryPython(): Promise<{
  eligibleUsers: number;
  granted: number;
}> {
  const eligible = await pool.query<{
    user_id: string;
    pathway_id: string;
    order_id: string | null;
    payment_id: string | null;
  }>(
    `
    SELECT DISTINCT ON (e.user_id)
      e.user_id,
      COALESCE(e.pathway_id, e.item_id) AS pathway_id,
      e.order_id,
      e.payment_id
    FROM "public"."enrollments" e
    WHERE e.status = 'ACTIVE'
      AND LOWER(COALESCE(e.pathway_id, e.item_id, '')) LIKE 'pwy_int_bca_%'
    ORDER BY e.user_id, e.enrolled_at ASC
    `
  );

  let granted = 0;
  for (const row of eligible.rows) {
    const didGrant = await grantMandatoryPythonIfEligible(row.user_id, row.pathway_id, {
      orderId: row.order_id,
      paymentId: row.payment_id,
    });
    if (didGrant) granted += 1;
  }

  return { eligibleUsers: eligible.rows.length, granted };
}
