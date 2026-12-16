import { db, pool } from "../db";
import { users, User, NewUser } from "../db/schema";
import { eq, sql } from "drizzle-orm";
import { notTestAccountSql } from "../utils/admin-roles";

export const usersRepository = {
  async list(filters?: {
    collegeId?: string;
    branch?: string;
    role?: string;
    signupSource?: string;
    signupSessionCode?: string;
    search?: string;
    enrolledOnly?: boolean;
    courseId?: string;
    mentorUserId?: string;
    onlyAssignedMentorship?: boolean;
    mentorId?: string;
    assigned?: "ASSIGNED" | "UNASSIGNED";
    status?: "ON_TRACK" | "AT_RISK" | "INACTIVE";
    passwordFilter?: "HAS_PASSWORD" | "MUST_CHANGE" | "EXPIRED";
    hideTestAccounts?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<{ items: any[]; total: number } | any[]> {
    const whereClauses: any[] = [];

    if (filters?.collegeId) {
      whereClauses.push(sql`u.college_id = ${filters.collegeId}`);
    }

    if (filters?.branch) {
      whereClauses.push(sql`u.branch = ${filters.branch}`);
    }

    if (filters?.role) {
      whereClauses.push(sql`u.role::text = ${filters.role}`);
    }

    if (filters?.signupSource) {
      whereClauses.push(sql`u.signup_source = ${filters.signupSource}`);
    }

    if (filters?.signupSessionCode) {
      whereClauses.push(sql`u.signup_session_code = ${filters.signupSessionCode}`);
    }

    if (filters?.search) {
      const searchTerm = `%${filters.search}%`;
      whereClauses.push(sql`(
        u.name ILIKE ${searchTerm} OR 
        u.phone ILIKE ${searchTerm} OR 
        u.email ILIKE ${searchTerm} OR 
        u.username ILIKE ${searchTerm} OR
        u.university_roll_number ILIKE ${searchTerm} OR
        EXISTS (
          SELECT 1 FROM mentor_mentees mm_s
          JOIN mentors m_s ON m_s.id = mm_s.mentor_id
          JOIN users um_s ON um_s.id = m_s.user_id
          WHERE mm_s.mentee_id = u.id AND mm_s.status = 'ACTIVE' AND um_s.name ILIKE ${searchTerm}
        ) OR
        EXISTS (
          SELECT 1 FROM enrollments e_s
          LEFT JOIN courses c_s ON (e_s.item_id = c_s.id OR e_s.pathway_id = c_s.id)
          WHERE e_s.user_id = u.id AND (c_s.title ILIKE ${searchTerm} OR e_s.item_id ILIKE ${searchTerm})
        )
      )`);
    }

    if (filters?.enrolledOnly) {
      whereClauses.push(sql`EXISTS (
        SELECT 1 FROM enrollments e 
        WHERE e.user_id = u.id AND e.status::text IN ('ACTIVE', 'COMPLETED')
      )`);
    }

    if (filters?.courseId && filters.courseId !== "ALL") {
      whereClauses.push(sql`EXISTS (
        SELECT 1 FROM enrollments e 
        WHERE e.user_id = u.id 
          AND (
            e.item_id = ${filters.courseId} OR 
            e.pathway_id = ${filters.courseId} OR 
            e.item_id IN (SELECT slug FROM courses WHERE id = ${filters.courseId}) OR
            e.pathway_id IN (SELECT slug FROM courses WHERE id = ${filters.courseId})
          )
      )`);
    }

    if (filters?.mentorUserId) {
      whereClauses.push(sql`EXISTS (
        SELECT 1 FROM mentor_mentees mm
        JOIN mentors m ON m.id = mm.mentor_id
        WHERE mm.mentee_id = u.id 
          AND m.user_id = ${filters.mentorUserId}
          AND mm.status = 'ACTIVE'
      )`);
    }

    if (filters?.mentorId && filters.mentorId !== "ALL") {
      whereClauses.push(sql`EXISTS (
        SELECT 1 FROM mentor_mentees mm
        WHERE mm.mentee_id = u.id 
          AND (mm.mentor_id = ${filters.mentorId} OR mm.mentor_id IN (SELECT id FROM mentors WHERE user_id = ${filters.mentorId}))
          AND mm.status = 'ACTIVE'
      )`);
    }

    if (filters?.assigned === "ASSIGNED") {
      whereClauses.push(sql`EXISTS (
        SELECT 1 FROM mentor_mentees mm
        WHERE mm.mentee_id = u.id AND mm.status = 'ACTIVE'
      )`);
    } else if (filters?.assigned === "UNASSIGNED") {
      whereClauses.push(sql`NOT EXISTS (
        SELECT 1 FROM mentor_mentees mm
        WHERE mm.mentee_id = u.id AND mm.status = 'ACTIVE'
      )`);
    }

    if (filters?.onlyAssignedMentorship) {
      whereClauses.push(sql`EXISTS (
        SELECT 1 FROM mentor_mentees mm
        WHERE mm.mentee_id = u.id AND mm.status = 'ACTIVE'
      )`);
    }

    if (filters?.passwordFilter === "HAS_PASSWORD") {
      whereClauses.push(sql`u.password IS NOT NULL`);
    } else if (filters?.passwordFilter === "MUST_CHANGE") {
      whereClauses.push(sql`u.password IS NOT NULL AND u.must_change_password = true`);
    } else if (filters?.passwordFilter === "EXPIRED") {
      whereClauses.push(sql`u.password IS NOT NULL AND u.password_expires_at IS NOT NULL AND u.password_expires_at <= NOW()`);
    }

    if (filters?.hideTestAccounts) {
      whereClauses.push(notTestAccountSql("u"));
    }

    const whereSql = whereClauses.length > 0 ? sql`WHERE ${sql.join(whereClauses, sql` AND `)}` : sql``;

    // Get total count matching filters
    const countResult = await db.execute<any>(sql`
      SELECT COUNT(*)::int as count FROM users u ${whereSql}
    `);
    const totalCount = Number((countResult.rows || countResult)[0]?.count || 0);

    const paginationLimit = filters?.limit ?? (filters?.offset !== undefined ? 50 : undefined);
    const paginationSql = paginationLimit
      ? sql`LIMIT ${paginationLimit} OFFSET ${filters?.offset || 0}`
      : sql``;

    const result = await db.execute<any>(sql`
      WITH paged_users AS (
        SELECT 
          u.id,
          u.name,
          u.username,
          u.phone,
          u.email,
          u.avatar,
          u.role,
          u.college_id as "collegeId",
          u.college_name as "collegeName",
          u.branch,
          u.department_id as "departmentId",
          u.designation,
          u.is_active as "isActive",
          (u.password IS NOT NULL) as "hasPassword",
          u.must_change_password as "mustChangePassword",
          (u.locked_until IS NOT NULL AND u.locked_until > NOW()) as "isLocked",
          u.locked_until as "lockedUntil",
          u.password_expires_at as "passwordExpiresAt",
          (u.password IS NOT NULL AND u.password_expires_at IS NOT NULL AND u.password_expires_at <= NOW()) as "isPasswordExpired",
          u.signup_source as "signupSource",
          u.signup_session_code as "signupSessionCode",
          u.metadata,
          u.created_at as "createdAt",
          u.updated_at as "updatedAt"
        FROM users u
        ${whereSql}
        ORDER BY u.created_at DESC
        ${paginationSql}
      )
      SELECT 
        u.*,
        -- Computed Progress Percent & Counts
        COALESCE(
          (
            SELECT COUNT(DISTINCT lp.lesson_id)::int
            FROM lesson_progress lp
            WHERE lp.user_id = u.id
          ),
          0
        ) as "completedLessonsCount",
        COALESCE(
          (
            SELECT COUNT(DISTINCT s.id)::int
            FROM submissions s
            WHERE s.user_id = u.id
          ),
          0
        ) as "submissionsCount",
        COALESCE(
          (
            SELECT COUNT(*)::int
            FROM submissions s
            WHERE s.user_id = u.id AND s.status IN ('SUBMITTED', 'UNDER_REVIEW')
          ),
          0
        ) as "overdueCount",
        GREATEST(
          u."updatedAt",
          (SELECT MAX(completed_at) FROM lesson_progress WHERE user_id = u.id),
          (SELECT MAX(created_at) FROM submissions WHERE user_id = u.id),
          (SELECT MAX(enrolled_at) FROM enrollments WHERE user_id = u.id)
        ) as "lastActiveAt",
        COALESCE(
          (
            SELECT JSON_AGG(
              JSON_BUILD_OBJECT(
                'id', COALESCE(c.id, p.id, e.item_id),
                'title', COALESCE(c.title, p.title, e.item_id, 'Enrolled Course'),
                'slug', COALESCE(c.slug, p.slug, ''),
                'status', e.status,
                'source', e.source,
                'enrolledAt', e.enrolled_at,
                'orderId', e.order_id
              ) ORDER BY e.enrolled_at DESC NULLS LAST
            )
            FROM enrollments e
            LEFT JOIN courses c ON (e.item_id = c.id OR e.pathway_id = c.id OR e.item_id = c.slug OR e.pathway_id = c.slug)
            LEFT JOIN pathways p ON (e.pathway_id = p.id OR e.item_id = p.id OR e.pathway_id = p.slug OR e.item_id = p.slug)
            WHERE e.user_id = u.id
          ),
          '[]'::json
        ) as "enrolledCourses",
        (
          SELECT JSON_BUILD_OBJECT(
            'id', mm.id,
            'mentorId', m.id,
            'mentorUserId', u_m.id,
            'mentorName', u_m.name,
            'mentorEmail', u_m.email,
            'specialization', m.specialization,
            'courseId', mm.course_id,
            'assignedAt', mm.assigned_at,
            'activeMenteesCount', COALESCE(
              (
                SELECT COUNT(DISTINCT mm_c.mentee_id)::int
                FROM mentor_mentees mm_c
                WHERE mm_c.mentor_id = m.id AND mm_c.status = 'ACTIVE'
              ),
              0
            )
          )
          FROM mentor_mentees mm
          JOIN mentors m ON m.id = mm.mentor_id
          JOIN users u_m ON u_m.id = m.user_id
          WHERE mm.mentee_id = u.id AND mm.status = 'ACTIVE'
          ORDER BY mm.assigned_at DESC NULLS LAST
          LIMIT 1
        ) as "assignedMentor",
        COALESCE(
          (
            SELECT JSON_AGG(
              JSON_BUILD_OBJECT(
                'id', mm.id,
                'mentorId', m.id,
                'mentorUserId', u_m.id,
                'mentorName', u_m.name,
                'mentorEmail', u_m.email,
                'specialization', m.specialization,
                'courseId', mm.course_id,
                'assignedAt', mm.assigned_at
              ) ORDER BY mm.assigned_at DESC NULLS LAST
            )
            FROM mentor_mentees mm
            JOIN mentors m ON m.id = mm.mentor_id
            JOIN users u_m ON u_m.id = m.user_id
            WHERE mm.mentee_id = u.id AND mm.status = 'ACTIVE'
          ),
          '[]'::json
        ) as "assignedMentors"
      FROM paged_users u
      ORDER BY u."createdAt" DESC;
    `);

    const now = Date.now();
    const rows = (result.rows || result).map((r: any) => {
      const enrolledCourses = Array.isArray(r.enrolledCourses) ? r.enrolledCourses : [];
      const assignedMentors = Array.isArray(r.assignedMentors) ? r.assignedMentors : [];

      // Progress Calculation: completed lessons vs estimated standard course lessons (48) or dynamic
      const completed = Number(r.completedLessonsCount) || 0;
      const progressPercent = Math.min(100, Math.round((completed / 48) * 100));

      // Status Rules (Named constants per user specification):
      // INACTIVE: No platform activity in 14+ days
      // AT_RISK: No activity in 7+ days OR 2+ overdue/pending items
      // ON_TRACK: Active within 7 days and < 2 overdue items
      const lastActiveDate = r.lastActiveAt ? new Date(r.lastActiveAt) : new Date(r.createdAt || 0);
      const diffDays = Math.max(0, Math.floor((now - lastActiveDate.getTime()) / (1000 * 60 * 60 * 24)));
      const overdueCount = Number(r.overdueCount) || 0;

      let status: "ON_TRACK" | "AT_RISK" | "INACTIVE" = "ON_TRACK";
      if (diffDays >= 14) {
        status = "INACTIVE";
      } else if (diffDays >= 7 || overdueCount >= 2) {
        status = "AT_RISK";
      } else {
        status = "ON_TRACK";
      }

      return {
        ...r,
        progressPercent,
        lastActiveAt: r.lastActiveAt || r.updatedAt || r.createdAt,
        overdueCount,
        status,
        enrolledCourses,
        assignedMentors,
      };
    });

    // Optional status filter
    const finalItems = filters?.status
      ? rows.filter((st: any) => st.status === filters.status)
      : rows;

    if (filters?.limit) {
      return {
        items: finalItems,
        total: totalCount,
      };
    }

    return finalItems;
  },

  async getById(id: string): Promise<User | null> {
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ?? null;
  },

  async getDetailsById(id: string): Promise<any | null> {
    const userRes = await pool.query(
      `SELECT u.id,
              u.phone,
              u.username,
              u.name,
              u.email,
              u.role,
              u.is_active AS "isActive",
              u.college_id AS "collegeId",
              COALESCE(c.name, u.college_name) AS "collegeName",
              u.program_id AS "programId",
              p.name AS "programName",
              u.stream_id AS "streamId",
              ps.name AS "streamName",
              u.year_of_study AS "yearOfStudy",
              u.branch,
              u.university_roll_number AS "universityRollNumber",
              u.program_source AS "programSource",
              u.signup_source AS "signupSource",
              u.signup_session_code AS "signupSessionCode",
              u.signup_college_name AS "signupCollegeName",
              u.designation,
              u.metadata,
              u.created_at AS "createdAt",
              u.updated_at AS "updatedAt"
       FROM public.users u
       LEFT JOIN public.colleges c ON c.id = u.college_id
       LEFT JOIN public.programs p ON p.id = u.program_id
       LEFT JOIN public.program_streams ps ON ps.id = u.stream_id
       WHERE u.id = $1
       LIMIT 1`,
      [id]
    );
    const user = userRes.rows[0];
    if (!user) return null;

    const [regRes, enrollmentsRes, mentorRes] = await Promise.all([
      pool.query(
        `SELECT r.id,
                r.college_id AS "collegeId",
                r.college_name AS "collegeName",
                r.program_id AS "programId",
                COALESCE(p.name, r.program_name) AS "programName",
                r.stream_id AS "streamId",
                COALESCE(ps.name, r.stream_name) AS "streamName",
                r.year_of_study AS "yearOfStudy",
                r.university_roll_number AS "universityRollNumber",
                r.selected_pathway_id AS "selectedPathwayId",
                r.selected_pathway_title AS "selectedPathwayTitle",
                r.created_at AS "createdAt",
                r.updated_at AS "updatedAt"
         FROM public.internship_registrations r
         LEFT JOIN public.programs p ON p.id = r.program_id
         LEFT JOIN public.program_streams ps ON ps.id = r.stream_id
         WHERE r.user_id = $1
         LIMIT 1`,
        [id]
      ),
      pool.query(
        `SELECT e.id,
                e.item_type AS "itemType",
                e.item_id AS "itemId",
                e.pathway_id AS "pathwayId",
                COALESCE(pw.title, crs.title, e.item_id, e.pathway_id) AS "title",
                e.status,
                e.source,
                e.order_id AS "orderId",
                o.order_number AS "orderNumber",
                o.total_paise AS "totalPaise",
                e.enrolled_at AS "enrolledAt",
                e.created_at AS "createdAt"
         FROM public.enrollments e
         LEFT JOIN public.pathways pw ON pw.id = COALESCE(e.pathway_id, e.item_id)
         LEFT JOIN public.courses crs ON crs.id = e.item_id
         LEFT JOIN public.orders o ON o.id = e.order_id
         WHERE e.user_id = $1
         ORDER BY COALESCE(e.enrolled_at, e.created_at) DESC`,
        [id]
      ),
      pool.query(
        `SELECT m.id AS "mentorId",
                u.name AS "mentorName",
                u.phone AS "mentorPhone"
         FROM public.mentor_mentees mm
         JOIN public.mentors m ON m.id = mm.mentor_id
         JOIN public.users u ON u.id = m.user_id
         WHERE mm.mentee_id = $1 AND mm.status = 'ACTIVE'
         LIMIT 1`,
        [id]
      ),
    ]);

    return {
      user,
      internshipRegistration: regRes.rows[0] || null,
      enrollments: enrollmentsRes.rows,
      assignedMentor: mentorRes.rows[0] || null,
    };
  },

  async getByPhone(phone: string): Promise<User | null> {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.phone, phone))
      .limit(1);
    return rows[0] ?? null;
  },

  async create(data: NewUser): Promise<User> {
    const rows = await db.insert(users).values(data).returning();
    return rows[0];
  },

  async update(
    id: string,
    data: Partial<Omit<NewUser, "id">>
  ): Promise<User | null> {
    const rows = await db
      .update(users)
      .set({ ...data, updatedAt: new Date().toISOString() })
      .where(eq(users.id, id))
      .returning();
    return rows[0] ?? null;
  },

  async remove(id: string): Promise<User | null> {
    return await db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, id));
      if (!user) return null;

      // 1. Delete payments belonging to this user or orders belonging to this user
      await tx.execute(sql`DELETE FROM payments WHERE user_id = ${id} OR order_id IN (SELECT id FROM orders WHERE user_id = ${id})`);

      // 2. Delete enrollments belonging to this user
      await tx.execute(sql`DELETE FROM enrollments WHERE user_id = ${id}`);

      // 3. Delete daily EOD logs
      await tx.execute(sql`DELETE FROM daily_eod_logs WHERE user_id = ${id}`);

      // 4. Delete task comments
      await tx.execute(sql`DELETE FROM task_comments WHERE user_id = ${id}`);

      // 5. Clean up tasks assignee / reporter / subtasks
      await tx.execute(sql`UPDATE tasks SET assignee_id = NULL WHERE assignee_id = ${id}`);
      await tx.execute(sql`UPDATE tasks SET reporter_id = NULL WHERE reporter_id = ${id}`);
      await tx.execute(sql`UPDATE task_subtasks SET completed_by_id = NULL WHERE completed_by_id = ${id}`);

      // 6. Clean up task templates created_by
      await tx.execute(sql`UPDATE task_templates SET created_by_id = NULL WHERE created_by_id = ${id}`);

      // 7. Clean up team departments lead_id
      await tx.execute(sql`UPDATE team_departments SET lead_id = NULL WHERE lead_id = ${id}`);

      // 8. Clean up projects & sub-projects
      await tx.execute(sql`UPDATE projects SET lead_id = NULL WHERE lead_id = ${id}`);
      await tx.execute(sql`UPDATE projects SET created_by_id = NULL WHERE created_by_id = ${id}`);
      await tx.execute(sql`UPDATE sub_projects SET lead_id = NULL WHERE lead_id = ${id}`);

      // 9. Clean up presentations created_by_id
      await tx.execute(sql`UPDATE presentations SET created_by_id = NULL WHERE created_by_id = ${id}`);

      // 10. Clean up coupons created_by_id
      await tx.execute(sql`UPDATE coupons SET created_by_id = NULL WHERE created_by_id = ${id}`);

      // 11. Delete user
      const [deleted] = await tx.delete(users).where(eq(users.id, id)).returning();
      return deleted ?? null;
    });
  },
};
