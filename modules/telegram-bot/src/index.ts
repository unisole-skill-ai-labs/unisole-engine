import crypto from "crypto";
import express, { type Express, type Request, type Response } from "express";
import { Pool } from "pg";
import { webhookCallback, type Bot } from "grammy";
import { loadTelegramBotConfig } from "./config";
import { ensureTelegramBotSchema } from "./store/schema";
import { PgBotAdapter } from "./store/pg-adapter";
import { createBot, type MyContext } from "./bot";
import { startScheduler } from "./services/scheduler";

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

/**
 * Self-contained PlatformModule for unisole-engine.
 * Rollback instantly via `ENABLED_MODULES=school` or `TELEGRAM_BOT_ENABLED=false`.
 */
export function createTelegramBotModule(options: TelegramBotModuleOptions = {}): TelegramBotModule {
  const basePath = options.basePath || "/api/telegram-bot";
  const config = loadTelegramBotConfig();
  const app = express();

  let pool: Pool | null = null;
  let bot: Bot<MyContext> | null = null;
  let stopScheduler: (() => void) | null = null;
  let running = false;
  let lastError: string | null = null;
  let webhookHandler: express.RequestHandler | null = null;

  app.use(express.json({ limit: "2mb" }));

  const jwtSecret = process.env.JWT_SECRET || "unisole-secret-key";

  function extractUserIdFromJwt(req: Request): string | null {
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
      const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
        id?: string;
        sub?: string;
        exp?: number;
      };
      if (payload.exp && Date.now() / 1000 > payload.exp) return null;
      return payload.id || payload.sub || null;
    } catch {
      return null;
    }
  }

  function normalizeTenDigitPhone(raw: string): string {
    const digits = String(raw || "").replace(/\D/g, "");
    return digits.length > 10 ? digits.slice(-10) : digits;
  }

  app.get("/me", async (req: Request, res: Response) => {
    const userId = extractUserIdFromJwt(req);
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: "Telegram bot module is not initialized." });
      return;
    }
    try {
      const r = await pool.query(
        `SELECT id, name, phone, role, telegram_user_id, telegram_chat_id, telegram_username
         FROM public.users
         WHERE id = $1
         LIMIT 1`,
        [userId]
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
      res.status(500).json({ error: err?.message || "Failed to load Telegram link status." });
    }
  });

  app.put("/me/phone", async (req: Request, res: Response) => {
    const userId = extractUserIdFromJwt(req);
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: "Telegram bot module is not initialized." });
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
        [userId, tail]
      );
      if (dup.rows[0]) {
        res.status(409).json({ error: "This phone number is already linked to another account." });
        return;
      }

      const cur = await pool.query(`SELECT phone FROM public.users WHERE id = $1 LIMIT 1`, [userId]);
      if (!cur.rows[0]) {
        res.status(404).json({ error: "User not found" });
        return;
      }
      const prevTail = normalizeTenDigitPhone(cur.rows[0].phone || "");
      const changed = prevTail !== tail;

      if (changed) {
        await pool.query(
          `UPDATE public.users
           SET phone = $2,
               telegram_user_id = NULL,
               telegram_chat_id = NULL,
               telegram_username = NULL,
               updated_at = NOW()
           WHERE id = $1`,
          [userId, tail]
        );
      }

      const updated = await pool.query(
        `SELECT id, name, phone, role, telegram_user_id, telegram_chat_id, telegram_username
         FROM public.users
         WHERE id = $1
         LIMIT 1`,
        [userId]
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

  app.post("/me/unlink", async (req: Request, res: Response) => {
    const userId = extractUserIdFromJwt(req);
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: "Telegram bot module is not initialized." });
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
        [userId]
      );
      res.json({ ok: true, telegramLinked: false, telegramUsername: null });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to unlink Telegram account." });
    }
  });

  app.get("/health", (_req, res) => {
    res.json({
      status: running ? "ok" : "idle",
      enabled: config.enabled,
      running,
      runMode: config.runMode,
      botUsername: config.botUsername,
      hasToken: Boolean(config.botToken),
      lastError,
    });
  });

  app.post("/webhook", (req, res, next) => {
    if (!webhookHandler || config.runMode !== "webhook") {
      res.status(503).json({ error: "Telegram webhook is not active (runMode is polling or bot disabled)." });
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
        console.warn("[TELEGRAM-BOT] TELEGRAM_BOT_TOKEN not set; module mounted idle (no polling/webhook started).");
        return;
      }
      if (!config.databaseUrl) {
        throw new Error("DATABASE_URL (or TELEGRAM_DATABASE_URL) is required for @unisole/telegram-bot.");
      }

      pool = new Pool({
        connectionString: config.databaseUrl,
        max: 3, // Conservative pool size for Supabase Session pooler (15 total)
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 15_000,
        ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
      });

      await ensureTelegramBotSchema(pool);
      const adapter = new PgBotAdapter(pool, config.defaultPathwayId);
      bot = createBot(adapter, config);

      // Default menu only shows universal commands; Admins get /ops & /newbatch scoped to their chat after login!
      await bot.api.setMyCommands([
        { command: "start", description: "Open main menu / link phone" },
        { command: "progress", description: "View logbook hours progress" },
        { command: "help", description: "How to use the bot" },
        { command: "logout", description: "Unlink your Telegram account" },
      ]).catch(() => {});

      stopScheduler = startScheduler(bot, adapter, config);

      if (config.runMode === "webhook") {
        webhookHandler = webhookCallback(bot, "express");
        running = true;
        console.log(`[TELEGRAM-BOT] Webhook mode active at ${basePath}/webhook (@${config.botUsername}).`);
        return;
      }

      // Polling mode (non-blocking so engine bootstrap continues immediately)
      running = true;
      bot
        .start({
          drop_pending_updates: true,
          allowed_updates: ["message", "channel_post", "callback_query", "chat_join_request"],
          onStart: (me) => {
            console.log(`[TELEGRAM-BOT] Polling live as @${me.username} (id: ${me.id}) backed by PostgreSQL.`);
          },
        })
        .catch((err) => {
          running = false;
          lastError = err?.message || String(err);
          console.error("[TELEGRAM-BOT] Polling stopped with error:", lastError);
        });
    },

    async shutdown(): Promise<void> {
      running = false;
      try {
        stopScheduler?.();
        stopScheduler = null;
      } catch {}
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
        storage: "postgres",
        lastError,
      };
    },
  };
}
