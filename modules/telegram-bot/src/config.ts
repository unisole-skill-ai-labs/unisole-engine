export type BotRunMode = "polling" | "webhook";

export interface TelegramBotConfig {
  enabled: boolean;
  botToken: string;
  botUsername: string;
  runMode: BotRunMode;
  webhookSecret: string;
  databaseUrl: string;
  databaseSsl: boolean;
  adminTelegramIds: Set<number>;
  opsDigestIntervalMinutes: number;
  nightlyDigestEnabled: boolean;
  nightlyDigestHourIst: number;
  weeklyReminderEnabled: boolean;
  defaultPathwayId: string;
}

export function loadTelegramBotConfig(): TelegramBotConfig {
  const adminTelegramIds = new Set<number>();
  for (const part of (process.env.TELEGRAM_ADMIN_IDS || process.env.ADMIN_TELEGRAM_IDS || "").split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const id = Number(trimmed);
    if (Number.isSafeInteger(id) && id > 0) adminTelegramIds.add(id);
  }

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
    adminTelegramIds,
    opsDigestIntervalMinutes: Math.max(0, Number(process.env.TELEGRAM_OPS_DIGEST_INTERVAL_MINUTES || process.env.OPS_DIGEST_INTERVAL_MINUTES || 0) || 0),
    nightlyDigestEnabled:
      String(process.env.TELEGRAM_NIGHTLY_DIGEST_ENABLED ?? "true").trim().toLowerCase() !== "false",
    nightlyDigestHourIst: Math.min(
      23,
      Math.max(0, Number(process.env.TELEGRAM_NIGHTLY_DIGEST_HOUR_IST ?? 23) || 23)
    ),
    weeklyReminderEnabled:
      String(process.env.TELEGRAM_WEEKLY_REMINDER_ENABLED || process.env.WEEKLY_REMINDER_ENABLED || "false")
        .trim()
        .toLowerCase() === "true",
    defaultPathwayId: (process.env.TELEGRAM_DEFAULT_PATHWAY_ID || "pwy_int_bca_agentic").trim(),
  };
}
