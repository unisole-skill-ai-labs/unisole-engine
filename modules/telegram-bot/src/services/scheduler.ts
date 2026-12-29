import type { Bot } from "grammy";
import type { TelegramBotConfig } from "../config";
import type { BotDataAdapter } from "../store/adapter";
import {
  buildOpsActionKeyboard,
  formatOpsDigestHtml,
  sendAssignmentDeadlineAlert,
  sendClassReminderToBatch,
  sendDailyLogHoursReminder,
  sendScheduledClassReminderToChannel,
  sendWeeklyLogbookNudge,
} from "./channel-ops";

function getIstParts(date = new Date()) {
  const istMs = date.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  const startOfYear = Date.UTC(year, 0, 1);
  const weekNo = Math.ceil(((istMs - startOfYear) / 86400000 + 1) / 7);
  return {
    dateKey: `${year}-${month}-${day}`,
    dayOfWeek: ist.getUTCDay(),
    hour: ist.getUTCHours(),
    minute: ist.getUTCMinutes(),
    weekKey: `${year}-W${String(weekNo).padStart(2, "0")}`,
  };
}

export function startScheduler(
  bot: Bot<any>,
  adapter: BotDataAdapter,
  config: TelegramBotConfig
): () => void {
  const timers: NodeJS.Timeout[] = [];

  const tickHandle = setInterval(async () => {
    try {
      const now = Date.now();
      const ist = getIstParts(new Date(now));
      const nowMins = ist.hour * 60 + ist.minute;

      const ops = await adapter.getOpsSummary();
      for (const h of ops.batches) {
        const b = h.batch;
        if (!b.telegramChannelId || !b.classTimeIst || !b.classDays?.includes(ist.dayOfWeek)) {
          continue;
        }
        const [hh, mm] = b.classTimeIst.split(":").map(Number);
        if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
        const diff = hh * 60 + mm - nowMins;
        for (const lead of [30, 10]) {
          if (diff <= lead && diff > lead - 2) {
            const key = `${b.id}|${ist.dateKey}|${b.classTimeIst}|${lead}`;
            if (!(await adapter.hasClassReminderBeenSent(key))) {
              await adapter.markClassReminderSent(key);
              await sendClassReminderToBatch({ bot, batch: b, minutesBefore: lead });
            }
          }
        }
      }

      // Automatic per-channel scheduled class reminders (custom days/time/message)
      const chSchedules = await adapter.listChannelSchedules();
      if (chSchedules.length > 0) {
        const chTitleMap = new Map<string, string>();
        for (const h of ops.batches) {
          if (h.batch.telegramChannelId && !chTitleMap.has(h.batch.telegramChannelId)) {
            chTitleMap.set(
              h.batch.telegramChannelId,
              h.batch.telegramChannelTitle || h.batch.name
            );
          }
        }
        for (const sch of chSchedules) {
          if (!sch.enabled || !sch.daysOfWeek.includes(ist.dayOfWeek)) continue;
          const [hh, mm] = sch.timeIst.split(":").map(Number);
          if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
          const diff = hh * 60 + mm - nowMins;
          if (diff <= 0 && diff > -2) {
            const key = `ch_sched:${sch.channelId}:${ist.dateKey}:${sch.timeIst}`;
            if (!(await adapter.hasClassReminderBeenSent(key))) {
              await adapter.markClassReminderSent(key);
              await sendScheduledClassReminderToChannel({
                bot,
                channelId: sch.channelId,
                channelTitle: chTitleMap.get(sch.channelId) || sch.channelId,
                timeIst: sch.timeIst,
                customMessage: sch.customMessage,
                minutesBefore: null,
              });
            }
          }
        }
      }

      const asgCfg = (await adapter.getBotSetting<{
        enabled: boolean;
        firstHoursBefore: number;
        secondHoursBefore: number;
      }>("assignment_reminder_config")) || {
        enabled: true,
        firstHoursBefore: 24,
        secondHoursBefore: 3,
      };
      if (asgCfg.enabled) {
        const firstH = Math.max(1, Number(asgCfg.firstHoursBefore) || 24);
        const secondH = Math.max(1, Number(asgCfg.secondHoursBefore) || 3);
        const assignments = await adapter.listAllAssignments();
        for (const a of assignments) {
          const hrsLeft = (new Date(a.dueAt).getTime() - now) / (3600 * 1000);
          if (hrsLeft <= firstH && hrsLeft > secondH && !a.reminded24h) {
            await adapter.markAssignmentReminded(a.id, "24h");
            await sendAssignmentDeadlineAlert({
              bot,
              adapter,
              assignment: a,
              label: `${firstH} hours`,
              botUsername: config.botUsername,
            });
          } else if (hrsLeft <= secondH && hrsLeft > 0 && !a.reminded3h) {
            await adapter.markAssignmentReminded(a.id, "3h");
            await sendAssignmentDeadlineAlert({
              bot,
              adapter,
              assignment: a,
              label: `${secondH} hours`,
              botUsername: config.botUsername,
            });
          }
        }
      }

      const wnCfg = (await adapter.getBotSetting<{
        enabled: boolean;
        dayOfWeek: number;
        timeIst: string;
        minHours: number;
      }>("weekly_nudge_config")) || {
        enabled: config.weeklyReminderEnabled,
        dayOfWeek: 6,
        timeIst: "10:00",
        minHours: 6,
      };
      if (wnCfg.enabled && ist.dayOfWeek === wnCfg.dayOfWeek) {
        const [wh, wm] = (wnCfg.timeIst || "10:00").split(":").map(Number);
        const diff = (Number.isFinite(wh) ? wh : 10) * 60 + (Number.isFinite(wm) ? wm : 0) - nowMins;
        if (diff <= 0 && diff > -2) {
          const lastKey = await adapter.getLastWeeklyNudgeKey();
          if (lastKey !== ist.weekKey) {
            await adapter.setLastWeeklyNudgeKey(ist.weekKey);
            await sendWeeklyLogbookNudge({
              bot,
              adapter,
              botUsername: config.botUsername,
              minHours: Math.max(1, Number(wnCfg.minHours) || 6),
            });
          }
        }
      }

      // Automatic Daily Student Log Hours Reminder (10:00 PM / 22:00 IST)
      if (ist.hour === 22) {
        const dailyKey = `daily_logbook_reminder:${ist.dateKey}`;
        if (!(await adapter.hasClassReminderBeenSent(dailyKey))) {
          await adapter.markClassReminderSent(dailyKey);
          await sendDailyLogHoursReminder({ bot, adapter, botUsername: config.botUsername });
        }
      }

      // Automatic Nightly Admin Ops Digest (default 11:00 PM / 23:00 IST)
      if (config.nightlyDigestEnabled && ist.hour === config.nightlyDigestHourIst) {
        const nightKey = `ops_nightly:${ist.dateKey}`;
        if (!(await adapter.hasClassReminderBeenSent(nightKey))) {
          await adapter.markClassReminderSent(nightKey);
          const view = ops.batches.length > 6 ? "compact" : "detailed";
          const html = formatOpsDigestHtml(ops, {
            view,
            title: "🌙 End-of-Day Admin Ops Report (11:00 PM IST)",
          });
          const kb = buildOpsActionKeyboard(ops, view);
          const admins = await adapter.listUsersByRole("ADMIN");
          const chatIds = new Set<number>([
            ...Array.from(config.adminTelegramIds),
            ...admins.map((a) => a.telegramChatId).filter((id): id is number => Boolean(id)),
          ]);
          for (const chatId of chatIds) {
            await bot.api
              .sendMessage(chatId, html, { parse_mode: "HTML", reply_markup: kb })
              .catch(() => {});
          }
        }
      }
    } catch (err) {
      console.error("[TELEGRAM-BOT][scheduler] tick error:", err);
    }
  }, 60 * 1000);
  tickHandle.unref?.();
  timers.push(tickHandle);

  if (config.opsDigestIntervalMinutes > 0) {
    const ms = config.opsDigestIntervalMinutes * 60 * 1000;
    const handle = setInterval(async () => {
      try {
        const ops = await adapter.getOpsSummary();
        const html = formatOpsDigestHtml(ops);
        const admins = await adapter.listUsersByRole("ADMIN");
        const chatIds = new Set<number>([
          ...Array.from(config.adminTelegramIds),
          ...admins.map((a) => a.telegramChatId).filter((id): id is number => Boolean(id)),
        ]);
        for (const chatId of chatIds) {
          await bot.api.sendMessage(chatId, html, { parse_mode: "HTML" }).catch(() => {});
        }
      } catch (err) {
        console.error("[TELEGRAM-BOT][scheduler] ops digest error:", err);
      }
    }, ms);
    handle.unref?.();
    timers.push(handle);
  }

  return () => {
    for (const t of timers) clearInterval(t);
  };
}
