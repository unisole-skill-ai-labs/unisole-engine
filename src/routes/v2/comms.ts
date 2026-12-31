import crypto from "crypto";
import { Router, Response } from "express";
import { pool } from "../../db";
import { ForbiddenError, ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, blockDuringImpersonation, requireRole } from "../../middleware/auth";
import { batchesService } from "../../services/batches.service";
import { STAFF_ROLES, assertBatchAccess, assertStudentInBatch, isAdminUser } from "./authz";

export const v2CommsRouter: Router = Router({ mergeParams: true });

v2CommsRouter.use(requireRole([...STAFF_ROLES]));

function normalizeChannel(raw: unknown): "MENTOR" | "ADMIN" | null {
  const up = String(raw || "").trim().toUpperCase();
  if (up === "MENTOR" || up === "ADMIN") return up;
  return null;
}

// GET /api/v2/batches/:batchId/inbox — Recent threads per student (Mentor sees only MENTOR doubts; Admin sees BOTH)
v2CommsRouter.get(
  "/inbox",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId } = req.params;
    await assertBatchAccess(req.user, batchId);
    const admin = isAdminUser(req.user);
    const requested = normalizeChannel(req.query.channel);

    if (!admin && requested === "ADMIN") {
      const { members } = await batchesService.getRoster(batchId);
      return res.json({
        threads: members.map((stu) => ({
          studentId: stu.userId,
          studentName: stu.studentName,
          rollNumber: stu.universityRollNumber,
          lastMessage: null,
        })),
      });
    }

    const effectiveChannel = admin ? requested : "MENTOR";
    const { members } = await batchesService.getRoster(batchId);
    const params: any[] = [batchId];
    const chClause = effectiveChannel ? `AND channel = $${params.push(effectiveChannel)}` : "";
    const msgsRes = await pool.query(
      `SELECT DISTINCT ON (student_id)
         student_id AS "studentId",
         sender_role AS "senderRole",
         channel,
         text,
         created_at AS "sentAt"
       FROM public.batch_messages
       WHERE batch_id = $1 ${chClause}
       ORDER BY student_id, created_at DESC`,
      params
    );
    const lastByStudent = new Map(msgsRes.rows.map((r: any) => [r.studentId, r]));

    res.json({
      threads: members.map((stu) => ({
        studentId: stu.userId,
        studentName: stu.studentName,
        rollNumber: stu.universityRollNumber,
        lastMessage: lastByStudent.get(stu.userId) || null,
      })),
    });
  })
);

// GET /api/v2/batches/:batchId/inbox/messages — Mentor sees ONLY MENTOR doubts; Admin sees BOTH (optional ?channel=)
v2CommsRouter.get(
  "/inbox/messages",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId } = req.params;
    await assertBatchAccess(req.user, batchId);
    const admin = isAdminUser(req.user);
    const requested = normalizeChannel(req.query.channel);
    if (!admin && requested === "ADMIN") {
      return res.json({ messages: [] });
    }
    const effectiveChannel = admin ? requested : "MENTOR";
    const params: any[] = [batchId];
    const chClause = effectiveChannel ? `AND bm.channel = $${params.push(effectiveChannel)}` : "";
    const result = await pool.query(
      `SELECT bm.id, bm.batch_id AS "batchId", bm.student_id AS "studentId",
              bm.sender_role AS "senderRole", bm.channel,
              COALESCE(u.name, 'User') AS "senderName",
              bm.text, bm.attachment_label AS "attachmentLabel", bm.created_at AS "sentAt"
       FROM public.batch_messages bm
       LEFT JOIN public.users u ON u.id = bm.sender_user_id
       WHERE bm.batch_id = $1 ${chClause}
       ORDER BY bm.created_at ASC, bm.id ASC`,
      params
    );
    res.json({ messages: result.rows });
  })
);

// GET /api/v2/batches/:batchId/inbox/students/:studentId
v2CommsRouter.get(
  "/inbox/students/:studentId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId, studentId } = req.params;
    await assertBatchAccess(req.user, batchId);
    await assertStudentInBatch(studentId, batchId);
    const admin = isAdminUser(req.user);
    const requested = normalizeChannel(req.query.channel);
    if (!admin && requested === "ADMIN") {
      return res.json({ messages: [] });
    }
    const effectiveChannel = admin ? requested : "MENTOR";
    const params: any[] = [batchId, studentId];
    const chClause = effectiveChannel ? `AND bm.channel = $${params.push(effectiveChannel)}` : "";
    const result = await pool.query(
      `SELECT bm.id, bm.batch_id AS "batchId", bm.student_id AS "studentId",
              bm.sender_role AS "senderRole", bm.channel,
              COALESCE(u.name, 'User') AS "senderName",
              bm.text, bm.attachment_label AS "attachmentLabel", bm.created_at AS "sentAt"
       FROM public.batch_messages bm
       LEFT JOIN public.users u ON u.id = bm.sender_user_id
       WHERE bm.batch_id = $1 AND bm.student_id = $2 ${chClause}
       ORDER BY bm.created_at ASC, bm.id ASC`,
      params
    );
    res.json({ messages: result.rows });
  })
);

// POST /api/v2/batches/:batchId/inbox/students/:studentId
v2CommsRouter.post(
  "/inbox/students/:studentId",
  blockDuringImpersonation("Batch message"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId, studentId } = req.params;
    await assertBatchAccess(req.user, batchId);
    await assertStudentInBatch(studentId, batchId);
    const admin = isAdminUser(req.user);
    const rawChannel = req.body?.channel;
    const channel: "MENTOR" | "ADMIN" = rawChannel
      ? normalizeChannel(rawChannel) || "MENTOR"
      : "MENTOR";

    if (!admin && channel === "ADMIN") {
      throw new ForbiddenError("Only admins can reply on the admin support channel.");
    }

    const text = String(req.body?.text || "").trim();
    const attachmentLabel =
      typeof req.body?.attachmentLabel === "string"
        ? req.body.attachmentLabel.trim() || null
        : null;

    if (!text) {
      throw new ValidationError("Message text is required.");
    }

    const senderRole = admin && channel === "ADMIN" ? "ADMIN" : "MENTOR";
    const id = `msg_${crypto.randomBytes(8).toString("hex")}`;
    const ins = await pool.query(
      `INSERT INTO public.batch_messages
         (id, batch_id, student_id, sender_user_id, sender_role, channel, text, attachment_label)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, batch_id AS "batchId", student_id AS "studentId",
                 sender_role AS "senderRole", channel, text, attachment_label AS "attachmentLabel",
                 created_at AS "sentAt"`,
      [id, batchId, studentId, req.user!.id, senderRole, channel, text, attachmentLabel]
    );
    res.status(201).json({ message: ins.rows[0] });
  })
);

// GET /api/v2/batches/:batchId/broadcasts — Scoped to this batch (+ global notices where batch_id IS NULL)
v2CommsRouter.get(
  "/broadcasts",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId } = req.params;
    await assertBatchAccess(req.user, batchId);
    const { members } = await batchesService.getRoster(batchId);
    let rows: any[];
    try {
      const result = await pool.query(
        `SELECT n.id, n.batch_id AS "batchId", n.title, n.body AS message, n.priority,
                n.created_at AS "sentAt", COALESCE(u.name, 'Admin') AS "sentBy"
         FROM public.notices n
         LEFT JOIN public.users u ON u.id = n.sender_id
         WHERE n.is_active = true
           AND (n.batch_id IS NULL OR n.batch_id = $1)
         ORDER BY n.created_at DESC
         LIMIT 50`,
        [batchId]
      );
      rows = result.rows;
    } catch {
      const result = await pool.query(
        `SELECT n.id, NULL::varchar AS "batchId", n.title, n.body AS message, n.priority,
                n.created_at AS "sentAt", COALESCE(u.name, 'Admin') AS "sentBy"
         FROM public.notices n
         LEFT JOIN public.users u ON u.id = n.sender_id
         WHERE n.is_active = true
         ORDER BY n.created_at DESC
         LIMIT 50`
      );
      rows = result.rows;
    }
    res.json({
      broadcasts: rows.map((r) => ({
        ...r,
        batchId: r.batchId || batchId,
        isGlobal: r.batchId === null,
        deliveredCount: members.length,
      })),
    });
  })
);

// POST /api/v2/batches/:batchId/broadcasts
v2CommsRouter.post(
  "/broadcasts",
  blockDuringImpersonation("Batch broadcast"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId } = req.params;
    await assertBatchAccess(req.user, batchId);
    const title = String(req.body?.title || "").trim();
    const body = String(req.body?.message || req.body?.body || "").trim();
    const channel = String(req.body?.channel || "In-App Only");
    if (!title || !body) {
      throw new ValidationError("Broadcast title and message are required.");
    }

    const { members } = await batchesService.getRoster(batchId);
    const id = `ntc_${crypto.randomBytes(8).toString("hex")}`;
    let createdRow: any;
    try {
      const ins = await pool.query(
        `INSERT INTO public.notices (id, batch_id, sender_id, sender_role, title, body, priority, target_roles, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, 'NORMAL', ARRAY['STUDENT']::text[], true)
         RETURNING id, batch_id AS "batchId", title, body AS message, priority, created_at AS "sentAt"`,
        [id, batchId, req.user!.id, String(req.user!.role || "ADMIN"), title, body]
      );
      createdRow = ins.rows[0];
    } catch {
      const ins = await pool.query(
        `INSERT INTO public.notices (id, sender_id, sender_role, title, body, priority, target_roles, is_active)
         VALUES ($1, $2, $3, $4, $5, 'NORMAL', ARRAY['STUDENT']::text[], true)
         RETURNING id, title, body AS message, priority, created_at AS "sentAt"`,
        [id, req.user!.id, String(req.user!.role || "ADMIN"), title, body]
      );
      createdRow = { ...ins.rows[0], batchId };
    }

    let telegramDelivery: Record<string, any> | null = null;
    if (channel !== "In-App Only") {
      try {
        const port = process.env.PORT || "3000";
        const authHeader = req.headers.authorization || "";
        const tgRes = await fetch(
          `http://127.0.0.1:${port}/api/telegram-bot/batches/${encodeURIComponent(batchId)}/notify`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(authHeader ? { Authorization: authHeader } : {}),
            },
            body: JSON.stringify({
              alertType: "custom",
              topic: title,
              note: body,
            }),
            signal: AbortSignal.timeout(8000),
          }
        );
        telegramDelivery = await tgRes.json().catch(() => ({ status: tgRes.status }));
      } catch (tgErr: any) {
        telegramDelivery = { skipped: true, reason: tgErr?.message || "Telegram module unavailable" };
      }
    }

    res.status(201).json({
      broadcast: {
        ...createdRow,
        channel,
        sentBy: req.user!.name || "Admin",
        deliveredCount: members.length,
      },
      telegramDelivery,
    });
  })
);

// GET /api/v2/batches/:batchId/broadcasts/telegram
v2CommsRouter.get(
  "/broadcasts/telegram",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const { members } = await batchesService.getRoster(req.params.batchId);
    const userIds = members.map((m) => m.userId);
    let linkedSet = new Set<string>();
    let handleMap = new Map<string, string>();

    if (userIds.length > 0) {
      try {
        const tgRes = await pool.query<{ id: string; telegram_username: string | null }>(
          `SELECT id, telegram_username FROM public.users
           WHERE id = ANY($1::varchar[]) AND telegram_chat_id IS NOT NULL`,
          [userIds]
        );
        for (const r of tgRes.rows) {
          linkedSet.add(r.id);
          if (r.telegram_username) handleMap.set(r.id, `@${r.telegram_username.replace(/^@/, "")}`);
        }
      } catch {
        // telegram_chat_id / telegram_username columns exist only when @unisole/telegram-bot has initialized
      }
    }

    res.json({
      students: members.map((s) => ({
        studentId: s.userId,
        name: s.studentName,
        rollNumber: s.universityRollNumber,
        phone: s.studentPhone,
        telegramVerified: linkedSet.has(s.userId),
        telegramHandle: handleMap.get(s.userId) || null,
      })),
    });
  })
);
