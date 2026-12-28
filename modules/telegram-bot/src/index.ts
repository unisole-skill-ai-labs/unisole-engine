import express, { type Express } from "express";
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
