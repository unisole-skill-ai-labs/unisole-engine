import { sql } from "drizzle-orm";
import { db } from "../db";

/**
 * Shared status classification used consistently across:
 * - Level 1 activity list counts
 * - Level 2 activity detail summary counts
 * - Level 2 status filter & CSV export
 *
 * Note: DRAFT submissions are excluded everywhere.
 * - PENDING:  latest non-DRAFT submission has status in ('SUBMITTED', 'UNDER_REVIEW', 'PENDING')
 * - REVIEWED: latest non-DRAFT submission has status in ('GRADED', 'APPROVED', 'COMPLETED')
 */
export const PENDING_STATUSES = ["SUBMITTED", "UNDER_REVIEW", "PENDING"] as const;
export const REVIEWED_STATUSES = ["GRADED", "APPROVED", "COMPLETED"] as const;

export type ActivityKind = "lesson" | "assignment";

export interface ParsedActivityId {
  kind: ActivityKind | "any";
  rawId: string;
}

/**
 * Unambiguous activity identifier format:
 * - "lesson:<lesson_id>" for lesson-based activities (when assignment_id is NULL)
 * - "assignment:<assignment_id>" for course_assignments rows (when assignment_id is NOT NULL)
 */
export function parseActivityId(activityId: string): ParsedActivityId {
  const decoded = decodeURIComponent(activityId || "").trim();
  if (decoded.startsWith("assignment:")) {
    return { kind: "assignment", rawId: decoded.slice("assignment:".length) };
  }
  if (decoded.startsWith("lesson:")) {
    return { kind: "lesson", rawId: decoded.slice("lesson:".length) };
  }
  return { kind: "any", rawId: decoded };
}

import { isFullAdminRoles, isMentorScopedReviewer, notTestAccountSql } from "../utils/admin-roles";

function getCallerScope(callerRoles: string[]) {
  const isAdminOrManager = isFullAdminRoles(callerRoles);
  const isMentorOnly = isMentorScopedReviewer(callerRoles);
  return { isAdminOrManager, isMentorOnly };
}

function mentorSubmissionScopeSql(callerUserId: string, isMentorOnly: boolean) {
  if (!isMentorOnly) return sql``;
  return sql`AND EXISTS (
    SELECT 1 FROM mentor_mentees mm
    JOIN mentors m ON m.id = mm.mentor_id
    WHERE mm.mentee_id = s.user_id
      AND m.user_id = ${callerUserId}
      AND mm.status = 'ACTIVE'
  )`;
}

function escapeCsvCell(val: unknown): string {
  let str = val === null || val === undefined ? "" : String(val);
  // Prevent spreadsheet formula injection (=, +, -, @)
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const QUIZ_TYPES_SQL = sql`('quiz', 'mcq')`;

let hasCourseAssignmentsTableCache: boolean | null = null;
async function hasCourseAssignmentsTable(): Promise<boolean> {
  if (hasCourseAssignmentsTableCache !== null) return hasCourseAssignmentsTableCache;
  try {
    const res = await db.execute<any>(sql`SELECT to_regclass('public.course_assignments') AS reg`);
    hasCourseAssignmentsTableCache = Boolean((res.rows || res)[0]?.reg);
  } catch {
    hasCourseAssignmentsTableCache = false;
  }
  return hasCourseAssignmentsTableCache;
}

/**
 * Shared CTE building the per-student latest non-DRAFT submission and catalog of
 * known activities (lessons with quiz/assignment content, course_assignments if present,
 * and any orphaned submissions).
 */
function buildActivityCatalogCte(
  callerUserId: string,
  isMentorOnly: boolean,
  includeCourseAssignments: boolean
) {
  const mentorFilter = mentorSubmissionScopeSql(callerUserId, isMentorOnly);
  const assignmentUnionSql = includeCourseAssignments
    ? sql`
      UNION ALL
      SELECT
        'assignment:' || ca.id AS activity_id,
        NULL::varchar AS lesson_id,
        ca.id AS assignment_id,
        ca.title AS catalog_title,
        LOWER(ca.type::text) AS catalog_type,
        ca.module_id AS module_id,
        m.title AS module_title,
        ca.course_id AS course_id
      FROM course_assignments ca
      LEFT JOIN modules m ON m.id = ca.module_id
    `
    : sql``;

  return sql`
    WITH scoped_submissions AS (
      SELECT
        s.*,
        CASE
          WHEN s.assignment_id IS NOT NULL AND s.assignment_id <> '' THEN 'assignment:' || s.assignment_id
          ELSE 'lesson:' || s.lesson_id
        END AS activity_id
      FROM submissions s
      WHERE s.status::text <> 'DRAFT'
      ${mentorFilter}
    ),
    student_attempts AS (
      SELECT
        activity_id,
        user_id,
        COUNT(*)::int AS attempt_count
      FROM scoped_submissions
      GROUP BY activity_id, user_id
    ),
    latest_student_sub AS (
      SELECT DISTINCT ON (ss.activity_id, ss.user_id)
        ss.*,
        sa.attempt_count
      FROM scoped_submissions ss
      JOIN student_attempts sa
        ON sa.activity_id = ss.activity_id AND sa.user_id = ss.user_id
      ORDER BY ss.activity_id, ss.user_id, ss.created_at DESC, ss.id DESC
    ),
    sub_agg AS (
      SELECT
        lss.activity_id,
        MAX(lss.lesson_id) AS lesson_id,
        MAX(lss.assignment_id) AS assignment_id,
        MAX(lss.pathway_id) AS pathway_id,
        MAX(lss.title) AS sub_title,
        MAX(LOWER(lss.type)) AS sub_type,
        COUNT(*)::int AS submitted_count,
        COUNT(*) FILTER (WHERE lss.status::text IN ('SUBMITTED', 'UNDER_REVIEW', 'PENDING'))::int AS pending_count,
        COUNT(*) FILTER (WHERE lss.status::text IN ('GRADED', 'APPROVED', 'COMPLETED'))::int AS reviewed_count,
        ROUND(AVG(CASE WHEN lss.score IS NOT NULL THEN lss.score::numeric END), 1) AS avg_score,
        MAX(lss.created_at) AS latest_submitted_at
      FROM latest_student_sub lss
      GROUP BY lss.activity_id
    ),
    lesson_activities AS (
      SELECT
        'lesson:' || l.id AS activity_id,
        l.id AS lesson_id,
        NULL::varchar AS assignment_id,
        l.title AS catalog_title,
        CASE
          WHEN l.content ~* '"(type|contentType|practiceType)"\\s*:\\s*"(quiz|mcq)"' THEN 'quiz'
          WHEN l.content ~* '"(type|contentType)"\\s*:\\s*"coding_test"' THEN 'coding_test'
          WHEN l.content ~* '"(type|contentType)"\\s*:\\s*"subjective_test"' THEN 'subjective_test'
          WHEN l.content ~* '"(type|contentType)"\\s*:\\s*"video_test"' THEN 'video_test'
          WHEN l.content ~* '"(type|contentType)"\\s*:\\s*"project"' THEN 'project'
          ELSE 'assignment'
        END AS catalog_type,
        ml.module_id AS module_id,
        m.title AS module_title,
        cm.course_id AS course_id
      FROM lessons l
      LEFT JOIN LATERAL (
        SELECT ml2.module_id
        FROM module_lessons ml2
        WHERE ml2.lesson_id = l.id
        ORDER BY ml2.position ASC
        LIMIT 1
      ) ml ON TRUE
      LEFT JOIN modules m ON m.id = ml.module_id
      LEFT JOIN LATERAL (
        SELECT cm2.course_id
        FROM course_modules cm2
        WHERE cm2.module_id = ml.module_id
        ORDER BY CASE WHEN cm2.course_id::text = 'cs-agentic' THEN 0 ELSE 1 END, cm2.position ASC
        LIMIT 1
      ) cm ON TRUE
      WHERE l.content ~* '"(type|contentType)"\\s*:\\s*"(quiz|mcq|assignment|project|subjective_test|coding_test|video_test)"'
         OR EXISTS (SELECT 1 FROM sub_agg sa WHERE sa.activity_id = 'lesson:' || l.id)
    ),
    all_catalog AS (
      SELECT * FROM lesson_activities
      ${assignmentUnionSql}
    ),
    merged_activities AS (
      SELECT
        COALESCE(ac.activity_id, sa.activity_id) AS activity_id,
        COALESCE(ac.lesson_id, sa.lesson_id) AS lesson_id,
        COALESCE(ac.assignment_id, sa.assignment_id) AS assignment_id,
        COALESCE(NULLIF(ac.catalog_title, ''), NULLIF(sa.sub_title, ''), COALESCE(ac.lesson_id, ac.assignment_id, sa.activity_id)) AS title,
        COALESCE(NULLIF(sa.sub_type, ''), NULLIF(ac.catalog_type, ''), 'assignment') AS activity_type,
        ac.module_id AS raw_module_id,
        ac.module_title AS raw_module_title,
        COALESCE(c.id, p.id) AS resolved_course_id,
        COALESCE(c.title, p.title, NULLIF(sa.pathway_id, '')) AS resolved_course_title,
        COALESCE(sa.submitted_count, 0)::int AS submitted_count,
        COALESCE(sa.pending_count, 0)::int AS pending_count,
        COALESCE(sa.reviewed_count, 0)::int AS reviewed_count,
        sa.avg_score,
        sa.latest_submitted_at,
        (
          SELECT COUNT(DISTINCT e.user_id)::int
          FROM enrollments e
          JOIN users eu ON eu.id = e.user_id
          WHERE e.status = 'ACTIVE'
            AND eu.role = 'STUDENT'
            AND eu.is_active = true
            AND ${notTestAccountSql("eu")}
            AND COALESCE(c.id, p.id) IS NOT NULL
            AND (e.pathway_id = COALESCE(c.id, p.id) OR e.item_id = COALESCE(c.id, p.id))
            ${isMentorOnly ? sql`AND EXISTS (
              SELECT 1 FROM mentor_mentees mm
              JOIN mentors m ON m.id = mm.mentor_id
              WHERE mm.mentee_id = e.user_id
                AND m.user_id = ${callerUserId}
                AND mm.status = 'ACTIVE'
            )` : sql``}
        ) AS total_students,
        (
          SELECT l.deadline_at FROM lessons l WHERE l.id = COALESCE(ac.lesson_id, sa.lesson_id) LIMIT 1
        ) AS deadline_at
      FROM all_catalog ac
      FULL OUTER JOIN sub_agg sa ON sa.activity_id = ac.activity_id
      LEFT JOIN courses c
        ON (c.id = COALESCE(ac.course_id, sa.pathway_id) OR c.slug = COALESCE(ac.course_id, sa.pathway_id))
      LEFT JOIN pathways p
        ON (p.id = COALESCE(ac.course_id, sa.pathway_id) OR p.slug = COALESCE(ac.course_id, sa.pathway_id))
    )
  `;
}

function extractReadableInstructions(raw: string | null | undefined): string {
  const str = String(raw || "").trim();
  if (!str) return "";
  if (str.startsWith("{")) {
    try {
      const obj = JSON.parse(str);
      if (obj && typeof obj === "object") {
        const candidate =
          obj.videoTest?.prompt ||
          obj.project?.prompt ||
          obj.subjectiveTest?.prompt ||
          obj.contentMarkdown ||
          obj.instructions ||
          obj.description ||
          "";
        if (String(candidate).trim()) return String(candidate).trim();
        if (obj.contentHtml) {
          return String(obj.contentHtml).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        }
        return "";
      }
    } catch {
      // fall through if not valid JSON
    }
  }
  return str;
}

export const adminSubmissionsService = {
  async getActivities(options: {
    callerUserId: string;
    callerRoles: string[];
    tab?: string;
    courseId?: string;
    moduleId?: string;
    search?: string;
    pendingOnly?: boolean;
    sort?: string;
    page?: number;
    limit?: number;
  }) {
    const {
      callerUserId,
      callerRoles,
      tab = "assignments",
      courseId,
      moduleId,
      search,
      pendingOnly = false,
      sort = "pending_desc",
    } = options;

    const page = Math.max(1, Number(options.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(options.limit) || 20));
    const offset = (page - 1) * limit;
    const { isMentorOnly } = getCallerScope(callerRoles);

    const cte = buildActivityCatalogCte(callerUserId, isMentorOnly, await hasCourseAssignmentsTable());
    const whereClauses: any[] = [];

    if (tab === "quizzes") {
      whereClauses.push(sql`LOWER(ma.activity_type) IN ${QUIZ_TYPES_SQL}`);
    } else {
      whereClauses.push(sql`LOWER(ma.activity_type) NOT IN ${QUIZ_TYPES_SQL}`);
    }

    if (courseId && courseId !== "ALL") {
      whereClauses.push(sql`ma.resolved_course_id = ${courseId}`);
    }
    if (moduleId && moduleId !== "ALL") {
      whereClauses.push(sql`ma.raw_module_id = ${moduleId}`);
    }
    if (pendingOnly && tab !== "quizzes") {
      whereClauses.push(sql`ma.pending_count > 0`);
    }
    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      whereClauses.push(sql`(
        ma.title ILIKE ${q} OR
        COALESCE(ma.resolved_course_title, '') ILIKE ${q} OR
        COALESCE(ma.raw_module_title, '') ILIKE ${q}
      )`);
    }

    const whereSql = whereClauses.length > 0 ? sql`WHERE ${sql.join(whereClauses, sql` AND `)}` : sql``;

    let orderBySql = sql`ORDER BY ma.pending_count DESC, ma.latest_submitted_at DESC NULLS LAST, ma.title ASC`;
    if (sort === "latest_desc") {
      orderBySql = sql`ORDER BY ma.latest_submitted_at DESC NULLS LAST, ma.pending_count DESC, ma.title ASC`;
    } else if (sort === "submitted_desc") {
      orderBySql = sql`ORDER BY ma.submitted_count DESC, ma.latest_submitted_at DESC NULLS LAST, ma.title ASC`;
    } else if (sort === "title_asc") {
      orderBySql = sql`ORDER BY ma.title ASC`;
    } else if (tab === "quizzes" && sort === "pending_desc") {
      orderBySql = sql`ORDER BY ma.latest_submitted_at DESC NULLS LAST, ma.submitted_count DESC, ma.title ASC`;
    }

    const countRes = await db.execute<any>(sql`
      ${cte}
      SELECT COUNT(*)::int AS total
      FROM merged_activities ma
      ${whereSql};
    `);
    const total = Number((countRes.rows || countRes)[0]?.total || 0);

    const rowsRes = await db.execute<any>(sql`
      ${cte}
      SELECT
        ma.activity_id AS "activityId",
        ma.lesson_id AS "lessonId",
        ma.assignment_id AS "assignmentId",
        ma.title,
        ma.activity_type AS "type",
        ma.resolved_course_id AS "courseId",
        COALESCE(ma.resolved_course_title, 'Unassigned / Orphaned') AS "courseTitle",
        ma.raw_module_id AS "moduleId",
        COALESCE(ma.raw_module_title, '—') AS "moduleTitle",
        ma.submitted_count AS "submittedCount",
        COALESCE(ma.total_students, 0)::int AS "totalStudents",
        ma.deadline_at AS "deadlineAt",
        ma.pending_count AS "pendingCount",
        ma.reviewed_count AS "reviewedCount",
        ma.avg_score AS "avgScore",
        ma.latest_submitted_at AS "latestSubmittedAt"
      FROM merged_activities ma
      ${whereSql}
      ${orderBySql}
      LIMIT ${limit} OFFSET ${offset};
    `);

    const filtersRes = await db.execute<any>(sql`
      ${cte}
      SELECT DISTINCT
        ma.resolved_course_id AS "courseId",
        ma.resolved_course_title AS "courseTitle",
        ma.raw_module_id AS "moduleId",
        ma.raw_module_title AS "moduleTitle"
      FROM merged_activities ma
      WHERE ma.resolved_course_id IS NOT NULL OR ma.raw_module_id IS NOT NULL
      ORDER BY "courseTitle" ASC NULLS LAST, "moduleTitle" ASC NULLS LAST;
    `);

    const filterRows = (filtersRes.rows || filtersRes) as any[];
    const coursesMap = new Map<string, string>();
    const modulesList: { id: string; title: string; courseId: string | null }[] = [];
    const seenModules = new Set<string>();

    for (const r of filterRows) {
      if (r.courseId && !coursesMap.has(r.courseId)) {
        coursesMap.set(r.courseId, r.courseTitle || r.courseId);
      }
      if (r.moduleId && !seenModules.has(r.moduleId)) {
        seenModules.add(r.moduleId);
        modulesList.push({
          id: r.moduleId,
          title: r.moduleTitle || r.moduleId,
          courseId: r.courseId || null,
        });
      }
    }

    return {
      items: (rowsRes.rows || rowsRes).map((r: any) => ({
        ...r,
        avgScore: r.avgScore !== null && r.avgScore !== undefined ? Number(r.avgScore) : null,
      })),
      total,
      page,
      limit,
      filters: {
        courses: Array.from(coursesMap.entries()).map(([id, title]) => ({ id, title })),
        modules: modulesList,
      },
    };
  },

  async getActivityDetail(options: {
    callerUserId: string;
    callerRoles: string[];
    activityId: string;
    status?: string;
    search?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) {
    const {
      callerUserId,
      callerRoles,
      activityId,
      status = "ALL",
      search,
      sort = "submitted_desc",
    } = options;

    const page = Math.max(1, Number(options.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(options.limit) || 20));
    const offset = (page - 1) * limit;
    const { isMentorOnly } = getCallerScope(callerRoles);

    const parsed = parseActivityId(activityId);
    const canonicalActivityId =
      parsed.kind === "assignment"
        ? `assignment:${parsed.rawId}`
        : parsed.kind === "lesson"
        ? `lesson:${parsed.rawId}`
        : parsed.rawId;

    const cte = buildActivityCatalogCte(callerUserId, isMentorOnly, await hasCourseAssignmentsTable());

    const activityRes = await db.execute<any>(sql`
      ${cte}
      SELECT
        ma.activity_id AS "activityId",
        ma.lesson_id AS "lessonId",
        ma.assignment_id AS "assignmentId",
        ma.title,
        ma.activity_type AS "type",
        ma.resolved_course_id AS "courseId",
        COALESCE(ma.resolved_course_title, 'Unassigned / Orphaned') AS "courseTitle",
        ma.raw_module_id AS "moduleId",
        COALESCE(ma.raw_module_title, '—') AS "moduleTitle",
        ma.submitted_count AS "submittedCount",
        COALESCE(ma.total_students, 0)::int AS "totalStudents",
        ma.deadline_at AS "deadlineAt",
        ma.pending_count AS "pendingCount",
        ma.reviewed_count AS "reviewedCount",
        ma.avg_score AS "avgScore",
        ma.latest_submitted_at AS "latestSubmittedAt"
      FROM merged_activities ma
      WHERE ma.activity_id = ${canonicalActivityId}
         OR ( ${parsed.kind === "any"} AND (ma.lesson_id = ${parsed.rawId} OR ma.assignment_id = ${parsed.rawId}) )
      LIMIT 1;
    `);

    const activityRow = (activityRes.rows || activityRes)[0];
    if (!activityRow) {
      return null;
    }

    const targetActivityId = activityRow.activityId;
    const whereClauses: any[] = [sql`lss.activity_id = ${targetActivityId}`];

    if (status === "PENDING") {
      whereClauses.push(sql`lss.status::text IN ('SUBMITTED', 'UNDER_REVIEW', 'PENDING')`);
    } else if (status === "REVIEWED") {
      whereClauses.push(sql`lss.status::text IN ('GRADED', 'APPROVED', 'COMPLETED')`);
    }

    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      whereClauses.push(sql`(
        COALESCE(u.name, '') ILIKE ${q} OR
        COALESCE(u.email, '') ILIKE ${q}
      )`);
    }

    const whereSql = sql`WHERE ${sql.join(whereClauses, sql` AND `)}`;

    let orderBySql = sql`ORDER BY lss.created_at DESC, lss.id DESC`;
    if (sort === "submitted_asc") {
      orderBySql = sql`ORDER BY lss.created_at ASC, lss.id ASC`;
    } else if (sort === "name_asc") {
      orderBySql = sql`ORDER BY COALESCE(u.name, 'Deleted Student') ASC, lss.created_at DESC`;
    } else if (sort === "name_desc") {
      orderBySql = sql`ORDER BY COALESCE(u.name, 'Deleted Student') DESC, lss.created_at DESC`;
    }

    const countRes = await db.execute<any>(sql`
      ${cte}
      SELECT COUNT(*)::int AS total
      FROM latest_student_sub lss
      LEFT JOIN users u ON u.id = lss.user_id
      ${whereSql};
    `);
    const total = Number((countRes.rows || countRes)[0]?.total || 0);

    const rowsRes = await db.execute<any>(sql`
      ${cte}
      SELECT
        lss.id,
        lss.activity_id AS "activityId",
        lss.user_id AS "studentId",
        COALESCE(u.name, 'Deleted Student') AS "studentName",
        COALESCE(u.email, '') AS "studentEmail",
        COALESCE(u.phone, '') AS "studentPhone",
        lss.lesson_id AS "lessonId",
        lss.assignment_id AS "assignmentId",
        ${activityRow.title} AS "lessonTitle",
        ${activityRow.courseTitle} AS "courseTitle",
        lss.type,
        lss.submission_url AS "submissionUrl",
        lss.submission_text AS "submissionText",
        lss.code_snippet AS "codeSnippet",
        lss.video_url AS "videoUrl",
        lss.score,
        COALESCE(lss.max_score, 100) AS "maxScore",
        lss.status,
        lss.mentor_feedback AS "mentorFeedback",
        lss.evaluated_at AS "evaluatedAt",
        lss.created_at AS "createdAt",
        lss.updated_at AS "updatedAt",
        lss.attempt_count AS "attemptCount"
      FROM latest_student_sub lss
      LEFT JOIN users u ON u.id = lss.user_id
      ${whereSql}
      ${orderBySql}
      LIMIT ${limit} OFFSET ${offset};
    `);

    // Ordered pending submission IDs for "Next pending" review workflow
    const pendingRes = await db.execute<any>(sql`
      ${cte}
      SELECT lss.id
      FROM latest_student_sub lss
      WHERE lss.activity_id = ${targetActivityId}
        AND lss.status::text IN ('SUBMITTED', 'UNDER_REVIEW', 'PENDING')
      ORDER BY lss.created_at ASC, lss.id ASC;
    `);

    const isQuiz = ["quiz", "mcq"].includes(String(activityRow.type || "").toLowerCase());

    return {
      activity: {
        ...activityRow,
        tab: isQuiz ? "quizzes" : "assignments",
        avgScore: activityRow.avgScore !== null && activityRow.avgScore !== undefined ? Number(activityRow.avgScore) : null,
      },
      items: rowsRes.rows || rowsRes,
      total,
      page,
      limit,
      pendingSubmissionIds: (pendingRes.rows || pendingRes).map((r: any) => r.id),
    };
  },

  async getActivityNotSubmitted(options: {
    callerUserId: string;
    callerRoles: string[];
    activityId: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const { callerUserId, callerRoles, activityId, search } = options;
    const page = Math.max(1, Number(options.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(options.limit) || 20));
    const offset = (page - 1) * limit;
    const { isMentorOnly } = getCallerScope(callerRoles);

    const detail = await this.getActivityDetail({
      callerUserId,
      callerRoles,
      activityId,
      page: 1,
      limit: 1,
    });

    if (!detail || !detail.activity.courseId) {
      return {
        items: [],
        total: 0,
        page,
        limit,
        orphaned: !detail || !detail.activity.courseId,
      };
    }

    const courseId = detail.activity.courseId;
    const targetActivityId = detail.activity.activityId;

    // Resolve all matching course/pathway IDs & slugs for enrollment lookup
    const courseRefsRes = await db.execute<any>(sql`
      SELECT id, slug FROM courses WHERE id = ${courseId} OR slug = ${courseId}
      UNION
      SELECT id, slug FROM pathways WHERE id = ${courseId} OR slug = ${courseId};
    `);
    const refIds = new Set<string>([courseId]);
    for (const r of (courseRefsRes.rows || courseRefsRes) as any[]) {
      if (r.id) refIds.add(r.id);
      if (r.slug) refIds.add(r.slug);
    }
    const refArray = Array.from(refIds);

    const mentorJoinSql = isMentorOnly
      ? sql`AND EXISTS (
          SELECT 1 FROM mentor_mentees mm
          JOIN mentors m ON m.id = mm.mentor_id
          WHERE mm.mentee_id = u.id
            AND m.user_id = ${callerUserId}
            AND mm.status = 'ACTIVE'
        )`
      : sql``;

    const searchSql =
      search && search.trim()
        ? sql`AND (COALESCE(u.name, '') ILIKE ${`%${search.trim()}%`} OR COALESCE(u.email, '') ILIKE ${`%${search.trim()}%`})`
        : sql``;

    const matchCourseSql = sql.join(
      refArray.map((ref) => sql`e.pathway_id = ${ref} OR e.item_id = ${ref}`),
      sql` OR `
    );

    const baseQuery = sql`
      FROM enrollments e
      JOIN users u ON u.id = e.user_id
      WHERE e.status = 'ACTIVE'
        AND (${matchCourseSql})
        AND NOT EXISTS (
          SELECT 1 FROM submissions s
          WHERE s.user_id = u.id
            AND s.status::text <> 'DRAFT'
            AND (
              CASE
                WHEN s.assignment_id IS NOT NULL AND s.assignment_id <> '' THEN 'assignment:' || s.assignment_id
                ELSE 'lesson:' || s.lesson_id
              END
            ) = ${targetActivityId}
        )
        ${mentorJoinSql}
        ${searchSql}
    `;

    const countRes = await db.execute<any>(sql`
      SELECT COUNT(DISTINCT u.id)::int AS total
      ${baseQuery};
    `);
    const total = Number((countRes.rows || countRes)[0]?.total || 0);

    const rowsRes = await db.execute<any>(sql`
      SELECT DISTINCT ON (u.id)
        u.id AS "studentId",
        COALESCE(u.name, 'Student') AS "studentName",
        COALESCE(u.email, '') AS "studentEmail",
        e.enrolled_at AS "enrolledAt"
      ${baseQuery}
      ORDER BY u.id, e.enrolled_at DESC NULLS LAST
      LIMIT ${limit} OFFSET ${offset};
    `);

    return {
      items: rowsRes.rows || rowsRes,
      total,
      page,
      limit,
      orphaned: false,
    };
  },

  async exportActivityCsv(options: {
    callerUserId: string;
    callerRoles: string[];
    activityId: string;
    status?: string;
    search?: string;
    sort?: string;
  }) {
    const detail = await this.getActivityDetail({
      ...options,
      page: 1,
      limit: 5000,
    });
    if (!detail) return null;

    const header = ["Student", "Email", "Status", "Score", "Submitted Time"]
      .map(escapeCsvCell)
      .join(",");

    const lines = (detail.items || []).map((row: any) => {
      const scoreStr =
        row.score !== null && row.score !== undefined
          ? `${row.score}/${row.maxScore || 100}`
          : "—";
      const submittedStr = row.createdAt ? new Date(row.createdAt).toISOString() : "";
      return [
        escapeCsvCell(row.studentName || "Deleted Student"),
        escapeCsvCell(row.studentEmail || ""),
        escapeCsvCell(row.status || ""),
        escapeCsvCell(scoreStr),
        escapeCsvCell(submittedStr),
      ].join(",");
    });

    return {
      filename: `${String(detail.activity.title || "activity")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "") || "activity"}-submissions.csv`,
      csv: [header, ...lines].join("\r\n"),
    };
  },

  async getUnifiedAssignments(params: {
    callerUserId: string;
    callerRoles: string[];
    courseId?: string;
    status?: string;
    search?: string;
    includeTestAccounts?: boolean;
    includeUnlinked?: boolean;
    page?: number;
    limit?: number;
  }) {
    const { isAdminOrManager, isMentorOnly } = getCallerScope(params.callerRoles);
    const allowTest = isAdminOrManager && Boolean(params.includeTestAccounts);
    const allowUnlinked = isAdminOrManager && Boolean(params.includeUnlinked);
    const hasCa = await hasCourseAssignmentsTable();

    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const offset = (page - 1) * limit;

    const notTest = allowTest ? sql`TRUE` : notTestAccountSql("u");
    const mentorLegacy = isMentorOnly
      ? sql`AND EXISTS (
          SELECT 1 FROM mentor_mentees mm
          JOIN mentors m ON m.id = mm.mentor_id
          WHERE mm.mentee_id::text = s.user_id::text AND m.user_id::text = ${params.callerUserId} AND mm.status = 'ACTIVE'
        )`
      : sql``;
    const mentorUpload = isMentorOnly
      ? sql`AND EXISTS (
          SELECT 1 FROM mentor_mentees mm
          JOIN mentors m ON m.id = mm.mentor_id
          WHERE mm.mentee_id::text = asub.student_id::text AND m.user_id::text = ${params.callerUserId} AND mm.status = 'ACTIVE'
        )`
      : sql``;

    const caJoinSql = hasCa ? sql`LEFT JOIN course_assignments ca ON ca.id::text = u.aid` : sql``;
    const titleExpr = hasCa
      ? sql`COALESCE(l.title, ca.title, 'Deleted activity')::text`
      : sql`COALESCE(l.title, 'Deleted activity')::text`;
    const linkedCond = allowUnlinked
      ? sql`TRUE`
      : hasCa
      ? sql`(l.id IS NOT NULL OR ca.id IS NOT NULL)`
      : sql`(l.id IS NOT NULL)`;
    const courseJoinExpr = hasCa
      ? sql`COALESCE(NULLIF(u.s_course_id, ''), cm.course_id::text, ca.course_id::text)`
      : sql`COALESCE(NULLIF(u.s_course_id, ''), cm.course_id::text)`;
    const courseCond =
      params.courseId && params.courseId !== "ALL"
        ? sql`AND (c.id::text = ${params.courseId} OR u.s_course_id = ${params.courseId})`
        : sql``;
    const searchCond =
      params.search && params.search.trim()
        ? sql`AND (
            ${titleExpr} ILIKE ${`%${params.search.trim()}%`}
            OR COALESCE(c.title, '') ILIKE ${`%${params.search.trim()}%`}
          )`
        : sql``;

    const havingCond =
      params.status === "TO_REVIEW"
        ? sql`HAVING SUM(CASE WHEN is_pending THEN 1 ELSE 0 END) > 0`
        : params.status === "REVIEWED"
        ? sql`HAVING SUM(CASE WHEN is_pending THEN 1 ELSE 0 END) = 0 AND COUNT(*) > 0`
        : sql``;

    const res = await db.execute<any>(sql`
      WITH unified AS (
        SELECT
          COALESCE(NULLIF(s.lesson_id, ''), NULLIF(s.assignment_id, ''))::text AS aid,
          (
            CASE
              WHEN LOWER(COALESCE(s.pathway_id, '')) LIKE 'pwy_int_bca_%'
                THEN REPLACE(s.pathway_id, 'pwy_', 'crs_')
              ELSE NULLIF(s.pathway_id, '')
            END
          )::text AS s_course_id,
          (UPPER(COALESCE(s.status::text, 'PENDING')) NOT IN ('GRADED', 'REVIEWED')) AS is_pending,
          COALESCE(NULLIF(s.created_at::text, '')::timestamptz, NOW()) AS submitted_at
        FROM submissions s
        JOIN users u ON u.id::text = s.user_id::text
        WHERE UPPER(COALESCE(s.type::text, 'ASSIGNMENT')) NOT IN ('QUIZ', 'MCQ')
          AND UPPER(COALESCE(s.status::text, 'PENDING')) <> 'DRAFT'
          AND COALESCE(NULLIF(s.lesson_id, ''), NULLIF(s.assignment_id, '')) IS NOT NULL
          AND ${notTest}
          ${mentorLegacy}

        UNION ALL

        SELECT
          asub.assignment_id::text AS aid,
          (
            CASE
              WHEN NOT EXISTS (
                SELECT 1 FROM enrollments e_cs
                WHERE e_cs.user_id::text = asub.student_id::text
                  AND e_cs.status = 'ACTIVE'
                  AND COALESCE(e_cs.pathway_id, e_cs.item_id) = 'cs-agentic'
              )
              THEN (
                SELECT REPLACE(COALESCE(e_bca.pathway_id, e_bca.item_id), 'pwy_', 'crs_')
                FROM enrollments e_bca
                WHERE e_bca.user_id::text = asub.student_id::text
                  AND e_bca.status = 'ACTIVE'
                  AND LOWER(COALESCE(e_bca.pathway_id, e_bca.item_id, '')) LIKE 'pwy_int_bca_%'
                ORDER BY e_bca.enrolled_at ASC
                LIMIT 1
              )
              ELSE NULL
            END
          )::text AS s_course_id,
          (COALESCE(asub.review_status::text, 'NOT_REVIEWED') = 'NOT_REVIEWED') AS is_pending,
          COALESCE(asub.updated_at, asub.created_at, NOW())::timestamptz AS submitted_at
        FROM lesson_assignment_submissions asub
        JOIN users u ON u.id::text = asub.student_id::text
        WHERE ${notTest}
          ${mentorUpload}
      ),
      grouped AS (
        SELECT
          u.aid AS assignment_id,
          ${titleExpr} AS title,
          COALESCE(NULLIF(u.s_course_id, ''), c.id::text, '')::text AS course_id,
          COALESCE(c.title, '')::text AS course_title,
          COALESCE(m.title, '')::text AS module_title,
          COUNT(*)::int AS total_submissions,
          SUM(CASE WHEN u.is_pending THEN 1 ELSE 0 END)::int AS pending_count,
          SUM(CASE WHEN NOT u.is_pending THEN 1 ELSE 0 END)::int AS reviewed_count,
          MAX(u.submitted_at) AS latest_submitted_at,
          MAX(l.deadline_at) AS deadline_at
        FROM unified u
        LEFT JOIN lessons l ON l.id::text = u.aid
        ${caJoinSql}
        LEFT JOIN LATERAL (
          SELECT ml.module_id FROM module_lessons ml WHERE ml.lesson_id::text = l.id::text LIMIT 1
        ) ml ON TRUE
        LEFT JOIN modules m ON m.id::text = ml.module_id::text
        LEFT JOIN LATERAL (
          SELECT cm.course_id
          FROM course_modules cm
          WHERE cm.module_id::text = m.id::text
          ORDER BY CASE WHEN cm.course_id::text = 'cs-agentic' THEN 0 ELSE 1 END, cm.position ASC
          LIMIT 1
        ) cm ON TRUE
        LEFT JOIN courses c ON c.id::text = ${courseJoinExpr}
        WHERE ${linkedCond}
          ${courseCond}
          ${searchCond}
        GROUP BY u.aid, ${titleExpr}, COALESCE(NULLIF(u.s_course_id, ''), c.id::text, ''), COALESCE(c.title, ''), COALESCE(m.title, '')
        ${havingCond}
      ),
      counted AS (
        SELECT
          *,
          (
            SELECT COUNT(DISTINCT e.user_id)::int
            FROM enrollments e
            JOIN users eu ON eu.id = e.user_id
            WHERE e.status = 'ACTIVE'
              AND eu.role = 'STUDENT'
              AND eu.is_active = true
              AND ${notTestAccountSql("eu")}
              AND grouped.course_id <> ''
              AND (
                e.pathway_id::text = grouped.course_id
                OR e.item_id::text = grouped.course_id
              )
              ${isMentorOnly ? sql`AND EXISTS (
                SELECT 1 FROM mentor_mentees mm
                JOIN mentors m ON m.id = mm.mentor_id
                WHERE mm.mentee_id::text = e.user_id::text
                  AND m.user_id::text = ${params.callerUserId}
                  AND mm.status = 'ACTIVE'
              )` : sql``}
          ) AS total_students,
          COUNT(*) OVER()::int AS full_count
        FROM grouped
      )
      SELECT * FROM counted
      ORDER BY latest_submitted_at DESC, pending_count DESC, title ASC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const rows = res.rows || [];
    const total = Number(rows[0]?.full_count || 0);
    return {
      items: rows.map((r: any) => ({
        assignmentId: r.assignment_id,
        title: r.title,
        courseId: r.course_id || null,
        courseTitle: r.course_title || null,
        moduleTitle: r.module_title || null,
        totalSubmissions: Number(r.total_submissions || 0),
        totalStudents: Number(r.total_students || 0),
        deadlineAt: r.deadline_at || null,
        pendingCount: Number(r.pending_count || 0),
        reviewedCount: Number(r.reviewed_count || 0),
        latestSubmittedAt: r.latest_submitted_at,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async getUnifiedAssignmentDetail(params: {
    callerUserId: string;
    callerRoles: string[];
    assignmentId: string;
    status?: string;
    search?: string;
    includeTestAccounts?: boolean;
    page?: number;
    limit?: number;
  }) {
    const { isAdminOrManager, isMentorOnly } = getCallerScope(params.callerRoles);
    const allowTest = isAdminOrManager && Boolean(params.includeTestAccounts);
    const hasCa = await hasCourseAssignmentsTable();
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 25));
    const offset = (page - 1) * limit;

    const caJoinMeta = hasCa ? sql`LEFT JOIN course_assignments ca ON ca.id::text = x.aid` : sql``;
    const metaTitle = hasCa
      ? sql`COALESCE(l.title, ca.title, 'Deleted activity')::text`
      : sql`COALESCE(l.title, 'Deleted activity')::text`;
    const metaInstructions = hasCa
      ? sql`COALESCE(l.content, ca.description, '')::text`
      : sql`COALESCE(l.content, '')::text`;
    const metaCourseJoin = hasCa
      ? sql`COALESCE(cm.course_id::text, ca.course_id::text)`
      : sql`cm.course_id::text`;

    const metaRes = await db.execute<any>(sql`
      SELECT
        ${metaTitle} AS title,
        ${metaInstructions} AS instructions,
        COALESCE(c.title, '')::text AS course_title,
        COALESCE(m.title, '')::text AS module_title
      FROM (SELECT ${params.assignmentId}::text AS aid) x
      LEFT JOIN lessons l ON l.id::text = x.aid
      ${caJoinMeta}
      LEFT JOIN LATERAL (
        SELECT ml.module_id FROM module_lessons ml WHERE ml.lesson_id::text = l.id::text LIMIT 1
      ) ml ON TRUE
      LEFT JOIN modules m ON m.id::text = ml.module_id::text
      LEFT JOIN LATERAL (
        SELECT cm.course_id
        FROM course_modules cm
        WHERE cm.module_id::text = m.id::text
        ORDER BY CASE WHEN cm.course_id::text = 'cs-agentic' THEN 0 ELSE 1 END, cm.position ASC
        LIMIT 1
      ) cm ON TRUE
      LEFT JOIN courses c ON c.id::text = ${metaCourseJoin}
      LIMIT 1
    `);
    const meta = metaRes.rows?.[0] || {
      title: "Deleted activity",
      instructions: "",
      course_title: "",
      module_title: "",
    };

    const notTest = allowTest ? sql`TRUE` : notTestAccountSql("u");
    const mentorLegacy = isMentorOnly
      ? sql`AND EXISTS (
          SELECT 1 FROM mentor_mentees mm
          JOIN mentors m ON m.id = mm.mentor_id
          WHERE mm.mentee_id = s.user_id AND m.user_id = ${params.callerUserId} AND mm.status = 'ACTIVE'
        )`
      : sql``;
    const mentorUpload = isMentorOnly
      ? sql`AND EXISTS (
          SELECT 1 FROM mentor_mentees mm
          JOIN mentors m ON m.id = mm.mentor_id
          WHERE mm.mentee_id = asub.student_id AND m.user_id = ${params.callerUserId} AND mm.status = 'ACTIVE'
        )`
      : sql``;

    const statusCond =
      params.status === "TO_REVIEW"
        ? sql`AND is_pending = TRUE`
        : params.status === "REVIEWED"
        ? sql`AND is_pending = FALSE`
        : sql``;
    const searchCond =
      params.search && params.search.trim()
        ? sql`AND (student_name ILIKE ${`%${params.search.trim()}%`} OR student_email ILIKE ${`%${params.search.trim()}%`})`
        : sql``;

    const res = await db.execute<any>(sql`
      WITH rows_all AS (
        SELECT
          s.id::text AS id,
          'legacy'::text AS source,
          s.user_id::text AS student_id,
          COALESCE(u.name, 'Student')::text AS student_name,
          COALESCE(u.email, '')::text AS student_email,
          COALESCE(u.phone, '')::text AS student_phone,
          COALESCE(NULLIF(s.created_at::text, '')::timestamptz, NOW()) AS submitted_at,
          (UPPER(COALESCE(s.status::text, 'PENDING')) NOT IN ('GRADED', 'REVIEWED')) AS is_pending,
          COALESCE(s.status::text, 'PENDING')::text AS raw_status,
          COALESCE(s.submission_text, s.code_snippet, '')::text AS text_content,
          '[]'::jsonb AS files,
          '[]'::jsonb AS links,
          COALESCE(s.video_url, s.submission_url, '')::text AS media_url,
          s.score AS score,
          COALESCE(s.mentor_feedback, '')::text AS admin_comment,
          s.evaluated_at::text AS reviewed_at
        FROM submissions s
        JOIN users u ON u.id::text = s.user_id::text
        WHERE COALESCE(NULLIF(s.lesson_id, ''), NULLIF(s.assignment_id, '')) = ${params.assignmentId}
          AND UPPER(COALESCE(s.type::text, 'ASSIGNMENT')) NOT IN ('QUIZ', 'MCQ')
          AND UPPER(COALESCE(s.status::text, 'PENDING')) <> 'DRAFT'
          AND ${notTest}
          ${mentorLegacy}

        UNION ALL

        SELECT
          asub.id::text AS id,
          'upload'::text AS source,
          asub.student_id::text AS student_id,
          COALESCE(u.name, 'Student')::text AS student_name,
          COALESCE(u.email, '')::text AS student_email,
          COALESCE(u.phone, '')::text AS student_phone,
          COALESCE(asub.updated_at, asub.created_at, NOW())::timestamptz AS submitted_at,
          (COALESCE(asub.review_status::text, 'NOT_REVIEWED') = 'NOT_REVIEWED') AS is_pending,
          COALESCE(asub.review_status::text, 'NOT_REVIEWED')::text AS raw_status,
          COALESCE(asub.text, '')::text AS text_content,
          COALESCE(asub.files, '[]'::jsonb) AS files,
          COALESCE(asub.links, '[]'::jsonb) AS links,
          ''::text AS media_url,
          NULL::int AS score,
          COALESCE(asub.admin_comment, '')::text AS admin_comment,
          asub.reviewed_at::text AS reviewed_at
        FROM lesson_assignment_submissions asub
        JOIN users u ON u.id::text = asub.student_id::text
        WHERE asub.assignment_id::text = ${params.assignmentId}
          AND ${notTest}
          ${mentorUpload}
      ),
      filtered AS (
        SELECT *, COUNT(*) OVER()::int AS full_count
        FROM rows_all
        WHERE TRUE ${statusCond} ${searchCond}
      )
      SELECT * FROM filtered
      ORDER BY is_pending DESC, submitted_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const rows = res.rows || [];
    const total = Number(rows[0]?.full_count || 0);
    return {
      assignment: {
        id: params.assignmentId,
        title: meta.title || "Deleted activity",
        instructions: extractReadableInstructions(meta.instructions),
        courseTitle: meta.course_title || null,
        moduleTitle: meta.module_title || null,
      },
      items: rows.map((r: any) => ({
        id: r.id,
        source: r.source,
        assignmentId: params.assignmentId,
        studentId: r.student_id,
        studentName: r.student_name,
        studentEmail: r.student_email,
        studentPhone: r.student_phone,
        submittedAt: r.submitted_at,
        status: r.is_pending ? "TO_REVIEW" : "REVIEWED",
        rawStatus: r.raw_status,
        text: r.text_content,
        files: Array.isArray(r.files) ? r.files : [],
        links: Array.isArray(r.links) ? r.links : [],
        mediaUrl: r.media_url || null,
        score: r.score !== null && r.score !== undefined ? Number(r.score) : null,
        adminComment: r.admin_comment || "",
        reviewedAt: r.reviewed_at || null,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async getUnifiedAssignmentNotSubmitted(params: {
    callerUserId: string;
    callerRoles: string[];
    assignmentId: string;
    search?: string;
    includeTestAccounts?: boolean;
    page?: number;
    limit?: number;
  }) {
    const { isAdminOrManager, isMentorOnly } = getCallerScope(params.callerRoles);
    const allowTest = isAdminOrManager && Boolean(params.includeTestAccounts);
    const hasCa = await hasCourseAssignmentsTable();
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 25));
    const offset = (page - 1) * limit;

    const caJoinMeta = hasCa ? sql`LEFT JOIN course_assignments ca ON ca.id::text = x.aid` : sql``;
    const metaCourseJoin = hasCa
      ? sql`COALESCE(cm.course_id::text, ca.course_id::text)`
      : sql`cm.course_id::text`;

    const metaRes = await db.execute<any>(sql`
      SELECT
        ${metaCourseJoin} AS course_id
      FROM (SELECT ${params.assignmentId}::text AS aid) x
      LEFT JOIN lessons l ON l.id::text = x.aid
      ${caJoinMeta}
      LEFT JOIN LATERAL (
        SELECT ml.module_id FROM module_lessons ml WHERE ml.lesson_id::text = l.id::text LIMIT 1
      ) ml ON TRUE
      LEFT JOIN modules m ON m.id::text = ml.module_id::text
      LEFT JOIN LATERAL (
        SELECT cm.course_id
        FROM course_modules cm
        WHERE cm.module_id::text = m.id::text
        ORDER BY CASE WHEN cm.course_id::text = 'cs-agentic' THEN 0 ELSE 1 END, cm.position ASC
        LIMIT 1
      ) cm ON TRUE
      LIMIT 1
    `);

    const resolvedCourseId = metaRes.rows?.[0]?.course_id ? String(metaRes.rows[0].course_id) : "";
    if (!resolvedCourseId) {
      return { items: [], total: 0, page, limit, totalPages: 1 };
    }

    const notTest = allowTest ? sql`TRUE` : notTestAccountSql("u");
    const mentorCond = isMentorOnly
      ? sql`AND EXISTS (
          SELECT 1 FROM mentor_mentees mm
          JOIN mentors m ON m.id = mm.mentor_id
          WHERE mm.mentee_id::text = u.id::text
            AND m.user_id::text = ${params.callerUserId}
            AND mm.status = 'ACTIVE'
        )`
      : sql``;
    const searchCond =
      params.search && params.search.trim()
        ? sql`AND (
            COALESCE(u.name, '') ILIKE ${`%${params.search.trim()}%`}
            OR COALESCE(u.email, '') ILIKE ${`%${params.search.trim()}%`}
            OR COALESCE(u.phone, '') ILIKE ${`%${params.search.trim()}%`}
          )`
        : sql``;

    const res = await db.execute<any>(sql`
      WITH not_submitted AS (
        SELECT DISTINCT ON (u.id)
          u.id AS student_id,
          COALESCE(NULLIF(TRIM(u.name), ''), u.phone, 'Student')::text AS student_name,
          u.email AS student_email,
          u.phone AS student_phone,
          e.created_at AS enrolled_at
        FROM enrollments e
        JOIN users u ON u.id::text = e.user_id::text
        WHERE e.status = 'ACTIVE'
          AND u.role = 'STUDENT'
          AND u.is_active = true
          AND (e.pathway_id::text = ${resolvedCourseId} OR e.item_id::text = ${resolvedCourseId})
          AND ${notTest}
          ${mentorCond}
          ${searchCond}
          AND NOT EXISTS (
            SELECT 1 FROM submissions s
            WHERE s.user_id::text = u.id::text
              AND COALESCE(NULLIF(s.lesson_id, ''), NULLIF(s.assignment_id, ''))::text = ${params.assignmentId}
              AND UPPER(COALESCE(s.type::text, 'ASSIGNMENT')) NOT IN ('QUIZ', 'MCQ')
              AND UPPER(COALESCE(s.status::text, 'PENDING')) <> 'DRAFT'
          )
          AND NOT EXISTS (
            SELECT 1 FROM lesson_assignment_submissions asub
            WHERE asub.student_id::text = u.id::text
              AND asub.assignment_id::text = ${params.assignmentId}
          )
        ORDER BY u.id, e.created_at DESC
      ),
      counted AS (
        SELECT *, COUNT(*) OVER()::int AS full_count FROM not_submitted
      )
      SELECT * FROM counted
      ORDER BY student_name ASC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const rows = res.rows || [];
    const total = Number(rows[0]?.full_count || 0);
    return {
      items: rows.map((r: any) => ({
        studentId: r.student_id,
        studentName: r.student_name,
        studentEmail: r.student_email,
        studentPhone: r.student_phone,
        enrolledAt: r.enrolled_at,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },
};
