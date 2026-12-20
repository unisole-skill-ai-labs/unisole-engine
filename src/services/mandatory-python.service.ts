import { pool } from "../db";

export const LEGACY_MANDATORY_PYTHON_PATHWAY_ID = "pwy_int_mandatory_python";
export const LEGACY_MANDATORY_PYTHON_COURSE_ID = "crs_int_mandatory_python";
export const SHARED_PYTHON_MODULE_ID = "mod_16";

export const BCA_INTERNSHIP_COURSE_IDS: readonly string[] = [
  "crs_int_bca_genai",
  "crs_int_bca_agentic",
  "crs_int_bca_ml_industry",
  "crs_int_bca_data_eng",
  "crs_int_bca_cv",
];

/**
 * Idempotent bootstrap routine:
 * 1. Cleans up the legacy standalone Internship Mandatory Course (if previously created on staging).
 * 2. Links the shared Python Lectures module (mod_16) at position 0 inside each BCA internship course
 *    so BCA ₹988 learners see Python Lectures right at the top of their enrolled course.
 *    Never touches cs-agentic or existing student progress/submissions.
 */
export async function ensureBcaPythonModuleSetup(): Promise<{
  legacyRemoved: boolean;
  linkedCourses: string[];
}> {
  let legacyRemoved = false;

  // 1. Clean up legacy standalone course/pathway if it exists (e.g. from earlier staging deploy)
  const delEnroll = await pool.query(
    `DELETE FROM "public"."enrollments" WHERE COALESCE("pathway_id", "item_id") = $1`,
    [LEGACY_MANDATORY_PYTHON_PATHWAY_ID]
  );
  await pool.query(
    `DELETE FROM "public"."offerings_pricing" WHERE "item_id" = $1`,
    [LEGACY_MANDATORY_PYTHON_PATHWAY_ID]
  );
  await pool.query(
    `DELETE FROM "public"."course_modules" WHERE "course_id" = $1`,
    [LEGACY_MANDATORY_PYTHON_COURSE_ID]
  );
  await pool.query(
    `DELETE FROM "public"."pathway_courses" WHERE "pathway_id" = $1 OR "course_id" = $2`,
    [LEGACY_MANDATORY_PYTHON_PATHWAY_ID, LEGACY_MANDATORY_PYTHON_COURSE_ID]
  );
  const delCourse = await pool.query(
    `DELETE FROM "public"."courses" WHERE "id" = $1`,
    [LEGACY_MANDATORY_PYTHON_COURSE_ID]
  );
  const delPathway = await pool.query(
    `DELETE FROM "public"."pathways" WHERE "id" = $1`,
    [LEGACY_MANDATORY_PYTHON_PATHWAY_ID]
  );
  if ((delEnroll.rowCount ?? 0) > 0 || (delCourse.rowCount ?? 0) > 0 || (delPathway.rowCount ?? 0) > 0) {
    legacyRemoved = true;
  }

  // 2. Link mod_16 at position 0 in all 5 BCA internship courses (single source of truth)
  const linkedCourses: string[] = [];
  const modCheck = await pool.query(
    `SELECT 1 FROM "public"."modules" WHERE "id" = $1 LIMIT 1`,
    [SHARED_PYTHON_MODULE_ID]
  );
  if ((modCheck.rowCount ?? 0) === 0) {
    return { legacyRemoved, linkedCourses };
  }

  for (const courseId of BCA_INTERNSHIP_COURSE_IDS) {
    const courseCheck = await pool.query(
      `SELECT 1 FROM "public"."courses" WHERE "id" = $1 LIMIT 1`,
      [courseId]
    );
    if ((courseCheck.rowCount ?? 0) === 0) continue;

    // Check if mod_16 is already linked at position 1 (idempotent fast path)
    const alreadyPos1 = await pool.query(
      `SELECT position FROM "public"."course_modules" WHERE "course_id" = $1 AND "module_id" = $2 LIMIT 1`,
      [courseId, SHARED_PYTHON_MODULE_ID]
    );
    if ((alreadyPos1.rowCount ?? 0) > 0 && Number(alreadyPos1.rows[0].position) === 1) {
      linkedCourses.push(courseId);
      continue;
    }

    // Shift existing modules atomically to avoid violating both:
    // - chk_course_modules_position (position >= 1)
    // - uq_course_modules_position (unique course_id, position)
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `DELETE FROM "public"."course_modules" WHERE "course_id" = $1 AND "module_id" = $2`,
        [courseId, SHARED_PYTHON_MODULE_ID]
      );
      await client.query(
        `UPDATE "public"."course_modules" SET "position" = "position" + 1000 WHERE "course_id" = $1`,
        [courseId]
      );
      await client.query(
        `
        WITH ranked AS (
          SELECT "module_id", ROW_NUMBER() OVER (ORDER BY "position" ASC, "created_at" ASC) + 1 AS new_pos
          FROM "public"."course_modules"
          WHERE "course_id" = $1
        )
        UPDATE "public"."course_modules" cm
        SET "position" = r.new_pos
        FROM ranked r
        WHERE cm."course_id" = $1 AND cm."module_id" = r."module_id"
        `,
        [courseId]
      );
      await client.query(
        `
        INSERT INTO "public"."course_modules" ("course_id", "module_id", "position", "created_at")
        VALUES ($1, $2, 1, NOW())
        `,
        [courseId, SHARED_PYTHON_MODULE_ID]
      );
      await client.query("COMMIT");
      linkedCourses.push(courseId);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  return { legacyRemoved, linkedCourses };
}
