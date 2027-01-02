import crypto from "crypto";
import express, { type Express, type Request, type Response } from "express";
import { Pool } from "pg";
import { Bot, InlineKeyboard, Keyboard, webhookCallback } from "grammy";
import { loadTelegramBotConfig } from "./config";

export interface TelegramBotModuleOptions {
  hosted?: boolean;
  basePath?: string;
}

export interface TelegramBotModule {
  name: "telegram-bot";
  basePath: string;
  app: Express;
  init(): Promise<void>;
  shutdown(): Promise<void>;
  health(): Record<string, unknown>;
}

export type AlertType = "live_class" | "cancel" | "delay" | "custom";

interface JwtPayload {
  id?: string;
  sub?: string;
  role?: string;
  roles?: string[];
  metadata?: { roles?: string[] };
  exp?: number;
}

function escHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function normalizeTenDigitPhone(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function sharePhoneKeyboard(): Keyboard {
  return new Keyboard()
    .requestContact("📱 Share Phone Number")
    .resized()
    .persistent();
}

function normalizeUrl(raw?: string | null): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

export function formatAlertHtml(params: {
  alertType: AlertType;
  topic?: string;
  timeIst?: string;
  note?: string;
  batchName?: string;
}): string {
  const topic = (params.topic || "").trim();
  const timeIst = (params.timeIst || "").trim();
  const note = (params.note || "").trim();

  const lines: string[] = [];

  if (params.alertType === "live_class") {
    lines.push(`<b>Live Class: ${escHtml(topic || params.batchName || "Session Starting")}</b>`);
  } else if (params.alertType === "cancel") {
    lines.push(`<b>Class Cancelled: ${escHtml(topic || params.batchName || "No Class Today")}</b>`);
  } else if (params.alertType === "delay") {
    lines.push(`<b>Class Delayed: ${escHtml(topic || params.batchName || "Schedule Update")}</b>`);
  } else if (topic) {
    lines.push(`<b>${escHtml(topic)}</b>`);
  } else if (params.batchName) {
    lines.push(`<b>${escHtml(params.batchName)}</b>`);
  }

  if (timeIst) {
    const suffix = /\bIST\b/i.test(timeIst) ? "" : " IST";
    lines.push(`Time: ${escHtml(timeIst)}${suffix}`);
  }

  if (note) {
    lines.push(escHtml(note));
  }

  return lines.join("\n").trim() || `<b>Update from ${escHtml(params.batchName || "Unisole")}</b>`;
}

/**
 * Rate-limited personal DM sender: strictly 20 users per second
 * (safe headroom below Telegram's 30 msg/sec global broadcast limit).
 */
async function sendDmsAt20PerSecond(params: {
  bot: Bot;
  chatIds: number[];
  html: string;
  buttonUrl?: string | null;
  buttonLabel?: string | null;
  logMeta?: {
    pool: Pool;
    batchId: string;
    senderUserId: string;
    plainText: string;
    studentIdByChatId: Map<number, string>;
  };
}): Promise<{ sentCount: number; failedCount: number; firstError: string | null }> {
  const CHUNK_SIZE = 20;
  const WINDOW_MS = 1000;

  let sentCount = 0;
  let failedCount = 0;
  let firstError: string | null = null;

  const validUrl = normalizeUrl(params.buttonUrl);
  const label = (params.buttonLabel || "Join Class").trim() || "Join Class";
  const replyMarkup = validUrl ? new InlineKeyboard().url(`${label} ↗`, validUrl) : undefined;

  for (let i = 0; i < params.chatIds.length; i += CHUNK_SIZE) {
    const start = Date.now();
    const chunk = params.chatIds.slice(i, i + CHUNK_SIZE);

    const results = await Promise.allSettled(
      chunk.map((chatId) =>
        params.bot.api.sendMessage(chatId, params.html, {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        })
      )
    );

    for (let idx = 0; idx < results.length; idx++) {
      const r = results[idx];
      const chatId = chunk[idx];
      const studentId = params.logMeta?.studentIdByChatId.get(chatId);
      if (r.status === "fulfilled") {
        sentCount += 1;
        if (params.logMeta && studentId) {
          const msgId = `tgm_${crypto.randomBytes(8).toString("hex")}`;
          const tgMsgId = (r.value as any)?.message_id || null;
          params.logMeta.pool
            .query(
              `INSERT INTO public.batch_messages
                 (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at, telegram_message_id)
               VALUES ($1, $2, $3, $4, 'BOT', 'TELEGRAM', $5, NOW(), $6)`,
              [msgId, params.logMeta.batchId, studentId, params.logMeta.senderUserId, params.logMeta.plainText, tgMsgId]
            )
            .catch(() => {});
        }
      } else {
        failedCount += 1;
        const errMsg = (r.reason as any)?.description || (r.reason as any)?.message || String(r.reason);
        if (!firstError) {
          firstError = errMsg;
        }
        if (params.logMeta && studentId) {
          const msgId = `tgm_${crypto.randomBytes(8).toString("hex")}`;
          params.logMeta.pool
            .query(
              `INSERT INTO public.batch_messages
                 (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivery_error)
               VALUES ($1, $2, $3, $4, 'BOT', 'TELEGRAM', $5, $6)`,
              [msgId, params.logMeta.batchId, studentId, params.logMeta.senderUserId, params.logMeta.plainText, errMsg]
            )
            .catch(() => {});
        }
      }
    }

    // Pace to 20 users/second when more chunks remain
    if (i + CHUNK_SIZE < params.chatIds.length) {
      const elapsed = Date.now() - start;
      if (elapsed < WINDOW_MS) {
        await new Promise((resolve) => setTimeout(resolve, WINDOW_MS - elapsed));
      }
    }
  }

  return { sentCount, failedCount, firstError };
}

/**
 * Simple Telegram Alert System — PlatformModule for unisole-engine.
 * Zero groups, zero duplicate LMS features, zero migrations (reuses staging schema).
 * Rollback instantly via `ENABLED_MODULES=school` or `TELEGRAM_BOT_ENABLED=false`.
 */
export function createTelegramBotModule(options: TelegramBotModuleOptions = {}): TelegramBotModule {
  const basePath = options.basePath || "/api/telegram-bot";
  const config = loadTelegramBotConfig();
  const app = express();

  let pool: Pool | null = null;
  let bot: Bot | null = null;
  let running = false;
  let lastError: string | null = null;
  let webhookHandler: express.RequestHandler | null = null;

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: "1mb" }));

  const jwtSecret = process.env.JWT_SECRET || "unisole-secret-key";

  function extractAuth(req: Request): { userId: string; roles: string[] } | null {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
    const token = authHeader.slice(7).trim();
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    try {
      const [headerB64, payloadB64, sigB64] = parts;
      const expected = crypto
        .createHmac("sha256", jwtSecret)
        .update(`${headerB64}.${payloadB64}`)
        .digest("base64url");
      const a = Buffer.from(sigB64);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as JwtPayload;
      if (payload.exp && Date.now() / 1000 > payload.exp) return null;
      const userId = payload.id || payload.sub;
      if (!userId) return null;
      const roles = Array.from(
        new Set(
          [
            payload.role,
            ...(Array.isArray(payload.roles) ? payload.roles : []),
            ...(Array.isArray(payload.metadata?.roles) ? payload.metadata.roles : []),
          ]
            .filter(Boolean)
            .map((r) => String(r).toUpperCase())
        )
      );
      return { userId, roles };
    } catch {
      return null;
    }
  }

  function isAdminRole(roles: string[]): boolean {
    return roles.includes("SUPER_ADMIN") || roles.includes("ADMIN");
  }

  // ── Health & Webhook ───────────────────────────────────────────────────────
  app.get("/health", (_req, res) => {
    res.json({
      status: running ? "ok" : "idle",
      enabled: config.enabled,
      running,
      runMode: config.runMode,
      botUsername: config.botUsername,
      hasToken: Boolean(config.botToken),
      rateLimitPerSecond: 20,
      lastError,
    });
  });

  app.post("/webhook", (req, res, next) => {
    if (!webhookHandler || config.runMode !== "webhook") {
      res.status(503).json({ error: "Telegram webhook is not active." });
      return;
    }
    if (config.webhookSecret) {
      const incoming = req.header("x-telegram-bot-api-secret-token");
      if (incoming !== config.webhookSecret) {
        res.status(401).json({ error: "Invalid webhook secret token." });
        return;
      }
    }
    webhookHandler(req, res, next);
  });

  // ── User Link Status / Phone / Unlink (Student, Mentor, Admin) ─────────────
  app.get("/me", async (req: Request, res: Response) => {
    const auth = extractAuth(req);
    if (!auth) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: "Telegram alert module is not initialized." });
      return;
    }
    try {
      const r = await pool.query(
        `SELECT id, name, phone, role, telegram_user_id, telegram_chat_id, telegram_username
         FROM public.users
         WHERE id = $1
         LIMIT 1`,
        [auth.userId]
      );
      const row = r.rows[0];
      if (!row) {
        res.status(404).json({ error: "User not found" });
        return;
      }
      res.json({
        id: row.id,
        name: row.name,
        phone: row.phone || "",
        role: row.role,
        telegramLinked: Boolean(row.telegram_user_id && row.telegram_chat_id),
        telegramUsername: row.telegram_username || null,
        botUsername: config.botUsername,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to load Telegram status." });
    }
  });

  app.put("/me/phone", async (req: Request, res: Response) => {
    const auth = extractAuth(req);
    if (!auth) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: "Telegram alert module is not initialized." });
      return;
    }
    const tail = normalizeTenDigitPhone(req.body?.phone || "");
    if (!/^\d{10}$/.test(tail)) {
      res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
      return;
    }
    try {
      const dup = await pool.query(
        `SELECT id FROM public.users
         WHERE id <> $1
           AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2
         LIMIT 1`,
        [auth.userId, tail]
      );
      if (dup.rows[0]) {
        res.status(409).json({ error: "This phone number is already linked to another account." });
        return;
      }
      const cur = await pool.query(`SELECT phone FROM public.users WHERE id = $1 LIMIT 1`, [auth.userId]);
      if (!cur.rows[0]) {
        res.status(404).json({ error: "User not found" });
        return;
      }
      const changed = normalizeTenDigitPhone(cur.rows[0].phone || "") !== tail;
      if (changed) {
        await pool.query(
          `UPDATE public.users
           SET phone = $2,
               telegram_user_id = NULL,
               telegram_chat_id = NULL,
               telegram_username = NULL,
               updated_at = NOW()
           WHERE id = $1`,
          [auth.userId, tail]
        );
      }
      const updated = await pool.query(
        `SELECT id, name, phone, role, telegram_user_id, telegram_chat_id, telegram_username
         FROM public.users
         WHERE id = $1
         LIMIT 1`,
        [auth.userId]
      );
      const row = updated.rows[0];
      res.json({
        id: row.id,
        name: row.name,
        phone: row.phone || "",
        role: row.role,
        telegramLinked: Boolean(row.telegram_user_id && row.telegram_chat_id),
        telegramUsername: row.telegram_username || null,
        botUsername: config.botUsername,
        unlinkedDueToChange: changed,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to update phone number." });
    }
  });

  // ── Generate One-Time Deep Link (?start=tg_<hex>, free, no phone match needed) ─
  app.post("/me/deep-link", async (req: Request, res: Response) => {
    const auth = extractAuth(req);
    if (!auth) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: "Telegram alert module is not initialized." });
      return;
    }
    const botUsername = String(config.botUsername || "").trim().replace(/^@/, "");
    if (!botUsername) {
      res.status(503).json({ error: "Telegram bot username is not configured." });
      return;
    }
    try {
      const token = `tg_${crypto.randomBytes(8).toString("hex")}`; // 19 chars (< 64 Telegram limit)
      const hash = crypto.createHash("sha256").update(token).digest("hex");
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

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
        [auth.userId, JSON.stringify({ hash, expiresAt })]
      );

      res.json({
        ok: true,
        botUsername,
        token,
        expiresAt,
        telegramUrl: `https://t.me/${botUsername}?start=${token}`,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to generate Telegram link." });
    }
  });

  app.post("/me/unlink", async (req: Request, res: Response) => {
    const auth = extractAuth(req);
    if (!auth) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: "Telegram alert module is not initialized." });
      return;
    }
    try {
      await pool.query(
        `UPDATE public.users
         SET telegram_user_id = NULL,
             telegram_chat_id = NULL,
             telegram_username = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [auth.userId]
      );
      res.json({ ok: true, telegramLinked: false, telegramUsername: null });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to unlink Telegram." });
    }
  });

  // ── Telegram Login Widget Link (official HMAC-SHA256 + write access) ──────
  app.post("/me/widget-link", async (req: Request, res: Response) => {
    const auth = extractAuth(req);
    if (!auth) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!pool || !config.botToken) {
      res.status(503).json({ error: "Telegram bot is not initialized." });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const hash = typeof body.hash === "string" ? body.hash.trim() : "";
    const tgId = Number(body.id);
    const authDate = Number(body.auth_date);

    if (!hash || !Number.isSafeInteger(tgId) || tgId <= 0 || !Number.isFinite(authDate)) {
      res.status(400).json({ error: "Invalid Telegram login payload." });
      return;
    }
    // Reject payloads older than 24 hours
    if (Date.now() / 1000 - authDate > 86_400) {
      res.status(400).json({ error: "Telegram login expired. Please try again." });
      return;
    }

    // Verify official Telegram Login Widget HMAC-SHA256 signature
    const dataCheckString = Object.keys(body)
      .filter((k) => k !== "hash" && body[k] !== undefined && body[k] !== null && body[k] !== "")
      .sort()
      .map((k) => `${k}=${String(body[k])}`)
      .join("\n");

    const secretKey = crypto.createHash("sha256").update(config.botToken).digest();
    const expectedHash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

    const a = Buffer.from(hash, "hex");
    const b = Buffer.from(expectedHash, "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(403).json({ error: "Telegram signature verification failed." });
      return;
    }

    const tgUsername = typeof body.username === "string" ? body.username.trim() || null : null;

    try {
      // Prevent duplicate linking across accounts
      await pool.query(
        `UPDATE public.users
         SET telegram_user_id = NULL, telegram_chat_id = NULL, telegram_username = NULL
         WHERE telegram_user_id = $1 AND id <> $2`,
        [tgId, auth.userId]
      );

      await pool.query(
        `UPDATE public.users
         SET telegram_user_id = $2,
             telegram_chat_id = $2,
             telegram_username = $3,
             updated_at = NOW()
         WHERE id = $1`,
        [auth.userId, tgId, tgUsername]
      );

      // Immediately confirm via DM (works without tapping /start thanks to request-access="write")
      if (bot) {
        const uRes = await pool.query(`SELECT name FROM public.users WHERE id = $1 LIMIT 1`, [auth.userId]);
        const name = uRes.rows[0]?.name || "Student";
        await bot.api
          .sendMessage(
            tgId,
            `✅ <b>Connected via Unisole LMS!</b>\n\nHi ${escHtml(name)}, you'll receive personal DMs here for live class links, delays, cancellations, and important updates.\n\n<i>No groups — only direct alerts.</i>`,
            { parse_mode: "HTML" }
          )
          .catch(() => {});
      }

      res.json({
        ok: true,
        telegramLinked: true,
        telegramUsername: tgUsername,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to link Telegram account." });
    }
  });

  // ── Batch Linked Counts (for Batches Page `42 / 50 linked`) ────────────────
  app.get("/batches/stats", async (req: Request, res: Response) => {
    const auth = extractAuth(req);
    if (!auth) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const admin = isAdminRole(auth.roles);
    const mentor = auth.roles.some((r) =>
      ["MENTOR", "SUPERVISOR", "FACULTY_SUPERVISOR", "COLLEGE_COORDINATOR"].includes(r)
    );
    if (!admin && !mentor) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: "Telegram alert module is not initialized." });
      return;
    }
    try {
      const q = admin
        ? await pool.query(`
            SELECT bm.batch_id AS "batchId",
                   COUNT(*)::int AS total,
                   COUNT(*) FILTER (WHERE u.telegram_chat_id IS NOT NULL)::int AS linked
            FROM public.internship_batch_members bm
            JOIN public.users u ON u.id = bm.user_id
            GROUP BY bm.batch_id
          `)
        : await pool.query(
            `
            SELECT bm.batch_id AS "batchId",
                   COUNT(*)::int AS total,
                   COUNT(*) FILTER (WHERE u.telegram_chat_id IS NOT NULL)::int AS linked
            FROM public.internship_batch_members bm
            JOIN public.internship_batches b ON b.id = bm.batch_id
            JOIN public.users u ON u.id = bm.user_id
            WHERE b.mentor_id = $1 OR b.supervisor_id = $1
            GROUP BY bm.batch_id
          `,
            [auth.userId]
          );

      const stats: Record<string, { total: number; linked: number }> = {};
      for (const r of q.rows) {
        stats[r.batchId] = { total: Number(r.total) || 0, linked: Number(r.linked) || 0 };
      }
      res.json({ stats, botUsername: config.botUsername });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to load batch stats." });
    }
  });

  // ── Notify Single Batch (20 users/sec Personal DMs) ────────────────────────
  app.post("/batches/:batchId/notify", async (req: Request, res: Response) => {
    const auth = extractAuth(req);
    if (!auth) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const admin = isAdminRole(auth.roles);
    const mentor = auth.roles.some((r) =>
      ["MENTOR", "SUPERVISOR", "FACULTY_SUPERVISOR", "COLLEGE_COORDINATOR"].includes(r)
    );
    if (!admin && !mentor) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    if (!pool || !bot) {
      res.status(503).json({ error: "Telegram bot is not running." });
      return;
    }

    const batchId = String(req.params.batchId || "").trim();
    const rawType = String(req.body?.alertType || "live_class").trim().toLowerCase();
    const alertType: AlertType =
      rawType === "cancel" || rawType === "delay" || rawType === "custom" ? rawType : "live_class";
    const topic = String(req.body?.topic || "").trim();
    const timeIst = String(req.body?.timeIst || "").trim();
    const note = String(req.body?.note || "").trim();
    const buttonUrl = req.body?.buttonUrl ? String(req.body.buttonUrl).trim() : null;
    const buttonLabel = req.body?.buttonLabel ? String(req.body.buttonLabel).trim() : "Join Class";

    try {
      const bRes = await pool.query(
        `SELECT id, name, mentor_id, supervisor_id, meeting_link, class_time_ist
         FROM public.internship_batches
         WHERE id = $1
         LIMIT 1`,
        [batchId]
      );
      const batch = bRes.rows[0];
      if (!batch) {
        res.status(404).json({ error: "Batch not found." });
        return;
      }
      if (!admin && batch.mentor_id !== auth.userId && batch.supervisor_id !== auth.userId) {
        res.status(403).json({ error: "You can only notify your own assigned batch(es)." });
        return;
      }

      const rosterRes = await pool.query(
        `SELECT u.id, u.telegram_chat_id
         FROM public.internship_batch_members bm
         JOIN public.users u ON u.id = bm.user_id
         WHERE bm.batch_id = $1`,
        [batchId]
      );

      const totalActive = rosterRes.rows.length;
      const chatIds = Array.from(
        new Set(
          rosterRes.rows
            .map((r) => Number(r.telegram_chat_id))
            .filter((id) => Number.isFinite(id) && id > 0)
        )
      );
      const skippedUnlinked = rosterRes.rows.filter((r) => !r.telegram_chat_id).length;

      const html = formatAlertHtml({
        alertType,
        topic: topic || (alertType === "live_class" ? batch.name : ""),
        timeIst: timeIst || (alertType !== "custom" ? batch.class_time_ist || "" : ""),
        note,
        batchName: batch.name,
      });

      const resolvedUrl =
        buttonUrl !== null && buttonUrl !== ""
          ? buttonUrl
          : alertType === "live_class"
          ? batch.meeting_link || null
          : null;

      const studentIdByChatId = new Map<number, string>();
      for (const r of rosterRes.rows) {
        const cid = Number(r.telegram_chat_id);
        if (Number.isFinite(cid) && cid > 0 && r.id) {
          studentIdByChatId.set(cid, String(r.id));
        }
      }
      const plainText = html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

      const result = await sendDmsAt20PerSecond({
        bot,
        chatIds,
        html,
        buttonUrl: resolvedUrl,
        buttonLabel,
        logMeta: {
          pool,
          batchId,
          senderUserId: auth.userId,
          plainText,
          studentIdByChatId,
        },
      });

      res.json({
        ok: true,
        batchId,
        batchName: batch.name,
        totalActive,
        linkedCount: chatIds.length,
        sentCount: result.sentCount,
        failedCount: result.failedCount,
        skippedUnlinked,
        rateLimitPerSecond: 20,
        ...(result.firstError ? { lastError: result.firstError } : {}),
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to send Telegram alerts." });
    }
  });

  // ── Lifecycle ──────────────────────────────────────────────────────────────
  return {
    name: "telegram-bot",
    basePath,
    app,

    async init(): Promise<void> {
      if (!config.enabled) {
        console.log("[TELEGRAM-BOT] Disabled via TELEGRAM_BOT_ENABLED=false.");
        return;
      }
      if (!config.botToken) {
        console.warn("[TELEGRAM-BOT] TELEGRAM_BOT_TOKEN not set; module mounted idle.");
        return;
      }
      if (!config.databaseUrl) {
        throw new Error("DATABASE_URL (or TELEGRAM_DATABASE_URL) is required for @unisole/telegram-bot.");
      }

      // Zero migrations — strictly reuses existing staging schema!
      pool = new Pool({
        connectionString: config.databaseUrl,
        max: 3,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 15_000,
        ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
      });

      bot = new Bot(config.botToken);

      // Minimal personal-DM bot: /start (one-time deep link OR phone fallback) & /unlink.
      bot.command("start", async (ctx) => {
        if (ctx.chat.type !== "private" || !pool || !ctx.from) return;

        // 1) One-Time Deep Link (?start=tg_<16hex>) — works for email-only & different-phone learners!
        const startPayload = String(ctx.match || "").trim();
        if (/^tg_[a-f0-9]{16}$/i.test(startPayload)) {
          const hash = crypto
            .createHash("sha256")
            .update(startPayload.toLowerCase())
            .digest("hex");
          const matchRes = await pool.query<{
            id: string;
            name: string;
            phone: string | null;
            expires_at: string | null;
          }>(
            `SELECT id, name, phone, metadata->'telegramLinkToken'->>'expiresAt' AS expires_at
             FROM public.users
             WHERE metadata->'telegramLinkToken'->>'hash' = $1
             LIMIT 1`,
            [hash]
          );
          const target = matchRes.rows[0];
          const expMs = target?.expires_at ? Date.parse(target.expires_at) : 0;
          if (!target || !expMs || Date.now() > expMs) {
            await ctx.reply(
              `⚠️ This Telegram link has expired or was already used.\n\nPlease go back to the Unisole LMS portal and tap <b>Connect Telegram</b> again.`,
              { parse_mode: "HTML", reply_markup: { remove_keyboard: true } }
            );
            return;
          }

          const tgId = ctx.from.id;
          const tgUsername = ctx.from.username ? ctx.from.username.trim() : null;
          const verification = {
            method: "deep_link",
            registeredPhone: target.phone || "",
            telegramPhone: null,
            verifiedAt: new Date().toISOString(),
            verifiedBy: "System (One-Time Deep Link)",
            reason: null,
            notes: null,
            phoneMismatchBypassed: false,
          };

          // Harmonized uniqueness rule: one Telegram ID -> one LMS account
          await pool.query(
            `UPDATE public.users
             SET telegram_user_id = NULL, telegram_chat_id = NULL, telegram_username = NULL
             WHERE telegram_user_id = $1 AND id <> $2`,
            [tgId, target.id]
          );

          await pool.query(
            `UPDATE public.users
             SET telegram_user_id = $2,
                 telegram_chat_id = $3,
                 telegram_username = $4,
                 metadata = jsonb_set(
                   COALESCE(metadata, '{}'::jsonb) - 'telegramLinkToken',
                   '{telegramVerification}',
                   $5::jsonb,
                   true
                 ),
                 updated_at = NOW()
             WHERE id = $1`,
            [target.id, tgId, ctx.chat.id, tgUsername, JSON.stringify(verification)]
          );

        const persistBotMsg = async (studentId: string, plainText: string, tgMsgId?: number | null) => {
          if (!pool) return;
          try {
            const bRes = await pool.query<{ batch_id: string }>(
              `SELECT batch_id FROM public.internship_batch_members WHERE user_id = $1 ORDER BY assigned_at DESC LIMIT 1`,
              [studentId]
            );
            const batchId = bRes.rows[0]?.batch_id;
            if (!batchId) return;
            const botMsgId = `tgm_${crypto.randomBytes(8).toString("hex")}`;
            await pool.query(
              `INSERT INTO public.batch_messages
                 (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at, telegram_message_id)
               VALUES ($1, $2, $3, $3, 'BOT', 'TELEGRAM', $4, NOW(), $5)`,
              [botMsgId, batchId, studentId, plainText, tgMsgId || null]
            );
          } catch (err: any) {
            console.error("[TELEGRAM-BOT] Failed to persist bot message:", err?.message || err);
          }
        };

        const sentDeepLinkReply = await ctx.reply(
            `✅ <b>Connected!</b>\n\nHi <b>${escHtml(target.name)}</b>,\n📌 Please use <b>Mentor Chat</b> in the <b>Student Portal (LMS)</b> to message your mentor.\n<i>This bot is only for class alerts &amp; announcements.</i>`,
            { parse_mode: "HTML", reply_markup: { remove_keyboard: true } }
          );
          await persistBotMsg(
            target.id,
            `Connected!\nHi ${target.name},\nPlease use Mentor Chat in the Student Portal (LMS) to message your mentor.\nThis bot is only for class alerts & announcements.`,
            sentDeepLinkReply?.message_id
          );
          return;
        }

        // 2) Existing flow preserved: already linked check or Share Phone fallback
        const existing = await pool.query<{ id: string; name: string }>(
          `SELECT id, name FROM public.users WHERE telegram_user_id = $1 LIMIT 1`,
          [ctx.from.id]
        );
        if (existing.rows[0]) {
          const linkedUser = existing.rows[0];
          const sentAlready = await ctx.reply(
            `Hi <b>${escHtml(linkedUser.name)}</b>,\n\n📌 Please use <b>Mentor Chat</b> in the <b>Student Portal (LMS)</b> to message your mentor.\n<i>This bot is only for class alerts &amp; announcements.</i>`,
            { parse_mode: "HTML", reply_markup: { remove_keyboard: true } }
          );
          try {
            const bRes = await pool.query<{ batch_id: string }>(
              `SELECT batch_id FROM public.internship_batch_members WHERE user_id = $1 ORDER BY assigned_at DESC LIMIT 1`,
              [linkedUser.id]
            );
            const batchId = bRes.rows[0]?.batch_id;
            if (batchId) {
              const botMsgId = `tgm_${crypto.randomBytes(8).toString("hex")}`;
              await pool.query(
                `INSERT INTO public.batch_messages
                   (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at, telegram_message_id)
                 VALUES ($1, $2, $3, $3, 'BOT', 'TELEGRAM', $4, NOW(), $5)`,
                [
                  botMsgId,
                  batchId,
                  linkedUser.id,
                  `Hi ${linkedUser.name},\nPlease use Mentor Chat in the Student Portal (LMS) to message your mentor.\nThis bot is only for class alerts & announcements.`,
                  sentAlready?.message_id || null,
                ]
              );
            }
          } catch (err: any) {
            console.error("[TELEGRAM-BOT] Failed to persist /start reply:", err?.message || err);
          }
          return;
        }
        await ctx.reply(
          `👋 <b>Welcome to Unisole Class Alerts</b>\n\nTap the <b>📱 Share Phone Number</b> button below to connect your existing LMS account.\n\n<i>Takes 2 seconds — done once. No groups, only personal DMs.</i>`,
          { parse_mode: "HTML", reply_markup: sharePhoneKeyboard() }
        );
      });

      bot.on("message:contact", async (ctx) => {
        if (ctx.chat.type !== "private" || !pool || !ctx.from) return;
        const contact = ctx.message.contact;
        if (contact.user_id && contact.user_id !== ctx.from.id) {
          await ctx.reply("Please share <b>your own</b> phone number using the button below.", {
            parse_mode: "HTML",
            reply_markup: sharePhoneKeyboard(),
          });
          return;
        }
        const tail = normalizeTenDigitPhone(contact.phone_number);
        if (!/^\d{10}$/.test(tail)) {
          await ctx.reply("Could not read a valid 10-digit phone number. Please try again.", {
            reply_markup: sharePhoneKeyboard(),
          });
          return;
        }

        const matched = await pool.query(
          `SELECT id, name FROM public.users
           WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $1
           LIMIT 1`,
          [tail]
        );
        const user = matched.rows[0];
        if (!user) {
          await ctx.reply(
            `❌ No Unisole LMS account found for <code>${escHtml(tail)}</code>.\n\nPlease make sure this exact number is saved in your LMS profile, then tap <b>Share Phone Number</b> again.`,
            { parse_mode: "HTML", reply_markup: sharePhoneKeyboard() }
          );
          return;
        }

        // Prevent duplicate link across accounts
        await pool.query(
          `UPDATE public.users
           SET telegram_user_id = NULL, telegram_chat_id = NULL, telegram_username = NULL
           WHERE telegram_user_id = $1 AND id <> $2`,
          [ctx.from.id, user.id]
        );

        await pool.query(
          `UPDATE public.users
           SET telegram_user_id = $2,
               telegram_chat_id = $3,
               telegram_username = $4,
               updated_at = NOW()
           WHERE id = $1`,
          [user.id, ctx.from.id, ctx.chat.id, ctx.from.username || null]
        );

        const sentContactConnected = await ctx.reply(
          `✅ <b>Connected!</b>\n\nHi <b>${escHtml(user.name)}</b>,\n📌 Please use <b>Mentor Chat</b> in the <b>Student Portal (LMS)</b> to message your mentor.\n<i>This bot is only for class alerts &amp; announcements.</i>`,
          { parse_mode: "HTML", reply_markup: { remove_keyboard: true } }
        );
        try {
          const bRes = await pool.query<{ batch_id: string }>(
            `SELECT batch_id FROM public.internship_batch_members WHERE user_id = $1 ORDER BY assigned_at DESC LIMIT 1`,
            [user.id]
          );
          const batchId = bRes.rows[0]?.batch_id;
          if (batchId) {
            const botMsgId = `tgm_${crypto.randomBytes(8).toString("hex")}`;
            await pool.query(
              `INSERT INTO public.batch_messages
                 (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at, telegram_message_id)
               VALUES ($1, $2, $3, $3, 'BOT', 'TELEGRAM', $4, NOW(), $5)`,
              [
                botMsgId,
                batchId,
                user.id,
                `Connected!\nHi ${user.name},\nPlease use Mentor Chat in the Student Portal (LMS) to message your mentor.\nThis bot is only for class alerts & announcements.`,
                sentContactConnected?.message_id || null,
              ]
            );
          }
        } catch (err: any) {
          console.error("[TELEGRAM-BOT] Failed to persist contact connect reply:", err?.message || err);
        }
      });

      bot.command(["unlink", "logout"], async (ctx) => {
        if (ctx.chat.type !== "private" || !pool || !ctx.from) return;
        await pool.query(
          `UPDATE public.users
           SET telegram_user_id = NULL, telegram_chat_id = NULL, telegram_username = NULL, updated_at = NOW()
           WHERE telegram_user_id = $1`,
          [ctx.from.id]
        );
        await ctx.reply(
          `🔌 Your Telegram account has been unlinked.\nSend /start anytime to reconnect.`,
          { reply_markup: { remove_keyboard: true } }
        );
      });

      bot.on("message:text", async (ctx) => {
        if (ctx.chat.type !== "private" || !pool) return;
        const incomingText = String(ctx.message?.text || "").trim();
        const existing = await pool.query<{ id: string; name: string }>(
          `SELECT id, name FROM public.users WHERE telegram_user_id = $1 LIMIT 1`,
          [ctx.from?.id]
        );
        if (existing.rows[0]) {
          const user = existing.rows[0];
          // Persist incoming Telegram DM into public.batch_messages for Central Messaging System
          if (incomingText && !incomingText.startsWith("/")) {
            const bRes = await pool
              .query<{ batch_id: string }>(
                `SELECT batch_id FROM public.internship_batch_members WHERE user_id = $1 ORDER BY assigned_at DESC LIMIT 1`,
                [user.id]
              )
              .catch(() => ({ rows: [] as { batch_id: string }[] }));
            if (bRes.rows[0]?.batch_id) {
              const msgId = `tgm_${crypto.randomBytes(8).toString("hex")}`;
              await pool
                .query(
                  `INSERT INTO public.batch_messages
                     (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at, telegram_message_id)
                   VALUES ($1, $2, $3, $3, 'STUDENT', 'TELEGRAM', $4, NOW(), $5)`,
                  [msgId, bRes.rows[0].batch_id, user.id, incomingText, ctx.message.message_id || null]
                )
                .catch(() => {});
            }
          }
          const autoReplyPlain = `Hi ${user.name},\nPlease use Mentor Chat in the Student Portal (LMS) to message your mentor.\nThis bot is only for class alerts & announcements.`;
          const autoReplyHtml =
            `Hi <b>${escHtml(user.name)}</b>,\n\n` +
            `📌 Please use <b>Mentor Chat</b> in the <b>Student Portal (LMS)</b> to message your mentor.\n` +
            `<i>This bot is only for class alerts &amp; announcements.</i>`;
          const sentReply = await ctx.reply(autoReplyHtml, { parse_mode: "HTML" });
          if (incomingText && !incomingText.startsWith("/")) {
            try {
              const bRes2 = await pool.query<{ batch_id: string }>(
                `SELECT batch_id FROM public.internship_batch_members WHERE user_id = $1 ORDER BY assigned_at DESC LIMIT 1`,
                [user.id]
              );
              const batchId2 = bRes2.rows[0]?.batch_id;
              if (batchId2) {
                const botMsgId = `tgm_${crypto.randomBytes(8).toString("hex")}`;
                await pool.query(
                  `INSERT INTO public.batch_messages
                     (id, batch_id, student_id, sender_user_id, sender_role, channel, text, delivered_at, telegram_message_id)
                   VALUES ($1, $2, $3, $3, 'BOT', 'TELEGRAM', $4, NOW(), $5)`,
                  [botMsgId, batchId2, user.id, autoReplyPlain, sentReply?.message_id || null]
                );
              }
            } catch (err: any) {
              console.error("[TELEGRAM-BOT] Failed to persist auto-reply:", err?.message || err);
            }
          }
        } else {
          await ctx.reply(
            `Tap <b>📱 Share Phone Number</b> below to connect your Unisole LMS account:`,
            { parse_mode: "HTML", reply_markup: sharePhoneKeyboard() }
          );
        }
      });

      await bot.api
        .setMyCommands([
          { command: "start", description: "Connect Telegram for class alerts" },
          { command: "unlink", description: "Disconnect Telegram account" },
        ])
        .catch(() => {});

      if (config.runMode === "webhook") {
        webhookHandler = webhookCallback(bot, "express");
        running = true;
        console.log(`[TELEGRAM-BOT] Webhook active at ${basePath}/webhook (@${config.botUsername}).`);
        return;
      }

      running = true;
      bot
        .start({
          drop_pending_updates: true,
          allowed_updates: ["message"],
          onStart: (me) => {
            console.log(`[TELEGRAM-BOT] Simple Alert Bot live as @${me.username} (20 DM/sec, 0 groups).`);
          },
        })
        .catch((err) => {
          running = false;
          lastError = err?.message || String(err);
          console.error("[TELEGRAM-BOT] Polling error:", lastError);
        });
    },

    async shutdown(): Promise<void> {
      running = false;
      try {
        if (bot) await bot.stop();
        bot = null;
      } catch {}
      try {
        if (pool) await pool.end();
        pool = null;
      } catch {}
    },

    health(): Record<string, unknown> {
      return {
        enabled: config.enabled,
        running,
        runMode: config.runMode,
        botUsername: config.botUsername,
        rateLimitPerSecond: 20,
        lastError,
      };
    },
  };
}
