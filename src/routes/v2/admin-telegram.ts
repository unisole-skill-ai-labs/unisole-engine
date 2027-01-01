import crypto from "crypto";
import { Router, Response } from "express";
import { pool } from "../../db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, blockDuringImpersonation } from "../../middleware/auth";
import { isAdminUser } from "./authz";

export const v2AdminTelegramRouter: Router = Router();

v2AdminTelegramRouter.use((req: CustomRequest, _res, next) => {
  if (!isAdminUser(req.user)) {
    return next(new ForbiddenError("Admin access required."));
  }
  next();
});

const BOT_USERNAME = String(process.env.TELEGRAM_BOT_USERNAME || "UnisoleCampusBot")
  .trim()
  .replace(/^@/, "");

async function sendTelegramText(
  chatId: string,
  text: string
): Promise<{ messageId: number | null; error: string | null }> {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) {
    return { messageId: null, error: null };
  }
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.ok) {
      return {
        messageId: null,
        error: data?.description || `Telegram API error (${resp.status})`,
      };
    }
    return { messageId: Number(data?.result?.message_id) || null, error: null };
  } catch (err: any) {
    return { messageId: null, error: err?.message || "Failed to reach Telegram API" };
  }
}

function formatHandle(raw: string | null | undefined): string | null {
  const clean = String(raw || "").trim().replace(/^@+/, "");
  return clean ? `@${clean}` : null;
}

function normalizeDigits(raw: string | null | undefined): string {
  return String(raw || "").replace(/\D/g, "");
}

function normalizeVerification(
  phone: string,
  telegramVerified: boolean,
  rawMeta: any
) {
  const stored = rawMeta?.telegramVerification;
  if (stored && typeof stored === "object") {
    return {
      method: stored.method || (telegramVerified ? "auto_phone_match" : "unverified"),
      registeredPhone: stored.registeredPhone || phone,
      telegramPhone: stored.telegramPhone ?? null,
      verifiedAt: stored.verifiedAt ?? null,
      verifiedBy: stored.verifiedBy ?? null,
      reason: stored.reason ?? null,
      notes: stored.notes ?? null,
      phoneMismatchBypassed: Boolean(stored.phoneMismatchBypassed),
    };
  }
  return {
    method: telegramVerified ? "auto_phone_match" : "unverified",
    registeredPhone: phone,
    telegramPhone: telegramVerified ? phone : null,
    verifiedAt: null,
    verifiedBy: telegramVerified ? "System (Auto Match)" : null,
    reason: null,
    notes: null,
    phoneMismatchBypassed: false,
  };
}

// GET /api/v2/admin/telegram/threads
v2AdminTelegramRouter.get(
  "/threads",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const q = String(req.query.q || "").trim().toLowerCase();
    const digits = normalizeDigits(q);
    const batchIdFilter = String(req.query.batchId || "").trim();
    const linkStatus = String(req.query.linkStatus || "all").trim().toLowerCase();
    const tab = String(req.query.tab || "all").trim().toLowerCase();

    // Fetch active batch learners + Telegram columns (degrades gracefully if columns missing)
    let learnersRes;
    try {
      learnersRes = await pool.query<any>(`
        SELECT DISTINCT ON (ibm.user_id)
          ibm.user_id AS "studentId",
          u.name AS "studentName",
          COALESCE(u.phone, '') AS phone,
          COALESCE(u.metadata->>'universityRollNumber', u.metadata->>'rollNumber', '') AS "rollNumber",
          COALESCE(u.college_name, '') AS "collegeName",
          ib.id AS "batchId",
          ib.name AS "batchName",
          UPPER(RIGHT(ib.id, 6)) AS "batchCode",
          COALESCE(mentor.name, 'Unassigned') AS "mentorName",
          u.telegram_user_id::text AS "telegramUserId",
          u.telegram_chat_id::text AS "telegramChatId",
          u.telegram_username AS "telegramUsername",
          u.metadata
        FROM public.internship_batch_members ibm
        JOIN public.internship_batches ib ON ib.id = ibm.batch_id
        JOIN public.users u ON u.id = ibm.user_id
        LEFT JOIN public.users mentor ON mentor.id = ib.mentor_id
        WHERE ib.status != 'ARCHIVED'
        ORDER BY ibm.user_id, ibm.assigned_at DESC
      `);
    } catch {
      learnersRes = await pool.query<any>(`
        SELECT DISTINCT ON (ibm.user_id)
          ibm.user_id AS "studentId",
          u.name AS "studentName",
          COALESCE(u.phone, '') AS phone,
          COALESCE(u.metadata->>'universityRollNumber', u.metadata->>'rollNumber', '') AS "rollNumber",
          COALESCE(u.college_name, '') AS "collegeName",
          ib.id AS "batchId",
          ib.name AS "batchName",
          UPPER(RIGHT(ib.id, 6)) AS "batchCode",
          COALESCE(mentor.name, 'Unassigned') AS "mentorName",
          NULL::text AS "telegramUserId",
          NULL::text AS "telegramChatId",
          NULL::text AS "telegramUsername",
          u.metadata
        FROM public.internship_batch_members ibm
        JOIN public.internship_batches ib ON ib.id = ibm.batch_id
        JOIN public.users u ON u.id = ibm.user_id
        LEFT JOIN public.users mentor ON mentor.id = ib.mentor_id
        WHERE ib.status != 'ARCHIVED'
        ORDER BY ibm.user_id, ibm.assigned_at DESC
      `);
    }

    const studentIds = learnersRes.rows.map((r: any) => r.studentId);
    const messagesByStudent = new Map<string, any[]>();

    if (studentIds.length > 0) {
      const msgsRes = await pool.query<any>(
        `SELECT
           bm.id,
           bm.batch_id AS "batchId",
           bm.student_id AS "studentId",
           bm.sender_user_id AS "senderUserId",
           UPPER(bm.sender_role) AS "senderRole",
           COALESCE(u.name, CASE WHEN UPPER(bm.sender_role) = 'BOT' THEN 'Unisole Bot' ELSE 'Admin Support' END) AS "senderName",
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
         WHERE bm.student_id = ANY($1::varchar[])
         ORDER BY bm.created_at ASC, bm.id ASC`,
        [studentIds]
      );
      for (const m of msgsRes.rows) {
        const list = messagesByStudent.get(m.studentId) || [];
        list.push({
          ...m,
          sentAt: m.sentAt instanceof Date ? m.sentAt.toISOString() : String(m.sentAt || ""),
          deliveredAt: m.deliveredAt instanceof Date ? m.deliveredAt.toISOString() : (m.deliveredAt || null),
          readAt: m.readAt instanceof Date ? m.readAt.toISOString() : (m.readAt || null),
        });
        messagesByStudent.set(m.studentId, list);
      }
    }

    const allThreads = learnersRes.rows.map((r: any) => {
      const telegramVerified = Boolean(r.telegramUserId && r.telegramChatId);
      const msgs = messagesByStudent.get(r.studentId) || [];
      const unreadCount = msgs.filter(
        (m) =>
          m.senderRole === "STUDENT" &&
          !m.readAt &&
          String(m.channel || "").toUpperCase() !== "MENTOR"
      ).length;
      const lastMessageAt = msgs.length > 0 ? String(msgs[msgs.length - 1].sentAt || "") : "";

      return {
        id: `tg_thread_${r.studentId}`,
        studentId: r.studentId,
        studentName: r.studentName || "Student",
        phone: r.phone || "",
        rollNumber: r.rollNumber || "",
        collegeName: r.collegeName || "",
        batchId: r.batchId,
        batchName: r.batchName,
        batchCode: r.batchCode,
        mentorName: r.mentorName,
        telegramVerified,
        telegramUserId: r.telegramUserId || null,
        telegramChatId: r.telegramChatId || null,
        telegramHandle: formatHandle(r.telegramUsername),
        isTestLearner: Boolean(r.metadata?.isTestLearner),
        verification: normalizeVerification(r.phone || "", telegramVerified, r.metadata),
        unreadCount,
        lastMessageAt: lastMessageAt || "",
        messages: msgs,
      };
    });

    const stats = {
      total: allThreads.length,
      linked: allThreads.filter((t: any) => t.telegramVerified).length,
      unlinked: allThreads.filter((t: any) => !t.telegramVerified).length,
      failed: allThreads.filter((t: any) => t.messages.some((m: any) => m.status === "failed")).length,
    };

    const filtered = allThreads
      .filter((t: any) => {
        if (batchIdFilter && batchIdFilter !== "all" && t.batchId !== batchIdFilter) return false;
        if (linkStatus === "linked" && !t.telegramVerified) return false;
        if (linkStatus === "unlinked" && t.telegramVerified) return false;
        if (tab === "unread" && t.unreadCount === 0) return false;
        if (tab === "failed" && !t.messages.some((m: any) => m.status === "failed")) return false;
        if (!q) return true;

        const phoneDigits = normalizeDigits(t.phone);
        const tgPhoneDigits = normalizeDigits(t.verification.telegramPhone);
        const hay = [
          t.studentName,
          t.phone,
          t.verification.telegramPhone || "",
          t.rollNumber,
          t.batchName,
          t.batchCode,
          t.collegeName,
          t.telegramHandle || "",
          t.mentorName,
          ...t.messages.map((m: any) => m.text),
        ]
          .join(" ")
          .toLowerCase();

        return (
          hay.includes(q) ||
          (digits.length >= 3 && (phoneDigits.includes(digits) || tgPhoneDigits.includes(digits)))
        );
      })
      .sort((a: any, b: any) => (b.lastMessageAt || "").localeCompare(a.lastMessageAt || ""));

    res.json({
      schemaVersion: "1.2.0",
      botUsername: BOT_USERNAME,
      lastSyncedAt: new Date().toISOString(),
      stats,
      threads: filtered,
    });
  })
);

// POST /api/v2/admin/telegram/students/:studentId/verify — Manual Admin Bypass (phone mismatch)
v2AdminTelegramRouter.post(
  "/students/:studentId/verify",
  blockDuringImpersonation("Manual Telegram verification"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const studentId = String(req.params.studentId || "").trim();
    const telegramUserId = String(req.body?.telegramUserId || "").trim();
    const telegramPhone = req.body?.telegramPhone ? String(req.body.telegramPhone).trim() : null;
    const rawHandle = String(req.body?.telegramHandle || "").trim().replace(/^@+/, "");
    const storedHandle = rawHandle || null;
    const reason = String(req.body?.reason || "Different phone on Telegram").trim();
    const notes = req.body?.notes ? String(req.body.notes).trim() : null;

    if (!/^\d{5,20}$/.test(telegramUserId)) {
      throw new ValidationError("Valid numeric Telegram User / Chat ID is required.");
    }

    const userRes = await pool.query<{ id: string; name: string; phone: string | null }>(
      `SELECT id, name, phone FROM public.users WHERE id = $1 LIMIT 1`,
      [studentId]
    );
    const student = userRes.rows[0];
    if (!student) {
      throw new NotFoundError("Student not found.");
    }

    // Mirror modules/telegram-bot uniqueness rule: one Telegram ID -> one user
    const dupRes = await pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM public.users WHERE telegram_user_id::text = $1 AND id <> $2 LIMIT 1`,
      [telegramUserId, studentId]
    );
    if (dupRes.rows[0]) {
      throw new ConflictError(
        `This Telegram ID is already linked to ${dupRes.rows[0].name}.`
      );
    }

    const registeredPhone = student.phone || "";
    const phoneMismatchBypassed = Boolean(
      telegramPhone &&
        normalizeDigits(telegramPhone) &&
        normalizeDigits(telegramPhone) !== normalizeDigits(registeredPhone)
    );
    const verifiedAt = new Date().toISOString();
    const verifiedBy = req.user?.name || "Admin Support";

    const verification = {
      method: "manual_admin_override" as const,
      registeredPhone,
      telegramPhone,
      verifiedAt,
      verifiedBy,
      reason,
      notes,
      phoneMismatchBypassed,
    };

    await pool.query(
      `UPDATE public.users
       SET telegram_user_id = $2,
           telegram_chat_id = $2,
           telegram_username = $3,
           metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{telegramVerification}', $4::jsonb, true),
           updated_at = NOW()
       WHERE id = $1`,
      [studentId, telegramUserId, storedHandle, JSON.stringify(verification)]
    );

    // Log bot event in batch_messages if learner belongs to a batch
    const batchRes = await pool.query<{ batch_id: string }>(
      `SELECT batch_id FROM public.internship_batch_members WHERE user_id = $1 ORDER BY assigned_at DESC LIMIT 1`,
      [studentId]
    );
    let logMessage: any = null;
    if (batchRes.rows[0]?.batch_id) {
      const msgId = `tgm_${crypto.randomBytes(8).toString("hex")}`;
      const logText = `Manually verified by ${verifiedBy} (${reason}). Linked Telegram ID: ${telegramUserId}${
        storedHandle ? ` (@${storedHandle})` : ""
      }${phoneMismatchBypassed && telegramPhone ? ` · Telegram Phone: ${telegramPhone}` : ""}.`;
      const ins = await pool.query(
        `INSERT INTO public.batch_messages
           (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at)
         VALUES ($1, $2, $3, $4, 'BOT', 'TELEGRAM', $5, NOW())
         RETURNING
           id,
           batch_id AS "batchId",
           student_id AS "studentId",
           sender_user_id AS "senderUserId",
           UPPER(sender_role) AS "senderRole",
           UPPER(channel) AS channel,
           text,
           created_at AS "sentAt",
           delivered_at AS "deliveredAt",
           read_at AS "readAt",
           telegram_message_id::int AS "telegramMessageId",
           delivery_error AS "deliveryError",
           'delivered' AS status`,
        [msgId, batchRes.rows[0].batch_id, studentId, req.user!.id, logText]
      );
      logMessage = { ...ins.rows[0], senderName: "Unisole Bot" };
    }

    res.json({
      ok: true,
      studentId,
      telegramVerified: true,
      telegramUserId,
      telegramChatId: telegramUserId,
      telegramHandle: formatHandle(storedHandle),
      verification,
      message: logMessage,
    });
  })
);

// POST /api/v2/admin/telegram/students/:studentId/messages — Send direct reply
v2AdminTelegramRouter.post(
  "/students/:studentId/messages",
  blockDuringImpersonation("Direct Telegram reply"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const studentId = String(req.params.studentId || "").trim();
    const text = String(req.body?.text || "").trim();
    const requestedBatchId = req.body?.batchId ? String(req.body.batchId).trim() : null;

    if (!text) {
      throw new ValidationError("Message text is required.");
    }

    const userRes = await pool.query<{ id: string; telegram_chat_id: string | null }>(
      `SELECT id, telegram_chat_id::text FROM public.users WHERE id = $1 LIMIT 1`,
      [studentId]
    );
    const student = userRes.rows[0];
    if (!student) {
      throw new NotFoundError("Student not found.");
    }
    if (!student.telegram_chat_id) {
      throw new ValidationError("Student has not verified/linked Telegram yet.");
    }

    let batchId = requestedBatchId;
    if (!batchId) {
      const bRes = await pool.query<{ batch_id: string }>(
        `SELECT batch_id FROM public.internship_batch_members WHERE user_id = $1 ORDER BY assigned_at DESC LIMIT 1`,
        [studentId]
      );
      batchId = bRes.rows[0]?.batch_id || null;
    }
    if (!batchId) {
      throw new ValidationError("Student is not assigned to any batch.");
    }

    const tgRes = await sendTelegramText(student.telegram_chat_id, text);
    const msgId = `tgm_${crypto.randomBytes(8).toString("hex")}`;
    const ins = await pool.query(
      `INSERT INTO public.batch_messages
         (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at, telegram_message_id, delivery_error)
       VALUES ($1, $2, $3, $4, 'ADMIN', 'TELEGRAM', $5, CASE WHEN $7::text IS NULL THEN NOW() ELSE NULL END, $6, $7)
       RETURNING
         id,
         batch_id AS "batchId",
         student_id AS "studentId",
         sender_user_id AS "senderUserId",
         UPPER(sender_role) AS "senderRole",
         UPPER(channel) AS channel,
         text,
         created_at AS "sentAt",
         delivered_at AS "deliveredAt",
         read_at AS "readAt",
         telegram_message_id::int AS "telegramMessageId",
         delivery_error AS "deliveryError",
         CASE WHEN delivery_error IS NOT NULL THEN 'failed' ELSE 'delivered' END AS status`,
      [msgId, batchId, studentId, req.user!.id, text, tgRes.messageId, tgRes.error]
    );

    res.status(201).json({
      message: {
        ...ins.rows[0],
        senderName: req.user?.name || "Admin Support",
      },
    });
  })
);

// POST /api/v2/admin/telegram/students/:studentId/read — Persist read receipts for incoming learner messages
v2AdminTelegramRouter.post(
  "/students/:studentId/read",
  blockDuringImpersonation("Mark Telegram thread read"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const studentId = String(req.params.studentId || "").trim();
    const upd = await pool.query(
      `UPDATE public.batch_messages
       SET read_at = NOW(),
           delivered_at = COALESCE(delivered_at, NOW())
       WHERE student_id = $1
         AND UPPER(sender_role) = 'STUDENT'
         AND UPPER(channel) IN ('TELEGRAM', 'ADMIN')
         AND read_at IS NULL`,
      [studentId]
    );
    res.json({ ok: true, updatedCount: upd.rowCount || 0 });
  })
);

// POST /api/v2/admin/telegram/messages/:messageId/retry — Actually retry sending a failed Telegram message
v2AdminTelegramRouter.post(
  "/messages/:messageId/retry",
  blockDuringImpersonation("Retry Telegram message"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const messageId = String(req.params.messageId || "").trim();
    const existingRes = await pool.query<{
      id: string;
      text: string;
      telegram_chat_id: string | null;
    }>(
      `SELECT bm.id, bm.text, u.telegram_chat_id::text
       FROM public.batch_messages bm
       JOIN public.users u ON u.id = bm.student_id
       WHERE bm.id = $1
       LIMIT 1`,
      [messageId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new NotFoundError("Message not found.");
    }
    if (!existing.telegram_chat_id) {
      throw new ValidationError("Student has not verified/linked Telegram yet.");
    }

    const tgRes = await sendTelegramText(existing.telegram_chat_id, existing.text);
    const upd = await pool.query(
      `UPDATE public.batch_messages
       SET delivery_error = $2,
           telegram_message_id = COALESCE($3, telegram_message_id),
           delivered_at = CASE WHEN $2::text IS NULL THEN NOW() ELSE delivered_at END
       WHERE id = $1
       RETURNING
         id,
         batch_id AS "batchId",
         student_id AS "studentId",
         sender_user_id AS "senderUserId",
         UPPER(sender_role) AS "senderRole",
         UPPER(channel) AS channel,
         text,
         created_at AS "sentAt",
         delivered_at AS "deliveredAt",
         read_at AS "readAt",
         telegram_message_id::int AS "telegramMessageId",
         delivery_error AS "deliveryError",
         CASE WHEN delivery_error IS NOT NULL THEN 'failed' ELSE 'delivered' END AS status`,
      [messageId, tgRes.error, tgRes.messageId]
    );
    res.json({ ok: !tgRes.error, message: upd.rows[0] });
  })
);

// POST /api/v2/admin/telegram/students/:studentId/send-link — Send one-time Telegram deep-link inside Mentor Chat on Mentor's behalf (zero read receipts touched)
v2AdminTelegramRouter.post(
  "/students/:studentId/send-link",
  blockDuringImpersonation("Send Telegram verification link"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const studentId = String(req.params.studentId || "").trim();
    const uRes = await pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM public.users WHERE id = $1 LIMIT 1`,
      [studentId]
    );
    const student = uRes.rows[0];
    if (!student) {
      throw new NotFoundError("Student not found.");
    }

    const bRes = await pool.query<{ batch_id: string; mentor_id: string | null; mentor_name: string | null }>(
      `SELECT ibm.batch_id, ib.mentor_id, m.name AS mentor_name
       FROM public.internship_batch_members ibm
       JOIN public.internship_batches ib ON ib.id = ibm.batch_id
       LEFT JOIN public.users m ON m.id = ib.mentor_id
       WHERE ibm.user_id = $1
       ORDER BY ibm.assigned_at DESC
       LIMIT 1`,
      [studentId]
    );
    const batch = bRes.rows[0];
    if (!batch?.batch_id) {
      throw new ValidationError("Student is not assigned to any batch.");
    }

    const token = `tg_${crypto.randomBytes(8).toString("hex")}`; // 19 chars (< 64 Telegram limit)
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const telegramUrl = `https://t.me/${BOT_USERNAME}?start=${token}`;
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

    const msgId = `tgm_link_${crypto.randomBytes(6).toString("hex")}`;
    const senderUserId = batch.mentor_id || req.user!.id;
    const ins = await pool.query(
      `INSERT INTO public.batch_messages
         (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at)
       VALUES ($1, $2, $3, $4, 'MENTOR', 'MENTOR', $5, NOW())
       RETURNING
         id,
         batch_id AS "batchId",
         student_id AS "studentId",
         sender_user_id AS "senderUserId",
         UPPER(sender_role) AS "senderRole",
         UPPER(channel) AS channel,
         text,
         created_at AS "sentAt",
         delivered_at AS "deliveredAt",
         read_at AS "readAt",
         telegram_message_id::int AS "telegramMessageId",
         delivery_error AS "deliveryError",
         'delivered' AS status`,
      [msgId, batch.batch_id, studentId, senderUserId, text]
    );

    const row = ins.rows[0];
    res.status(201).json({
      ok: true,
      telegramUrl,
      expiresAt,
      message: {
        ...row,
        senderName: `${batch.mentor_name || "Mentor"} (via Admin)`,
        sentAt: row.sentAt instanceof Date ? row.sentAt.toISOString() : String(row.sentAt || ""),
        deliveredAt: row.deliveredAt instanceof Date ? row.deliveredAt.toISOString() : (row.deliveredAt || null),
        readAt: null,
      },
    });
  })
);

// DELETE /api/v2/admin/telegram/messages/:messageId — Admin-only: delete a mentor-sent message
v2AdminTelegramRouter.delete(
  "/messages/:messageId",
  blockDuringImpersonation("Delete mentor message"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const messageId = String(req.params.messageId || "").trim();
    const existingRes = await pool.query<{ id: string; sender_role: string }>(
      `SELECT id, sender_role FROM public.batch_messages WHERE id = $1 LIMIT 1`,
      [messageId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new NotFoundError("Message not found.");
    }
    if (String(existing.sender_role || "").toUpperCase() !== "MENTOR") {
      throw new ValidationError("Only mentor messages can be deleted.");
    }

    await pool.query(`DELETE FROM public.batch_messages WHERE id = $1`, [messageId]);
    res.json({ ok: true, deletedId: messageId });
  })
);
