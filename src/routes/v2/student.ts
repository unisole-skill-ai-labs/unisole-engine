import crypto from "crypto";
import { Router, Response } from "express";
import { pool } from "../../db";
import { ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, blockDuringImpersonation } from "../../middleware/auth";
import { logbookService } from "../../services/logbook.service";

export const v2StudentRouter: Router = Router();

// GET /api/v2/student/dashboard — Works for both Student & Masquerading Admin
v2StudentRouter.get(
  "/dashboard",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const studentId = req.user!.id;
    const userRes = await pool.query(
      `SELECT id, name, email, phone, university_roll_number AS "rollNumber"
       FROM public.users WHERE id = $1 LIMIT 1`,
      [studentId]
    );
    const batchRes = await pool.query(
      `SELECT ib.id, ib.name, ib.pathway_id AS "pathwayId", ib.schedule_text AS schedule,
              ib.mentor_id AS "mentorUserId", COALESCE(mu.name, 'Unassigned') AS "mentorName"
       FROM public.internship_batch_members ibm
       JOIN public.internship_batches ib ON ib.id = ibm.batch_id
       LEFT JOIN public.users mu ON mu.id = ib.mentor_id
       WHERE ibm.user_id = $1 AND ib.status != 'ARCHIVED'
       ORDER BY ibm.assigned_at DESC
       LIMIT 1`,
      [studentId]
    );

    const logRes = await pool.query(
      `SELECT COALESCE(SUM(hours_completed), 0)::float AS "logbookHours", COUNT(*)::int AS "logEntries"
       FROM public.internship_logbook_entries WHERE user_id = $1`,
      [studentId]
    );

    res.json({
      student: userRes.rows[0] || { id: studentId },
      batch: batchRes.rows[0] || null,
      stats: {
        logbookHours: logRes.rows[0]?.logbookHours || 0,
        logEntries: logRes.rows[0]?.logEntries || 0,
      },
      isImpersonation: Boolean(req.user?.isImpersonation || req.user?.act),
    });
  })
);

// GET /api/v2/student/logbook
v2StudentRouter.get(
  "/logbook",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const pathwayId = typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined;
    const data = await logbookService.listStudentEntries(req.user!.id, pathwayId);
    res.json(data);
  })
);

// POST /api/v2/student/logbook — Blocked during Masquerade
v2StudentRouter.post(
  "/logbook",
  blockDuringImpersonation("Logbook entry creation"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const created = await logbookService.createEntry(req.user!.id, req.body);
    res.status(201).json({ entry: created });
  })
);

// POST /api/v2/student/lectures/:lectureId/rate — Blocked during Masquerade
v2StudentRouter.post(
  "/lectures/:lectureId/rate",
  blockDuringImpersonation("Mentor rating"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { lectureId } = req.params;
    const mentorUserId = String(req.body?.mentorUserId || "").trim();
    const rating = Number(req.body?.rating);
    const feedback =
      typeof req.body?.feedback === "string" ? req.body.feedback.trim() || null : null;

    if (!mentorUserId || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new ValidationError("mentorUserId and integer rating (1-5) are required.");
    }

    const id = `rat_${crypto.randomBytes(8).toString("hex")}`;
    await pool.query(
      `INSERT INTO public.mentor_ratings (id, mentor_user_id, student_id, batch_id, lecture_id, rating, feedback)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, mentorUserId, req.user!.id, req.body?.batchId || null, lectureId, rating, feedback]
    );
    res.status(201).json({ success: true, id });
  })
);

// GET /api/v2/student/chat
v2StudentRouter.get(
  "/chat",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await pool.query(
      `SELECT bm.id, bm.batch_id AS "batchId", bm.sender_role AS "senderRole",
              COALESCE(u.name, 'User') AS "senderName", bm.text,
              bm.attachment_label AS "attachmentLabel", bm.created_at AS "sentAt"
       FROM public.batch_messages bm
       LEFT JOIN public.users u ON u.id = bm.sender_user_id
       WHERE bm.student_id = $1
       ORDER BY bm.created_at ASC`,
      [req.user!.id]
    );
    res.json({ messages: result.rows });
  })
);

// POST /api/v2/student/chat — Blocked during Masquerade
v2StudentRouter.post(
  "/chat",
  blockDuringImpersonation("Student chat"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batchId = String(req.body?.batchId || "").trim();
    const text = String(req.body?.text || "").trim();
    const attachmentLabel =
      typeof req.body?.attachmentLabel === "string"
        ? req.body.attachmentLabel.trim() || null
        : null;

    if (!batchId || !text) {
      throw new ValidationError("batchId and text are required.");
    }

    const id = `msg_${crypto.randomBytes(8).toString("hex")}`;
    const ins = await pool.query(
      `INSERT INTO public.batch_messages
         (id, batch_id, student_id, sender_user_id, sender_role, text, attachment_label)
       VALUES ($1, $2, $3, $3, 'STUDENT', $4, $5)
       RETURNING id, batch_id AS "batchId", sender_role AS "senderRole", text,
                 attachment_label AS "attachmentLabel", created_at AS "sentAt"`,
      [id, batchId, req.user!.id, text, attachmentLabel]
    );
    res.status(201).json({ message: ins.rows[0] });
  })
);

// GET /api/v2/student/announcements
v2StudentRouter.get(
  "/announcements",
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    const result = await pool.query(
      `SELECT n.id, n.title, n.body AS message, n.priority, n.created_at AS "sentAt",
              COALESCE(u.name, 'Admin') AS "sentBy"
       FROM public.notices n
       LEFT JOIN public.users u ON u.id = n.sender_id
       WHERE n.is_active = true
       ORDER BY n.created_at DESC
       LIMIT 30`
    );
    res.json({ announcements: result.rows });
  })
);

