import crypto from "crypto";
import { Router, Response } from "express";
import { pool } from "../../db";
import { ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, blockDuringImpersonation, requireRole } from "../../middleware/auth";
import { batchesService } from "../../services/batches.service";
import { ADMIN_ROLES, STAFF_ROLES, assertBatchAccess, isAdminUser } from "./authz";

export const v2BatchesRouter: Router = Router();

v2BatchesRouter.use(requireRole([...STAFF_ROLES]));

async function enrichBatchesWithStats<T extends { id: string; pathwayId: string | null }>(
  batches: T[]
): Promise<Array<T & {
  attendanceAvg: number | null;
  completionAvg: number | null;
  pendingLogs: number;
  pendingSubmissions: number;
  unreadMessages: number;
}>> {
  if (batches.length === 0) return [];
  const batchIds = batches.map((b) => b.id);
  const pathwayIds = Array.from(
    new Set(batches.map((b) => b.pathwayId).filter((p): p is string => Boolean(p)))
  );

  const [attRes, lecRes, logRes, subRes, msgRes] = await Promise.all([
    pool
      .query<{ batch_id: string; avg_att: string }>(
        `SELECT ibm.batch_id, ROUND(AVG(lar.attended_percentage))::int AS avg_att
         FROM public.live_attendance_records lar
         JOIN public.internship_batch_members ibm ON ibm.user_id = lar.student_id
         WHERE ibm.batch_id = ANY($1::varchar[])
         GROUP BY ibm.batch_id`,
        [batchIds]
      )
      .catch(() => ({ rows: [] as Array<{ batch_id: string; avg_att: string }> })),
    pathwayIds.length > 0
      ? pool
          .query<{ pathway_id: string; total: number; done: number }>(
            `SELECT pc.pathway_id,
                    COUNT(DISTINCT l.id)::int AS total,
                    COUNT(DISTINCT CASE WHEN l.video_url IS NOT NULL AND BTRIM(l.video_url) <> '' THEN l.id END)::int AS done
             FROM public.pathway_courses pc
             JOIN public.course_modules cm ON cm.course_id = pc.course_id
             JOIN public.module_lessons ml ON ml.module_id = cm.module_id
             JOIN public.lessons l ON l.id = ml.lesson_id
             WHERE pc.pathway_id = ANY($1::varchar[])
               AND l.is_active = true
               AND l.assignment_attachment IS NULL
               AND (
                 (l.video_url IS NOT NULL AND BTRIM(l.video_url) <> '')
                 OR (l.meeting_link IS NOT NULL AND BTRIM(l.meeting_link) <> '')
                 OR l.video_status = 'PENDING'
                 OR l.video_provider = 'PENDING'
               )
             GROUP BY pc.pathway_id`,
            [pathwayIds]
          )
          .catch(() => ({ rows: [] as Array<{ pathway_id: string; total: number; done: number }> }))
      : Promise.resolve({ rows: [] as Array<{ pathway_id: string; total: number; done: number }> }),
    pool
      .query<{ batch_id: string; cnt: number }>(
        `SELECT batch_id, COUNT(*)::int AS cnt
         FROM public.internship_logbook_entries
         WHERE batch_id = ANY($1::varchar[]) AND status = 'SUBMITTED'
         GROUP BY batch_id`,
        [batchIds]
      )
      .catch(() => ({ rows: [] as Array<{ batch_id: string; cnt: number }> })),
    pool
      .query<{ batch_id: string; cnt: number }>(
        `SELECT ibm.batch_id, COUNT(DISTINCT las.id)::int AS cnt
         FROM public.lesson_assignment_submissions las
         JOIN public.internship_batch_members ibm ON ibm.user_id = las.student_id
         JOIN public.internship_batches ib ON ib.id = ibm.batch_id
         WHERE ibm.batch_id = ANY($1::varchar[])
           AND las.review_status IN ('NOT_REVIEWED', 'PENDING')
           AND ib.pathway_id IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM public.pathway_courses pc
             JOIN public.course_modules cm ON cm.course_id = pc.course_id
             JOIN public.module_lessons ml ON ml.module_id = cm.module_id
             WHERE pc.pathway_id = ib.pathway_id
               AND ml.lesson_id = las.assignment_id
           )
         GROUP BY ibm.batch_id`,
        [batchIds]
      )
      .catch(() => ({ rows: [] as Array<{ batch_id: string; cnt: number }> })),
    pool
      .query<{ batch_id: string; cnt: number }>(
        `SELECT batch_id, COUNT(*)::int AS cnt
         FROM public.batch_messages
         WHERE batch_id = ANY($1::varchar[])
           AND sender_role = 'STUDENT'
           AND channel = 'MENTOR'
           AND read_at IS NULL
         GROUP BY batch_id`,
        [batchIds]
      )
      .catch(() => ({ rows: [] as Array<{ batch_id: string; cnt: number }> })),
  ]);

  const attMap = new Map(attRes.rows.map((r) => [r.batch_id, Number(r.avg_att)]));
  const lecMap = new Map(
    lecRes.rows.map((r) => [
      r.pathway_id,
      r.total > 0 ? Math.round((Number(r.done) / Number(r.total)) * 100) : null,
    ])
  );
  const logMap = new Map(logRes.rows.map((r) => [r.batch_id, Number(r.cnt)]));
  const subMap = new Map(subRes.rows.map((r) => [r.batch_id, Number(r.cnt)]));
  const msgMap = new Map(msgRes.rows.map((r) => [r.batch_id, Number(r.cnt)]));

  return batches.map((b) => ({
    ...b,
    attendanceAvg: attMap.has(b.id) ? attMap.get(b.id)! : null,
    completionAvg: b.pathwayId && lecMap.has(b.pathwayId) ? lecMap.get(b.pathwayId)! : null,
    pendingLogs: logMap.get(b.id) || 0,
    pendingSubmissions: subMap.get(b.id) || 0,
    unreadMessages: msgMap.get(b.id) || 0,
  }));
}

// GET /api/v2/batches — Admins see all batches; mentors/supervisors see only assigned batches
v2BatchesRouter.get(
  "/",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const status = typeof req.query.status === "string" ? (req.query.status as any) : undefined;
    const result = await batchesService.listBatches({ status });
    const scoped = isAdminUser(req.user)
      ? result.batches
      : result.batches.filter(
          (b) => b.mentorId === req.user!.id || b.supervisorId === req.user!.id
        );
    const batches = await enrichBatchesWithStats(scoped);
    res.json({ batches });
  })
);

// GET /api/v2/batches/topics — Distinct active internship field/topic titles & registered college names
v2BatchesRouter.get(
  "/topics",
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    const result = await batchesService.listInternshipTopics();
    res.json({ topics: result.topics, colleges: result.colleges });
  })
);

// POST /api/v2/batches
v2BatchesRouter.post(
  "/",
  blockDuringImpersonation("Batch creation"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await batchesService.createBatch(req.body);
    res.status(201).json(result);
  })
);

// GET /api/v2/batches/:batchId
v2BatchesRouter.get(
  "/:batchId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const raw = await batchesService.getBatchById(req.params.batchId);
    const [batch] = await enrichBatchesWithStats([raw]);
    res.json({ batch });
  })
);

// PATCH /api/v2/batches/:batchId
v2BatchesRouter.patch(
  "/:batchId",
  blockDuringImpersonation("Batch update"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await batchesService.updateBatch(req.params.batchId, req.body);
    res.json(result);
  })
);

// DELETE /api/v2/batches/:batchId
v2BatchesRouter.delete(
  "/:batchId",
  blockDuringImpersonation("Batch deletion"),
  requireRole(["SUPER_ADMIN", "ADMIN"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await batchesService.deleteBatch(req.params.batchId);
    res.json(result);
  })
);

// GET /api/v2/batches/:batchId/unassigned-students — Admin only; filter paid students by college, program, field/topic (annotated with existing batch names)
v2BatchesRouter.get(
  "/:batchId/unassigned-students",
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const fieldOrPathway =
      typeof req.query.field === "string"
        ? req.query.field
        : typeof req.query.pathwayId === "string"
          ? req.query.pathwayId
          : undefined;
    const result = await batchesService.listUnassignedStudents({
      batchId: req.params.batchId,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      college: typeof req.query.college === "string" ? req.query.college : undefined,
      program: typeof req.query.program === "string" ? req.query.program : undefined,
      pathwayId: fieldOrPathway,
      includeUnpaid: false,
    });

    const userIds = result.students.map((s) => s.userId);
    const enrolledMap = new Map<string, string[]>();
    if (userIds.length > 0) {
      const mRes = await pool.query<{ user_id: string; batch_name: string }>(
        `SELECT bm.user_id, ib.name AS batch_name
         FROM public.internship_batch_members bm
         JOIN public.internship_batches ib ON ib.id = bm.batch_id
         WHERE bm.user_id = ANY($1::varchar[]) AND ib.status != 'ARCHIVED'
         ORDER BY ib.name ASC`,
        [userIds]
      );
      for (const row of mRes.rows) {
        const list = enrolledMap.get(row.user_id) || [];
        list.push(row.batch_name);
        enrolledMap.set(row.user_id, list);
      }
    }

    res.json({
      students: result.students.map((s) => ({
        ...s,
        currentBatchNames: enrolledMap.get(s.userId) || [],
      })),
    });
  })
);

// GET /api/v2/batches/:batchId/students — Enriched with TG status, attendance, assignment score, logbook hours & college fallback
// NOTE: Phone numbers are redacted (null) for non-admin mentors server-side.
v2BatchesRouter.get(
  "/:batchId/students",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const admin = isAdminUser(req.user);
    const { batch, members } = await batchesService.getRoster(req.params.batchId);
    const userIds = members.map((m) => m.userId);
    const extraMap = new Map<
      string,
      {
        telegramVerified: boolean;
        telegramHandle: string | null;
        logbookHours: number;
        attendanceRate: number | null;
        assignmentScoreAvg: number | null;
        userCollegeName: string | null;
      }
    >();

    if (userIds.length > 0) {
      const [uRes, logRes, attRes, scoreRes] = await Promise.all([
        pool
          .query<{
            id: string;
            college_name: string | null;
            telegram_chat_id: string | null;
            telegram_username: string | null;
          }>(
            `SELECT id, college_name, telegram_chat_id::text, telegram_username
             FROM public.users
             WHERE id = ANY($1::varchar[])`,
            [userIds]
          )
          .catch(async () =>
            pool.query<{
              id: string;
              college_name: string | null;
              telegram_chat_id: string | null;
              telegram_username: string | null;
            }>(
              `SELECT id, college_name, NULL::text AS telegram_chat_id, NULL::text AS telegram_username
               FROM public.users
               WHERE id = ANY($1::varchar[])`,
              [userIds]
            )
          ),
        pool
          .query<{ user_id: string; hours: string }>(
            `SELECT user_id, COALESCE(SUM(hours_completed), 0)::float AS hours
             FROM public.internship_logbook_entries
             WHERE user_id = ANY($1::varchar[])
             GROUP BY user_id`,
            [userIds]
          )
          .catch(() => ({ rows: [] as Array<{ user_id: string; hours: string }> })),
        pool
          .query<{ student_id: string; avg_att: number }>(
            `SELECT student_id, ROUND(AVG(attended_percentage))::int AS avg_att
             FROM public.live_attendance_records
             WHERE student_id = ANY($1::varchar[])
             GROUP BY student_id`,
            [userIds]
          )
          .catch(() => ({ rows: [] as Array<{ student_id: string; avg_att: number }> })),
        pool
          .query<{ student_id: string; avg_score: number }>(
            `SELECT student_id, ROUND(AVG(marks))::int AS avg_score
             FROM public.lesson_assignment_submissions
             WHERE student_id = ANY($1::varchar[]) AND marks IS NOT NULL
             GROUP BY student_id`,
            [userIds]
          )
          .catch(() => ({ rows: [] as Array<{ student_id: string; avg_score: number }> })),
      ]);

      const hoursByUser = new Map(logRes.rows.map((r) => [r.user_id, Number(r.hours) || 0]));
      const attByUser = new Map(attRes.rows.map((r) => [r.student_id, Number(r.avg_att)]));
      const scoreByUser = new Map(scoreRes.rows.map((r) => [r.student_id, Number(r.avg_score)]));

      for (const r of uRes.rows) {
        extraMap.set(r.id, {
          telegramVerified: Boolean(r.telegram_chat_id),
          telegramHandle: r.telegram_username ? `@${r.telegram_username.replace(/^@/, "")}` : null,
          logbookHours: hoursByUser.get(r.id) || 0,
          attendanceRate: attByUser.has(r.id) ? attByUser.get(r.id)! : null,
          assignmentScoreAvg: scoreByUser.has(r.id) ? scoreByUser.get(r.id)! : null,
          userCollegeName: r.college_name || null,
        });
      }
    }

    res.json({
      students: members.map((m) => {
        const extra = extraMap.get(m.userId);
        return {
          ...m,
          studentPhone: admin ? m.studentPhone : null,
          collegeName: m.collegeName || extra?.userCollegeName || batch.collegeName || null,
          telegramVerified: extra?.telegramVerified ?? false,
          telegramHandle: extra?.telegramHandle ?? null,
          logbookHours: extra?.logbookHours ?? 0,
          attendanceRate: extra?.attendanceRate ?? null,
          assignmentScoreAvg: extra?.assignmentScoreAvg ?? null,
        };
      }),
    });
  })
);

// POST /api/v2/batches/:batchId/students/create — Create (or match by phone) & enroll a new student
v2BatchesRouter.post(
  "/:batchId/students/create",
  blockDuringImpersonation("Create and enroll student"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await batchesService.getBatchById(req.params.batchId);
    const name = String(req.body?.name || "").trim();
    const rawPhone = String(req.body?.phone || "").trim().replace(/\s+/g, "");
    const email = String(req.body?.email || "").trim().toLowerCase() || null;
    const rollNumber = String(req.body?.rollNumber || "").trim().toUpperCase() || null;
    const collegeName = String(req.body?.collegeName || "").trim() || batch.collegeName || null;

    if (!name) throw new ValidationError("Student name is required.");
    const cleanedPhone = rawPhone.replace(/[^\d+]/g, "");
    if (!/^\+[1-9]\d{6,14}$/.test(cleanedPhone)) {
      throw new ValidationError("Phone must include country code (e.g. +919876543210).");
    }

    const tail10 = cleanedPhone.replace(/\D/g, "").slice(-10);
    const existingRes = await pool.query<{ id: string }>(
      `SELECT id FROM public.users
       WHERE phone = $1 OR RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2
       LIMIT 1`,
      [cleanedPhone, tail10]
    );

    let studentUserId = existingRes.rows[0]?.id;
    let reusedExisting = false;
    if (studentUserId) {
      reusedExisting = true;
    } else {
      studentUserId = `usr_${crypto.randomBytes(8).toString("hex")}`;
      await pool.query(
        `INSERT INTO public.users (id, phone, email, name, university_roll_number, college_name, role, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, 'STUDENT', true)`,
        [studentUserId, cleanedPhone, email, name, rollNumber, collegeName]
      );
    }

    await pool.query(
      `INSERT INTO public.internship_batch_members (batch_id, user_id, assigned_by, assigned_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (batch_id, user_id) DO NOTHING`,
      [batch.id, studentUserId, req.user!.id]
    );

    res.status(201).json({
      reusedExisting,
      student: {
        userId: studentUserId,
        batchId: batch.id,
        studentName: name,
        studentPhone: cleanedPhone,
        studentEmail: email,
        universityRollNumber: rollNumber,
        collegeName,
        telegramVerified: false,
        logbookHours: 0,
      },
    });
  })
);

// POST /api/v2/batches/:batchId/students
v2BatchesRouter.post(
  "/:batchId/students",
  blockDuringImpersonation("Assign students to batch"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const userIds = Array.isArray(req.body?.userIds)
      ? req.body.userIds
      : req.body?.userId
      ? [req.body.userId]
      : [];
    const result = await batchesService.assignStudents(req.params.batchId, req.user!.id, userIds);
    res.status(201).json(result);
  })
);

// DELETE /api/v2/batches/:batchId/students/:studentUserId
v2BatchesRouter.delete(
  "/:batchId/students/:studentUserId",
  blockDuringImpersonation("Remove student from batch"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await batchesService.removeStudent(
      req.params.batchId,
      req.params.studentUserId
    );
    res.json(result);
  })
);
