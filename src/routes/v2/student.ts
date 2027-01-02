import crypto from "crypto";
import { Router, Response } from "express";
import { pool } from "../../db";
import { ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, blockDuringImpersonation } from "../../middleware/auth";
import { logbookService } from "../../services/logbook.service";
import { assertStudentInBatch } from "./authz";

export const v2StudentRouter: Router = Router();

async function getStudentActiveBatch(studentId: string) {
  const batchRes = await pool.query<{
    id: string;
    name: string;
    pathwayId: string | null;
    pathwayTitle: string | null;
    collegeName: string | null;
    schedule: string | null;
    status: string;
    mentorUserId: string | null;
    mentorName: string;
    supervisorId: string | null;
    supervisorName: string | null;
  }>(
    `SELECT ib.id, ib.name, ib.pathway_id AS "pathwayId", p.title AS "pathwayTitle",
            c.name AS "collegeName", ib.schedule_text AS schedule, ib.status,
            ib.mentor_id AS "mentorUserId", COALESCE(mu.name, 'Unassigned') AS "mentorName",
            ib.supervisor_id AS "supervisorId", su.name AS "supervisorName"
     FROM public.internship_batch_members ibm
     JOIN public.internship_batches ib ON ib.id = ibm.batch_id
     LEFT JOIN public.pathways p ON p.id = ib.pathway_id
     LEFT JOIN public.colleges c ON c.id = ib.college_id
     LEFT JOIN public.users mu ON mu.id = ib.mentor_id
     LEFT JOIN public.users su ON su.id = ib.supervisor_id
     WHERE ibm.user_id = $1 AND ib.status != 'ARCHIVED'
     ORDER BY ibm.assigned_at DESC
     LIMIT 1`,
    [studentId]
  );
  return batchRes.rows[0] || null;
}

// GET /api/v2/student/dashboard — Works for both Student & Masquerading Admin
v2StudentRouter.get(
  "/dashboard",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const studentId = req.user!.id;
    const userRes = await pool.query(
      `SELECT u.id, u.name, u.email, u.phone,
              COALESCE(ir.university_roll_number, u.university_roll_number) AS "rollNumber",
              COALESCE(ir.college_name, c.name, u.college_name) AS "collegeName",
              ir.selected_pathway_id AS "selectedPathwayId",
              COALESCE(ir.selected_pathway_title, ip.title) AS "selectedPathwayTitle",
              (u.telegram_chat_id IS NOT NULL) AS "telegramVerified",
              CASE WHEN u.telegram_username IS NOT NULL AND u.telegram_username <> ''
                   THEN '@' || LTRIM(u.telegram_username, '@') ELSE NULL END AS "telegramHandle"
       FROM public.users u
       LEFT JOIN LATERAL (
         SELECT college_name, college_id, university_roll_number,
                selected_pathway_id, selected_pathway_title
         FROM public.internship_registrations
         WHERE user_id = u.id
         ORDER BY created_at DESC
         LIMIT 1
       ) ir ON true
       LEFT JOIN public.pathways ip ON ip.id = ir.selected_pathway_id
       LEFT JOIN public.colleges c ON c.id = COALESCE(ir.college_id, u.college_id)
       WHERE u.id = $1
       LIMIT 1`,
      [studentId]
    );
    const batch = await getStudentActiveBatch(studentId);

    // Fetch active enrolled courses/pathways directly from public.enrollments (even if unbatched)
    const enrRes = await pool.query<{
      id: string;
      title: string | null;
      source: string;
    }>(
      `SELECT
         COALESCE(e.pathway_id, e.item_id, e.id) AS id,
         COALESCE(p.title, cr.title, e.metadata->>'title', e.metadata->>'pathwayTitle') AS title,
         e.source::text AS source
       FROM public.enrollments e
       LEFT JOIN public.pathways p ON p.id = COALESCE(e.pathway_id, e.item_id)
       LEFT JOIN public.courses cr ON cr.id = e.item_id
       WHERE e.user_id = $1 AND e.status = 'ACTIVE'
       ORDER BY COALESCE(e.enrolled_at, e.created_at) DESC`,
      [studentId]
    );

    const enrolledMap = new Map<string, { id: string; title: string; source: string }>();
    for (const row of enrRes.rows) {
      if (!row.title) continue;
      if (!enrolledMap.has(row.id)) {
        enrolledMap.set(row.id, { id: row.id, title: row.title, source: row.source });
      }
    }

    const stuRow = userRes.rows[0] || { id: studentId };
    if (enrolledMap.size === 0 && stuRow.selectedPathwayTitle) {
      enrolledMap.set(stuRow.selectedPathwayId || "internship_reg", {
        id: stuRow.selectedPathwayId || "internship_reg",
        title: stuRow.selectedPathwayTitle,
        source: "REGISTRATION",
      });
    }
    if (enrolledMap.size === 0 && batch?.pathwayTitle) {
      enrolledMap.set(batch.pathwayId || "batch_pathway", {
        id: batch.pathwayId || "batch_pathway",
        title: batch.pathwayTitle,
        source: "BATCH",
      });
    }
    const enrolledCourses = Array.from(enrolledMap.values());

    const logRes = await pool.query(
      `SELECT COALESCE(SUM(hours_completed), 0)::float AS "logbookHours",
              COALESCE(SUM(CASE WHEN status = 'VERIFIED' THEN hours_completed ELSE 0 END), 0)::float AS "verifiedLogbookHours",
              COUNT(*)::int AS "logEntries"
       FROM public.internship_logbook_entries WHERE user_id = $1`,
      [studentId]
    );

    res.json({
      student: {
        ...stuRow,
        collegeName: stuRow.collegeName || batch?.collegeName || null,
        enrolledCourseTitle: enrolledCourses[0]?.title || null,
      },
      enrolledCourses,
      batch,
      telegramVerified: Boolean(stuRow.telegramVerified),
      stats: {
        logbookHours: logRes.rows[0]?.logbookHours || 0,
        verifiedLogbookHours: logRes.rows[0]?.verifiedLogbookHours || 0,
        logEntries: logRes.rows[0]?.logEntries || 0,
      },
      isImpersonation: Boolean(req.user?.isImpersonation || req.user?.act),
    });
  })
);

// GET /api/v2/student/lectures — Lectures for student's active batch pathway
v2StudentRouter.get(
  "/lectures",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await getStudentActiveBatch(req.user!.id);
    if (!batch?.pathwayId) return res.json({ lectures: [] });

    const result = await pool.query(
      `SELECT
         l.id,
         l.title,
         'LECTURE' AS type,
         l.description,
         COALESCE(l.duration_minutes, 0) * 60 AS "durationSeconds",
         l.duration_minutes AS "durationMinutes",
         l.meeting_link AS "classLink",
         l.video_url AS "videoUrl",
         l.video_status AS "videoStatus",
         l.scheduled_at AS "scheduledAt",
         l.status,
         l.created_at AS "createdAt",
         (lt.id IS NOT NULL) AS "hasTranscript",
         LEFT(lt.normalized_text, 220) AS "transcriptSummary"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       LEFT JOIN LATERAL (
         SELECT t.id, t.normalized_text
         FROM public.lesson_transcripts t
         WHERE t.lesson_id = l.id AND t.is_active = true
         ORDER BY t.version DESC
         LIMIT 1
       ) lt ON true
       WHERE pc.pathway_id = $1
         AND l.is_active = true
         AND l.assignment_attachment IS NULL
         AND (
           (l.video_url IS NOT NULL AND BTRIM(l.video_url) <> '')
           OR (l.meeting_link IS NOT NULL AND BTRIM(l.meeting_link) <> '')
           OR l.video_status = 'PENDING'
           OR l.video_provider = 'PENDING'
         )
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId]
    );
    res.json({ lectures: result.rows });
  })
);

// GET /api/v2/student/lectures/:lectureId/transcript
v2StudentRouter.get(
  "/lectures/:lectureId/transcript",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await getStudentActiveBatch(req.user!.id);
    if (!batch?.pathwayId) throw new NotFoundError("Transcript not found.");
    const result = await pool.query(
      `SELECT lt.id, lt.lesson_id AS "lessonId", lt.version, lt.language,
              lt.normalized_text AS "normalizedText", lt.segments,
              lt.word_count AS "wordCount", lt.processing_status AS "processingStatus",
              lt.created_at AS "createdAt"
       FROM public.lesson_transcripts lt
       JOIN public.module_lessons ml ON ml.lesson_id = lt.lesson_id
       JOIN public.course_modules cm ON cm.module_id = ml.module_id
       JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
       WHERE lt.lesson_id = $1 AND pc.pathway_id = $2 AND lt.is_active = true
       ORDER BY lt.version DESC
       LIMIT 1`,
      [req.params.lectureId, batch.pathwayId]
    );
    if (!result.rows[0]) throw new NotFoundError("Transcript not found for this lecture.");
    res.json({ transcript: result.rows[0] });
  })
);

// GET /api/v2/student/materials
v2StudentRouter.get(
  "/materials",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await getStudentActiveBatch(req.user!.id);
    if (!batch?.pathwayId) return res.json({ materials: [] });

    const result = await pool.query(
      `SELECT
         l.id,
         l.title,
         COALESCE(NULLIF(UPPER(mr.items->0->>'type'), ''), 'DOCUMENT') AS type,
         l.description,
         l.content,
         mr.items AS resources,
         l.created_at AS "createdAt"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       CROSS JOIN LATERAL (
         SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb) AS items
         FROM jsonb_array_elements(COALESCE(l.lesson_resources, '[]'::jsonb)) elem
         WHERE COALESCE(UPPER(elem->>'type'), '') <> 'GOOGLE_MEET_META'
       ) mr
       WHERE pc.pathway_id = $1
         AND l.is_active = true
         AND l.assignment_attachment IS NULL
         AND l.deadline_at IS NULL
         AND (
           jsonb_array_length(mr.items) > 0
           OR (
             l.content IS NOT NULL AND BTRIM(l.content) <> ''
             AND (l.video_url IS NULL OR BTRIM(l.video_url) = '')
             AND (l.meeting_link IS NULL OR BTRIM(l.meeting_link) = '')
           )
         )
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId]
    );
    res.json({ materials: result.rows });
  })
);

// GET /api/v2/student/assignments — Assignments + student's own submission
v2StudentRouter.get(
  "/assignments",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await getStudentActiveBatch(req.user!.id);
    if (!batch?.pathwayId) return res.json({ assignments: [], submissions: [] });

    const aRes = await pool.query(
      `SELECT
         l.id,
         l.title,
         'ASSIGNMENT' AS type,
         l.description,
         l.deadline_at AS "deadlineAt",
         COALESCE(NULLIF(l.assignment_attachment->>'maxMarks', '')::int, 100) AS "maxMarks",
         l.assignment_attachment->>'url' AS "attachmentUrl",
         l.created_at AS "createdAt"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       WHERE pc.pathway_id = $1
         AND l.is_active = true
         AND (
           l.assignment_attachment IS NOT NULL
           OR l.deadline_at IS NOT NULL
           OR EXISTS (
             SELECT 1 FROM public.lesson_assignment_submissions s2
             WHERE s2.assignment_id = l.id
           )
         )
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId]
    );

    const sRes = await pool.query(
      `SELECT
         las.id,
         las.assignment_id AS "assignmentId",
         las.student_id AS "studentId",
         las.text,
         las.links,
         las.files,
         las.marks::float AS marks,
         las.review_status AS "reviewStatus",
         las.admin_comment AS "adminComment",
         las.created_at AS "submittedAt"
       FROM public.lesson_assignment_submissions las
       WHERE las.student_id = $1
       ORDER BY las.updated_at DESC`,
      [req.user!.id]
    );

    res.json({ assignments: aRes.rows, submissions: sRes.rows });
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
    const body = { ...(req.body || {}) };
    const existingPathwayId =
      typeof body.pathwayId === "string" ? body.pathwayId.trim() : "";

    if (!existingPathwayId) {
      let resolvedPathwayId: string | null = null;
      const batchId =
        typeof body.batchId === "string" ? body.batchId.trim() : "";

      if (batchId) {
        const bRes = await pool.query<{ pathwayId: string | null }>(
          `SELECT pathway_id AS "pathwayId"
           FROM public.internship_batches
           WHERE id = $1
           LIMIT 1`,
          [batchId]
        );
        resolvedPathwayId = bRes.rows[0]?.pathwayId || null;
      }

      if (!resolvedPathwayId) {
        const eRes = await pool.query<{ pathwayId: string | null }>(
          `SELECT pathway_id AS "pathwayId"
           FROM public.enrollments
           WHERE user_id = $1
             AND status = 'ACTIVE'
             AND pathway_id IS NOT NULL
             AND BTRIM(pathway_id) <> ''
           ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST
           LIMIT 1`,
          [req.user!.id]
        );
        resolvedPathwayId = eRes.rows[0]?.pathwayId || null;
      }

      if (!resolvedPathwayId) {
        const rRes = await pool.query<{ pathwayId: string | null }>(
          `SELECT selected_pathway_id AS "pathwayId"
           FROM public.internship_registrations
           WHERE user_id = $1
             AND selected_pathway_id IS NOT NULL
             AND BTRIM(selected_pathway_id) <> ''
           ORDER BY created_at DESC NULLS LAST
           LIMIT 1`,
          [req.user!.id]
        );
        resolvedPathwayId = rRes.rows[0]?.pathwayId || null;
      }

      if (resolvedPathwayId) {
        body.pathwayId = resolvedPathwayId;
      }
    }

    const result = await logbookService.createEntry(req.user!.id, body);
    res.status(201).json(result);
  })
);

// POST /api/v2/student/lectures/:lectureId/rate — Blocked during Masquerade
v2StudentRouter.post(
  "/lectures/:lectureId/rate",
  blockDuringImpersonation("Mentor rating"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { lectureId } = req.params;
    const mentorUserId = String(req.body?.mentorUserId || "").trim();
    const batchId = req.body?.batchId ? String(req.body.batchId).trim() : null;
    const rating = Number(req.body?.rating);
    const feedback =
      typeof req.body?.feedback === "string" ? req.body.feedback.trim() || null : null;

    if (!mentorUserId || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new ValidationError("mentorUserId and integer rating (1-5) are required.");
    }
    if (batchId) {
      await assertStudentInBatch(req.user!.id, batchId);
    }

    const id = `rat_${crypto.randomBytes(8).toString("hex")}`;
    await pool.query(
      `INSERT INTO public.mentor_ratings (id, mentor_user_id, student_id, batch_id, lecture_id, rating, feedback)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, mentorUserId, req.user!.id, batchId, lectureId, rating, feedback]
    );
    res.status(201).json({ success: true, id });
  })
);

// GET /api/v2/student/chat — Students in LMS Mentor Chat ONLY see MENTOR channel messages
v2StudentRouter.get(
  "/chat",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await pool.query(
      `SELECT bm.id, bm.batch_id AS "batchId", bm.sender_role AS "senderRole",
              bm.channel,
              COALESCE(u.name, 'User') AS "senderName", bm.text,
              bm.attachment_label AS "attachmentLabel", bm.created_at AS "sentAt",
              bm.delivered_at AS "deliveredAt", bm.read_at AS "readAt",
              CASE
                WHEN bm.read_at IS NOT NULL THEN 'read'
                WHEN bm.delivered_at IS NOT NULL THEN 'delivered'
                ELSE 'sent'
              END AS status
       FROM public.batch_messages bm
       LEFT JOIN public.users u ON u.id = bm.sender_user_id
       WHERE bm.student_id = $1
         AND UPPER(bm.channel) = 'MENTOR'
       ORDER BY bm.created_at ASC, bm.id ASC`,
      [req.user!.id]
    );
    res.json({ messages: result.rows });
  })
);

// POST /api/v2/student/chat — Blocked during Masquerade (always posts to MENTOR channel from LMS)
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
    await assertStudentInBatch(req.user!.id, batchId);

    const id = `msg_${crypto.randomBytes(8).toString("hex")}`;
    const ins = await pool.query(
      `INSERT INTO public.batch_messages
         (id, batch_id, student_id, sender_user_id, sender_role, channel, text, attachment_label, delivered_at)
       VALUES ($1, $2, $3, $3, 'STUDENT', 'MENTOR', $4, $5, NOW())
       RETURNING id, batch_id AS "batchId", sender_role AS "senderRole", channel, text,
                 attachment_label AS "attachmentLabel", created_at AS "sentAt",
                 delivered_at AS "deliveredAt", read_at AS "readAt", 'delivered' AS status`,
      [id, batchId, req.user!.id, text, attachmentLabel]
    );
    res.status(201).json({ message: ins.rows[0] });
  })
);

// POST /api/v2/student/chat/read — Mark incoming MENTOR messages read for student
v2StudentRouter.post(
  "/chat/read",
  blockDuringImpersonation("Mark chat read"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batchId = req.body?.batchId ? String(req.body.batchId).trim() : null;
    const params: any[] = [req.user!.id];
    const batchClause = batchId ? `AND batch_id = $${params.push(batchId)}` : "";
    const upd = await pool.query(
      `UPDATE public.batch_messages
       SET read_at = NOW(),
           delivered_at = COALESCE(delivered_at, NOW())
       WHERE student_id = $1
         AND UPPER(channel) = 'MENTOR'
         AND sender_role <> 'STUDENT'
         AND read_at IS NULL
         ${batchClause}`,
      params
    );
    res.json({ success: true, updatedCount: upd.rowCount || 0 });
  })
);

async function ensureStudentGroupChatTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.batch_group_messages (
      id VARCHAR(64) PRIMARY KEY,
      batch_id VARCHAR(64) NOT NULL,
      sender_user_id VARCHAR(64) NOT NULL,
      sender_role VARCHAR(16) NOT NULL,
      text TEXT NOT NULL,
      attachment_label VARCHAR(512),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_batch_group_messages_batch_time
      ON public.batch_group_messages (batch_id, created_at ASC);
  `);
}

// GET /api/v2/student/group-chat — Shared batch group chat for student's active batch
v2StudentRouter.get(
  "/group-chat",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await getStudentActiveBatch(req.user!.id);
    if (!batch?.id) {
      return res.json({ batchId: null, memberCount: 0, messages: [] });
    }
    await ensureStudentGroupChatTable();

    const [cntRes, msgsRes] = await Promise.all([
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM public.internship_batch_members WHERE batch_id = $1`,
        [batch.id]
      ),
      pool.query(
        `SELECT gm.id,
                gm.batch_id AS "batchId",
                gm.sender_user_id AS "senderUserId",
                COALESCE(u.name, CASE WHEN UPPER(gm.sender_role) = 'MENTOR' THEN 'Mentor' ELSE 'Student' END) AS "senderName",
                LOWER(gm.sender_role) AS "senderRole",
                gm.text,
                gm.attachment_label AS "attachmentLabel",
                gm.created_at AS "sentAtIso"
         FROM public.batch_group_messages gm
         LEFT JOIN public.users u ON u.id = gm.sender_user_id
         WHERE gm.batch_id = $1
         ORDER BY gm.created_at ASC, gm.id ASC
         LIMIT 500`,
        [batch.id]
      ),
    ]);

    res.json({
      batchId: batch.id,
      memberCount: (cntRes.rows[0]?.cnt || 0) + 1,
      messages: msgsRes.rows,
    });
  })
);

// POST /api/v2/student/group-chat — Post a message to the student's active batch group chat
v2StudentRouter.post(
  "/group-chat",
  blockDuringImpersonation("Student group chat"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await getStudentActiveBatch(req.user!.id);
    if (!batch?.id) {
      throw new ValidationError("You are not assigned to a batch yet.");
    }
    const text = String(req.body?.text || "").trim();
    const attachmentLabel =
      typeof req.body?.attachmentLabel === "string"
        ? req.body.attachmentLabel.trim().slice(0, 500) || null
        : null;
    if (!text) {
      throw new ValidationError("Message text is required.");
    }
    await ensureStudentGroupChatTable();

    const id = `grp_${crypto.randomBytes(8).toString("hex")}`;
    const ins = await pool.query(
      `INSERT INTO public.batch_group_messages (id, batch_id, sender_user_id, sender_role, text, attachment_label)
       VALUES ($1, $2, $3, 'STUDENT', $4, $5)
       RETURNING id, batch_id AS "batchId", sender_user_id AS "senderUserId",
                 'student' AS "senderRole", text, attachment_label AS "attachmentLabel",
                 created_at AS "sentAtIso"`,
      [id, batch.id, req.user!.id, text, attachmentLabel]
    );
    res.status(201).json({
      message: {
        ...ins.rows[0],
        senderName: req.user!.name || "Student",
      },
    });
  })
);

// DELETE /api/v2/student/group-chat/:messageId — Students can delete only their own messages within 5 minutes
v2StudentRouter.delete(
  "/group-chat/:messageId",
  blockDuringImpersonation("Delete group chat message"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { messageId } = req.params;
    await ensureStudentGroupChatTable();
    const check = await pool.query<{
      id: string;
      sender_user_id: string;
      can_delete: boolean;
    }>(
      `SELECT id,
              sender_user_id,
              (created_at >= NOW() - INTERVAL '5 minutes') AS can_delete
       FROM public.batch_group_messages
       WHERE id = $1
       LIMIT 1`,
      [messageId]
    );
    const row = check.rows[0];
    if (!row) {
      return res.json({ success: true, deleted: false, id: messageId });
    }
    if (row.sender_user_id !== req.user!.id) {
      throw new ForbiddenError("You can only delete your own messages.");
    }
    if (!row.can_delete) {
      throw new ForbiddenError("Messages can only be deleted within 5 minutes of sending.");
    }
    const del = await pool.query(
      `DELETE FROM public.batch_group_messages WHERE id = $1 AND sender_user_id = $2 RETURNING id`,
      [messageId, req.user!.id]
    );
    res.json({ success: true, deleted: (del.rowCount || 0) > 0, id: messageId });
  })
);

// GET /api/v2/student/announcements — Scoped to student's active batch (+ global notices where batch_id IS NULL)
v2StudentRouter.get(
  "/announcements",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await getStudentActiveBatch(req.user!.id);
    let rows: any[];
    try {
      const result = await pool.query(
        `SELECT n.id, n.batch_id AS "batchId", n.title, n.body AS message, n.priority,
                COALESCE(n.channel, 'In-App Only') AS channel,
                n.created_at AS "sentAt", COALESCE(u.name, 'Admin') AS "sentBy",
                nr.read_at AS "readAt"
         FROM public.notices n
         LEFT JOIN public.users u ON u.id = n.sender_id
         LEFT JOIN public.notice_reads nr ON nr.notice_id = n.id AND nr.user_id = $2
         WHERE n.is_active = true
           AND ('STUDENT' = ANY(n.target_roles) OR 'ALL' = ANY(n.target_roles))
           AND (n.batch_id IS NULL OR ($1::varchar IS NOT NULL AND n.batch_id = $1::varchar))
         ORDER BY n.created_at DESC
         LIMIT 30`,
        [batch?.id || null, req.user!.id]
      );
      rows = result.rows;
    } catch {
      const result = await pool.query(
        `SELECT n.id, NULL::varchar AS "batchId", n.title, n.body AS message, n.priority,
                'In-App Only'::varchar AS channel,
                n.created_at AS "sentAt", COALESCE(u.name, 'Admin') AS "sentBy",
                NULL::timestamptz AS "readAt"
         FROM public.notices n
         LEFT JOIN public.users u ON u.id = n.sender_id
         WHERE n.is_active = true
           AND ('STUDENT' = ANY(n.target_roles) OR 'ALL' = ANY(n.target_roles))
         ORDER BY n.created_at DESC
         LIMIT 30`
      );
      rows = result.rows;
    }
    res.json({
      announcements: rows.map((r) => ({
        ...r,
        isGlobal: r.batchId === null,
        readReceipts: r.readAt ? [{ studentId: req.user!.id, readAt: r.readAt }] : [],
      })),
    });
  })
);

// POST /api/v2/student/announcements/:noticeId/read — Mark announcement read for student
v2StudentRouter.post(
  "/announcements/:noticeId/read",
  blockDuringImpersonation("Mark announcement read"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await pool.query(
      `INSERT INTO public.notice_reads (notice_id, user_id, read_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (notice_id, user_id) DO NOTHING`,
      [req.params.noticeId, req.user!.id]
    );
    res.json({ success: true });
  })
);

