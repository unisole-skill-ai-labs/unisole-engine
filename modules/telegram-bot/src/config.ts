export type BotRunMode = "polling" | "webhook";

export interface TelegramBotConfig {
  enabled: boolean;
  botToken: string;
  botUsername: string;
  runMode: BotRunMode;
  webhookSecret: string;
  databaseUrl: string;
  databaseSsl: boolean;
}

export function loadTelegramBotConfig(): TelegramBotConfig {
  const rawRunMode = (process.env.TELEGRAM_BOT_MODE || "polling").trim().toLowerCase();
  const runMode: BotRunMode = rawRunMode === "webhook" ? "webhook" : "polling";

  const databaseUrl = (process.env.TELEGRAM_DATABASE_URL || process.env.DATABASE_URL || "").trim();
  const sslRaw = (process.env.TELEGRAM_DATABASE_SSL || process.env.SCHOOL_DATABASE_SSL || "").trim().toLowerCase();
  const databaseSsl =
    sslRaw === "true" ||
    sslRaw === "1" ||
    databaseUrl.includes("supabase.com") ||
    databaseUrl.includes("sslmode=require");

  const enabledRaw = (process.env.TELEGRAM_BOT_ENABLED ?? "true").trim().toLowerCase();
  const enabled = enabledRaw !== "false" && enabledRaw !== "0";

  return {
    enabled,
    botToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    botUsername: (process.env.TELEGRAM_BOT_USERNAME || "unisole_nep_test_bot")
      .trim()
      .replace(/^@/, ""),
    runMode,
    webhookSecret: (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim(),
    databaseUrl,
    databaseSsl,
  };
}
