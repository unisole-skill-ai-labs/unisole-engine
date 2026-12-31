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

// GET /api/v2/batches — Admins see all batches; mentors/supervisors see only assigned batches
v2BatchesRouter.get(
  "/",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const status = typeof req.query.status === "string" ? (req.query.status as any) : undefined;
    const result = await batchesService.listBatches({ status });
    const batches = isAdminUser(req.user)
      ? result.batches
      : result.batches.filter(
          (b) => b.mentorId === req.user!.id || b.supervisorId === req.user!.id
        );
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
    const batch = await batchesService.getBatchById(req.params.batchId);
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

// GET /api/v2/batches/:batchId/students — Enriched with TG status, logbook hours & college fallback
v2BatchesRouter.get(
  "/:batchId/students",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const { batch, members } = await batchesService.getRoster(req.params.batchId);
    const userIds = members.map((m) => m.userId);
    const extraMap = new Map<
      string,
      { telegramVerified: boolean; telegramHandle: string | null; logbookHours: number; userCollegeName: string | null }
    >();

    if (userIds.length > 0) {
      const uRes = await pool.query<{
        id: string;
        college_name: string | null;
        telegram_chat_id: string | null;
        telegram_username: string | null;
      }>(
        `SELECT id, college_name, telegram_chat_id::text, telegram_username
         FROM public.users
         WHERE id = ANY($1::varchar[])`,
        [userIds]
      ).catch(async () =>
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
      );

      const logRes = await pool.query<{ user_id: string; hours: string }>(
        `SELECT user_id, COALESCE(SUM(hours_completed), 0)::float AS hours
         FROM public.internship_logbook_entries
         WHERE user_id = ANY($1::varchar[])
         GROUP BY user_id`,
        [userIds]
      );
      const hoursByUser = new Map(logRes.rows.map((r) => [r.user_id, Number(r.hours) || 0]));

      for (const r of uRes.rows) {
        extraMap.set(r.id, {
          telegramVerified: Boolean(r.telegram_chat_id),
          telegramHandle: r.telegram_username ? `@${r.telegram_username.replace(/^@/, "")}` : null,
          logbookHours: hoursByUser.get(r.id) || 0,
          userCollegeName: r.college_name || null,
        });
      }
    }

    res.json({
      students: members.map((m) => {
        const extra = extraMap.get(m.userId);
        return {
          ...m,
          collegeName: m.collegeName || extra?.userCollegeName || batch.collegeName || null,
          telegramVerified: extra?.telegramVerified ?? false,
          telegramHandle: extra?.telegramHandle ?? null,
          logbookHours: extra?.logbookHours ?? 0,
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

// GET /api/v2/batches/topics — Distinct active internship field/topic titles & registered college names
v2BatchesRouter.get(
  "/topics",
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    const result = await batchesService.listInternshipTopics();
    res.json({ topics: result.topics, colleges: result.colleges });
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
