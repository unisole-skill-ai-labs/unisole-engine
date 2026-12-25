import crypto from "crypto";
import bcrypt from "bcryptjs";
import { pool } from "../db";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { extractUserRoles } from "../utils/admin-roles";

export type CollegePortalRole = "COLLEGE_COORDINATOR" | "FACULTY_SUPERVISOR" | "ADMIN";

export interface CollegePortalScope {
  userId: string;
  role: CollegePortalRole;
  collegeId: string | null;
  collegeName: string | null;
  isAdminPreview: boolean;
}

async function tableExists(tableName: string): Promise<boolean> {
  const res = await pool.query<{ exists: boolean }>(
    `SELECT to_regclass($1) IS NOT NULL AS exists`,
    [`public.${tableName}`]
  );
  return Boolean(res.rows[0]?.exists);
}

export async function resolveCollegeScope(
  authUser: { id: string; role?: string; roles?: string[]; metadata?: any },
  requestedCollegeId?: string
): Promise<CollegePortalScope> {
  const dbRes = await pool.query<{
    id: string;
    role: string;
    college_id: string | null;
    metadata: any;
    college_name: string | null;
  }>(
    `SELECT
       u.id,
       u.role::text AS role,
       u.college_id,
       u.metadata,
       c.name AS college_name
     FROM public.users u
     LEFT JOIN public.colleges c ON c.id = u.college_id
     WHERE u.id = $1
     LIMIT 1`,
    [authUser.id]
  );

  const row = dbRes.rows[0];
  if (!row) {
    throw new ForbiddenError("Account not found.");
  }

  const roles = Array.from(
    new Set([
      ...extractUserRoles(authUser),
      String(row.role || "").toUpperCase(),
      ...(Array.isArray(row.metadata?.roles)
        ? row.metadata.roles.map((r: any) => String(r).toUpperCase())
        : []),
    ])
  );

  const isAdmin = roles.includes("SUPER_ADMIN") || roles.includes("ADMIN");
  const isCoordinator = roles.includes("COLLEGE_COORDINATOR");
  const isSupervisor = roles.includes("FACULTY_SUPERVISOR");

  if (!isAdmin && !isCoordinator && !isSupervisor) {
    throw new ForbiddenError(
      "Access restricted to College Coordinators, Faculty Supervisors, or Admins."
    );
  }

  const userCollegeId =
    row.college_id || (typeof row.metadata?.collegeId === "string" ? row.metadata.collegeId : null);

  if (isAdmin && !isCoordinator && !isSupervisor) {
    const cleanReq = requestedCollegeId?.trim() || userCollegeId || null;
    let collegeName = row.college_name || null;
    if (cleanReq && cleanReq !== row.college_id) {
      const cRes = await pool.query<{ name: string }>(
        `SELECT name FROM public.colleges WHERE id = $1 LIMIT 1`,
        [cleanReq]
      );
      collegeName = cRes.rows[0]?.name || null;
    }
    return {
      userId: row.id,
      role: "ADMIN",
      collegeId: cleanReq,
      collegeName,
      isAdminPreview: true,
    };
  }

  const role: CollegePortalRole = isCoordinator ? "COLLEGE_COORDINATOR" : "FACULTY_SUPERVISOR";

  if (role === "COLLEGE_COORDINATOR" && !userCollegeId) {
    throw new ForbiddenError(
      "No college is linked to this coordinator account yet. Contact Unisole support."
    );
  }

  return {
    userId: row.id,
    role,
    collegeId: userCollegeId,
    collegeName: row.college_name || null,
    isAdminPreview: false,
  };
}

export const collegePortalService = {
  async getMeAndSummary(scope: CollegePortalScope) {
    const hasBatches = await tableExists("internship_batches");
    const hasLogbook = await tableExists("internship_logbook_entries");
    const hasReports = await tableExists("internship_reports");

    const students = await this.listStudents(scope);
    const totalStudents = students.students.length;
    const paidStudents = students.students.filter((s) => s.paymentStatus === "PAID").length;
    const pendingStudents = totalStudents - paidStudents;
    const avgVerifiedHours =
      totalStudents > 0
        ? Math.round(
            (students.students.reduce((acc, s) => acc + (s.verifiedHours || 0), 0) / totalStudents) *
              10
          ) / 10
        : 0;
    const reportsSubmitted = students.students.filter(
      (s) => s.reportStatus === "SUBMITTED" || s.reportStatus === "APPROVED"
    ).length;
    const certificatesIssued = students.students.filter((s) => Boolean(s.certificateNumber)).length;

    let batchCount = 0;
    if (hasBatches) {
      const bRes = await this.listBatches(scope);
      batchCount = bRes.batches.length;
    }

    return {
      scope,
      features: { hasBatches, hasLogbook, hasReports },
      summary: {
        totalStudents,
        paidStudents,
        pendingStudents,
        batchCount,
        avgVerifiedHours,
        reportsSubmitted,
        certificatesIssued,
      },
    };
  },

  async listCollegesForAdmin(scope: CollegePortalScope) {
    if (!scope.isAdminPreview) {
      return {
        colleges: scope.collegeId ? [{ id: scope.collegeId, name: scope.collegeName }] : [],
      };
    }
    const res = await pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM public.colleges WHERE is_active = true ORDER BY name ASC LIMIT 200`
    );
    return { colleges: res.rows };
  },

  async listBatches(scope: CollegePortalScope) {
    if (!(await tableExists("internship_batches"))) return { batches: [] };

    const params: any[] = [];
    const clauses: string[] = [];

    if (scope.role === "FACULTY_SUPERVISOR") {
      params.push(scope.userId);
      clauses.push(`b.supervisor_id = $${params.length}`);
    } else if (scope.collegeId) {
      params.push(scope.collegeId);
      clauses.push(`(b.college_id = $${params.length} OR EXISTS (
        SELECT 1 FROM public.internship_batch_members bm2
        JOIN public.internship_registrations ir2 ON ir2.user_id = bm2.user_id
        WHERE bm2.batch_id = b.id AND ir2.college_id = $${params.length}
      ))`);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await pool.query(
      `SELECT
         b.id,
         b.name,
         b.grouping_level AS "groupingLevel",
         b.pathway_id AS "pathwayId",
         p.title AS "pathwayTitle",
         b.college_id AS "collegeId",
         c.name AS "collegeName",
         m.name AS "mentorName",
         s.name AS "supervisorName",
         b.capacity,
         b.schedule_text AS "scheduleText",
         b.meeting_link AS "meetingLink",
         b.status,
         COALESCE(cnt.student_count, 0)::int AS "studentCount"
       FROM public.internship_batches b
       LEFT JOIN public.pathways p ON p.id = b.pathway_id
       LEFT JOIN public.colleges c ON c.id = b.college_id
       LEFT JOIN public.users m ON m.id = b.mentor_id
       LEFT JOIN public.users s ON s.id = b.supervisor_id
       LEFT JOIN (
         SELECT batch_id, COUNT(*)::int AS student_count
         FROM public.internship_batch_members
         GROUP BY batch_id
       ) cnt ON cnt.batch_id = b.id
       ${whereSql}
       ORDER BY b.created_at DESC`,
      params
    );
    return { batches: res.rows };
  },

  async listStudents(scope: CollegePortalScope, filters?: { search?: string }) {
    const hasBatches = await tableExists("internship_batches");
    const hasLogbook = await tableExists("internship_logbook_entries");
    const hasReports = await tableExists("internship_reports");

    const params: any[] = [];
    const clauses: string[] = [];

    if (scope.role === "FACULTY_SUPERVISOR") {
      if (!hasBatches) return { students: [] };
      params.push(scope.userId);
      clauses.push(`EXISTS (
        SELECT 1 FROM public.internship_batch_members bm_sup
        JOIN public.internship_batches b_sup ON b_sup.id = bm_sup.batch_id
        WHERE bm_sup.user_id = u.id AND b_sup.supervisor_id = $${params.length}
      )`);
    } else if (scope.collegeId) {
      params.push(scope.collegeId);
      clauses.push(`(ir.college_id = $${params.length} OR u.college_id = $${params.length})`);
    }

    if (filters?.search?.trim()) {
      params.push(`%${filters.search.trim()}%`);
      clauses.push(`(
        u.name ILIKE $${params.length} OR
        u.phone ILIKE $${params.length} OR
        u.email ILIKE $${params.length} OR
        COALESCE(ir.university_roll_number, u.university_roll_number, '') ILIKE $${params.length}
      )`);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    const batchSelect = hasBatches
      ? `(SELECT b2.name FROM public.internship_batch_members bm2
          JOIN public.internship_batches b2 ON b2.id = bm2.batch_id
          WHERE bm2.user_id = u.id ORDER BY bm2.assigned_at DESC LIMIT 1) AS "batchName",`
      : `NULL::text AS "batchName",`;

    const logbookSelect = hasLogbook
      ? `COALESCE((SELECT SUM(lb.hours_completed)::float FROM public.internship_logbook_entries lb WHERE lb.user_id = u.id), 0) AS "totalHours",
         COALESCE((SELECT SUM(lb.hours_completed)::float FROM public.internship_logbook_entries lb WHERE lb.user_id = u.id AND lb.status = 'VERIFIED'), 0) AS "verifiedHours",`
      : `0::float AS "totalHours", 0::float AS "verifiedHours",`;

    const reportSelect = hasReports
      ? `(SELECT r2.status FROM public.internship_reports r2 WHERE r2.user_id = u.id ORDER BY r2.updated_at DESC LIMIT 1) AS "reportStatus",
         (SELECT r2.total_marks::float FROM public.internship_reports r2 WHERE r2.user_id = u.id ORDER BY r2.updated_at DESC LIMIT 1) AS "totalMarks",`
      : `NULL::text AS "reportStatus", NULL::float AS "totalMarks",`;

    const res = await pool.query(
      `SELECT
         u.id AS "userId",
         u.name,
         u.phone,
         u.email,
         COALESCE(ir.college_name, c.name) AS "collegeName",
         ir.program_name AS "programName",
         COALESCE(ir.university_roll_number, u.university_roll_number) AS "universityRollNumber",
         ir.selected_pathway_title AS "pathwayTitle",
         CASE WHEN EXISTS (
           SELECT 1 FROM public.enrollments e
           WHERE e.user_id = u.id AND e.status = 'ACTIVE'
         ) THEN 'PAID' ELSE 'PENDING' END AS "paymentStatus",
         ${batchSelect}
         ${logbookSelect}
         ${reportSelect}
         (SELECT cert.certificate_number FROM public.certificates cert
          WHERE LOWER(TRIM(cert.recipient_name)) = LOWER(TRIM(u.name)) AND cert.status = 'ACTIVE'
          ORDER BY cert.created_at DESC LIMIT 1) AS "certificateNumber"
       FROM public.internship_registrations ir
       JOIN public.users u ON u.id = ir.user_id
       LEFT JOIN public.colleges c ON c.id = COALESCE(ir.college_id, u.college_id)
       ${whereSql}
       ORDER BY u.name ASC NULLS LAST
       LIMIT 500`,
      params
    );

    return { students: res.rows };
  },

  async listLogbooks(scope: CollegePortalScope, status?: string) {
    if (!(await tableExists("internship_logbook_entries"))) return { entries: [] };
    const hasBatches = await tableExists("internship_batches");

    const params: any[] = [];
    const clauses: string[] = [];

    if (scope.role === "FACULTY_SUPERVISOR") {
      if (!hasBatches) return { entries: [] };
      params.push(scope.userId);
      clauses.push(`EXISTS (
        SELECT 1 FROM public.internship_batch_members bm_sup
        JOIN public.internship_batches b_sup ON b_sup.id = bm_sup.batch_id
        WHERE bm_sup.user_id = lb.user_id AND b_sup.supervisor_id = $${params.length}
      )`);
    } else if (scope.collegeId) {
      params.push(scope.collegeId);
      clauses.push(`EXISTS (
        SELECT 1 FROM public.internship_registrations ir
        WHERE ir.user_id = lb.user_id AND ir.college_id = $${params.length}
      )`);
    }

    if (status?.trim()) {
      params.push(status.trim().toUpperCase());
      clauses.push(`lb.status = $${params.length}`);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await pool.query(
      `SELECT
         lb.id,
         lb.user_id AS "userId",
         u.name AS "studentName",
         u.phone AS "studentPhone",
         p.title AS "pathwayTitle",
         lb.week_number AS "weekNumber",
         lb.entry_date::text AS "entryDate",
         lb.hours_completed::float AS "hoursCompleted",
         lb.summary,
         lb.proof_url AS "proofUrl",
         lb.status,
         lb.reviewer_note AS "reviewerNote",
         lb.verified_at AS "verifiedAt"
       FROM public.internship_logbook_entries lb
       JOIN public.users u ON u.id = lb.user_id
       LEFT JOIN public.pathways p ON p.id = lb.pathway_id
       ${whereSql}
       ORDER BY lb.updated_at DESC
       LIMIT 300`,
      params
    );

    return { entries: res.rows };
  },

  async verifyLogbookEntry(scope: CollegePortalScope, entryId: string, note?: string | null) {
    if (!(await tableExists("internship_logbook_entries"))) {
      throw new NotFoundError("Logbook module is not initialized.");
    }
    const checkRes = await pool.query<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM public.internship_logbook_entries WHERE id = $1 LIMIT 1`,
      [entryId]
    );
    const entry = checkRes.rows[0];
    if (!entry) throw new NotFoundError("Logbook entry not found.");

    // Ownership guard — prevent cross-college / cross-batch verification
    if (scope.role === "FACULTY_SUPERVISOR") {
      if (!(await tableExists("internship_batch_members"))) {
        throw new ForbiddenError("You are not assigned to this student.");
      }
      const supCheck = await pool.query(
        `SELECT 1 FROM public.internship_batch_members bm
         JOIN public.internship_batches b ON b.id = bm.batch_id
         WHERE bm.user_id = $1 AND b.supervisor_id = $2 LIMIT 1`,
        [entry.user_id, scope.userId]
      );
      if (!supCheck.rows[0]) {
        throw new ForbiddenError("You can only verify logbooks for your assigned batch students.");
      }
    } else if (scope.role === "COLLEGE_COORDINATOR") {
      const colCheck = await pool.query(
        `SELECT 1 FROM public.internship_registrations ir
         WHERE ir.user_id = $1 AND ir.college_id = $2 LIMIT 1`,
        [entry.user_id, scope.collegeId]
      );
      if (!colCheck.rows[0]) {
        throw new ForbiddenError("You can only verify logbooks for your college's students.");
      }
    }

    const cleanNote = note && typeof note === "string" ? note.trim().slice(0, 2000) || null : null;
    if (cleanNote && cleanNote.length > 2000) {
      throw new ValidationError("Note too long.");
    }

    const updated = await pool.query(
      `UPDATE public.internship_logbook_entries
       SET
         status = 'VERIFIED',
         verified_by = $2,
         verified_at = NOW(),
         reviewer_note = COALESCE($3, reviewer_note),
         updated_at = NOW()
       WHERE id = $1
       RETURNING id, status, verified_at AS "verifiedAt", reviewer_note AS "reviewerNote"`,
      [entryId, scope.userId, cleanNote]
    );
    return { entry: updated.rows[0] };
  },

  async listReports(scope: CollegePortalScope) {
    if (!(await tableExists("internship_reports"))) return { reports: [] };
    const hasBatches = await tableExists("internship_batches");

    const params: any[] = [];
    const clauses: string[] = [];

    if (scope.role === "FACULTY_SUPERVISOR") {
      if (!hasBatches) return { reports: [] };
      params.push(scope.userId);
      clauses.push(`EXISTS (
        SELECT 1 FROM public.internship_batch_members bm_sup
        JOIN public.internship_batches b_sup ON b_sup.id = bm_sup.batch_id
        WHERE bm_sup.user_id = r.user_id AND b_sup.supervisor_id = $${params.length}
      )`);
    } else if (scope.collegeId) {
      params.push(scope.collegeId);
      clauses.push(`EXISTS (
        SELECT 1 FROM public.internship_registrations ir
        WHERE ir.user_id = r.user_id AND ir.college_id = $${params.length}
      )`);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await pool.query(
      `SELECT
         r.id,
         r.user_id AS "userId",
         u.name AS "studentName",
         u.phone AS "studentPhone",
         p.title AS "pathwayTitle",
         r.report_title AS "reportTitle",
         r.draft_file_url AS "draftFileUrl",
         r.status,
         r.report_marks::float AS "reportMarks",
         r.viva_marks::float AS "vivaMarks",
         r.total_marks::float AS "totalMarks",
         r.reviewer_note AS "reviewerNote",
         r.updated_at AS "updatedAt"
       FROM public.internship_reports r
       JOIN public.users u ON u.id = r.user_id
       LEFT JOIN public.pathways p ON p.id = r.pathway_id
       ${whereSql}
       ORDER BY r.updated_at DESC
       LIMIT 300`,
      params
    );

    return { reports: res.rows };
  },

  async listFacultyUsers(scope: CollegePortalScope) {
    if (!scope.isAdminPreview) {
      throw new ForbiddenError("Only Unisole admins can manage college faculty accounts.");
    }
    const res = await pool.query<{
      id: string;
      name: string | null;
      phone: string | null;
      email: string | null;
      collegeId: string | null;
      collegeName: string | null;
      metadata: any;
    }>(
      `SELECT
         u.id,
         u.name,
         u.phone,
         u.email,
         u.college_id AS "collegeId",
         c.name AS "collegeName",
         u.metadata
       FROM public.users u
       LEFT JOIN public.colleges c ON c.id = u.college_id
       WHERE COALESCE(u.metadata->'roles', '[]'::jsonb) ?| array['COLLEGE_COORDINATOR', 'FACULTY_SUPERVISOR']
       ORDER BY u.updated_at DESC, u.created_at DESC
       LIMIT 200`
    );

    return {
      faculty: res.rows.map((r) => {
        const metaRoles: string[] = Array.isArray(r.metadata?.roles)
          ? r.metadata.roles.map((x: any) => String(x).toUpperCase())
          : [];
        const collegeRole = metaRoles.includes("COLLEGE_COORDINATOR")
          ? "COLLEGE_COORDINATOR"
          : "FACULTY_SUPERVISOR";
        return {
          id: r.id,
          name: r.name,
          phone: r.phone,
          email: r.email,
          collegeId: r.collegeId || (typeof r.metadata?.collegeId === "string" ? r.metadata.collegeId : null),
          collegeName: r.collegeName,
          collegeRole,
        };
      }),
    };
  },

  async upsertFacultyUser(
    scope: CollegePortalScope,
    body: {
      name?: unknown;
      phone?: unknown;
      email?: unknown;
      password?: unknown;
      collegeRole?: unknown;
      collegeId?: unknown;
    }
  ) {
    if (!scope.isAdminPreview) {
      throw new ForbiddenError("Only Unisole admins can add college faculty accounts.");
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 2 || name.length > 150) {
      throw new ValidationError("Name must be between 2 and 150 characters.");
    }

    const rawPhone = typeof body.phone === "string" ? body.phone.replace(/\D/g, "") : "";
    const last10 = rawPhone.length >= 10 ? rawPhone.slice(-10) : "";
    if (last10.length !== 10) {
      throw new ValidationError("Valid 10-digit mobile number is required.");
    }
    const normalizedPhone = `+91${last10}`;

    const collegeRole = String(body.collegeRole || "").trim().toUpperCase();
    if (collegeRole !== "COLLEGE_COORDINATOR" && collegeRole !== "FACULTY_SUPERVISOR") {
      throw new ValidationError("Role must be COLLEGE_COORDINATOR or FACULTY_SUPERVISOR.");
    }

    const collegeId = typeof body.collegeId === "string" ? body.collegeId.trim() : "";
    if (!collegeId) {
      throw new ValidationError("College is required.");
    }

    const email =
      typeof body.email === "string" && body.email.trim() ? body.email.trim().toLowerCase() : null;

    const rawPassword = typeof body.password === "string" ? body.password : "";
    if (rawPassword.length < 6) {
      throw new ValidationError("Temporary password must be at least 6 characters.");
    }
    const passwordHash = await bcrypt.hash(rawPassword, 10);

    const existingRes = await pool.query<{
      id: string;
      metadata: any;
    }>(
      `SELECT id, metadata FROM public.users
       WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = $1
       LIMIT 1`,
      [last10]
    );

    if (existingRes.rows[0]) {
      const existing = existingRes.rows[0];
      const existingMeta = existing.metadata && typeof existing.metadata === "object" ? existing.metadata : {};
      const existingRoles: string[] = Array.isArray(existingMeta.roles)
        ? existingMeta.roles.map((r: any) => String(r).toUpperCase())
        : [];
      const mergedRoles = Array.from(
        new Set([
          ...existingRoles.filter(
            (r) => r !== "COLLEGE_COORDINATOR" && r !== "FACULTY_SUPERVISOR"
          ),
          collegeRole,
        ])
      );
      const nextMeta = { ...existingMeta, roles: mergedRoles, collegeId };

      const updated = await pool.query(
        `UPDATE public.users
         SET
           name = $2,
           email = COALESCE($3, email),
           college_id = $4,
           password = $5,
           password_updated_at = NOW(),
           must_change_password = false,
           is_active = true,
           metadata = $6::jsonb,
           updated_at = NOW()
         WHERE id = $1
         RETURNING id, name, phone, email, college_id AS "collegeId"`,
        [existing.id, name, email, collegeId, passwordHash, JSON.stringify(nextMeta)]
      );
      return { faculty: { ...updated.rows[0], collegeRole }, created: false };
    }

    const newId = `usr_${crypto.randomBytes(10).toString("hex")}`;
    const meta = { roles: [collegeRole], collegeId };
    const inserted = await pool.query(
      `INSERT INTO public.users (
         id, name, phone, email, role, college_id,
         password, password_updated_at, must_change_password, is_active,
         metadata, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, 'MENTOR', $5, $6, NOW(), false, true, $7::jsonb, NOW(), NOW())
       RETURNING id, name, phone, email, college_id AS "collegeId"`,
      [newId, name, normalizedPhone, email, collegeId, passwordHash, JSON.stringify(meta)]
    );
    return { faculty: { ...inserted.rows[0], collegeRole }, created: true };
  },

  async removeFacultyRole(scope: CollegePortalScope, userId: string) {
    if (!scope.isAdminPreview) {
      throw new ForbiddenError("Only Unisole admins can remove college faculty access.");
    }
    const existingRes = await pool.query<{ id: string; metadata: any }>(
      `SELECT id, metadata FROM public.users WHERE id = $1 LIMIT 1`,
      [userId]
    );
    const existing = existingRes.rows[0];
    if (!existing) throw new NotFoundError("User not found.");

    const meta = existing.metadata && typeof existing.metadata === "object" ? existing.metadata : {};
    const nextRoles = (Array.isArray(meta.roles) ? meta.roles : []).filter(
      (r: any) =>
        !["COLLEGE_COORDINATOR", "FACULTY_SUPERVISOR"].includes(String(r).toUpperCase())
    );
    await pool.query(
      `UPDATE public.users SET metadata = $2::jsonb, updated_at = NOW() WHERE id = $1`,
      [userId, JSON.stringify({ ...meta, roles: nextRoles })]
    );
    return { removed: true, id: userId };
  },
};
