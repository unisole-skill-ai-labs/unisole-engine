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

async function ensureGroupChatTable(): Promise<void> {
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

// GET /api/v2/batches/:batchId/group-chat — Shared batch group chat (Mentor + Students; Admin read-only)
v2CommsRouter.get(
  "/group-chat",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId } = req.params;
    await assertBatchAccess(req.user, batchId);
    await ensureGroupChatTable();

    const [{ members }, msgsRes] = await Promise.all([
      batchesService.getRoster(batchId),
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
        [batchId]
      ),
    ]);

    res.json({
      batchId,
      memberCount: members.length + 1,
      readOnly: isAdminUser(req.user),
      messages: msgsRes.rows,
    });
  })
);

// POST /api/v2/batches/:batchId/group-chat — Assigned Mentor can post; Admin is read-only
v2CommsRouter.post(
  "/group-chat",
  blockDuringImpersonation("Batch group chat message"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId } = req.params;
    await assertBatchAccess(req.user, batchId);
    if (isAdminUser(req.user)) {
      throw new ForbiddenError("Admins have read-only access to batch group chat.");
    }
    const text = String(req.body?.text || "").trim();
    const attachmentLabel =
      typeof req.body?.attachmentLabel === "string"
        ? req.body.attachmentLabel.trim().slice(0, 500) || null
        : null;
    if (!text) {
      throw new ValidationError("Message text is required.");
    }
    await ensureGroupChatTable();

    const id = `grp_${crypto.randomBytes(8).toString("hex")}`;
    const ins = await pool.query(
      `INSERT INTO public.batch_group_messages (id, batch_id, sender_user_id, sender_role, text, attachment_label)
       VALUES ($1, $2, $3, 'MENTOR', $4, $5)
       RETURNING id, batch_id AS "batchId", sender_user_id AS "senderUserId",
                 'mentor' AS "senderRole", text, attachment_label AS "attachmentLabel",
                 created_at AS "sentAtIso"`,
      [id, batchId, req.user!.id, text, attachmentLabel]
    );
    res.status(201).json({
      message: {
        ...ins.rows[0],
        senderName: req.user!.name || "Mentor",
      },
    });
  })
);

// DELETE /api/v2/batches/:batchId/group-chat/:messageId — Mentor or Admin moderation
v2CommsRouter.delete(
  "/group-chat/:messageId",
  blockDuringImpersonation("Delete group chat message"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId, messageId } = req.params;
    await assertBatchAccess(req.user, batchId);
    await ensureGroupChatTable();
    const del = await pool.query(
      `DELETE FROM public.batch_group_messages WHERE id = $1 AND batch_id = $2 RETURNING id`,
      [messageId, batchId]
    );
    res.json({ success: true, deleted: (del.rowCount || 0) > 0, id: messageId });
  })
);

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
              bm.text, bm.attachment_label AS "attachmentLabel", bm.created_at AS "sentAt",
              bm.delivered_at AS "deliveredAt", bm.read_at AS "readAt",
              CASE
                WHEN bm.read_at IS NOT NULL THEN 'read'
                WHEN bm.delivered_at IS NOT NULL THEN 'delivered'
                ELSE 'sent'
              END AS status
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
              bm.text, bm.attachment_label AS "attachmentLabel", bm.created_at AS "sentAt",
              bm.delivered_at AS "deliveredAt", bm.read_at AS "readAt",
              CASE
                WHEN bm.read_at IS NOT NULL THEN 'read'
                WHEN bm.delivered_at IS NOT NULL THEN 'delivered'
                ELSE 'sent'
              END AS status
       FROM public.batch_messages bm
       LEFT JOIN public.users u ON u.id = bm.sender_user_id
       WHERE bm.batch_id = $1 AND bm.student_id = $2 ${chClause}
       ORDER BY bm.created_at ASC, bm.id ASC`,
      params
    );
    res.json({ messages: result.rows });
  })
);

// GET /api/v2/batches/:batchId/inbox/students/:studentId/telegram
// Read-only Telegram / Admin / Bot message log for the assigned mentor (or admin/supervisor).
// NEVER marks messages as read and NEVER exposes student phone numbers.
v2CommsRouter.get(
  "/inbox/students/:studentId/telegram",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId, studentId } = req.params;
    await assertBatchAccess(req.user, batchId);
    await assertStudentInBatch(studentId, batchId);

    const userRes = await pool.query<{
      id: string;
      telegram_chat_id: string | null;
      telegram_username: string | null;
    }>(
      `SELECT id, telegram_chat_id, telegram_username
       FROM public.users
       WHERE id = $1
       LIMIT 1`,
      [studentId]
    );
    const stuRow = userRes.rows[0];
    const telegramVerified = Boolean(stuRow?.telegram_chat_id);
    const telegramHandle = stuRow?.telegram_username
      ? `@${stuRow.telegram_username.replace(/^@/, "")}`
      : null;

    const msgsRes = await pool.query(
      `SELECT bm.id,
              bm.batch_id AS "batchId",
              bm.student_id AS "studentId",
              bm.sender_user_id AS "senderUserId",
              UPPER(bm.sender_role) AS "senderRole",
              CASE
                WHEN UPPER(bm.sender_role) = 'BOT' THEN 'Unisole Bot'
                WHEN UPPER(bm.sender_role) = 'ADMIN' THEN COALESCE(u.name, 'Admin Team')
                ELSE COALESCE(u.name, 'User')
              END AS "senderName",
              UPPER(bm.channel) AS channel,
              bm.text,
              bm.created_at AS "sentAt",
              bm.delivered_at AS "deliveredAt",
              bm.read_at AS "readAt",
              bm.telegram_message_id::int AS "telegramMessageId",
              bm.delivery_error AS "deliveryError",
              CASE
                WHEN bm.delivery_error IS NOT NULL THEN 'failed'
                WHEN bm.read_at IS NOT NULL THEN 'read'
                WHEN bm.delivered_at IS NOT NULL THEN 'delivered'
                ELSE 'sent'
              END AS status
       FROM public.batch_messages bm
       LEFT JOIN public.users u ON u.id = bm.sender_user_id
       WHERE bm.student_id = $1
         AND UPPER(bm.channel) IN ('ADMIN', 'TELEGRAM')
       ORDER BY bm.created_at ASC, bm.id ASC`,
      [studentId]
    );

    // Also include batch broadcasts / notices that aren't already logged in batch_messages
    // so In-App + Telegram broadcasts appear ONCE (not duplicated).
    const noticeRes = await pool
      .query(
        `SELECT 'ntc_' || n.id AS id,
                COALESCE(n.batch_id, $2) AS "batchId",
                $1 AS "studentId",
                n.sender_id AS "senderUserId",
                'BOT' AS "senderRole",
                COALESCE(u.name, 'Unisole Broadcast') || ' (' || COALESCE(n.channel, 'In-App') || ')' AS "senderName",
                'TELEGRAM' AS channel,
                CASE
                  WHEN COALESCE(n.title, '') <> '' THEN n.title || E'\n' || n.body
                  ELSE n.body
                END AS text,
                n.created_at AS "sentAt",
                n.created_at AS "deliveredAt",
                nr.read_at AS "readAt",
                NULL::int AS "telegramMessageId",
                CASE
                  WHEN $3::boolean = false AND COALESCE(n.channel, '') ILIKE '%telegram%' THEN 'Not linked'
                  ELSE NULL::text
                END AS "deliveryError",
                CASE
                  WHEN $3::boolean = false AND COALESCE(n.channel, '') ILIKE '%telegram%' THEN 'failed'
                  WHEN nr.read_at IS NOT NULL THEN 'read'
                  ELSE 'delivered'
                END AS status
         FROM public.notices n
         LEFT JOIN public.users u ON u.id = n.sender_id
         LEFT JOIN public.notice_reads nr ON nr.notice_id = n.id AND nr.user_id = $1
         WHERE n.is_active = true
           AND (n.batch_id = $2 OR n.batch_id IS NULL)
           AND 'STUDENT' = ANY(n.target_roles)
           AND NOT EXISTS (
             SELECT 1 FROM public.batch_messages bm
             WHERE bm.student_id = $1
               AND UPPER(bm.channel) = 'TELEGRAM'
               AND TRIM(bm.text) = TRIM(
                 CASE
                   WHEN COALESCE(n.title, '') <> '' THEN n.title || E'\n' || n.body
                   ELSE n.body
                 END
               )
               AND ABS(EXTRACT(EPOCH FROM (bm.created_at - n.created_at))) < 120
           )
         ORDER BY n.created_at ASC`,
        [studentId, batchId, telegramVerified]
      )
      .catch(() => ({ rows: [] as any[] }));

    const merged = [...msgsRes.rows, ...noticeRes.rows].sort((a, b) =>
      String(a.sentAt || "").localeCompare(String(b.sentAt || ""))
    );

    res.json({
      studentId,
      batchId,
      telegramVerified,
      telegramHandle,
      readOnly: true,
      messages: merged,
    });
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
    if (admin && channel === "MENTOR") {
      throw new ForbiddenError("Admins cannot reply in Mentor Chat. Use the Central Messaging System.");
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
         (id, batch_id, student_id, sender_user_id, sender_role, channel, text, attachment_label, delivered_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
       RETURNING id, batch_id AS "batchId", student_id AS "studentId",
                 sender_role AS "senderRole", channel, text, attachment_label AS "attachmentLabel",
                 created_at AS "sentAt", delivered_at AS "deliveredAt", read_at AS "readAt",
                 'delivered' AS status`,
      [id, batchId, studentId, req.user!.id, senderRole, channel, text, attachmentLabel]
    );
    res.status(201).json({
      message: {
        ...ins.rows[0],
        senderName: req.user!.name || (senderRole === "ADMIN" ? "Admin" : "Mentor"),
      },
    });
  })
);

// POST /api/v2/batches/:batchId/inbox/students/:studentId/read — Mark incoming student messages read
v2CommsRouter.post(
  "/inbox/students/:studentId/read",
  blockDuringImpersonation("Mark thread read"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId, studentId } = req.params;
    await assertBatchAccess(req.user, batchId);
    await assertStudentInBatch(studentId, batchId);
    const admin = isAdminUser(req.user);
    const requested = normalizeChannel(req.body?.channel);
    // Central principle: Admin must NEVER mark Mentor Chat messages as read.
    if (admin && requested !== "ADMIN") {
      throw new ForbiddenError("Admins cannot mark Mentor Chat messages as read.");
    }
    const effectiveChannel = admin ? "ADMIN" : "MENTOR";

    const params: any[] = [batchId, studentId];
    const chClause = effectiveChannel ? `AND channel = $${params.push(effectiveChannel)}` : "";
    const upd = await pool.query(
      `UPDATE public.batch_messages
       SET read_at = NOW(),
           delivered_at = COALESCE(delivered_at, NOW())
       WHERE batch_id = $1
         AND student_id = $2
         AND sender_role = 'STUDENT'
         AND read_at IS NULL
         ${chClause}`,
      params
    );
    res.json({ success: true, updatedCount: upd.rowCount || 0 });
  })
);

// POST /api/v2/batches/:batchId/inbox/students/:studentId/send-telegram-link — Send one-time Telegram deep-link inside Mentor Chat
v2CommsRouter.post(
  "/inbox/students/:studentId/send-telegram-link",
  blockDuringImpersonation("Send Telegram verification link"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId, studentId } = req.params;
    await assertBatchAccess(req.user, batchId);
    await assertStudentInBatch(studentId, batchId);

    const uRes = await pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM public.users WHERE id = $1 LIMIT 1`,
      [studentId]
    );
    const student = uRes.rows[0];
    if (!student) {
      throw new ValidationError("Student not found.");
    }

    const botUsername = String(process.env.TELEGRAM_BOT_USERNAME || "UnisoleCampusBot")
      .trim()
      .replace(/^@/, "");
    const token = `tg_${crypto.randomBytes(8).toString("hex")}`; // 19 chars (< 64 Telegram limit)
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const telegramUrl = `https://t.me/${botUsername}?start=${token}`;
    const text = `Hi ${student.name}, to link your Telegram and get class alerts, click on this link:\n${telegramUrl}\n(Valid for 15 minutes — works even if your Telegram number is different.)`;

    await pool.query(
      `UPDATE public.users
       SET metadata = jsonb_set(
             COALESCE(metadata, '{}'::jsonb),
             '{telegramLinkToken}',
             $2::jsonb,
             true
           ),
           updated_at = NOW()
       WHERE id = $1`,
      [studentId, JSON.stringify({ hash, expiresAt })]
    );

    const id = `msg_${crypto.randomBytes(8).toString("hex")}`;
    const ins = await pool.query(
      `INSERT INTO public.batch_messages
         (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at)
       VALUES ($1, $2, $3, $4, 'MENTOR', 'MENTOR', $5, NOW())
       RETURNING id, batch_id AS "batchId", student_id AS "studentId",
                 sender_role AS "senderRole", channel, text, attachment_label AS "attachmentLabel",
                 created_at AS "sentAt", delivered_at AS "deliveredAt", read_at AS "readAt",
                 'delivered' AS status`,
      [id, batchId, studentId, req.user!.id, text]
    );

    res.status(201).json({
      ok: true,
      telegramUrl,
      expiresAt,
      message: {
        ...ins.rows[0],
        senderName: req.user!.name || "Mentor",
      },
    });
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
                COALESCE(n.channel, 'In-App Only') AS channel,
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
                'In-App Only'::varchar AS channel,
                n.created_at AS "sentAt", COALESCE(u.name, 'Admin') AS "sentBy"
         FROM public.notices n
         LEFT JOIN public.users u ON u.id = n.sender_id
         WHERE n.is_active = true
         ORDER BY n.created_at DESC
         LIMIT 50`
      );
      rows = result.rows;
    }

    const noticeIds = rows.map((r) => r.id);
    const receiptsByNotice = new Map<string, Array<{ studentId: string; readAt: string }>>();
    if (noticeIds.length > 0) {
      const memberIds = members.map((m) => m.userId);
      if (memberIds.length > 0) {
        const readRes = await pool
          .query<{ notice_id: string; user_id: string; read_at: string }>(
            `SELECT notice_id, user_id, read_at
             FROM public.notice_reads
             WHERE notice_id = ANY($1::varchar[]) AND user_id = ANY($2::varchar[])`,
            [noticeIds, memberIds]
          )
          .catch(() => ({ rows: [] as Array<{ notice_id: string; user_id: string; read_at: string }> }));
        for (const rr of readRes.rows) {
          const list = receiptsByNotice.get(rr.notice_id) || [];
          list.push({ studentId: rr.user_id, readAt: rr.read_at });
          receiptsByNotice.set(rr.notice_id, list);
        }
      }
    }

    res.json({
      broadcasts: rows.map((r) => {
        const readReceipts = receiptsByNotice.get(r.id) || [];
        return {
          ...r,
          batchId: r.batchId || batchId,
          isGlobal: r.batchId === null,
          deliveredCount: members.length,
          seenCount: readReceipts.length,
          readReceipts,
        };
      }),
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
        `INSERT INTO public.notices (id, batch_id, sender_id, sender_role, title, body, priority, channel, target_roles, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, 'NORMAL', $7, ARRAY['STUDENT']::text[], true)
         RETURNING id, batch_id AS "batchId", title, body AS message, priority, channel, created_at AS "sentAt"`,
        [id, batchId, req.user!.id, String(req.user!.role || "ADMIN"), title, body, channel]
      );
      createdRow = ins.rows[0];
    } catch {
      const ins = await pool.query(
        `INSERT INTO public.notices (id, sender_id, sender_role, title, body, priority, target_roles, is_active)
         VALUES ($1, $2, $3, $4, $5, 'NORMAL', ARRAY['STUDENT']::text[], true)
         RETURNING id, title, body AS message, priority, created_at AS "sentAt"`,
        [id, req.user!.id, String(req.user!.role || "ADMIN"), title, body]
      );
      createdRow = { ...ins.rows[0], batchId, channel };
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
    const admin = isAdminUser(req.user);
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
        phone: admin ? s.studentPhone : null,
        telegramVerified: linkedSet.has(s.userId),
        telegramHandle: handleMap.get(s.userId) || null,
      })),
    });
  })
);
