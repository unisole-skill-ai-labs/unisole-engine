import { Bot, Context, InlineKeyboard, InputFile, session, type SessionFlavor } from "grammy";
import type { TelegramBotConfig } from "../config";
import type { BotDataAdapter } from "../store/adapter";
import { PART_LABELS, type BotUser, type LogbookActivityType, type ReplyMediaType } from "../types";
import {
  broadcastToBatches,
  buildOpsActionKeyboard,
  createSingleUseInvite,
  createVerifiedJoinRequestLink,
  escHtml,
  formatOpsDigestHtml,
  formatSingleBatchOpsHtml,
  parseCsvRows,
  resolveJoinRequestDecision,
  revokeAndKickFromBatchChannel,
  sendClassReminderToBatch,
  sendScheduledClassReminderToChannel,
  sendWeeklyLogbookNudge,
} from "../services/channel-ops";
import {
  generateAllBatchesRollupExcel,
  generateBatchExcel,
  generateOnboardingLinksExcel,
  generateStudentLogbookPdf,
  generateUnlinkedTrackerExcel,
} from "../services/reports";
import { HELP_GUIDES } from "./help";
import {
  activityPartKeyboard,
  assignmentReminderSettingsKeyboard,
  batchExcelPickerKeyboard,
  batchPickerKeyboard,
  broadcastConfirmKeyboard,
  broadcastSelectorKeyboard,
  cancelKeyboard,
  classRemindChannelKeyboard,
  classRemindDaysKeyboard,
  classRemindDetailKeyboard,
  demoStudentMenuKeyboard,
  groupBatchesByChannel,
  helpAndCancelRow,
  LINK_MANAGER_PAGE_SIZE,
  linkBatchDetailKeyboard,
  linkManagerKeyboard,
  linkUnlinkConfirmKeyboard,
  mainMenuKeyboard,
  mentorNoticePickerKeyboard,
  newAssignmentPickerKeyboard,
  oneTimeInviteChannelKeyboard,
  pingMentorsSelectorKeyboard,
  quickHoursKeyboard,
  type MentorPingItem,
  removeBatchPickerKeyboard,
  removeReplyKeyboard,
  removeStudentConfirmKeyboard,
  removeStudentPickerKeyboard,
  shareContactKeyboard,
  skipProofKeyboard,
  unlinkedChannelSelectorKeyboard,
  unlinkedScopeKeyboard,
  userPickerKeyboard,
  verifiedJoinChannelKeyboard,
  verifiedJoinDetailKeyboard,
  verifiedJoinMultiSelectKeyboard,
  weekPickerKeyboard,
  weeklyNudgeDayKeyboard,
  weeklyNudgeSettingsKeyboard,
} from "./keyboards";
import { createInitialSession, type SessionData } from "./session";

export type MyContext = Context & SessionFlavor<SessionData>;

function bar(done: number, target: number, width = 8): string {
  const pct = target > 0 ? Math.min(1, Math.max(0, done / target)) : 0;
  const filled = Math.round(pct * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

function formatDueCountdown(dueIso: string): string {
  const diffMs = new Date(dueIso).getTime() - Date.now();
  const hrs = Math.round(diffMs / (3600 * 1000));
  if (hrs < 0) return `Overdue by ${Math.abs(hrs)}h`;
  if (hrs < 24) return `Due in ${hrs}h`;
  return `Due in ${Math.ceil(hrs / 24)}d`;
}

function displayProof(proofUrl: string | null): string {
  if (!proofUrl) return "";
  if (proofUrl.startsWith("telegram-file:photo:")) return "📷 Photo proof attached";
  if (proofUrl.startsWith("telegram-file:document:")) return "📎 Document proof attached";
  return proofUrl;
}

export function createBot(adapter: BotDataAdapter, config: TelegramBotConfig): Bot<MyContext> {
  const bot = new Bot<MyContext>(config.botToken);
  bot.use(session({ initial: createInitialSession }));
  // Ignore stale slash commands older than 30 seconds (e.g. if server was offline / lagged).
  bot.use(async (ctx, next) => {
    const txt = ctx.message?.text;
    const msgDate = ctx.message?.date;
    if (txt && txt.startsWith("/") && msgDate && Date.now() / 1000 - msgDate > 30) {
      return;
    }
    await next();
  });

  async function resolveUser(ctx: MyContext): Promise<BotUser | null> {
    const tgId = ctx.from?.id;
    if (!tgId) return null;
    const found = await adapter.findUserByTelegramId(tgId);
    if (found) return found;
    if (config.adminTelegramIds.has(tgId)) {
      const admins = await adapter.listUsersByRole("ADMIN");
      if (admins[0]) return admins[0];
    }
    return null;
  }

  async function requireLinkedUser(ctx: MyContext): Promise<BotUser | null> {
    const user = await resolveUser(ctx);
    if (user) return user;
    await ctx.reply(
      `👋 <b>Welcome to Unisole NEP Internship Bot</b>\n\nTap the <b>📱 Share Phone Number</b> button below to verify your registered number and link your Unisole account.\n\n<i>(On Android/Web, look for the button directly below the message box — if hidden, tap the keyboard/grid icon.)</i>`,
      { parse_mode: "HTML", reply_markup: shareContactKeyboard() }
    );
    return null;
  }

  function scopedReviewer(ctx: MyContext, user: BotUser): BotUser {
    if (user.role === "ADMIN" && ctx.session.adminViewMode === "MENTOR") {
      return { ...user, role: "MENTOR" };
    }
    return user;
  }

  async function sendHomeMenu(ctx: MyContext, user: BotUser, prefix?: string) {
    ctx.session.flow = { kind: "idle" };
    const header = prefix ? `${prefix}\n\n` : "";
    const inMentorView = user.role === "ADMIN" && ctx.session.adminViewMode === "MENTOR";
    const roleLabel =
      inMentorView
        ? "Mentor Workspace (Admin View)"
        : user.role === "ADMIN"
        ? "Admin Command Center"
        : user.role === "MENTOR"
        ? "Mentor Workspace"
        : "Student Menu";
    await ctx.reply(
      `${header}<b>${roleLabel}</b>\nLogged in as: <b>${escHtml(user.name)}</b> (${
        inMentorView ? "ADMIN → Mentor View" : user.role
      })`,
      { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode) }
    );
  }

  async function syncUserCommands(chatId: number, role: BotUser["role"] | "GUEST") {
    const base = [
      { command: "start", description: "Open main menu / link phone" },
      { command: "progress", description: "View logbook hours progress" },
      { command: "help", description: "How to use the bot" },
      { command: "logout", description: "Unlink your Telegram account" },
    ];
    const adminExtra =
      role === "ADMIN"
        ? [{ command: "ops", description: "Admin multi-batch ops dashboard" }]
        : [];
    await bot.api
      .setMyCommands([...base, ...adminExtra], { scope: { type: "chat", chat_id: chatId } })
      .catch(() => {});
  }

  async function sendHelpGuide(ctx: MyContext, helpKey: string) {
    const guide = HELP_GUIDES[helpKey] || HELP_GUIDES.general;
    const isInWizard = ctx.session.flow.kind !== "idle";
    const user = await resolveUser(ctx);
    await ctx.reply(`❓ <b>${escHtml(guide.title)}</b>\n\n${guide.body}`, {
      parse_mode: "HTML",
      ...(!isInWizard && user ? { reply_markup: mainMenuKeyboard(user.role) } : {}),
    });
  }

  async function notifyMentorOfDoubt(
    doubtId: string,
    mentorId: string,
    senderName: string,
    text: string,
    source: "dm" | "discussion"
  ) {
    if (!mentorId) return;
    const mentor = await adapter.findUserById(mentorId);
    if (!mentor?.telegramChatId) return;
    const kb = new InlineKeyboard().text("💬 Reply (Text / Voice / Photo)", `dbt:reply:${doubtId}`);
    const tag = source === "discussion" ? " (from Discussion Group #doubt)" : "";
    await bot.api
      .sendMessage(
        mentor.telegramChatId,
        `❓ <b>New Doubt from ${escHtml(senderName)}${tag}</b>\n\n${escHtml(text)}`,
        { parse_mode: "HTML", reply_markup: kb }
      )
      .catch(() => {});
  }

  async function deliverDoubtReplyToStudent(params: {
    studentId: string;
    mentorName: string;
    doubtText: string;
    replyType: ReplyMediaType;
    replyText: string;
    fileId?: string | null;
  }) {
    if (params.studentId.startsWith("tg_")) return;
    const stu = await adapter.findUserById(params.studentId);
    if (!stu?.telegramChatId) return;

    const header = `💬 <b>Mentor Reply (${escHtml(params.mentorName)})</b>\n<b>Your question:</b> ${escHtml(params.doubtText)}`;
    if (params.replyType === "voice" && params.fileId) {
      await bot.api
        .sendVoice(stu.telegramChatId, params.fileId, { caption: header, parse_mode: "HTML" })
        .catch(() => {});
      return;
    }
    if (params.replyType === "photo" && params.fileId) {
      await bot.api
        .sendPhoto(stu.telegramChatId, params.fileId, {
          caption: `${header}${params.replyText ? `\n<b>Note:</b> ${escHtml(params.replyText)}` : ""}`,
          parse_mode: "HTML",
        })
        .catch(() => {});
      return;
    }
    if (params.replyType === "document" && params.fileId) {
      await bot.api
        .sendDocument(stu.telegramChatId, params.fileId, {
          caption: `${header}${params.replyText ? `\n<b>Note:</b> ${escHtml(params.replyText)}` : ""}`,
          parse_mode: "HTML",
        })
        .catch(() => {});
      return;
    }
    await bot.api
      .sendMessage(stu.telegramChatId, `${header}\n<b>Answer:</b> ${escHtml(params.replyText)}`, {
        parse_mode: "HTML",
      })
      .catch(() => {});
  }

  async function submitStudentEntry(
    ctx: MyContext,
    user: BotUser,
    part: LogbookActivityType,
    weekNumber: number,
    hours: number,
    summary: string,
    proofUrl: string | null
  ) {
    const batchId = user.batchIds[0] || null;
    const entry = await adapter.createLogbookEntry({
      userId: user.id,
      batchId,
      weekNumber,
      activityType: part,
      hoursCompleted: hours,
      summary,
      proofUrl,
    });
    ctx.session.flow = { kind: "idle" };

    const proofLine = entry.proofUrl ? `\n• Proof: ${escHtml(displayProof(entry.proofUrl))}` : "";
    const kb = new InlineKeyboard()
      .text("↩️ Revoke / View My Entries", "stu:entries")
      .row()
      .text("🏠 Back to Menu", "flow:cancel");

    await ctx.reply(
      `✅ <b>Logbook Entry Submitted!</b>\n\n• <b>${PART_LABELS[part]}</b>\n• Hours: <b>${entry.hoursCompleted}h</b> (Week ${entry.weekNumber})\n• Summary: ${escHtml(entry.summary)}${proofLine}\n• Status: <b>SUBMITTED</b>\n\n<i>Made a mistake? You can revoke it from My Entries before your mentor verifies it.</i>`,
      { parse_mode: "HTML", reply_markup: kb }
    );

    const batch = batchId ? await adapter.getBatchById(batchId) : undefined;
    const mentorId = user.mentorId || batch?.mentorId;
    if (mentorId) {
      const mentor = await adapter.findUserById(mentorId);
      if (mentor?.telegramChatId) {
        const vkb = new InlineKeyboard()
          .text("✅ Verify", `vfy:ok:${entry.id}`)
          .text("⚠️ Needs Revision", `vfy:rev:${entry.id}`);
        await bot.api
          .sendMessage(
            mentor.telegramChatId,
            `🆕 <b>New Logbook Entry to Verify</b>\n\n👤 <b>${escHtml(user.name)}</b>${
              batch ? ` · ${escHtml(batch.name)}` : ""
            }\n📌 <b>${PART_LABELS[part]}</b> · <b>${entry.hoursCompleted}h</b> (W${entry.weekNumber})\n📝 ${escHtml(entry.summary)}${proofLine}`,
            { parse_mode: "HTML", reply_markup: vkb }
          )
          .catch(() => {});
      }
    }
  }

  async function showStudentProgress(ctx: MyContext, user: BotUser) {
    const [sum, att] = await Promise.all([
      adapter.getStudentSummary(user.id),
      adapter.getStudentAttendanceStats(user.id),
    ]);
    const remaining = Math.max(0, Math.round((sum.targetHours - sum.verifiedHours) * 100) / 100);
    const attLine =
      att.pct !== null
        ? `Live Attendance: <b>${att.pct}%</b> (${att.present}/${att.total} sessions)`
        : `Live Attendance: <i>No sessions recorded yet</i>`;
    const lines = [
      `<b>📊 ${escHtml(user.name)} — NEP Progress</b>`,
      ``,
      `Overall: <code>${bar(sum.verifiedHours, sum.targetHours, 10)}</code> <b>${sum.verifiedHours}h / ${sum.targetHours}h</b> (${sum.progressPct}%)`,
      `Remaining: <b>${remaining}h left</b> · Total logged: <b>${sum.totalHours}h</b>`,
      `Pending: <b>${sum.pendingCount}</b> · Revision: <b>${sum.revisionCount}</b>`,
      attLine,
      ``,
      `<b>Part A · Theory</b>\n<code>${bar(sum.byPart.THEORY.verifiedHours, 30)}</code> ${sum.byPart.THEORY.verifiedHours}/30h verified (${sum.byPart.THEORY.totalHours}h logged)`,
      `<b>Part B · Practical</b>\n<code>${bar(sum.byPart.PRACTICAL.verifiedHours, 30)}</code> ${sum.byPart.PRACTICAL.verifiedHours}/30h verified (${sum.byPart.PRACTICAL.totalHours}h logged)`,
      `<b>Part C · Field Work</b>\n<code>${bar(sum.byPart.FIELD_WORK.verifiedHours, 60)}</code> ${sum.byPart.FIELD_WORK.verifiedHours}/60h verified (${sum.byPart.FIELD_WORK.totalHours}h logged)`,
    ];
    await ctx.reply(lines.join("\n"), {
      parse_mode: "HTML",
      reply_markup: mainMenuKeyboard(user.role),
    });
  }

  async function showStudentUnverifiedEntries(ctx: MyContext, user: BotUser) {
    const entries = await adapter.getStudentEntries(user.id);
    const unverified = entries.filter((e) => e.status !== "VERIFIED");
    const verifiedCount = entries.length - unverified.length;

    if (unverified.length === 0) {
      await ctx.reply(
        `✅ No pending entries to revoke.\n(${verifiedCount} verified entr${verifiedCount === 1 ? "y is" : "ies are"} locked.)`,
        { reply_markup: mainMenuKeyboard(user.role) }
      );
      return;
    }

    await ctx.reply(
      `↩️ You have <b>${unverified.length}</b> unverified entr${unverified.length === 1 ? "y" : "ies"} you can revoke (${verifiedCount} verified & locked):`,
      { parse_mode: "HTML" }
    );

    for (const e of unverified.slice(0, 10)) {
      const kb = new InlineKeyboard()
        .text("🗑 Revoke / Delete", `ent:askdel:${e.id}`)
        .text("✖ Cancel", "flow:cancel");
      const proofLine = e.proofUrl ? `\n🔗 ${escHtml(displayProof(e.proofUrl))}` : "";
      await ctx.reply(
        `📌 <b>${PART_LABELS[e.activityType]}</b> · <b>${e.hoursCompleted}h</b> · W${e.weekNumber} (${e.entryDate})\nStatus: <b>${e.status}</b>\n📝 ${escHtml(e.summary)}${proofLine}${
          e.reviewerNote ? `\n<i>Mentor note: ${escHtml(e.reviewerNote)}</i>` : ""
        }`,
        { parse_mode: "HTML", reply_markup: kb }
      );
    }
    await sendHomeMenu(ctx, user, "Done reviewing your entries?");
  }

  async function showStudentDoubtsHistory(ctx: MyContext, user: BotUser) {
    const doubts = await adapter.listStudentDoubts(user.id);
    if (doubts.length === 0) {
      await sendHomeMenu(ctx, user, "🗂 You haven't asked any doubts yet. Tap Ask Mentor anytime!");
      return;
    }
    const lines = doubts.map((d, i) => {
      const status = d.status === "ANSWERED" ? "✅ Answered" : "⏳ Open";
      const dateStr = d.createdAt.slice(0, 10);
      const replyBlock = d.reply ? `\n   💬 <i>Reply:</i> ${escHtml(d.reply)}` : "";
      return `<b>${i + 1}. ${status}</b> (${dateStr})\n   ❓ ${escHtml(d.text)}${replyBlock}`;
    });
    await ctx.reply(`<b>🗂 My Doubts History (${doubts.length})</b>\n\n${lines.join("\n\n")}`, {
      parse_mode: "HTML",
      reply_markup: mainMenuKeyboard(user.role),
    });
  }

  async function tryAutoFaqAnswer(ctx: MyContext, user: BotUser, text: string): Promise<boolean> {
    if (user.role !== "STUDENT") return false;
    const q = text.toLowerCase();
    if (/30\s*\/?\s*30\s*\/?\s*60|how many hours|hour split|total hours|target hours/.test(q)) {
      await ctx.reply(
        `💡 <b>NEP 2020 Hour Split (120 Hours Total)</b>\n\n• <b>Part A · Theory:</b> 30 hours (lectures, concepts, safety)\n• <b>Part B · Practical:</b> 30 hours (labs, coding, guided tasks)\n• <b>Part C · Field Work:</b> 60 hours (project, surveys, testing, report)\n\nTap <b>📊 My Progress</b> to check how many hours you have left in each part!`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return true;
    }
    if (/when is my class|class time|schedule|meet link|meeting link|join link/.test(q)) {
      const batches = await adapter.listBatchesForUser(user);
      if (batches.length === 0) return false;
      const lines = batches.map((b) => {
        const chLine = b.joinRequestLink
          ? `📺 Telegram Channel: ${escHtml(b.joinRequestLink)}`
          : b.telegramChannelTitle
          ? `📺 Telegram Channel: <b>${escHtml(b.telegramChannelTitle)}</b>`
          : `📺 Telegram Channel: <i>Not linked yet</i>`;
        return `• <b>${escHtml(b.name)}</b>\n  🏫 ${escHtml(b.collegeName)} · ${escHtml(b.pathwayTitle)}\n  🗓 ${escHtml(b.scheduleText)}\n  ${chLine}`;
      });
      await ctx.reply(
        `💡 <b>Your Batch Schedule &amp; Channel</b>\n\n${lines.join("\n\n")}\n\n<i>Live class links are posted inside your batch channel before each session.</i>`,
        {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          reply_markup: mainMenuKeyboard(user.role),
        }
      );
      return true;
    }
    if (/download pdf|logbook pdf|get pdf|print logbook/.test(q)) {
      await ctx.reply(
        `💡 <b>How to Download Your Logbook PDF</b>\n\nTap <b>📄 Download PDF</b> below — I'll generate your official A4 NEP 2020 Digital Logbook PDF (matching the LMS format) and send it right here!`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return true;
    }
    if (/revoke|delete entry|mistake|wrong entry/.test(q)) {
      await ctx.reply(
        `💡 <b>How to Revoke a Mistake</b>\n\nTap <b>↩️ My Entries</b> below to see all entries that are <b>not verified yet</b>, then tap <b>🗑 Revoke / Delete</b> to remove it. (Already-verified entries are locked.)`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return true;
    }
    if (/proof|screenshot|photo proof/.test(q)) {
      await ctx.reply(
        `💡 <b>Proof Rules</b>\n\nWhen logging hours, proof is <b>optional</b> — you can send a photo/screenshot from your phone, a PDF/document, a Drive/GitHub link, or simply tap <b>Skip Proof</b>.`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return true;
    }
    return false;
  }

  async function showStudentAssignments(ctx: MyContext, user: BotUser) {
    if (user.batchIds.length === 0) {
      await ctx.reply("You are not assigned to a batch yet.", {
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    const items = (
      await Promise.all(user.batchIds.map((bid) => adapter.listAssignmentsForBatch(bid)))
    ).flat();
    if (items.length === 0) {
      await ctx.reply("🎉 No assignments posted for your batch right now.", {
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    for (const a of items) {
      const sub = a.submissions.find((s) => s.studentId === user.id);
      const dueStr = new Date(a.dueAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
      const statusLine = sub
        ? `✅ <b>Submitted</b> (${new Date(sub.submittedAt).toLocaleDateString("en-IN")})`
        : `⏳ <b>${formatDueCountdown(a.dueAt)}</b>`;
      const kb = sub
        ? new InlineKeyboard().text("🔄 Update Link", `asg:sub:${a.id}`)
        : new InlineKeyboard().text("✅ Mark Submitted", `asg:sub:${a.id}`);
      await ctx.reply(
        `📋 <b>${escHtml(a.title)}</b>\n${escHtml(a.description)}\n\n🗓 Due: <b>${escHtml(dueStr)} IST</b>\n${statusLine}`,
        { parse_mode: "HTML", reply_markup: kb }
      );
    }
    await sendHomeMenu(ctx, user);
  }

  async function buildGroupedQueue(user: BotUser) {
    const pending = await adapter.listPendingLogbooksForReviewer(user);
    const ops = await adapter.getOpsSummary();
    const batchMap = new Map(ops.batches.map((h) => [h.batch.id, h]));

    const map = new Map<
      string,
      {
        key: string;
        channelTitle: string;
        mentorNames: Set<string>;
        entries: typeof pending;
      }
    >();

    for (const e of pending) {
      const h = e.batchId ? batchMap.get(e.batchId) : undefined;
      const key = h?.batch.telegramChannelId || e.batchId || "unassigned";
      const channelTitle = h?.batch.telegramChannelTitle
        ? h.batch.telegramChannelTitle
        : h?.batch.name
        ? `${h.batch.name} (no channel)`
        : "Unassigned Batch";
      const group = map.get(key) || {
        key,
        channelTitle,
        mentorNames: new Set<string>(),
        entries: [],
      };
      if (h?.mentorName) group.mentorNames.add(h.mentorName);
      group.entries.push(e);
      map.set(key, group);
    }

    return Array.from(map.values()).map((g) => ({
      ...g,
      mentorLabel: Array.from(g.mentorNames).join(", ") || "Unassigned",
    }));
  }

  async function renderQueueChannelList(ctx: MyContext, user: BotUser, page = 0, edit = false) {
    const groups = await buildGroupedQueue(user);
    if (groups.length === 0) {
      const msg = "🎉 No pending logbook entries right now.";
      if (edit) {
        await ctx.editMessageText(msg).catch(() => {});
        await sendHomeMenu(ctx, user);
      } else {
        await ctx.reply(msg, { reply_markup: mainMenuKeyboard(user.role) });
      }
      return;
    }

    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(groups.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = groups.slice(safePage * pageSize, (safePage + 1) * pageSize);

    const totalPending = groups.reduce((s, g) => s + g.entries.length, 0);
    const lines = [
      `<b>⏳ Pending Logbook Queue</b> (${totalPending} total across ${groups.length} channel${groups.length === 1 ? "" : "s"})`,
      `<i>Pick a channel to review entries one by one:</i>`,
      ``,
    ];
    const kb = new InlineKeyboard();
    for (const g of slice) {
      lines.push(
        `• <b>${escHtml(g.channelTitle)}</b> — <b>${g.entries.length}</b> pending\n  └ Mentor: ${escHtml(g.mentorLabel)}`
      );
      kb.text(`📺 ${g.channelTitle} (${g.entries.length})`.slice(0, 42), `revq:ch:${g.key}:0`).row();
    }
    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `revq:pg:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `revq:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `revq:pg:${safePage + 1}`);
      kb.row();
    }
    kb.text("🏠 Main Menu", "flow:cancel");

    if (edit) {
      await ctx.editMessageText(lines.join("\n"), { parse_mode: "HTML", reply_markup: kb }).catch(() => {});
    } else {
      await ctx.reply(lines.join("\n"), { parse_mode: "HTML", reply_markup: kb });
    }
  }

  async function renderQueueItem(ctx: MyContext, user: BotUser, chKey: string, index = 0) {
    const groups = await buildGroupedQueue(user);
    const group = groups.find((g) => g.key === chKey);
    if (!group || group.entries.length === 0) {
      await renderQueueChannelList(ctx, user, 0, true);
      return;
    }
    const safeIdx = Math.max(0, Math.min(index, group.entries.length - 1));
    const e = group.entries[safeIdx];
    const stu = await adapter.findUserById(e.userId);
    const batch = e.batchId ? await adapter.getBatchById(e.batchId) : undefined;

    const kb = new InlineKeyboard()
      .text("✅ Verify", `vfy:ok:${e.id}`)
      .text("⚠️ Needs Revision", `vfy:rev:${e.id}`)
      .row();
    if (group.entries.length > 1) {
      if (safeIdx > 0) kb.text("⬅️ Prev", `revq:ch:${chKey}:${safeIdx - 1}`);
      kb.text(`${safeIdx + 1}/${group.entries.length}`, `revq:noop:${safeIdx}`);
      if (safeIdx < group.entries.length - 1) kb.text("Next ➡️", `revq:ch:${chKey}:${safeIdx + 1}`);
      kb.row();
    }
    kb.text("⬅️ All Channels", "revq:pg:0").text("🏠 Menu", "flow:cancel");

    const text = [
      `<b>⏳ ${escHtml(group.channelTitle)}</b> (${safeIdx + 1}/${group.entries.length})`,
      `<i>Mentor: ${escHtml(group.mentorLabel)} · Reviewing as: ${escHtml(user.name)}</i>`,
      ``,
      `👤 <b>${escHtml(stu?.name || e.userId)}</b>${batch ? ` · ${escHtml(batch.name)}` : ""}`,
      `📌 <b>${PART_LABELS[e.activityType]}</b> · <b>${e.hoursCompleted}h</b> · W${e.weekNumber} (${e.entryDate})`,
      `📝 ${escHtml(e.summary)}`,
      ...(e.proofUrl ? [`🔗 ${escHtml(displayProof(e.proofUrl))}`] : []),
    ].join("\n");

    await ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: kb }).catch(async () => {
      await ctx.reply(text, { parse_mode: "HTML", reply_markup: kb });
    });
  }

  async function showReviewQueue(ctx: MyContext, user: BotUser) {
    await renderQueueChannelList(ctx, user, 0, false);
  }

  async function buildGroupedDoubts(user: BotUser) {
    const doubts = await adapter.listOpenDoubtsForReviewer(user);
    const ops = await adapter.getOpsSummary();
    const batchMap = new Map(ops.batches.map((h) => [h.batch.id, h]));

    const map = new Map<
      string,
      {
        key: string;
        channelTitle: string;
        mentorNames: Set<string>;
        doubts: typeof doubts;
      }
    >();

    for (const d of doubts) {
      const h = d.batchId ? batchMap.get(d.batchId) : undefined;
      const key = h?.batch.telegramChannelId || d.batchId || "unassigned";
      const channelTitle = h?.batch.telegramChannelTitle
        ? h.batch.telegramChannelTitle
        : h?.batch.name
        ? `${h.batch.name} (no channel)`
        : "General / Unassigned";
      const group = map.get(key) || {
        key,
        channelTitle,
        mentorNames: new Set<string>(),
        doubts: [],
      };
      if (h?.mentorName) group.mentorNames.add(h.mentorName);
      group.doubts.push(d);
      map.set(key, group);
    }

    return Array.from(map.values()).map((g) => ({
      ...g,
      mentorLabel: Array.from(g.mentorNames).join(", ") || "Unassigned",
    }));
  }

  async function renderDoubtsChannelList(ctx: MyContext, user: BotUser, page = 0, edit = false) {
    const groups = await buildGroupedDoubts(user);
    if (groups.length === 0) {
      const msg = "✨ No open doubts right now.";
      if (edit) {
        await ctx.editMessageText(msg).catch(() => {});
        await sendHomeMenu(ctx, user);
      } else {
        await ctx.reply(msg, { reply_markup: mainMenuKeyboard(user.role) });
      }
      return;
    }

    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(groups.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = groups.slice(safePage * pageSize, (safePage + 1) * pageSize);

    const totalDoubts = groups.reduce((s, g) => s + g.doubts.length, 0);
    const lines = [
      `<b>❓ Open Doubts</b> (${totalDoubts} total across ${groups.length} channel${groups.length === 1 ? "" : "s"})`,
      `<i>Pick a channel to answer doubts one by one:</i>`,
      ``,
    ];
    const kb = new InlineKeyboard();
    for (const g of slice) {
      lines.push(
        `• <b>${escHtml(g.channelTitle)}</b> — <b>${g.doubts.length}</b> open\n  └ Mentor: ${escHtml(g.mentorLabel)}`
      );
      kb.text(`📺 ${g.channelTitle} (${g.doubts.length})`.slice(0, 42), `revd:ch:${g.key}:0`).row();
    }
    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `revd:pg:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `revd:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `revd:pg:${safePage + 1}`);
      kb.row();
    }
    kb.text("🏠 Main Menu", "flow:cancel");

    if (edit) {
      await ctx.editMessageText(lines.join("\n"), { parse_mode: "HTML", reply_markup: kb }).catch(() => {});
    } else {
      await ctx.reply(lines.join("\n"), { parse_mode: "HTML", reply_markup: kb });
    }
  }

  async function renderDoubtItem(ctx: MyContext, user: BotUser, chKey: string, index = 0) {
    const groups = await buildGroupedDoubts(user);
    const group = groups.find((g) => g.key === chKey);
    if (!group || group.doubts.length === 0) {
      await renderDoubtsChannelList(ctx, user, 0, true);
      return;
    }
    const safeIdx = Math.max(0, Math.min(index, group.doubts.length - 1));
    const d = group.doubts[safeIdx];
    const stu = await adapter.findUserById(d.studentId);
    const src = d.source === "discussion" ? " · <i>#doubt group</i>" : "";

    const kb = new InlineKeyboard()
      .text("💬 Reply (Text / Voice / Photo)", `dbt:reply:${d.id}`)
      .row();
    if (group.doubts.length > 1) {
      if (safeIdx > 0) kb.text("⬅️ Prev", `revd:ch:${chKey}:${safeIdx - 1}`);
      kb.text(`${safeIdx + 1}/${group.doubts.length}`, `revd:noop:${safeIdx}`);
      if (safeIdx < group.doubts.length - 1) kb.text("Next ➡️", `revd:ch:${chKey}:${safeIdx + 1}`);
      kb.row();
    }
    kb.text("⬅️ All Channels", "revd:pg:0").text("🏠 Menu", "flow:cancel");

    const text = [
      `<b>❓ ${escHtml(group.channelTitle)}</b> (${safeIdx + 1}/${group.doubts.length})`,
      `<i>Mentor: ${escHtml(group.mentorLabel)} · Replying as: ${escHtml(user.name)}</i>`,
      ``,
      `👤 <b>${escHtml(stu?.name || d.studentId)}</b>${src}`,
      ``,
      escHtml(d.text),
    ].join("\n");

    await ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: kb }).catch(async () => {
      await ctx.reply(text, { parse_mode: "HTML", reply_markup: kb });
    });
  }

  async function showOpenDoubts(ctx: MyContext, user: BotUser) {
    await renderDoubtsChannelList(ctx, user, 0, false);
  }

  async function buildMentorPingData() {
    const ops = await adapter.getOpsSummary();
    const mentorItems: Array<
      MentorPingItem & {
        channels: Array<{ channelLabel: string; pending: number; doubts: number }>;
      }
    > = [];

    for (const m of ops.mentorBacklog) {
      if (m.pendingCount === 0 && m.openDoubts === 0) continue;
      const mentor = await adapter.findUserById(m.mentorId);
      const mBatches = ops.batches.filter((h) => h.batch.mentorId === m.mentorId);
      const chMap = new Map<string, { channelLabel: string; pending: number; doubts: number }>();
      for (const h of mBatches) {
        const chLabel = h.batch.telegramChannelTitle
          ? `${h.batch.telegramChannelTitle}`
          : `${h.batch.name} (no channel)`;
        const prev = chMap.get(chLabel) || { channelLabel: chLabel, pending: 0, doubts: 0 };
        prev.pending += h.pendingLogbooks;
        prev.doubts += h.openDoubts;
        chMap.set(chLabel, prev);
      }
      mentorItems.push({
        mentorId: m.mentorId,
        mentorName: m.mentorName,
        linked: Boolean(mentor?.telegramChatId),
        pendingCount: m.pendingCount,
        openDoubts: m.openDoubts,
        channels: Array.from(chMap.values()),
      });
    }
    return mentorItems;
  }

  async function processBulkCsv(ctx: MyContext, admin: BotUser, batchId: string, csvText: string) {
    const batch = await adapter.getBatchById(batchId);
    if (!batch) {
      await ctx.reply("Batch not found.");
      return;
    }
    const rows = parseCsvRows(csvText);
    if (rows.length === 0) {
      await ctx.reply(
        "No valid rows found. Use format:\n<code>Name,Phone,RollNo\nAarav Sharma,9876543210,GCS2401</code>",
        { parse_mode: "HTML", reply_markup: cancelKeyboard("bulk_csv") }
      );
      return;
    }

    const reportRows: Array<{
      name: string;
      phone: string;
      batchName: string;
      rollNumber?: string;
      inviteLink: string;
      status: string;
    }> = [];
    let dmCount = 0;

    for (const r of rows) {
      const targetBatch = (r.batchId ? await adapter.getBatchById(r.batchId) : undefined) || batch;
      const upserted = await adapter.upsertStudentIntoBatch({
        name: r.name,
        phone: r.phone,
        rollNumber: r.rollNumber,
        batchId: targetBatch.id,
        assignedBy: admin.id,
      });
      if (!upserted) continue;

      let inviteLink = "— (link channel first)";
      let status = upserted.created ? "Added" : "Updated";

      if (targetBatch.telegramChannelId) {
        const inv = await createSingleUseInvite({
          bot,
          batch: targetBatch,
          label: r.name.slice(0, 32),
        });
        if (inv.ok) {
          inviteLink = inv.link;
          await adapter.recordInvite({
            batchId: targetBatch.id,
            studentId: upserted.user.id,
            inviteLink: inv.link,
            createdBy: admin.id,
          });
          if (upserted.user.telegramChatId) {
            await bot.api
              .sendMessage(
                upserted.user.telegramChatId,
                `🎟 <b>Welcome to ${escHtml(targetBatch.name)}!</b>\nJoin your batch channel:\n\n${inv.link}`,
                { parse_mode: "HTML" }
              )
              .then(() => {
                dmCount += 1;
                status += " + DM sent";
              })
              .catch(() => {});
          }
        } else {
          status += " (invite error)";
        }
      }

      reportRows.push({
        name: r.name,
        phone: r.phone,
        rollNumber: r.rollNumber,
        batchName: targetBatch.name,
        inviteLink,
        status,
      });
    }

    ctx.session.flow = { kind: "idle" };
    const { buffer, filename } = generateOnboardingLinksExcel(reportRows);
    await ctx.replyWithDocument(new InputFile(buffer, filename), {
      caption: `📥 Processed ${reportRows.length} student(s) for ${batch.name}. (${dmCount} DMs sent.)`,
      reply_markup: mainMenuKeyboard(admin.role),
    });
  }

  // ── Commands ─────────────────────────────────────────────────────────────
  bot.command(["start", "menu"], async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const user = await requireLinkedUser(ctx);
    if (!user) return;
    await syncUserCommands(ctx.chat.id, user.role);
    const payload = ctx.match?.trim().toLowerCase();
    if (payload === "logbook" && user.role === "STUDENT") {
      ctx.session.flow = { kind: "idle" };
      await ctx.reply("📝 Step 1/5 — Select your NEP logbook category:", {
        reply_markup: activityPartKeyboard(),
      });
      return;
    }
    if (payload === "doubt" && user.role === "STUDENT") {
      ctx.session.flow = { kind: "student_doubt" };
      await ctx.reply("💬 Type your doubt for your mentor below:", {
        reply_markup: cancelKeyboard("doubt"),
      });
      return;
    }
    if (payload === "assignments" && user.role === "STUDENT") {
      await showStudentAssignments(ctx, user);
      return;
    }
    await sendHomeMenu(ctx, user);
  });

  bot.command("help", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const user = await resolveUser(ctx);
    if (!user) {
      await ctx.reply(
        `❓ <b>How to Get Started</b>\n\nTap the <b>📱 Share Phone Number</b> button below to verify your registered phone number and open your menu.`,
        { parse_mode: "HTML", reply_markup: shareContactKeyboard() }
      );
      return;
    }
    const key =
      user.role === "ADMIN" ? "menu_admin" : user.role === "MENTOR" ? "menu_mentor" : "menu_student";
    await sendHelpGuide(ctx, key);
  });

  bot.command("logout", async (ctx) => {
    ctx.session.adminViewMode = "ADMIN";
    if (ctx.chat.type !== "private" || !ctx.from) return;
    ctx.session.flow = { kind: "idle" };
    const unlinked = await adapter.unlinkTelegramById(ctx.from.id);
    await syncUserCommands(ctx.chat.id, "GUEST");
    await ctx.reply(
      unlinked
        ? `👋 <b>Logged out successfully.</b>\nYour Telegram account has been unlinked from Unisole.\n\nTap <b>📱 Share Phone Number</b> below whenever you want to log in again.`
        : `You are not currently linked to any account.\n\nTap <b>📱 Share Phone Number</b> below to log in.`,
      { parse_mode: "HTML", reply_markup: shareContactKeyboard() }
    );
  });

  async function showOpsDashboard(ctx: MyContext, view?: "detailed" | "compact") {
    const ops = await adapter.getOpsSummary();
    const chosenView = view ?? (ops.batches.length > 6 ? "compact" : "detailed");
    const html = formatOpsDigestHtml(ops, { view: chosenView });
    const kb = buildOpsActionKeyboard(ops, chosenView);
    await ctx.reply(html, { parse_mode: "HTML", reply_markup: kb });
  }

  async function showInactiveStudentsForBatch(ctx: MyContext, batchId: string) {
    const health = await adapter.getBatchHealth(batchId);
    if (!health) {
      await ctx.reply("Batch not found.");
      return;
    }
    const students = await adapter.listStudentsInBatch(batchId);
    const inactiveSet = new Set(health.inactiveStudentIds);
    const inactive = students.filter((s) => inactiveSet.has(s.id));

    if (inactive.length === 0) {
      const kb = new InlineKeyboard()
        .text("← Back to Ops", "adm:ops")
        .text("🏠 Main Menu", "flow:cancel");
      await ctx.reply(
        `✅ <b>${escHtml(health.batch.name)}</b>\n\nAll students have logged hours in the last 7 days!`,
        { parse_mode: "HTML", reply_markup: kb }
      );
      return;
    }

    const lines = inactive.map((s, idx) => {
      const roll = s.rollNumber ? ` · ${escHtml(s.rollNumber)}` : "";
      const phone = s.phone ? ` (${escHtml(s.phone)})` : "";
      const tg = s.telegramChatId ? "🔗 Bot linked" : "❌ Not on bot";
      return `${idx + 1}. <b>${escHtml(s.name)}</b>${roll}${phone}\n    ${tg}`;
    });

    const linkedCount = inactive.filter((s) => Boolean(s.telegramChatId)).length;
    const kb = new InlineKeyboard();
    if (linkedCount > 0) {
      kb.text(`🔔 Nudge ${linkedCount} Linked Student(s)`, `nudgebatch:${batchId}`).row();
    }
    kb.text("← Back to Ops", "adm:ops").text("🏠 Main Menu", "flow:cancel");

    await ctx.reply(
      `<b>😴 Inactive Students (0 entries in last 7 days)</b>\nBatch: <b>${escHtml(health.batch.name)}</b>\nTotal inactive: <b>${inactive.length}</b> (${linkedCount} can receive bot nudge)\n\n${lines.join("\n")}`,
      { parse_mode: "HTML", reply_markup: kb }
    );
  }

  bot.command("ops", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const user = await requireLinkedUser(ctx);
    if (!user) return;
    if (user.role !== "ADMIN") {
      await sendHomeMenu(ctx, user, "⛔ This command is for Admins only.");
      return;
    }
    await showOpsDashboard(ctx);
  });

  bot.command("progress", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const user = await requireLinkedUser(ctx);
    if (!user) return;
    if (user.role === "STUDENT") await showStudentProgress(ctx, user);
    else await showOpsDashboard(ctx);
  });

  bot.command("clean", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const user = await requireLinkedUser(ctx);
    if (!user) return;
    ctx.session.flow = { kind: "idle" };
    // Best-effort cleanup of recent tracked temporary prompt/menu messages (never deletes files/links).
    const chatId = ctx.chat.id;
    const toDelete = ctx.session.cleanableMessageIds.slice(-25);
    ctx.session.cleanableMessageIds = [];
    for (const mid of toDelete) {
      await bot.api.deleteMessage(chatId, mid).catch(() => {});
    }
    if (ctx.message?.message_id) {
      await bot.api.deleteMessage(chatId, ctx.message.message_id).catch(() => {});
    }
    await sendHomeMenu(ctx, user, "🧹 Chat cleaned! (Important files, PDFs & links are kept safe.)");
  });

  // ── Channel & Discussion Listeners ───────────────────────────────────────
  bot.on("channel_post:text", async (ctx) => {
    if (ctx.channelPost.text.trim() === "/chatid") {
      await ctx.reply(
        `Channel ID: <code>${ctx.chat.id}</code>\nTitle: <b>${escHtml(ctx.chat.title || "")}</b>`,
        { parse_mode: "HTML" }
      );
    }
  });

  bot.on("message:text", async (ctx, next) => {
    if (ctx.chat.type === "group" || ctx.chat.type === "supergroup") {
      const txt = ctx.message.text.trim();
      if (txt === "/chatid") {
        await ctx.reply(
          `Group ID: <code>${ctx.chat.id}</code>\nTitle: <b>${escHtml(ctx.chat.title || "")}</b>`,
          { parse_mode: "HTML" }
        );
        return;
      }
      if (/^#doubt\b/i.test(txt)) {
        const cleanText = txt.replace(/^#doubt\b[:\-\s]*/i, "").trim();
        if (cleanText.length < 3) return;
        const batch = await adapter.getBatchByDiscussionGroupId(String(ctx.chat.id));
        if (!batch) return;
        const linkedStudent = await adapter.findUserByTelegramId(ctx.from.id);
        const senderName =
          linkedStudent?.name ||
          [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ") ||
          ctx.from.username ||
          "Student";
        const doubt = await adapter.createDoubt({
          student: linkedStudent,
          studentId: linkedStudent?.id || `tg_${ctx.from.id}`,
          batchId: batch.id,
          mentorId: batch.mentorId,
          text: cleanText,
          source: "discussion",
        });
        if (doubt) {
          await ctx.reply(`✅ Doubt forwarded to your mentor (${escHtml(senderName)}).`, {
            reply_parameters: { message_id: ctx.message.message_id },
          });
          await notifyMentorOfDoubt(doubt.id, doubt.mentorId, senderName, cleanText, "discussion");
        }
        return;
      }
      return;
    }
    await next();
  });

  // ── Phone-Verified Channel Join Requests ─────────────────────────────────
  bot.on("chat_join_request", async (ctx) => {
    const jreq = ctx.chatJoinRequest;
    const channelId = String(jreq.chat.id);
    const batch = await adapter.getBatchByChannelId(channelId);
    if (!batch) return;

    const req = {
      telegramUserId: jreq.from.id,
      userChatId: jreq.user_chat_id,
      batchId: batch.id,
      channelId,
      requestedAt: new Date().toISOString(),
    };

    const existing = await adapter.findUserByTelegramId(jreq.from.id);
    if (existing) {
      await resolveJoinRequestDecision({ bot, adapter, user: existing, req });
      return;
    }

    await adapter.upsertPendingJoinRequest(req);
    await bot.api
      .sendMessage(
        jreq.user_chat_id,
        `🔐 <b>Verify Your Enrollment for ${escHtml(batch.name)}</b>\n\nTap the <b>📱 Share Phone Number</b> button below before I approve your request:`,
        { parse_mode: "HTML", reply_markup: shareContactKeyboard() }
      )
      .catch(() => {});
  });

  bot.on("message:contact", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const contact = ctx.message.contact;
    if (contact.user_id && contact.user_id !== ctx.from.id) {
      await ctx.reply("Please share your own phone number using the button.");
      return;
    }
    const pendingReqs = await adapter.listPendingJoinRequestsForUser(ctx.from.id);
    const linked = await adapter.linkTelegramByPhone({
      phone: contact.phone_number,
      telegramUserId: ctx.from.id,
      telegramChatId: ctx.chat.id,
      telegramUsername: ctx.from.username,
    });
    if (!linked) {
      for (const req of pendingReqs) {
        await bot.api.declineChatJoinRequest(req.channelId, req.telegramUserId).catch(() => {});
        await adapter.removePendingJoinRequest(req.telegramUserId, req.channelId);
      }
      await ctx.reply(
        `❌ No Unisole account matched <code>${escHtml(contact.phone_number)}</code>.${
          pendingReqs.length > 0 ? "\nYour pending channel join request was declined." : ""
        }\nAsk your admin to verify your registered phone number.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Dismiss the persistent Share Phone Number button cleanly & scope `/` menu by role!
    await ctx.reply("🔗 Account verified!", { reply_markup: removeReplyKeyboard() }).catch(() => {});
    await syncUserCommands(ctx.chat.id, linked.role);

    for (const req of pendingReqs) {
      await resolveJoinRequestDecision({ bot, adapter, user: linked, req });
    }
    await sendHomeMenu(ctx, linked, `✅ Welcome, ${escHtml(linked.name)}!`);
  });

  // ── Inline Callbacks ─────────────────────────────────────────────────────
  const actionCooldowns = new Map<string, number>();
  const ACTION_COOLDOWN_MS = 15_000;
  const isNavOrToggleCallback = (cb: string): boolean => {
    if (
      cb === "flow:cancel" ||
      cb === "mode:mentor" ||
      cb === "mode:admin" ||
      cb === "demo:student" ||
      cb.startsWith("demostu:") ||
      cb.startsWith("help:") ||
      cb.includes("noop") ||
      cb.includes(":pg:") ||
      cb.includes(":mode:") ||
      cb.includes(":tog:") ||
      cb.includes(":toggle:") ||
      cb.includes(":d:") ||
      cb.startsWith("revq:") ||
      cb.startsWith("revd:") ||
      cb.startsWith("lnkv:") ||
      cb.startsWith("lnkpg:") ||
      cb.startsWith("vjpg:") ||
      cb.startsWith("invpg:") ||
      cb.startsWith("rmpg:") ||
      cb.startsWith("rmspg:") ||
      cb.startsWith("bcast:ch:") ||
      cb.startsWith("bcast:all") ||
      cb.startsWith("bcast:none") ||
      cb.startsWith("bcast:pin") ||
      cb.startsWith("unlk:sel:") ||
      cb.startsWith("unlk:sall") ||
      cb.startsWith("unlk:clr") ||
      cb.startsWith("png:all") ||
      cb.startsWith("png:clr") ||
      cb.startsWith("vjm:open") ||
      cb.startsWith("vjm:all") ||
      cb.startsWith("vjm:clr") ||
      cb.startsWith("crmd:ch:") ||
      cb.startsWith("crmd:days:") ||
      cb.startsWith("wn:open") ||
      cb.startsWith("wn:day") ||
      cb.startsWith("asgcfg:open") ||
      cb.startsWith("ntc:mode:") ||
      cb.startsWith("ntc:pg:") ||
      cb.startsWith("xls:mode:") ||
      cb.startsWith("xls:pg:") ||
      cb.startsWith("asgp:mode:") ||
      cb.startsWith("asgp:pg:")
    ) {
      return true;
    }
    return false;
  };

  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;
    const fromId = ctx.from?.id;
    if (fromId && !isNavOrToggleCallback(data)) {
      const key = `${fromId}:${data}`;
      const now = Date.now();
      const last = actionCooldowns.get(key) || 0;
      const elapsed = now - last;
      if (elapsed < ACTION_COOLDOWN_MS) {
        const waitSec = Math.ceil((ACTION_COOLDOWN_MS - elapsed) / 1000);
        await ctx
          .answerCallbackQuery({
            text: `⏳ Please wait ${waitSec}s before tapping this again.`,
            show_alert: false,
          })
          .catch(() => {});
        return;
      }
      actionCooldowns.set(key, now);
      // Simple memory cap
      if (actionCooldowns.size > 2000) {
        for (const [k, ts] of actionCooldowns.entries()) {
          if (now - ts > ACTION_COOLDOWN_MS * 2) actionCooldowns.delete(k);
        }
      }
    }
    await ctx.answerCallbackQuery().catch(() => {});

    // Contextual Help (never interrupts or cancels current flow!)
    if (data.startsWith("help:")) {
      await sendHelpGuide(ctx, data.slice(5));
      return;
    }

    if (data === "flow:cancel") {
      ctx.session.flow = { kind: "idle" };
      const user = await resolveUser(ctx);
      if (user) await sendHomeMenu(ctx, user, "Cancelled.");
      else await ctx.reply("Cancelled.");
      return;
    }

    const user = await requireLinkedUser(ctx);
    if (!user) return;

    // ── Student Actions ────────────────────────────────────────────────────
    if (data === "stu:log") {
      await ctx.reply("📝 Step 1/5 — Choose the NEP 2020 logbook category:", {
        reply_markup: activityPartKeyboard(),
      });
      return;
    }
    if (data === "stu:progress") return showStudentProgress(ctx, user);
    if (data === "stu:entries") return showStudentUnverifiedEntries(ctx, user);
    if (data.startsWith("ent:askdel:")) {
      const entryId = data.slice(11);
      const kb = new InlineKeyboard()
        .text("✅ Yes, Revoke", `ent:del:${entryId}`)
        .text("Keep Entry", "ent:keep");
      await ctx.reply("Are you sure you want to revoke & delete this unverified entry?", {
        reply_markup: kb,
      });
      return;
    }
    if (data === "ent:keep") {
      await ctx.editMessageText("Entry kept safely.").catch(() => {});
      await sendHomeMenu(ctx, user);
      return;
    }
    if (data.startsWith("ent:del:")) {
      const entryId = data.slice(8);
      const res = await adapter.deleteUnverifiedEntry(user.id, entryId);
      if ("error" in res) {
        await ctx.reply(`⚠️ ${res.error}`, { reply_markup: mainMenuKeyboard(user.role) });
        return;
      }
      await ctx.editMessageText("🗑 Entry revoked and deleted.").catch(() => {});
      await sendHomeMenu(ctx, user, "🗑 Entry revoked successfully.");
      return;
    }
    if (data === "stu:assignments") return showStudentAssignments(ctx, user);
    if (data.startsWith("asg:sub:")) {
      ctx.session.flow = { kind: "assignment_submit", assignmentId: data.slice(8) };
      await ctx.reply("📤 Send your submission link (GitHub / Drive / Doc) or a short completion note:", {
        reply_markup: cancelKeyboard("assignment_submit"),
      });
      return;
    }
    if (data === "stu:pdf") {
      const entries = await adapter.getStudentEntries(user.id);
      const batch = user.batchIds[0] ? await adapter.getBatchById(user.batchIds[0]) : undefined;
      const { buffer, filename } = await generateStudentLogbookPdf(user, batch, entries);
      await ctx.replyWithDocument(new InputFile(buffer, filename), {
        caption: `📄 Official NEP 2020 Digital Logbook (${entries.length} entries)`,
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    if (data === "stu:doubt") {
      ctx.session.flow = { kind: "student_doubt" };
      await ctx.reply("💬 Type your doubt below and I'll notify your mentor immediately:", {
        reply_markup: cancelKeyboard("doubt"),
      });
      return;
    }
    if (data === "stu:mydoubts") return showStudentDoubtsHistory(ctx, user);
    if (data === "stu:faq") {
      const kb = new InlineKeyboard()
        .text("30 / 30 / 60 Split", "faq:split")
        .text("When is my class?", "faq:class")
        .row()
        .text("Download PDF", "faq:pdf")
        .text("Revoke Mistake", "faq:revoke")
        .row()
        .text("Proof Rules", "faq:proof")
        .text("✖ Back to Menu", "flow:cancel");
      await ctx.reply("💡 <b>Quick FAQ</b> — tap any common question for an instant answer:", {
        parse_mode: "HTML",
        reply_markup: kb,
      });
      return;
    }
    if (data.startsWith("faq:")) {
      const topic = data.slice(4);
      const map: Record<string, string> = {
        split: "30/30/60 split",
        class: "when is my class",
        pdf: "download pdf",
        revoke: "revoke entry",
        proof: "proof rules",
      };
      await tryAutoFaqAnswer(ctx, user, map[topic] || "30/30/60 split");
      return;
    }
    if (data === "stu:batch") {
      const batches = await adapter.listBatchesForUser(user);
      if (batches.length === 0) {
        await ctx.reply("You are not assigned to a batch yet.");
        return;
      }
      const lines = await Promise.all(
        batches.map(async (b) => {
          const mentor = b.mentorId ? await adapter.findUserById(b.mentorId) : undefined;
          const chLine = b.joinRequestLink
            ? `📺 Channel: ${escHtml(b.joinRequestLink)}`
            : b.telegramChannelTitle
            ? `📺 Channel: <b>${escHtml(b.telegramChannelTitle)}</b>`
            : `📺 Channel: <i>Will be shared by your admin</i>`;
          return `<b>${escHtml(b.name)}</b>\n🏫 College: ${escHtml(b.collegeName)}\n📚 Pathway: ${escHtml(b.pathwayTitle)}\n👨‍🏫 Mentor: ${escHtml(mentor?.name || "TBA")}\n🗓 Schedule: ${escHtml(b.scheduleText)}\n${chLine}`;
        })
      );
      await ctx.reply(
        `${lines.join("\n\n")}\n\n<i>Live meeting links are posted inside your batch channel before each class.</i>`,
        {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          reply_markup: mainMenuKeyboard(user.role),
        }
      );
      return;
    }

    // Student Logbook 5-Step Wizard
    if (data.startsWith("lbpart:")) {
      const part = data.slice(7) as LogbookActivityType;
      ctx.session.flow = { kind: "logbook_week", part };
      await ctx.reply(
        `🗓 Step 2/5 — Which <b>week</b> is this <b>${PART_LABELS[part]}</b> entry for?\n<i>(Tap W1–W8 or type a number 1–52)</i>`,
        { parse_mode: "HTML", reply_markup: weekPickerKeyboard() }
      );
      return;
    }
    if (data.startsWith("lbwk:") && ctx.session.flow.kind === "logbook_week") {
      const wk = Number(data.slice(5));
      if (Number.isInteger(wk) && wk >= 1 && wk <= 52) {
        ctx.session.flow = { kind: "logbook_hours", part: ctx.session.flow.part, weekNumber: wk };
        await ctx.reply(
          `⏱ Step 3/5 — How many hours for <b>${PART_LABELS[ctx.session.flow.part]}</b> (Week ${wk})?\n<i>(Tap a button or type a number)</i>`,
          { parse_mode: "HTML", reply_markup: quickHoursKeyboard() }
        );
      }
      return;
    }
    if (data.startsWith("lbhrs:") && ctx.session.flow.kind === "logbook_hours") {
      const hrs = Number(data.slice(6));
      if (Number.isFinite(hrs) && hrs > 0) {
        ctx.session.flow = {
          kind: "logbook_summary",
          part: ctx.session.flow.part,
          weekNumber: ctx.session.flow.weekNumber,
          hours: hrs,
        };
        await ctx.reply(
          `📝 Step 4/5 — Logged <b>${hrs}h</b> (Week ${ctx.session.flow.weekNumber}, ${PART_LABELS[ctx.session.flow.part]}).\n\nNow type a short summary of what you completed:`,
          { parse_mode: "HTML", reply_markup: cancelKeyboard("logbook_summary") }
        );
      }
      return;
    }
    if (data === "lbproof:skip" && ctx.session.flow.kind === "logbook_proof") {
      await submitStudentEntry(
        ctx,
        user,
        ctx.session.flow.part,
        ctx.session.flow.weekNumber,
        ctx.session.flow.hours,
        ctx.session.flow.summary,
        null
      );
      return;
    }

    // ── Mentor / Admin Review Actions ──────────────────────────────────────
    if ((data === "mode:mentor" || data === "mode:admin") && user.role === "ADMIN") {
      ctx.session.adminViewMode = data === "mode:mentor" ? "MENTOR" : "ADMIN";
      await sendHomeMenu(
        ctx,
        user,
        data === "mode:mentor"
          ? "👨‍🏫 Switched to <b>Mentor View</b> — showing only batches assigned to you."
          : "🛰 Switched back to <b>Admin Command Center</b>."
      );
      return;
    }

    if (data === "demo:student" && user.role === "ADMIN") {
      await ctx.reply(
        `<b>👀 Student Menu [DEMO PREVIEW]</b>\n<i>Read-only preview with sample data — no real database records are touched. Tap any button below to preview what a student sees:</i>`,
        { parse_mode: "HTML", reply_markup: demoStudentMenuKeyboard() }
      );
      return;
    }
    if (data.startsWith("demostu:") && user.role === "ADMIN") {
      const sub = data.slice(8);
      const previews: Record<string, string> = {
        log: `<b>[DEMO PREVIEW] 📝 Log Hours (5 Steps)</b>\n\n1. Pick category: Part A Theory (30h) / Part B Practical (30h) / Part C Field Work (60h)\n2. Pick Week (W1–W8 or custom)\n3. Pick Hours (1h–6h or decimal)\n4. Write short summary\n5. Attach Photo / PDF / Link (or Skip)`,
        progress: `<b>[DEMO PREVIEW] 📊 My Progress</b>\n\nStudent: <b>Aarav Sharma (Sample)</b>\nTotal Verified: <b>36h / 120h</b> (84h remaining)\nAttendance: <b>88%</b>\n\n• Part A Theory: ████░░░░ 15h / 30h\n• Part B Practical: ███░░░░░ 12h / 30h\n• Part C Field Work: █░░░░░░░ 9h / 60h`,
        entries: `<b>[DEMO PREVIEW] ↩️ My Entries</b>\n\n• W3 · Practical · <b>2h</b> — Pending review\n  <i>Built REST endpoint &amp; tested with Postman.</i>\n  (Students can tap <b>Revoke</b> on unverified entries.)`,
        assignments: `<b>[DEMO PREVIEW] 📋 Assignments</b>\n\n• <b>Week 4 Prompt Lab</b> — Due in 2d\n  Tap <b>Mark Submitted</b> to paste a link or note.`,
        pdf: `<b>[DEMO PREVIEW] 📄 Download PDF</b>\n\nGenerates the student's official <b>NEP 2020 Digital Logbook PDF</b> (same format as the LMS) directly from verified PostgreSQL records.`,
        doubt: `<b>[DEMO PREVIEW] 💬 Ask Mentor</b>\n\nStudent types a question → forwarded straight to their assigned mentor's inbox. Mentor replies via text, voice note, photo, or PDF.`,
        mydoubts: `<b>[DEMO PREVIEW] 🗂 My Doubts</b>\n\n• <b>Open:</b> "How do I deploy my Flask app?"\n• <b>Answered:</b> "What is the Part C target?" → <i>60 hours of real project/field work.</i>`,
        batch: `<b>[DEMO PREVIEW] 📢 My Batch Info</b>\n\nBatch: <b>Sample Batch 2026-A (120h)</b>\nMentor: <b>Dr. Sample Mentor</b>\nSchedule: <b>Mon, Wed, Fri · 6:00 PM IST</b>`,
        faq: `<b>[DEMO PREVIEW] 💡 Quick FAQ</b>\n\nInstant answers for 30/30/60 split, proof uploads, logbook PDF, class schedule, and revoking unverified entries.`,
      };
      await ctx
        .editMessageText(
          previews[sub] || previews.progress,
          { parse_mode: "HTML", reply_markup: demoStudentMenuKeyboard() }
        )
        .catch(() => {});
      return;
    }

    if (data === "rev:queue" && (user.role === "MENTOR" || user.role === "ADMIN")) return showReviewQueue(ctx, scopedReviewer(ctx, user));
    if (data === "rev:doubts" && (user.role === "MENTOR" || user.role === "ADMIN")) return showOpenDoubts(ctx, scopedReviewer(ctx, user));
    if (data.startsWith("revq:noop:") || data.startsWith("revd:noop:")) return;
    if (data.startsWith("revq:pg:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const page = Number.parseInt(data.slice(8) || "0", 10) || 0;
      await renderQueueChannelList(ctx, scopedReviewer(ctx, user), page, true);
      return;
    }
    if (data.startsWith("revq:ch:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const parts = data.split(":");
      const chKey = parts[2];
      const idx = Number.parseInt(parts[3] || "0", 10) || 0;
      await renderQueueItem(ctx, scopedReviewer(ctx, user), chKey, idx);
      return;
    }
    if (data.startsWith("revd:pg:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const page = Number.parseInt(data.slice(8) || "0", 10) || 0;
      await renderDoubtsChannelList(ctx, scopedReviewer(ctx, user), page, true);
      return;
    }
    if (data.startsWith("revd:ch:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const parts = data.split(":");
      const chKey = parts[2];
      const idx = Number.parseInt(parts[3] || "0", 10) || 0;
      await renderDoubtItem(ctx, scopedReviewer(ctx, user), chKey, idx);
      return;
    }
    if (data === "rev:batches" && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      if (batches.length === 0) {
        await ctx.reply("No assigned batches found.", {
          reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode),
        });
        return;
      }
      const lines = await Promise.all(
        batches.map(async (b) => {
          const h = await adapter.getBatchHealth(b.id);
          const chLine = b.telegramChannelId
            ? `📺 ${escHtml(b.telegramChannelTitle || b.telegramChannelId)}`
            : `⚪ No channel linked`;
          const joinLine = b.joinRequestLink ? ` · 🔐 Join link ready` : ``;
          return `<b>${escHtml(b.name)}</b>\n   ${chLine}${joinLine}\n   Students: ${h?.studentCount ?? 0} · Pending: ${h?.pendingLogbooks ?? 0} · Doubts: ${h?.openDoubts ?? 0} · Verified: ${h?.verifiedHours ?? 0}h`;
        })
      );
      await ctx.reply(lines.join("\n\n"), {
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode),
      });
      return;
    }
    if (data === "rev:notice" && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      if (batches.length === 0) {
        await ctx.reply("No assigned batches found.", {
          reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode),
        });
        return;
      }
      const hasLinked = groupBatchesByChannel(batches).length > 0;
      const mode: "channel" | "batch" = hasLinked ? "channel" : "batch";
      await ctx.reply(
        mode === "channel"
          ? "📢 <b>Post Notice</b> — Pick a channel (default) or switch to <b>By Batch</b>:"
          : "📢 <b>Post Notice</b> — Pick a batch:",
        {
          parse_mode: "HTML",
          reply_markup: mentorNoticePickerKeyboard(batches, mode, 0),
        }
      );
      return;
    }
    if (data.startsWith("ntc:noop:") && (user.role === "MENTOR" || user.role === "ADMIN")) return;
    if (
      (data === "ntc:mode:channel" || data === "ntc:mode:batch" || data.startsWith("ntc:pg:")) &&
      (user.role === "MENTOR" || user.role === "ADMIN")
    ) {
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      let mode: "channel" | "batch" = "channel";
      let page = 0;
      if (data === "ntc:mode:batch") mode = "batch";
      else if (data === "ntc:mode:channel") mode = "channel";
      else {
        const parts = data.split(":");
        mode = parts[2] === "b" ? "batch" : "channel";
        page = Number.parseInt(parts[3] || "0", 10) || 0;
      }
      await ctx
        .editMessageText(
          mode === "channel"
            ? "📢 <b>Post Notice</b> — Pick a channel (default) or switch to <b>By Batch</b>:"
            : "📢 <b>Post Notice</b> — Pick a batch:",
          {
            parse_mode: "HTML",
            reply_markup: mentorNoticePickerKeyboard(batches, mode, page),
          }
        )
        .catch(() => {});
      return;
    }
    if (data.startsWith("ntc:ch:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const channelId = data.slice(7);
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      const ch = groupBatchesByChannel(batches).find((c) => c.channelId === channelId);
      if (!ch) return;
      ctx.session.flow = { kind: "notice_text", batchIds: ch.batches.map((b) => b.id), pin: false };
      await ctx.reply(
        `✍️ Notice for <b>${escHtml(ch.title)}</b> — send as:\n<code>Title | Message body</code>`,
        { parse_mode: "HTML", reply_markup: cancelKeyboard("notice") }
      );
      return;
    }
    if (data.startsWith("ntc:b:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const batchId = data.slice(6);
      const batch = await adapter.getBatchById(batchId);
      if (!batch) return;
      ctx.session.flow = { kind: "notice_text", batchIds: [batch.id], pin: false };
      await ctx.reply(
        `✍️ Notice for <b>${escHtml(batch.name)}</b> — send as:\n<code>Title | Message body</code>`,
        { parse_mode: "HTML", reply_markup: cancelKeyboard("notice") }
      );
      return;
    }
    if (data.startsWith("ntcbatch:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      ctx.session.flow = { kind: "notice_text", batchIds: [data.slice(9)], pin: false };
      await ctx.reply("✍️ Send your notice as:\n<code>Title | Message body</code>", {
        parse_mode: "HTML",
        reply_markup: cancelKeyboard("notice"),
      });
      return;
    }
    if (data === "rev:excel" && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      const hasLinked = groupBatchesByChannel(batches).length > 0;
      const mode: "channel" | "batch" = hasLinked ? "channel" : "batch";
      await ctx.reply(
        mode === "channel"
          ? "📊 <b>Batch Excel Export</b> — Pick a channel (default) or switch to <b>By Batch</b>:"
          : "📊 <b>Batch Excel Export</b> — Select a batch to export (.xlsx):",
        {
          parse_mode: "HTML",
          reply_markup: batchExcelPickerKeyboard(batches, mode, 0),
        }
      );
      return;
    }
    if (data.startsWith("xls:noop:") && (user.role === "MENTOR" || user.role === "ADMIN")) return;
    if (
      (data === "xls:mode:channel" || data === "xls:mode:batch" || data.startsWith("xls:pg:")) &&
      (user.role === "MENTOR" || user.role === "ADMIN")
    ) {
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      let mode: "channel" | "batch" = "channel";
      let page = 0;
      if (data === "xls:mode:batch") mode = "batch";
      else if (data === "xls:mode:channel") mode = "channel";
      else {
        const parts = data.split(":");
        mode = parts[2] === "b" ? "batch" : "channel";
        page = Number.parseInt(parts[3] || "0", 10) || 0;
      }
      await ctx
        .editMessageText(
          mode === "channel"
            ? "📊 <b>Batch Excel Export</b> — Pick a channel (default) or switch to <b>By Batch</b>:"
            : "📊 <b>Batch Excel Export</b> — Select a batch to export (.xlsx):",
          {
            parse_mode: "HTML",
            reply_markup: batchExcelPickerKeyboard(batches, mode, page),
          }
        )
        .catch(() => {});
      return;
    }
    if (data.startsWith("xls:ch:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const channelId = data.slice(7);
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      const ch = groupBatchesByChannel(batches).find((c) => c.channelId === channelId);
      if (!ch) return;
      const items = await Promise.all(
        ch.batches.map(async (b) => ({
          health: (await adapter.getBatchHealth(b.id))!,
          students: await adapter.listStudentsInBatch(b.id),
          entries: await adapter.listLogbooksForBatch(b.id),
        }))
      );
      const { buffer, filename } = generateAllBatchesRollupExcel(
        items.filter((i) => Boolean(i.health))
      );
      await ctx.replyWithDocument(new InputFile(buffer, filename), {
        caption: `📊 Channel Excel: ${ch.title} (${items.length} batch tab${items.length === 1 ? "" : "s"} + Overview)`,
        reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode),
      });
      return;
    }
    if (data.startsWith("xls:b:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const batchId = data.slice(6);
      const batch = await adapter.getBatchById(batchId);
      if (!batch) return;
      const eff = scopedReviewer(ctx, user);
      if (eff.role === "MENTOR" && batch.mentorId !== user.id) {
        await ctx.reply("⛔ Forbidden: You can only export your own assigned batches.");
        return;
      }
      const students = await adapter.listStudentsInBatch(batchId);
      const entries = await adapter.listLogbooksForBatch(batchId);
      const { buffer, filename } = generateBatchExcel(batch, students, entries);
      await ctx.replyWithDocument(new InputFile(buffer, filename), {
        caption: `📊 Export for ${batch.name} (${students.length} students, ${entries.length} entries)`,
        reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode),
      });
      return;
    }
    if (data.startsWith("xlsxbatch:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const batchId = data.slice(10);
      const batch = await adapter.getBatchById(batchId);
      if (!batch) return;
      if (user.role === "MENTOR" && batch.mentorId !== user.id) {
        await ctx.reply("⛔ Forbidden: You can only export your own assigned batches.");
        return;
      }
      const students = await adapter.listStudentsInBatch(batchId);
      const entries = await adapter.listLogbooksForBatch(batchId);
      const { buffer, filename } = generateBatchExcel(batch, students, entries);
      await ctx.replyWithDocument(new InputFile(buffer, filename), {
        caption: `📊 ${batch.name} (${students.length} students)`,
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    if (data === "rev:nudge" && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      const lines: string[] = [];
      let linkedTotal = 0;
      let unlinkedTotal = 0;
      for (const b of batches) {
        const h = await adapter.getBatchHealth(b.id);
        const ids = h?.inactiveStudentIds || [];
        if (ids.length === 0) continue;
        const names: string[] = [];
        for (const sid of ids) {
          const s = await adapter.findUserById(sid);
          if (s?.telegramChatId) {
            linkedTotal += 1;
            names.push(`${escHtml(s.name)}`);
          } else {
            unlinkedTotal += 1;
            names.push(`${escHtml(s?.name || sid)} <i>(unlinked)</i>`);
          }
        }
        const label = b.telegramChannelTitle || b.name;
        lines.push(`• <b>${escHtml(label)}</b> (${ids.length})\n  └ ${names.slice(0, 12).join(", ")}${names.length > 12 ? ` +${names.length - 12} more` : ""}`);
      }
      if (lines.length === 0) {
        await ctx.reply("🎉 No inactive students (0 entries in last 7 days) across your batches!", {
          reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode),
        });
        return;
      }
      const kb = new InlineKeyboard()
        .text(`✅ Send Nudge (${linkedTotal})`, "rev:nudge:go")
        .text("✖ Cancel", "flow:cancel");
      await ctx.reply(
        [
          `<b>🔔 Inactive Students (0 entries in last 7 days)</b>`,
          ``,
          ...lines,
          ``,
          `<i>Will DM <b>${linkedTotal}</b> linked student(s) (${unlinkedTotal} unlinked skipped).</i>`,
        ].join("\n"),
        { parse_mode: "HTML", reply_markup: kb }
      );
      return;
    }
    if (data === "rev:nudge:go" && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      let nudged = 0;
      let unlinked = 0;
      for (const b of batches) {
        const h = await adapter.getBatchHealth(b.id);
        for (const sid of h?.inactiveStudentIds || []) {
          const s = await adapter.findUserById(sid);
          if (s?.telegramChatId) {
            await bot.api
              .sendMessage(
                s.telegramChatId,
                `⏰ <b>Friendly Reminder</b>\n\nYou haven't logged internship hours in the past 7 days for <b>${escHtml(b.name)}</b>.\nTap /start to log your hours!`,
                { parse_mode: "HTML" }
              )
              .catch(() => {});
            nudged += 1;
          } else unlinked += 1;
        }
      }
      await ctx
        .editMessageText(`🔔 Sent reminders to <b>${nudged}</b> inactive student(s). (${unlinked} unlinked skipped.)`, {
          parse_mode: "HTML",
        })
        .catch(() => {});
      await ctx.reply("Choose your next action:", {
        reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode),
      });
      return;
    }

    if (data.startsWith("vfy:ok:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const res = await adapter.verifyLogbookEntry({ entryId: data.slice(7), reviewer: user, status: "VERIFIED" });
      if ("error" in res) {
        await ctx.reply(`⛔ ${res.error}`);
        return;
      }
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
      await ctx.reply(`✅ Verified <b>${res.entry.hoursCompleted}h</b> entry.`, {
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard(user.role),
      });
      const stu = await adapter.findUserById(res.entry.userId);
      if (stu?.telegramChatId) {
        await bot.api
          .sendMessage(
            stu.telegramChatId,
            `✅ <b>Entry Verified!</b>\nYour <b>${res.entry.hoursCompleted}h</b> (${PART_LABELS[res.entry.activityType]}) entry was verified by ${escHtml(user.name)}.`,
            { parse_mode: "HTML" }
          )
          .catch(() => {});
      }
      return;
    }
    if (data.startsWith("vfy:rev:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      ctx.session.flow = { kind: "revision_note", entryId: data.slice(8) };
      await ctx.reply("⚠️ Type a short note telling the student what needs revision:", {
        reply_markup: cancelKeyboard("revision_note"),
      });
      return;
    }
    if (data.startsWith("dbt:reply:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      ctx.session.flow = { kind: "doubt_reply", doubtId: data.slice(10) };
      await ctx.reply(
        "💬 Reply now — you can send:\n• <b>Text</b>\n• <b>Voice note</b> / audio\n• <b>Photo</b>\n• <b>Document / PDF</b>",
        { parse_mode: "HTML", reply_markup: cancelKeyboard("doubt_reply") }
      );
      return;
    }

    if (data === "bcast:send" || data === "bcast:edit") {
      if (user.role !== "ADMIN" && user.role !== "MENTOR") return;
      if (data === "bcast:edit") {
        const flow = ctx.session.flow;
        if (flow.kind !== "notice_confirm") {
          await ctx.reply("No pending broadcast draft.", {
            reply_markup: mainMenuKeyboard(user.role),
          });
          return;
        }
        ctx.session.flow = { kind: "notice_text", batchIds: flow.batchIds, pin: flow.pin };
        await ctx.reply(
          "✏️ Send the updated message as:\n<code>Title | Message body</code>",
          { parse_mode: "HTML", reply_markup: cancelKeyboard("broadcast") }
        );
        return;
      }
      const flow = ctx.session.flow;
      if (flow.kind !== "notice_confirm") {
        await ctx.reply("No pending broadcast draft. Tap Broadcast to start again.", {
          reply_markup: mainMenuKeyboard(user.role),
        });
        return;
      }
      const targetBatches = (
        await Promise.all(flow.batchIds.map((id) => adapter.getBatchById(id)))
      ).filter((b): b is NonNullable<typeof b> => Boolean(b));

      await adapter.recordNotice({
        sender: user,
        title: flow.title,
        body: flow.body,
        targetBatchIds: targetBatches.map((b) => b.id),
        pinned: flow.pin,
      });
      const res = await broadcastToBatches({
        bot,
        adapter,
        batches: targetBatches,
        title: flow.title,
        body: flow.body,
        senderName: user.name,
        senderRole: user.role,
        pin: flow.pin,
      });
      ctx.session.flow = { kind: "idle" };
      const errText =
        res.errors.length > 0
          ? `\n\n⚠️ <b>Errors (${res.errors.length}):</b>\n${res.errors.map((e) => `• ${escHtml(e)}`).join("\n")}`
          : "";
      await ctx
        .editMessageText(
          `📢 Notice saved &amp; posted to <b>${res.sentCount}</b> channel(s).${
            res.skippedCount > 0 ? ` (${res.skippedCount} unlinked.)` : ""
          }${errText}`,
          { parse_mode: "HTML" }
        )
        .catch(() => {});
      await ctx.reply("Choose your next action:", {
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }

    const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const formatScheduleDays = (days: number[]) =>
      days.length === 0
        ? "None selected"
        : [...days]
            .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
            .map((d) => DAY_SHORT[d] || String(d))
            .join(", ");

    const formatClassRemindDetailHtml = (
      ch: { channelId: string; title: string; batches: Array<{ name: string }> },
      sch: { daysOfWeek: number[]; timeIst: string; customMessage?: string | null; enabled: boolean }
    ) =>
      [
        `<b>🔔 Class Reminder Schedule</b>`,
        `Channel: <b>${escHtml(ch.title)}</b>`,
        `Batches: ${ch.batches.map((b) => escHtml(b.name)).join(", ")}`,
        ``,
        `• Status: <b>${sch.enabled ? "🟢 Auto ON" : "⚪ Auto OFF"}</b>`,
        `• Days: <b>${escHtml(formatScheduleDays(sch.daysOfWeek))}</b>`,
        `• Time: <b>${escHtml(sch.timeIst)} IST</b>`,
        `• Message: ${sch.customMessage ? escHtml(sch.customMessage) : "<i>Default class reminder</i>"}`,
        ``,
        `<i>Auto-sends every selected day at ${escHtml(sch.timeIst)} IST. Or tap 30m / 10m / LIVE below to send now:</i>`,
      ].join("\n");

    const getOrDefaultSchedule = async (channelId: string) =>
      (await adapter.getChannelSchedule(channelId)) || {
        channelId,
        daysOfWeek: [1, 3, 5],
        timeIst: "18:00",
        customMessage: null,
        enabled: false,
      };

    if (data === "adm:classremind" && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      const channels = groupBatchesByChannel(batches);
      if (channels.length === 0) {
        await ctx.reply("No Telegram channels are linked to your assigned batches yet.", {
          parse_mode: "HTML",
          reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode),
        });
        return;
      }
      await ctx.reply(
        "<b>🔔 Class Reminders</b>\nPick a channel to set auto reminder schedule (days, time, custom message) or send now:",
        {
          parse_mode: "HTML",
          reply_markup: classRemindChannelKeyboard(batches, 0),
        }
      );
      return;
    }
    if (data.startsWith("crmd:noop:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      return;
    }
    if (data.startsWith("crmd:pg:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const page = Number.parseInt(data.slice(8) || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      await ctx
        .editMessageText(
          "<b>🔔 Class Reminders</b>\nPick a channel to set auto reminder schedule (days, time, custom message) or send now:",
          {
            parse_mode: "HTML",
            reply_markup: classRemindChannelKeyboard(batches, page),
          }
        )
        .catch(() => {});
      return;
    }
    if (data.startsWith("crmd:ch:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const parts = data.split(":");
      const channelId = parts[2];
      const page = Number.parseInt(parts[3] || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      const ch = groupBatchesByChannel(batches).find((c) => c.channelId === channelId);
      if (!ch) return;
      const sch = await getOrDefaultSchedule(channelId);
      await ctx
        .editMessageText(formatClassRemindDetailHtml(ch, sch), {
          parse_mode: "HTML",
          reply_markup: classRemindDetailKeyboard(channelId, sch.enabled, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("crmd:tog:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const parts = data.split(":");
      const channelId = parts[2];
      const page = Number.parseInt(parts[3] || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      const ch = groupBatchesByChannel(batches).find((c) => c.channelId === channelId);
      if (!ch) return;
      const sch = await getOrDefaultSchedule(channelId);
      const updated = await adapter.upsertChannelSchedule({ ...sch, enabled: !sch.enabled });
      await ctx
        .editMessageText(formatClassRemindDetailHtml(ch, updated), {
          parse_mode: "HTML",
          reply_markup: classRemindDetailKeyboard(channelId, updated.enabled, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("crmd:days:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const parts = data.split(":");
      const channelId = parts[2];
      const page = Number.parseInt(parts[3] || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      if (!groupBatchesByChannel(batches).some((c) => c.channelId === channelId)) return;
      const sch = await getOrDefaultSchedule(channelId);
      await ctx
        .editMessageText("🗓 <b>Select days of the week</b> for auto class reminders, then tap <b>Done</b>:", {
          parse_mode: "HTML",
          reply_markup: classRemindDaysKeyboard(channelId, sch.daysOfWeek, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("crmd:d:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const parts = data.split(":");
      const channelId = parts[2];
      const dayNum = Number.parseInt(parts[3], 10);
      const page = Number.parseInt(parts[4] || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      if (!groupBatchesByChannel(batches).some((c) => c.channelId === channelId)) return;
      const sch = await getOrDefaultSchedule(channelId);
      const set = new Set(sch.daysOfWeek);
      if (set.has(dayNum)) set.delete(dayNum);
      else set.add(dayNum);
      const updated = await adapter.upsertChannelSchedule({
        ...sch,
        daysOfWeek: Array.from(set),
      });
      await ctx
        .editMessageReplyMarkup({
          reply_markup: classRemindDaysKeyboard(channelId, updated.daysOfWeek, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("crmd:time:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const parts = data.split(":");
      const channelId = parts[2];
      const page = Number.parseInt(parts[3] || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      if (!groupBatchesByChannel(batches).some((c) => c.channelId === channelId)) return;
      ctx.session.flow = { kind: "class_remind_time", channelId, page };
      await ctx.reply(
        "⏰ Send the reminder time in <b>24-hour IST format</b> (<code>HH:mm</code>), e.g. <code>18:30</code> or <code>09:00</code>:",
        { parse_mode: "HTML", reply_markup: cancelKeyboard("general") }
      );
      return;
    }
    if (data.startsWith("crmd:msg:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const parts = data.split(":");
      const channelId = parts[2];
      const page = Number.parseInt(parts[3] || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      if (!groupBatchesByChannel(batches).some((c) => c.channelId === channelId)) return;
      ctx.session.flow = { kind: "class_remind_msg", channelId, page };
      await ctx.reply(
        "💬 Send your <b>custom reminder message</b> (or send <code>clear</code> to reset to default):",
        { parse_mode: "HTML", reply_markup: cancelKeyboard("general") }
      );
      return;
    }
    if (data.startsWith("crmd:now:") && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const parts = data.split(":");
      const channelId = parts[2];
      const mins = Number.parseInt(parts[3] || "30", 10);
      const batches = await adapter.listBatchesForUser(scopedReviewer(ctx, user));
      const ch = groupBatchesByChannel(batches).find((c) => c.channelId === channelId);
      if (!ch) return;
      const sch = await getOrDefaultSchedule(channelId);
      const res = await sendScheduledClassReminderToChannel({
        bot,
        channelId,
        channelTitle: ch.title,
        timeIst: sch.timeIst,
        customMessage: sch.customMessage,
        minutesBefore: mins,
      });
      await ctx.reply(
        res.ok
          ? `🔔 Reminder (${mins <= 0 ? "LIVE" : `${mins}m`}) posted to <b>${escHtml(ch.title)}</b>!`
          : `⚠️ ${escHtml(res.reason || "Failed")}`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode) }
      );
      return;
    }

    // ── Admin Command Center ───────────────────────────────────────────────
    if (user.role !== "ADMIN") return;

    if (data === "adm:ops") {
      await showOpsDashboard(ctx, "detailed");
      return;
    }
    if (data === "adm:ops:compact") {
      await showOpsDashboard(ctx, "compact");
      return;
    }
    if (data.startsWith("opsbatch:")) {
      const batchId = data.slice(9);
      const h = await adapter.getBatchHealth(batchId);
      if (!h) {
        await ctx.reply("Batch not found.");
        return;
      }
      const kb = new InlineKeyboard();
      if (h.inactiveStudentIds.length > 0) {
        kb.text(`😴 View Inactive (${h.inactiveStudentIds.length})`, `inactbatch:${batchId}`).row();
      }
      kb.text("📊 Batch Excel", `xlsxbatch:${batchId}`)
        .text("← Back to Ops", "adm:ops:compact")
        .row()
        .text("🏠 Main Menu", "flow:cancel");
      await ctx.reply(formatSingleBatchOpsHtml(h), { parse_mode: "HTML", reply_markup: kb });
      return;
    }
    if (data === "adm:inactive") {
      const batches = await adapter.listBatchesForUser(user);
      if (batches.length === 1) {
        await showInactiveStudentsForBatch(ctx, batches[0].id);
        return;
      }
      await ctx.reply("😴 Pick a batch to view its exact inactive students (0 entries in last 7 days):", {
        reply_markup: batchPickerKeyboard(batches, "inactbatch", "menu_admin"),
      });
      return;
    }
    if (data.startsWith("inactbatch:")) {
      await showInactiveStudentsForBatch(ctx, data.slice(11));
      return;
    }
    if (data.startsWith("nudgebatch:")) {
      const batchId = data.slice(11);
      const health = await adapter.getBatchHealth(batchId);
      if (!health) return;
      let nudged = 0;
      let unlinked = 0;
      for (const sid of health.inactiveStudentIds) {
        const s = await adapter.findUserById(sid);
        if (s?.telegramChatId) {
          await bot.api
            .sendMessage(
              s.telegramChatId,
              `⏰ <b>Friendly Reminder</b>\n\nHi ${escHtml(s.name)}, you haven't logged internship hours in the last 7 days for <b>${escHtml(health.batch.name)}</b>.\nTap /start → <b>Log Hours</b> to update your logbook!`,
              { parse_mode: "HTML" }
            )
            .catch(() => {});
          nudged += 1;
        } else {
          unlinked += 1;
        }
      }
      await ctx.reply(
        `🔔 Nudged <b>${nudged}</b> inactive student(s) in <b>${escHtml(health.batch.name)}</b>.${
          unlinked > 0 ? `\n<i>(${unlinked} student(s) haven't linked Telegram yet.)</i>` : ""
        }`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return;
    }
    const formatLinkManagerHtml = (
      batches: Awaited<ReturnType<typeof adapter.listBatchesForUser>>,
      mode: "ch" | "dc",
      page: number
    ): string => {
      const isCh = mode === "ch";
      const totalPages = Math.max(1, Math.ceil(batches.length / LINK_MANAGER_PAGE_SIZE));
      const safePage = Math.max(0, Math.min(page, totalPages - 1));
      const slice = batches.slice(safePage * LINK_MANAGER_PAGE_SIZE, (safePage + 1) * LINK_MANAGER_PAGE_SIZE);
      const linkedCount = batches.filter((b) =>
        isCh ? Boolean(b.telegramChannelId) : Boolean(b.telegramDiscussionGroupId)
      ).length;

      const header = isCh
        ? `<b>📺 Link Channel Manager</b> (${linkedCount}/${batches.length} linked)`
        : `<b>💬 Link Discussion Manager</b> (${linkedCount}/${batches.length} linked)`;

      if (batches.length === 0) {
        return `${header}\n\n<i>No batches found.</i>`;
      }

      const lines = [
        header,
        `<i>Page ${safePage + 1} of ${totalPages} · Tap a batch to link, change, or remove.</i>`,
        ``,
      ];

      for (const b of slice) {
        const targetId = isCh ? b.telegramChannelId : b.telegramDiscussionGroupId;
        const targetTitle = isCh ? b.telegramChannelTitle : b.telegramDiscussionGroupTitle;
        if (targetId) {
          const titlePart =
            targetTitle && targetTitle !== targetId ? `${escHtml(targetTitle)} ` : "";
          lines.push(`• <b>${escHtml(b.name)}</b>\n  └ ✅ ${titlePart}(<code>${escHtml(targetId)}</code>)`);
        } else {
          lines.push(`• <b>${escHtml(b.name)}</b>\n  └ ⚪ Not linked`);
        }
      }
      return lines.join("\n");
    };

    const formatLinkBatchDetailHtml = (
      batch: NonNullable<Awaited<ReturnType<typeof adapter.getBatchById>>>,
      mode: "ch" | "dc"
    ): string => {
      const isCh = mode === "ch";
      const targetId = isCh ? batch.telegramChannelId : batch.telegramDiscussionGroupId;
      const targetTitle = isCh ? batch.telegramChannelTitle : batch.telegramDiscussionGroupTitle;
      const label = isCh ? "Telegram Channel" : "Discussion Group";
      const status = targetId
        ? `✅ ${
            targetTitle && targetTitle !== targetId ? `<b>${escHtml(targetTitle)}</b> ` : ""
          }(<code>${escHtml(targetId)}</code>)`
        : `⚪ Not linked`;

      return [
        `<b>${isCh ? "📺" : "💬"} ${escHtml(batch.name)}</b>`,
        `Current ${label}: ${status}`,
      ].join("\n");
    };

    if (data === "adm:link" || data === "adm:linkdisc") {
      const mode: "ch" | "dc" = data === "adm:link" ? "ch" : "dc";
      const batches = await adapter.listBatchesForUser(user);
      await ctx.reply(formatLinkManagerHtml(batches, mode, 0), {
        parse_mode: "HTML",
        reply_markup: linkManagerKeyboard(batches, mode, 0),
      });
      return;
    }
    if (data.startsWith("lnknoop:")) {
      return;
    }
    if (data.startsWith("lnkpg:")) {
      const [, modeRaw, pageRaw] = data.split(":");
      const mode: "ch" | "dc" = modeRaw === "dc" ? "dc" : "ch";
      const page = Number.parseInt(pageRaw || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(user);
      await ctx
        .editMessageText(formatLinkManagerHtml(batches, mode, page), {
          parse_mode: "HTML",
          reply_markup: linkManagerKeyboard(batches, mode, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("lnkv:")) {
      const parts = data.split(":");
      const mode: "ch" | "dc" = parts[1] === "dc" ? "dc" : "ch";
      const batchId = parts[2];
      const page = Number.parseInt(parts[3] || "0", 10) || 0;
      const batch = await adapter.getBatchById(batchId);
      if (!batch) {
        await ctx.reply("Batch not found.");
        return;
      }
      await ctx
        .editMessageText(formatLinkBatchDetailHtml(batch, mode), {
          parse_mode: "HTML",
          reply_markup: linkBatchDetailKeyboard(batch, mode, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("lnks:")) {
      const parts = data.split(":");
      const mode: "ch" | "dc" = parts[1] === "dc" ? "dc" : "ch";
      const batchId = parts[2];
      const batch = await adapter.getBatchById(batchId);
      if (!batch) return;
      if (mode === "ch") {
        ctx.session.flow = { kind: "link_channel", batchId: batch.id };
        await ctx.reply(
          `📺 Linking Channel for <b>${escHtml(batch.name)}</b>\n\nAdd <b>@${escHtml(config.botUsername)}</b> as Admin, then forward any post from it (or send <code>-100...</code> ID):`,
          { parse_mode: "HTML", reply_markup: cancelKeyboard("link_channel") }
        );
      } else {
        ctx.session.flow = { kind: "link_discussion", batchId: batch.id };
        await ctx.reply(
          `💬 Linking Discussion Group for <b>${escHtml(batch.name)}</b>\n\nSend the discussion group's numeric ID (run <code>/chatid</code> inside the group):`,
          { parse_mode: "HTML", reply_markup: cancelKeyboard("link_discussion") }
        );
      }
      return;
    }
    if (data.startsWith("lnkr:")) {
      const parts = data.split(":");
      const mode: "ch" | "dc" = parts[1] === "dc" ? "dc" : "ch";
      const batchId = parts[2];
      const page = Number.parseInt(parts[3] || "0", 10) || 0;
      const batch = await adapter.getBatchById(batchId);
      if (!batch) return;
      const isCh = mode === "ch";
      const targetId = isCh ? batch.telegramChannelId : batch.telegramDiscussionGroupId;
      const label = isCh ? "channel" : "discussion group";
      await ctx
        .editMessageText(
          `⚠️ Remove linked ${label} (<code>${escHtml(targetId || "")}</code>) from <b>${escHtml(batch.name)}</b>?\n\n<i>This only unlinks it in the bot — the Telegram ${label} itself is not deleted.</i>`,
          {
            parse_mode: "HTML",
            reply_markup: linkUnlinkConfirmKeyboard(batch.id, mode, page),
          }
        )
        .catch(() => {});
      return;
    }
    if (data.startsWith("lnkc:")) {
      const parts = data.split(":");
      const mode: "ch" | "dc" = parts[1] === "dc" ? "dc" : "ch";
      const batchId = parts[2];
      const page = Number.parseInt(parts[3] || "0", 10) || 0;
      const isCh = mode === "ch";
      const updated = isCh
        ? await adapter.unlinkBatchChannel(batchId)
        : await adapter.unlinkBatchDiscussionGroup(batchId);
      const batches = await adapter.listBatchesForUser(user);
      const note = updated
        ? `✅ Removed ${isCh ? "channel" : "discussion group"} from <b>${escHtml(updated.name)}</b>.\n\n`
        : "";
      await ctx
        .editMessageText(`${note}${formatLinkManagerHtml(batches, mode, page)}`, {
          parse_mode: "HTML",
          reply_markup: linkManagerKeyboard(batches, mode, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("linkbatch:")) {
      const batch = await adapter.getBatchById(data.slice(10));
      if (!batch) return;
      ctx.session.flow = { kind: "link_channel", batchId: batch.id };
      await ctx.reply(
        `📺 Linking Channel for <b>${escHtml(batch.name)}</b>\n\nAdd <b>@${escHtml(config.botUsername)}</b> as Admin, then forward any post from it (or send <code>-100...</code> ID):`,
        { parse_mode: "HTML", reply_markup: cancelKeyboard("link_channel") }
      );
      return;
    }
    if (data.startsWith("linkdisc:")) {
      ctx.session.flow = { kind: "link_discussion", batchId: data.slice(9) };
      await ctx.reply("Send the discussion group's numeric ID (run <code>/chatid</code> inside the group):", {
        parse_mode: "HTML",
        reply_markup: cancelKeyboard("link_discussion"),
      });
      return;
    }
    if (data === "adm:remove") {
      const batches = await adapter.listBatchesForUser(user);
      await ctx.reply("🚫 <b>Remove Student</b>\nSelect a batch:", {
        parse_mode: "HTML",
        reply_markup: removeBatchPickerKeyboard(batches, 0),
      });
      return;
    }
    if (data.startsWith("rmnoop:")) {
      return;
    }
    if (data.startsWith("rmpg:")) {
      const page = Number.parseInt(data.slice(5) || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(user);
      await ctx
        .editMessageText("🚫 <b>Remove Student</b>\nSelect a batch:", {
          parse_mode: "HTML",
          reply_markup: removeBatchPickerKeyboard(batches, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("rmb:") || data.startsWith("rmspg:")) {
      const parts = data.split(":");
      const batchId = parts[1];
      const spage = data.startsWith("rmspg:") ? Number.parseInt(parts[2] || "0", 10) || 0 : 0;
      const batch = await adapter.getBatchById(batchId);
      if (!batch) return;
      const students = await adapter.listStudentsInBatch(batchId);
      if (students.length === 0) {
        await ctx
          .editMessageText(`No students enrolled in <b>${escHtml(batch.name)}</b>.`, {
            parse_mode: "HTML",
            reply_markup: removeBatchPickerKeyboard(await adapter.listBatchesForUser(user), 0),
          })
          .catch(() => {});
        return;
      }
      await ctx
        .editMessageText(
          `🚫 <b>${escHtml(batch.name)}</b> (${students.length} students)\nPick the student to remove from this batch:`,
          {
            parse_mode: "HTML",
            reply_markup: removeStudentPickerKeyboard(students, batchId, spage),
          }
        )
        .catch(() => {});
      return;
    }
    if (data.startsWith("rms:")) {
      const [, batchId, studentId, pageRaw] = data.split(":");
      const page = Number.parseInt(pageRaw || "0", 10) || 0;
      const [batch, student] = await Promise.all([
        adapter.getBatchById(batchId),
        adapter.findUserById(studentId),
      ]);
      if (!batch || !student) return;
      await ctx
        .editMessageText(
          [
            `⚠️ <b>Confirm Remove Student</b>`,
            ``,
            `Student: <b>${escHtml(student.name)}</b> (${escHtml(student.phone)})`,
            `Batch: <b>${escHtml(batch.name)}</b>`,
            ``,
            `<i>Note: They will be removed from this batch (and kicked from the Telegram channel). Their account stays in the unassigned students list — you will have to reassign them later from the LMS.</i>`,
          ].join("\n"),
          {
            parse_mode: "HTML",
            reply_markup: removeStudentConfirmKeyboard(batchId, studentId, page),
          }
        )
        .catch(() => {});
      return;
    }
    if (data.startsWith("rmc:")) {
      const [, batchId, studentId] = data.split(":");
      const batch = await adapter.getBatchById(batchId);
      if (!batch) return;
      const { user: removed, invitesToRevoke } = await adapter.removeStudentFromBatch(studentId, batchId);
      const chRes = await revokeAndKickFromBatchChannel({
        bot,
        batch,
        telegramUserId: removed?.telegramUserId,
        inviteLinks: invitesToRevoke.map((i) => i.inviteLink),
      });
      const notesText =
        chRes.notes.length > 0
          ? `\n• Notes: ${chRes.notes.map((n) => escHtml(n)).join(" · ")}`
          : "";
      await ctx
        .editMessageText(
          [
            `🚫 Removed <b>${escHtml(removed?.name || studentId)}</b> from <b>${escHtml(batch.name)}</b>.`,
            `• Revoked invites: <b>${chRes.revokedLinks}</b> · Kicked from channel: <b>${chRes.kicked ? "Yes" : "No"}</b>${notesText}`,
            ``,
            `<i>Their account is still safe in the unassigned students list — reassign from the LMS anytime.</i>`,
          ].join("\n"),
          { parse_mode: "HTML" }
        )
        .catch(() => {});
      await ctx.reply("Choose your next action:", {
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    const formatVerifiedJoinListHtml = (
      batches: Awaited<ReturnType<typeof adapter.listBatchesForUser>>,
      page = 0
    ): string => {
      const channels = groupBatchesByChannel(batches);
      if (channels.length === 0) {
        return "<b>🔐 Phone-Verified Join Link</b>\n\nNo Telegram channels are linked yet. Use <b>Link Channel</b> first.";
      }
      const pageSize = 5;
      const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
      const safePage = Math.max(0, Math.min(page, totalPages - 1));
      const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);
      const lines = [
        `<b>🔐 Phone-Verified Join Link</b> (${channels.length} channel${channels.length === 1 ? "" : "s"})`,
        `<i>Pick a channel to view or regenerate its reusable verified join link:</i>`,
        ``,
      ];
      for (const ch of slice) {
        const bNames = ch.batches.map((b) => escHtml(b.name)).join(", ");
        const hasLink = ch.batches.some((b) => Boolean(b.joinRequestLink));
        lines.push(`• <b>${escHtml(ch.title)}</b> ${hasLink ? "✅" : "⚪"}\n  └ ${bNames}`);
      }
      return lines.join("\n");
    };

    if (data === "adm:joinlink") {
      const batches = await adapter.listBatchesForUser(user);
      const channels = groupBatchesByChannel(batches);
      if (channels.length === 0) {
        await ctx.reply(formatVerifiedJoinListHtml(batches, 0), {
          parse_mode: "HTML",
          reply_markup: mainMenuKeyboard(user.role),
        });
        return;
      }
      await ctx.reply(formatVerifiedJoinListHtml(batches, 0), {
        parse_mode: "HTML",
        reply_markup: verifiedJoinChannelKeyboard(batches, 0),
      });
      return;
    }
    if (data.startsWith("vjnoop:") || data.startsWith("vjm:noop:")) {
      return;
    }
    if (data === "vjall" || data === "vjm:go") {
      const batches = await adapter.listBatchesForUser(user);
      const allChannels = groupBatchesByChannel(batches);
      const targets =
        data === "vjall"
          ? allChannels
          : allChannels.filter((c) => ctx.session.vjSelectedChannelIds.includes(c.channelId));
      if (targets.length === 0) {
        await ctx.reply(
          data === "vjall" ? "No Telegram channels are linked yet." : "Select at least 1 channel."
        );
        return;
      }
      const lines: string[] = [
        `<b>🔐 Phone-Verified Join Links (${targets.length} channel${targets.length === 1 ? "" : "s"})</b>`,
        ``,
      ];
      for (const ch of targets) {
        let link = ch.batches.find((b) => Boolean(b.joinRequestLink))?.joinRequestLink || null;
        if (!link) {
          const res = await createVerifiedJoinRequestLink({ bot, batch: ch.batches[0] });
          if (res.ok) {
            link = res.link;
            for (const b of ch.batches) {
              await adapter.setBatchJoinRequestLink(b.id, link);
            }
          } else {
            lines.push(`• <b>${escHtml(ch.title)}</b>\n  └ ⚠️ ${escHtml(res.reason)}`);
            continue;
          }
        }
        lines.push(`• <b>${escHtml(ch.title)}</b>\n  └ ${link}`);
      }
      await ctx.reply(lines.join("\n"), {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    if (data === "vjm:open" || data.startsWith("vjm:pg:")) {
      const batches = await adapter.listBatchesForUser(user);
      const channels = groupBatchesByChannel(batches);
      if (data === "vjm:open") {
        ctx.session.vjSelectedChannelIds = channels.map((c) => c.channelId);
        ctx.session.vjPage = 0;
      } else {
        ctx.session.vjPage = Number.parseInt(data.slice(7) || "0", 10) || 0;
      }
      await ctx
        .editMessageText(
          "<b>🔐 Verified Join Links — Multi-Select</b>\nPick channels to generate/fetch links for:",
          {
            parse_mode: "HTML",
            reply_markup: verifiedJoinMultiSelectKeyboard(
              batches,
              ctx.session.vjSelectedChannelIds,
              ctx.session.vjPage
            ),
          }
        )
        .catch(() => {});
      return;
    }
    if (data === "vjm:all" || data === "vjm:clr" || data.startsWith("vjm:tog:")) {
      const batches = await adapter.listBatchesForUser(user);
      const channels = groupBatchesByChannel(batches);
      if (data === "vjm:all") {
        ctx.session.vjSelectedChannelIds = channels.map((c) => c.channelId);
      } else if (data === "vjm:clr") {
        ctx.session.vjSelectedChannelIds = [];
      } else {
        const chId = data.slice(8);
        const set = new Set(ctx.session.vjSelectedChannelIds);
        if (set.has(chId)) set.delete(chId);
        else set.add(chId);
        ctx.session.vjSelectedChannelIds = Array.from(set);
      }
      await ctx
        .editMessageReplyMarkup({
          reply_markup: verifiedJoinMultiSelectKeyboard(
            batches,
            ctx.session.vjSelectedChannelIds,
            ctx.session.vjPage
          ),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("vjpg:")) {
      const page = Number.parseInt(data.slice(5) || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(user);
      await ctx
        .editMessageText(formatVerifiedJoinListHtml(batches, page), {
          parse_mode: "HTML",
          reply_markup: verifiedJoinChannelKeyboard(batches, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("vjch:") || data.startsWith("vjregen:")) {
      const isRegen = data.startsWith("vjregen:");
      const parts = data.split(":");
      const channelId = parts[1];
      const page = Number.parseInt(parts[2] || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(user);
      const ch = groupBatchesByChannel(batches).find((c) => c.channelId === channelId);
      if (!ch) {
        await ctx.reply("Channel not found or no longer linked.", {
          reply_markup: mainMenuKeyboard(user.role),
        });
        return;
      }
      const primaryBatch = ch.batches[0];
      let link = isRegen ? null : ch.batches.find((b) => Boolean(b.joinRequestLink))?.joinRequestLink || null;

      if (isRegen) {
        const oldLinks = new Set(
          ch.batches.map((b) => b.joinRequestLink).filter((l): l is string => Boolean(l))
        );
        for (const oldLink of oldLinks) {
          await bot.api.revokeChatInviteLink(channelId, oldLink).catch(() => {});
        }
      }

      if (!link) {
        const res = await createVerifiedJoinRequestLink({ bot, batch: primaryBatch });
        if (!res.ok) {
          await ctx.reply(`⚠️ ${res.reason}`, { reply_markup: mainMenuKeyboard(user.role) });
          return;
        }
        link = res.link;
        for (const b of ch.batches) {
          await adapter.setBatchJoinRequestLink(b.id, link);
        }
      }

      const bNames = ch.batches.map((b) => escHtml(b.name)).join(", ");
      const msg = [
        `🔐 <b>Phone-Verified Join Link</b>${isRegen ? " (Regenerated)" : ""}`,
        `Channel: <b>${escHtml(ch.title)}</b>`,
        `Batches: ${bNames}`,
        ``,
        `• Clickers request to join → bot verifies phone number.`,
        `• Enrolled → Auto-approved! Outsider → Auto-declined!`,
        ``,
        link,
      ].join("\n");

      await ctx
        .editMessageText(msg, {
          parse_mode: "HTML",
          reply_markup: verifiedJoinDetailKeyboard(channelId, page),
        })
        .catch(async () => {
          await ctx.reply(msg, {
            parse_mode: "HTML",
            reply_markup: verifiedJoinDetailKeyboard(channelId, page),
          });
        });
      return;
    }
    if (data.startsWith("vjbatch:")) {
      const batch = await adapter.getBatchById(data.slice(8));
      if (!batch) return;
      let link = batch.joinRequestLink || null;
      if (!link) {
        const res = await createVerifiedJoinRequestLink({ bot, batch });
        if (!res.ok) {
          await ctx.reply(`⚠️ ${res.reason}`, { reply_markup: mainMenuKeyboard(user.role) });
          return;
        }
        link = res.link;
        await adapter.setBatchJoinRequestLink(batch.id, link);
      }
      await ctx.reply(
        `🔐 <b>Phone-Verified Join Link</b>\nBatch: <b>${escHtml(batch.name)}</b>\n\n• Clickers request to join → bot verifies phone number.\n• Enrolled → Auto-approved! Outsider → Auto-declined!\n\n${link}`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return;
    }
    const formatOneTimeInviteHtml = (
      batches: Awaited<ReturnType<typeof adapter.listBatchesForUser>>,
      page = 0
    ): string => {
      const channels = groupBatchesByChannel(batches);
      if (channels.length === 0) {
        return "<b>🎟 1-Time Invite Link</b>\n\nNo Telegram channels are linked yet. Use <b>Link Channel</b> first.";
      }
      const pageSize = 5;
      const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
      const safePage = Math.max(0, Math.min(page, totalPages - 1));
      const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);
      const lines = [
        `<b>🎟 1-Time Invite Link</b> (single-use, valid 7 days)`,
        `<i>Pick a channel (note: skips phone verification — use for manual exceptions only):</i>`,
        ``,
      ];
      for (const ch of slice) {
        const bNames = ch.batches.map((b) => escHtml(b.name)).join(", ");
        lines.push(`• <b>${escHtml(ch.title)}</b>\n  └ ${bNames}`);
      }
      return lines.join("\n");
    };

    if (data === "adm:invite") {
      const batches = await adapter.listBatchesForUser(user);
      const channels = groupBatchesByChannel(batches);
      if (channels.length === 0) {
        await ctx.reply(formatOneTimeInviteHtml(batches, 0), {
          parse_mode: "HTML",
          reply_markup: mainMenuKeyboard(user.role),
        });
        return;
      }
      await ctx.reply(formatOneTimeInviteHtml(batches, 0), {
        parse_mode: "HTML",
        reply_markup: oneTimeInviteChannelKeyboard(batches, 0),
      });
      return;
    }
    if (data.startsWith("invnoop:")) {
      return;
    }
    if (data.startsWith("invpg:")) {
      const page = Number.parseInt(data.slice(6) || "0", 10) || 0;
      const batches = await adapter.listBatchesForUser(user);
      await ctx
        .editMessageText(formatOneTimeInviteHtml(batches, page), {
          parse_mode: "HTML",
          reply_markup: oneTimeInviteChannelKeyboard(batches, page),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("invch:")) {
      const channelId = data.slice(6);
      const batches = await adapter.listBatchesForUser(user);
      const ch = groupBatchesByChannel(batches).find((c) => c.channelId === channelId);
      if (!ch) {
        await ctx.reply("Channel not found or no longer linked.", {
          reply_markup: mainMenuKeyboard(user.role),
        });
        return;
      }
      const primaryBatch = ch.batches[0];
      const res = await createSingleUseInvite({ bot, batch: primaryBatch });
      if (!res.ok) {
        await ctx.reply(`⚠️ ${res.reason}`, { reply_markup: mainMenuKeyboard(user.role) });
        return;
      }
      await adapter.recordInvite({ batchId: primaryBatch.id, inviteLink: res.link, createdBy: user.id });
      await ctx.reply(
        `🎟 <b>Single-Use Invite Link</b> (expires in 7 days)\nChannel: <b>${escHtml(ch.title)}</b>\n\n${res.link}`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return;
    }
    if (data.startsWith("invbatch:")) {
      const batch = await adapter.getBatchById(data.slice(9));
      if (!batch) return;
      const res = await createSingleUseInvite({ bot, batch });
      if (!res.ok) {
        await ctx.reply(`⚠️ ${res.reason}`, { reply_markup: mainMenuKeyboard(user.role) });
        return;
      }
      await adapter.recordInvite({ batchId: batch.id, inviteLink: res.link, createdBy: user.id });
      await ctx.reply(`🎟 <b>Single-Use Invite Link</b>\n${res.link}`, {
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    if (data === "adm:unlinked") {
      await ctx.reply(
        "<b>🩺 Unlinked Tracker</b>\nChoose which unlinked users to export to Excel (includes Channel Name &amp; Verified Join Link):",
        {
          parse_mode: "HTML",
          reply_markup: unlinkedScopeKeyboard(),
        }
      );
      return;
    }
    if (data === "unlk:all") {
      const tracker = await adapter.getUnlinkedTracker();
      const { buffer, filename } = generateUnlinkedTrackerExcel(tracker);
      await ctx.replyWithDocument(new InputFile(buffer, filename), {
        caption: `🩺 All Unlinked — Mentors: ${tracker.mentors.length} · Students: ${tracker.students.length}`,
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    if (data.startsWith("unlk:noop:")) {
      return;
    }
    if (data.startsWith("unlk:sel:") || data.startsWith("unlk:pg:")) {
      const batches = await adapter.listBatchesForUser(user);
      const channels = groupBatchesByChannel(batches);
      if (channels.length === 0) {
        await ctx.reply("No Telegram channels are linked yet. Use <b>All Channels &amp; Unlinked</b> or link a channel first.", {
          parse_mode: "HTML",
          reply_markup: mainMenuKeyboard(user.role),
        });
        return;
      }
      if (data.startsWith("unlk:sel:")) {
        ctx.session.unlinkedSelectedChannelIds = channels.map((c) => c.channelId);
        ctx.session.unlinkedPage = 0;
      } else {
        ctx.session.unlinkedPage = Number.parseInt(data.slice(8) || "0", 10) || 0;
      }
      await ctx
        .editMessageText(
          "<b>🩺 Unlinked Tracker</b>\nSelect one or more channels to export:",
          {
            parse_mode: "HTML",
            reply_markup: unlinkedChannelSelectorKeyboard(
              batches,
              ctx.session.unlinkedSelectedChannelIds,
              ctx.session.unlinkedPage
            ),
          }
        )
        .catch(() => {});
      return;
    }
    if (data === "unlk:sall" || data === "unlk:clr" || data.startsWith("unlk:tog:")) {
      const batches = await adapter.listBatchesForUser(user);
      const channels = groupBatchesByChannel(batches);
      if (data === "unlk:sall") {
        ctx.session.unlinkedSelectedChannelIds = channels.map((c) => c.channelId);
      } else if (data === "unlk:clr") {
        ctx.session.unlinkedSelectedChannelIds = [];
      } else {
        const chId = data.slice(9);
        const set = new Set(ctx.session.unlinkedSelectedChannelIds);
        if (set.has(chId)) set.delete(chId);
        else set.add(chId);
        ctx.session.unlinkedSelectedChannelIds = Array.from(set);
      }
      await ctx
        .editMessageReplyMarkup({
          reply_markup: unlinkedChannelSelectorKeyboard(
            batches,
            ctx.session.unlinkedSelectedChannelIds,
            ctx.session.unlinkedPage
          ),
        })
        .catch(() => {});
      return;
    }
    if (data === "unlk:go") {
      if (ctx.session.unlinkedSelectedChannelIds.length === 0) {
        await ctx.reply("Select at least 1 channel.");
        return;
      }
      const tracker = await adapter.getUnlinkedTracker(ctx.session.unlinkedSelectedChannelIds);
      const { buffer, filename } = generateUnlinkedTrackerExcel(tracker);
      await ctx.replyWithDocument(new InputFile(buffer, filename), {
        caption: `🩺 Selected Channels (${ctx.session.unlinkedSelectedChannelIds.length}) — Unlinked Mentors: ${tracker.mentors.length} · Students: ${tracker.students.length}`,
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    if (data === "adm:rollup") {
      const batches = await adapter.listBatchesForUser(user);
      const items = await Promise.all(
        batches.map(async (b) => ({
          health: (await adapter.getBatchHealth(b.id))!,
          students: await adapter.listStudentsInBatch(b.id),
          entries: await adapter.listLogbooksForBatch(b.id),
        }))
      );
      const { buffer, filename } = generateAllBatchesRollupExcel(items.filter((i) => Boolean(i.health)));
      await ctx.replyWithDocument(new InputFile(buffer, filename), {
        caption: `📑 All-Batches Rollup (${items.length} batch tab(s) + Overview)`,
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    if (data.startsWith("cremind:")) {
      const batch = await adapter.getBatchById(data.slice(8));
      if (!batch) return;
      const res = await sendClassReminderToBatch({ bot, batch, minutesBefore: 30 });
      await ctx.reply(res.ok ? `🔔 Reminder posted to ${escHtml(batch.name)}!` : `⚠️ ${res.reason}`, {
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    const getWeeklyNudgeCfg = async () =>
      (await adapter.getBotSetting<{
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

    const formatWeeklyNudgeHtml = (cfg: {
      enabled: boolean;
      dayOfWeek: number;
      timeIst: string;
      minHours: number;
    }) =>
      [
        `<b>⏰ Weekly Logbook Nudge</b>`,
        ``,
        `• Auto Status: <b>${cfg.enabled ? "🟢 ON" : "⚪ OFF"}</b>`,
        `• Day: <b>${DAY_SHORT[cfg.dayOfWeek] || "Sat"}</b>`,
        `• Time: <b>${escHtml(cfg.timeIst)} IST</b>`,
        `• Weekly Target: <b>${cfg.minHours}h / week</b>`,
        ``,
        `<i>Students with less than <b>${cfg.minHours}h</b> logged in the last 7 days receive a DM reminder, plus a post goes to every linked channel.</i>`,
      ].join("\n");

    if (data === "adm:weekly" || data === "wn:open") {
      const cfg = await getWeeklyNudgeCfg();
      const text = formatWeeklyNudgeHtml(cfg);
      if (data === "wn:open") {
        await ctx
          .editMessageText(text, {
            parse_mode: "HTML",
            reply_markup: weeklyNudgeSettingsKeyboard(cfg.enabled),
          })
          .catch(() => {});
      } else {
        await ctx.reply(text, {
          parse_mode: "HTML",
          reply_markup: weeklyNudgeSettingsKeyboard(cfg.enabled),
        });
      }
      return;
    }
    if (data === "wn:tog") {
      const cfg = await getWeeklyNudgeCfg();
      const next = { ...cfg, enabled: !cfg.enabled };
      await adapter.setBotSetting("weekly_nudge_config", next);
      await ctx
        .editMessageText(formatWeeklyNudgeHtml(next), {
          parse_mode: "HTML",
          reply_markup: weeklyNudgeSettingsKeyboard(next.enabled),
        })
        .catch(() => {});
      return;
    }
    if (data === "wn:day") {
      const cfg = await getWeeklyNudgeCfg();
      await ctx
        .editMessageText("🗓 <b>Choose the weekly nudge day:</b>", {
          parse_mode: "HTML",
          reply_markup: weeklyNudgeDayKeyboard(cfg.dayOfWeek),
        })
        .catch(() => {});
      return;
    }
    if (data.startsWith("wn:d:")) {
      const dayOfWeek = Number.parseInt(data.slice(5), 10);
      const cfg = await getWeeklyNudgeCfg();
      const next = { ...cfg, dayOfWeek: Number.isFinite(dayOfWeek) ? dayOfWeek : 6 };
      await adapter.setBotSetting("weekly_nudge_config", next);
      await ctx
        .editMessageText(formatWeeklyNudgeHtml(next), {
          parse_mode: "HTML",
          reply_markup: weeklyNudgeSettingsKeyboard(next.enabled),
        })
        .catch(() => {});
      return;
    }
    if (data === "wn:time") {
      ctx.session.flow = { kind: "weekly_nudge_time" };
      await ctx.reply(
        "⏰ Send the weekly nudge time in <b>24-hour IST format</b> (<code>HH:mm</code>), e.g. <code>10:00</code> or <code>19:30</code>:",
        { parse_mode: "HTML", reply_markup: cancelKeyboard("menu_admin") }
      );
      return;
    }
    if (data === "wn:hrs") {
      ctx.session.flow = { kind: "weekly_nudge_hours" };
      await ctx.reply(
        "🎯 Send the <b>weekly minimum target hours</b> (number, e.g. <code>6</code>, <code>8</code>, or <code>10</code>):",
        { parse_mode: "HTML", reply_markup: cancelKeyboard("menu_admin") }
      );
      return;
    }
    if (data === "wn:sendask") {
      const cfg = await getWeeklyNudgeCfg();
      await ctx
        .editMessageText(
          `⚠️ Send weekly nudge NOW to <b>all linked channels</b> and DM students with <b>&lt;${cfg.minHours}h</b> logged in the last 7 days?`,
          {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
              .text("✅ Yes, Send Now", "wn:sendgo")
              .text("↩️ Back", "wn:open"),
          }
        )
        .catch(() => {});
      return;
    }
    if (data === "wn:sendgo") {
      const cfg = await getWeeklyNudgeCfg();
      const res = await sendWeeklyLogbookNudge({
        bot,
        adapter,
        botUsername: config.botUsername,
        minHours: cfg.minHours,
      });
      await ctx
        .editMessageText(
          `⏰ Weekly nudge sent (target: <b>${cfg.minHours}h</b>)!\n• Channels: <b>${res.channelsSent}</b> · Students (&lt;${cfg.minHours}h): <b>${res.studentsNudged}</b> · Unlinked: <b>${res.studentsSkipped}</b>`,
          { parse_mode: "HTML" }
        )
        .catch(() => {});
      await ctx.reply("Choose your next action:", {
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    const getAsgReminderCfg = async () =>
      (await adapter.getBotSetting<{
        enabled: boolean;
        firstHoursBefore: number;
        secondHoursBefore: number;
      }>("assignment_reminder_config")) || {
        enabled: true,
        firstHoursBefore: 24,
        secondHoursBefore: 3,
      };

    const formatAsgReminderHtml = (cfg: {
      enabled: boolean;
      firstHoursBefore: number;
      secondHoursBefore: number;
    }) =>
      [
        `<b>⚙️ Assignment Reminder Timers</b>`,
        ``,
        `• Status: <b>${cfg.enabled ? "🟢 ON" : "⚪ OFF"}</b>`,
        `• 1st Alert: <b>${cfg.firstHoursBefore} hours</b> before deadline`,
        `• 2nd Alert: <b>${cfg.secondHoursBefore} hours</b> before deadline`,
        ``,
        `<i>Applies automatically to all assignments.</i>`,
      ].join("\n");

    if (data === "adm:newasg") {
      const cfg = await getAsgReminderCfg();
      const timerLabel = cfg.enabled ? `${cfg.firstHoursBefore}h / ${cfg.secondHoursBefore}h` : "OFF";
      const batches = await adapter.listBatchesForUser(user);
      const hasLinked = groupBatchesByChannel(batches).length > 0;
      const mode: "channel" | "batch" = hasLinked ? "channel" : "batch";
      await ctx.reply(
        mode === "channel"
          ? "➕ <b>New Assignment</b> — Pick a target channel (default) or switch to <b>By Batch</b>:"
          : "➕ <b>New Assignment</b> — Pick a target batch:",
        {
          parse_mode: "HTML",
          reply_markup: newAssignmentPickerKeyboard(batches, mode, timerLabel, 0),
        }
      );
      return;
    }
    if (data.startsWith("asgp:noop:")) {
      return;
    }
    if (data === "asgp:mode:channel" || data === "asgp:mode:batch" || data.startsWith("asgp:pg:")) {
      const cfg = await getAsgReminderCfg();
      const timerLabel = cfg.enabled ? `${cfg.firstHoursBefore}h / ${cfg.secondHoursBefore}h` : "OFF";
      const batches = await adapter.listBatchesForUser(user);
      let mode: "channel" | "batch" = "channel";
      let page = 0;
      if (data === "asgp:mode:batch") mode = "batch";
      else if (data === "asgp:mode:channel") mode = "channel";
      else {
        const parts = data.split(":");
        mode = parts[2] === "b" ? "batch" : "channel";
        page = Number.parseInt(parts[3] || "0", 10) || 0;
      }
      await ctx
        .editMessageText(
          mode === "channel"
            ? "➕ <b>New Assignment</b> — Pick a target channel (default) or switch to <b>By Batch</b>:"
            : "➕ <b>New Assignment</b> — Pick a target batch:",
          {
            parse_mode: "HTML",
            reply_markup: newAssignmentPickerKeyboard(batches, mode, timerLabel, page),
          }
        )
        .catch(() => {});
      return;
    }
    if (data.startsWith("asgp:ch:")) {
      const channelId = data.slice(8);
      const batches = await adapter.listBatchesForUser(user);
      const ch = groupBatchesByChannel(batches).find((c) => c.channelId === channelId);
      if (!ch) return;
      ctx.session.flow = {
        kind: "new_assignment",
        batchIds: ch.batches.map((b) => b.id),
        label: ch.title,
      };
      await ctx.reply(
        `📋 New Assignment for <b>${escHtml(ch.title)}</b> (${ch.batches.length} batch${ch.batches.length === 1 ? "" : "es"})\nSend as:\n<code>Title | YYYY-MM-DD HH:mm | Description</code>`,
        { parse_mode: "HTML", reply_markup: cancelKeyboard("new_assignment") }
      );
      return;
    }
    if (data.startsWith("asgp:b:")) {
      const batch = await adapter.getBatchById(data.slice(7));
      if (!batch) return;
      ctx.session.flow = { kind: "new_assignment", batchIds: [batch.id], label: batch.name };
      await ctx.reply(
        `📋 New Assignment for <b>${escHtml(batch.name)}</b>\nSend as:\n<code>Title | YYYY-MM-DD HH:mm | Description</code>`,
        { parse_mode: "HTML", reply_markup: cancelKeyboard("new_assignment") }
      );
      return;
    }
    if (data === "asgcfg:open") {
      const cfg = await getAsgReminderCfg();
      await ctx
        .editMessageText(formatAsgReminderHtml(cfg), {
          parse_mode: "HTML",
          reply_markup: assignmentReminderSettingsKeyboard(cfg.enabled),
        })
        .catch(() => {});
      return;
    }
    if (data === "asgcfg:tog") {
      const cfg = await getAsgReminderCfg();
      const next = { ...cfg, enabled: !cfg.enabled };
      await adapter.setBotSetting("assignment_reminder_config", next);
      await ctx
        .editMessageText(formatAsgReminderHtml(next), {
          parse_mode: "HTML",
          reply_markup: assignmentReminderSettingsKeyboard(next.enabled),
        })
        .catch(() => {});
      return;
    }
    if (data === "asgcfg:first" || data === "asgcfg:second") {
      const which = data === "asgcfg:first" ? "first" : "second";
      ctx.session.flow = { kind: "asg_reminder_hours", which };
      await ctx.reply(
        `⏳ Send how many <b>hours before the deadline</b> to send the ${
          which === "first" ? "1st" : "2nd"
        } reminder (e.g. <code>${which === "first" ? "24" : "3"}</code>):`,
        { parse_mode: "HTML", reply_markup: cancelKeyboard("new_assignment") }
      );
      return;
    }
    if (data.startsWith("asgbatch:")) {
      ctx.session.flow = { kind: "new_assignment", batchIds: [data.slice(9)] };
      await ctx.reply("📋 Send as:\n<code>Title | YYYY-MM-DD HH:mm | Description</code>", {
        parse_mode: "HTML",
        reply_markup: cancelKeyboard("new_assignment"),
      });
      return;
    }
    const formatPingMentorsHtml = (
      items: Awaited<ReturnType<typeof buildMentorPingData>>,
      page = 0,
      pageSize = 5
    ) => {
      if (items.length === 0) {
        return "<b>⚠️ Ping Mentors</b>\n\n✅ All clear! No mentors have pending logbooks or open doubts right now.";
      }
      const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
      const safePage = Math.max(0, Math.min(page, totalPages - 1));
      const slice = items.slice(safePage * pageSize, (safePage + 1) * pageSize);

      const lines = [
        `<b>⚠️ Ping Mentors</b> (${items.length} with pending work)`,
        `<i>Select specific mentors (or Select All) to send a reminder DM:</i>`,
        ``,
      ];
      for (const m of slice) {
        const badge = m.linked ? "📱 Linked" : "⚪ Not linked";
        lines.push(
          `• <b>${escHtml(m.mentorName)}</b> (${badge}) — <b>${m.pendingCount}</b> logbooks · <b>${m.openDoubts}</b> doubts`
        );
        for (const c of m.channels) {
          if (c.pending === 0 && c.doubts === 0) continue;
          lines.push(
            `  └ ${escHtml(c.channelLabel)}: ${c.pending} logbooks, ${c.doubts} doubts`
          );
        }
      }
      if (ctx.session.pingCustomMessage) {
        lines.push(``, `💬 <b>Note attached:</b> ${escHtml(ctx.session.pingCustomMessage)}`);
      }
      return lines.join("\n");
    };

    if (data === "adm:ping") {
      const items = await buildMentorPingData();
      if (items.length === 0) {
        await ctx.reply(formatPingMentorsHtml(items), {
          parse_mode: "HTML",
          reply_markup: mainMenuKeyboard(user.role),
        });
        return;
      }
      ctx.session.pingSelectedMentorIds = items.filter((m) => m.linked).map((m) => m.mentorId);
      ctx.session.pingPage = 0;
      ctx.session.pingCustomMessage = null;
      await ctx.reply(formatPingMentorsHtml(items, 0), {
        parse_mode: "HTML",
        reply_markup: pingMentorsSelectorKeyboard(
          items,
          ctx.session.pingSelectedMentorIds,
          0,
          false
        ),
      });
      return;
    }
    if (data.startsWith("png:noop:")) {
      return;
    }
    if (data === "png:note") {
      ctx.session.flow = { kind: "ping_mentor_msg" };
      await ctx.reply(
        "💬 Send an optional custom note to include with the mentor reminder (or send <code>clear</code> to remove it):",
        { parse_mode: "HTML", reply_markup: cancelKeyboard("menu_admin") }
      );
      return;
    }
    if (data.startsWith("png:pg:")) {
      ctx.session.pingPage = Number.parseInt(data.slice(7) || "0", 10) || 0;
      const items = await buildMentorPingData();
      await ctx
        .editMessageText(formatPingMentorsHtml(items, ctx.session.pingPage), {
          parse_mode: "HTML",
          reply_markup: pingMentorsSelectorKeyboard(
            items,
            ctx.session.pingSelectedMentorIds,
            ctx.session.pingPage,
            Boolean(ctx.session.pingCustomMessage)
          ),
        })
        .catch(() => {});
      return;
    }
    if (data === "png:all" || data === "png:clr" || data.startsWith("png:tog:")) {
      const items = await buildMentorPingData();
      if (data === "png:all") {
        ctx.session.pingSelectedMentorIds = items.map((m) => m.mentorId);
      } else if (data === "png:clr") {
        ctx.session.pingSelectedMentorIds = [];
      } else {
        const mid = data.slice(8);
        const set = new Set(ctx.session.pingSelectedMentorIds);
        if (set.has(mid)) set.delete(mid);
        else set.add(mid);
        ctx.session.pingSelectedMentorIds = Array.from(set);
      }
      await ctx
        .editMessageReplyMarkup({
          reply_markup: pingMentorsSelectorKeyboard(
            items,
            ctx.session.pingSelectedMentorIds,
            ctx.session.pingPage,
            Boolean(ctx.session.pingCustomMessage)
          ),
        })
        .catch(() => {});
      return;
    }
    if (data === "png:go") {
      const items = await buildMentorPingData();
      const selected = items.filter((m) => ctx.session.pingSelectedMentorIds.includes(m.mentorId));
      if (selected.length === 0) {
        await ctx.reply("Select at least 1 mentor.");
        return;
      }
      const note = ctx.session.pingCustomMessage;
      let pinged = 0;
      const unlinked: string[] = [];
      for (const m of selected) {
        const mentor = await adapter.findUserById(m.mentorId);
        if (mentor?.telegramChatId) {
          const breakdown = m.channels
            .filter((c) => c.pending > 0 || c.doubts > 0)
            .map((c) => `• <b>${escHtml(c.channelLabel)}</b>: ${c.pending} logbooks, ${c.doubts} doubts`)
            .join("\n");
          const mkb = new InlineKeyboard()
            .text("⏳ Pending Queue", "rev:queue")
            .text("❓ Open Doubts", "rev:doubts");
          await bot.api
            .sendMessage(
              mentor.telegramChatId,
              [
                `⚠️ <b>Pending Review Reminder</b>`,
                ``,
                `You have <b>${m.pendingCount}</b> pending logbooks and <b>${m.openDoubts}</b> open doubts:`,
                breakdown,
                ...(note ? [``, `💬 <i>${escHtml(note)}</i>`] : []),
              ].join("\n"),
              { parse_mode: "HTML", reply_markup: mkb }
            )
            .catch(() => {});
          pinged += 1;
        } else {
          unlinked.push(m.mentorName);
        }
      }
      ctx.session.pingCustomMessage = null;
      const skippedText =
        unlinked.length > 0
          ? `\n• Skipped (not linked on Telegram): <b>${unlinked.length}</b> (${unlinked.map(escHtml).join(", ")})`
          : "";
      await ctx
        .editMessageText(`📨 Pinged <b>${pinged}</b> mentor(s).${skippedText}`, {
          parse_mode: "HTML",
        })
        .catch(() => {});
      await ctx.reply("Choose your next action:", {
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }
    if (data === "adm:broadcast") {
      const batches = await adapter.listBatchesForUser(user);
      ctx.session.broadcastMode = "channel";
      ctx.session.broadcastPage = 0;
      ctx.session.broadcastSelectedBatchIds = batches
        .filter((b) => Boolean(b.telegramChannelId))
        .map((b) => b.id);
      ctx.session.broadcastPin = false;
      const linkedChannels = groupBatchesByChannel(batches);
      await ctx.reply(
        linkedChannels.length > 0
          ? "📣 <b>Broadcast</b> — Select target channels (default) or switch to <b>By Batch</b>:"
          : "📣 <b>Broadcast</b> — No Telegram channels are linked yet. Link a channel first.",
        {
          parse_mode: "HTML",
          reply_markup: broadcastSelectorKeyboard(
            batches,
            ctx.session.broadcastSelectedBatchIds,
            ctx.session.broadcastPin,
            ctx.session.broadcastMode,
            ctx.session.broadcastPage
          ),
        }
      );
      return;
    }
    if (data.startsWith("bcast:")) {
      const batches = await adapter.listBatchesForUser(user);
      const sub = data.slice(6);
      if (sub.startsWith("noop:")) {
        return;
      }
      if (sub === "mode:channel") {
        ctx.session.broadcastMode = "channel";
        ctx.session.broadcastPage = 0;
      } else if (sub === "mode:batch") {
        ctx.session.broadcastMode = "batch";
        ctx.session.broadcastPage = 0;
      } else if (sub.startsWith("pg:")) {
        ctx.session.broadcastPage = Number.parseInt(sub.slice(3) || "0", 10) || 0;
      } else if (sub === "all") {
        ctx.session.broadcastSelectedBatchIds = batches
          .filter((b) => Boolean(b.telegramChannelId))
          .map((b) => b.id);
      } else if (sub === "none") {
        ctx.session.broadcastSelectedBatchIds = [];
      } else if (sub === "pin") {
        ctx.session.broadcastPin = !ctx.session.broadcastPin;
      } else if (sub.startsWith("ch:")) {
        const chId = sub.slice(3);
        const chBatchIds = batches
          .filter((b) => b.telegramChannelId === chId)
          .map((b) => b.id);
        const set = new Set(ctx.session.broadcastSelectedBatchIds);
        const allIn = chBatchIds.length > 0 && chBatchIds.every((id) => set.has(id));
        for (const id of chBatchIds) {
          if (allIn) set.delete(id);
          else set.add(id);
        }
        ctx.session.broadcastSelectedBatchIds = Array.from(set);
      } else if (sub.startsWith("toggle:")) {
        const id = sub.slice(7);
        const set = new Set(ctx.session.broadcastSelectedBatchIds);
        if (set.has(id)) set.delete(id);
        else set.add(id);
        ctx.session.broadcastSelectedBatchIds = Array.from(set);
      } else if (sub === "go") {
        if (ctx.session.broadcastSelectedBatchIds.length === 0) {
          await ctx.reply(
            ctx.session.broadcastMode === "channel"
              ? "Select at least 1 channel."
              : "Select at least 1 batch."
          );
          return;
        }
        const selectedBatches = batches.filter((b) =>
          ctx.session.broadcastSelectedBatchIds.includes(b.id)
        );
        const uniqueChannels = groupBatchesByChannel(selectedBatches).length;
        ctx.session.flow = {
          kind: "notice_text",
          batchIds: [...ctx.session.broadcastSelectedBatchIds],
          pin: ctx.session.broadcastPin,
        };
        const targetSummary =
          ctx.session.broadcastMode === "channel"
            ? `<b>${uniqueChannels}</b> channel(s)`
            : `<b>${selectedBatches.length}</b> batch(es) (${uniqueChannels} unique channel(s))`;
        await ctx.reply(
          `✍️ Send broadcast for ${targetSummary} as:\n<code>Title | Message body</code>`,
          { parse_mode: "HTML", reply_markup: cancelKeyboard("broadcast") }
        );
        return;
      }
      await ctx
        .editMessageReplyMarkup({
          reply_markup: broadcastSelectorKeyboard(
            batches,
            ctx.session.broadcastSelectedBatchIds,
            ctx.session.broadcastPin,
            ctx.session.broadcastMode,
            ctx.session.broadcastPage
          ),
        })
        .catch(() => {});
    }
  });

  // ── Private Messages ─────────────────────────────────────────────────────
  bot.on("message", async (ctx) => {
    if (ctx.chat.type !== "private" || ctx.message.contact) return;
    const user = await resolveUser(ctx);
    if (!user) {
      if (ctx.message.text && /\d{7,}/.test(ctx.message.text.replace(/\s|-/g, ""))) {
        await ctx.reply(
          `🔒 For security, I can't accept a typed phone number.\n\nPlease tap the <b>📱 Share Phone Number</b> button below instead.`,
          { parse_mode: "HTML", reply_markup: shareContactKeyboard() }
        );
        return;
      }
      await requireLinkedUser(ctx);
      return;
    }

    const flow = ctx.session.flow;
    const text = (ctx.message.text || ctx.message.caption || "").trim();

    if (flow.kind === "doubt_reply") {
      let replyType: ReplyMediaType = "text";
      let replyFileId: string | null = null;
      let replyText = text;
      if (ctx.message.voice) {
        replyType = "voice";
        replyFileId = ctx.message.voice.file_id;
        replyText = text || "[Voice note]";
      } else if (ctx.message.audio) {
        replyType = "document";
        replyFileId = ctx.message.audio.file_id;
        replyText = text || "[Audio reply]";
      } else if (ctx.message.photo?.length) {
        replyType = "photo";
        replyFileId = ctx.message.photo[ctx.message.photo.length - 1].file_id;
        replyText = text || "";
      } else if (ctx.message.document) {
        replyType = "document";
        replyFileId = ctx.message.document.file_id;
        replyText = text || ctx.message.document.file_name || "[Document]";
      } else if (!text) {
        await ctx.reply("Please send text, voice note, photo, or document.", {
          reply_markup: cancelKeyboard("doubt_reply"),
        });
        return;
      }

      const res = await adapter.replyToDoubt({
        doubtId: flow.doubtId,
        reviewer: user,
        reply: replyText,
        replyType,
        replyFileId,
      });
      ctx.session.flow = { kind: "idle" };
      if ("error" in res) {
        await ctx.reply(`⛔ ${res.error}`, { reply_markup: mainMenuKeyboard(user.role) });
        return;
      }
      await deliverDoubtReplyToStudent({
        studentId: res.doubt.studentId,
        mentorName: user.name,
        doubtText: res.doubt.text,
        replyType,
        replyText,
        fileId: replyFileId,
      });
      await ctx.reply(`✅ ${replyType.toUpperCase()} reply sent to student!`, {
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }

    if (flow.kind === "bulk_csv" && user.role === "ADMIN") {
      if (ctx.message.document) {
        try {
          const file = await ctx.getFile();
          const resp = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`);
          await processBulkCsv(ctx, user, flow.batchId, await resp.text());
        } catch (err: any) {
          await ctx.reply(`Could not read CSV file: ${err?.message || "error"}`, {
            reply_markup: cancelKeyboard("bulk_csv"),
          });
        }
        return;
      }
      await processBulkCsv(ctx, user, flow.batchId, text);
      return;
    }

    if (flow.kind === "link_channel" && user.role === "ADMIN") {
      let channelId: string | null = null;
      let channelTitle = "";
      const fwdOrigin = (ctx.message as any).forward_origin;
      if (fwdOrigin?.type === "channel" && fwdOrigin.chat) {
        channelId = String(fwdOrigin.chat.id);
        channelTitle = fwdOrigin.chat.title || channelId;
      } else if (/^-100\d+$/.test(text) || /^@[a-zA-Z0-9_]{4,}$/.test(text)) {
        channelId = text;
        channelTitle = text;
      }
      if (!channelId) {
        await ctx.reply("Forward a post from the channel or send its <code>-100...</code> ID.", {
          parse_mode: "HTML",
          reply_markup: cancelKeyboard("link_channel"),
        });
        return;
      }
      const updated = await adapter.linkBatchChannel(flow.batchId, channelId, channelTitle);
      ctx.session.flow = { kind: "idle" };
      if (!updated) return;
      await ctx.reply(
        `✅ Linked <b>${escHtml(updated.name)}</b> → <b>${escHtml(channelTitle)}</b> (<code>${escHtml(channelId)}</code>)`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return;
    }

    if (flow.kind === "class_remind_time" && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const m = text.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
      if (!m) {
        await ctx.reply("Invalid time. Use 24-hour <code>HH:mm</code> IST (e.g. <code>18:30</code> or <code>09:00</code>).", {
          parse_mode: "HTML",
          reply_markup: cancelKeyboard("general"),
        });
        return;
      }
      const timeIst = `${m[1].padStart(2, "0")}:${m[2]}`;
      const existing = (await adapter.getChannelSchedule(flow.channelId)) || {
        channelId: flow.channelId,
        daysOfWeek: [1, 3, 5],
        timeIst: "18:00",
        customMessage: null,
        enabled: true,
      };
      const updated = await adapter.upsertChannelSchedule({ ...existing, timeIst, enabled: true });
      ctx.session.flow = { kind: "idle" };
      await ctx.reply(
        `✅ Auto reminder time saved: <b>${escHtml(updated.timeIst)} IST</b> (Auto: <b>ON</b>).`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode) }
      );
      return;
    }

    if (flow.kind === "class_remind_msg" && (user.role === "MENTOR" || user.role === "ADMIN")) {
      const newMsg = text.trim().toLowerCase() === "clear" ? null : text.trim();
      const existing = (await adapter.getChannelSchedule(flow.channelId)) || {
        channelId: flow.channelId,
        daysOfWeek: [1, 3, 5],
        timeIst: "18:00",
        customMessage: null,
        enabled: true,
      };
      await adapter.upsertChannelSchedule({ ...existing, customMessage: newMsg });
      ctx.session.flow = { kind: "idle" };
      await ctx.reply(
        newMsg
          ? `✅ Custom reminder message saved!\n\n<i>${escHtml(newMsg)}</i>`
          : `✅ Custom message cleared (back to default reminder).`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role, ctx.session.adminViewMode) }
      );
      return;
    }

    if (flow.kind === "weekly_nudge_time" && user.role === "ADMIN") {
      const m = text.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
      if (!m) {
        await ctx.reply("Invalid time. Use 24-hour <code>HH:mm</code> IST (e.g. <code>10:00</code>).", {
          parse_mode: "HTML",
          reply_markup: cancelKeyboard("menu_admin"),
        });
        return;
      }
      const timeIst = `${m[1].padStart(2, "0")}:${m[2]}`;
      const existing = (await adapter.getBotSetting<any>("weekly_nudge_config")) || {
        enabled: true,
        dayOfWeek: 6,
        timeIst: "10:00",
        minHours: 6,
      };
      await adapter.setBotSetting("weekly_nudge_config", { ...existing, timeIst, enabled: true });
      ctx.session.flow = { kind: "idle" };
      await ctx.reply(`✅ Weekly nudge time saved: <b>${escHtml(timeIst)} IST</b> (Auto: <b>ON</b>).`, {
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }

    if (flow.kind === "weekly_nudge_hours" && user.role === "ADMIN") {
      const hrs = Number.parseFloat(text.trim());
      if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 100) {
        await ctx.reply("Enter a valid number of hours between 1 and 100 (e.g. <code>6</code>).", {
          parse_mode: "HTML",
          reply_markup: cancelKeyboard("menu_admin"),
        });
        return;
      }
      const existing = (await adapter.getBotSetting<any>("weekly_nudge_config")) || {
        enabled: true,
        dayOfWeek: 6,
        timeIst: "10:00",
        minHours: 6,
      };
      await adapter.setBotSetting("weekly_nudge_config", { ...existing, minHours: hrs });
      ctx.session.flow = { kind: "idle" };
      await ctx.reply(`✅ Weekly nudge target updated to <b>${hrs}h / week</b>.`, {
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }

    if (flow.kind === "asg_reminder_hours" && user.role === "ADMIN") {
      const hrs = Number.parseInt(text.trim(), 10);
      if (!Number.isFinite(hrs) || hrs < 1 || hrs > 720) {
        await ctx.reply("Enter a valid number of hours (1–720, e.g. <code>24</code> or <code>3</code>).", {
          parse_mode: "HTML",
          reply_markup: cancelKeyboard("new_assignment"),
        });
        return;
      }
      const existing = (await adapter.getBotSetting<any>("assignment_reminder_config")) || {
        enabled: true,
        firstHoursBefore: 24,
        secondHoursBefore: 3,
      };
      const next =
        flow.which === "first"
          ? { ...existing, firstHoursBefore: hrs }
          : { ...existing, secondHoursBefore: hrs };
      await adapter.setBotSetting("assignment_reminder_config", next);
      ctx.session.flow = { kind: "idle" };
      await ctx.reply(
        `✅ Assignment reminder timers updated: <b>${next.firstHoursBefore}h</b> &amp; <b>${next.secondHoursBefore}h</b> before deadline.`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return;
    }

    if (flow.kind === "ping_mentor_msg" && user.role === "ADMIN") {
      ctx.session.pingCustomMessage = text.trim().toLowerCase() === "clear" ? null : text.trim();
      ctx.session.flow = { kind: "idle" };
      const items = await buildMentorPingData();
      await ctx.reply(
        ctx.session.pingCustomMessage
          ? `✅ Custom note attached! Tap <b>Ping Selected</b> when ready.\n\n<i>${escHtml(ctx.session.pingCustomMessage)}</i>`
          : `✅ Custom note cleared.`,
        {
          parse_mode: "HTML",
          reply_markup: pingMentorsSelectorKeyboard(
            items,
            ctx.session.pingSelectedMentorIds,
            ctx.session.pingPage,
            Boolean(ctx.session.pingCustomMessage)
          ),
        }
      );
      return;
    }

    if (flow.kind === "link_discussion" && user.role === "ADMIN") {
      if (!/^-100\d+$/.test(text) && !/^-\d+$/.test(text)) {
        await ctx.reply("Send the group's numeric ID (run <code>/chatid</code> inside the group).", {
          parse_mode: "HTML",
          reply_markup: cancelKeyboard("link_discussion"),
        });
        return;
      }
      const updated = await adapter.linkBatchDiscussionGroup(flow.batchId, text, text);
      ctx.session.flow = { kind: "idle" };
      await ctx.reply(
        updated ? `✅ Linked discussion group for <b>${escHtml(updated.name)}</b>!` : "Batch not found.",
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return;
    }

    if (flow.kind === "new_assignment" && user.role === "ADMIN") {
      const [title, dueRaw, ...descParts] = text.split("|").map((s) => s.trim());
      if (!title || !dueRaw) {
        await ctx.reply("Use: <code>Title | YYYY-MM-DD HH:mm | Description</code>", {
          parse_mode: "HTML",
          reply_markup: cancelKeyboard("new_assignment"),
        });
        return;
      }
      const norm = dueRaw.replace(" ", "T");
      const dueDate = new Date(`${norm}${norm.includes("+") || norm.endsWith("Z") ? "" : "+05:30"}`);
      if (Number.isNaN(dueDate.getTime())) {
        await ctx.reply("Invalid date. Use <code>YYYY-MM-DD HH:mm</code> (IST).", {
          parse_mode: "HTML",
          reply_markup: cancelKeyboard("new_assignment"),
        });
        return;
      }
      const description = descParts.join(" | ") || "Complete before deadline.";
      const dueIso = dueDate.toISOString();
      const targetBatches = (
        await Promise.all(flow.batchIds.map((id) => adapter.getBatchById(id)))
      ).filter((b): b is NonNullable<typeof b> => Boolean(b));

      for (const b of targetBatches) {
        await adapter.createAssignment({
          batchId: b.id,
          title,
          description,
          dueAt: dueIso,
          createdBy: user.id,
        });
      }
      ctx.session.flow = { kind: "idle" };
      const bcastRes = await broadcastToBatches({
        bot,
        adapter,
        batches: targetBatches,
        title: `New Assignment: ${title}`,
        body: `${description}\n\nDue: ${dueDate.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST`,
        senderName: user.name,
        senderRole: "ADMIN",
      });
      await ctx.reply(
        `✅ Assignment <b>${escHtml(title)}</b> created for <b>${targetBatches.length}</b> batch(es) and posted to <b>${bcastRes.sentCount}</b> channel(s)!`,
        { parse_mode: "HTML", reply_markup: mainMenuKeyboard(user.role) }
      );
      return;
    }

    if (flow.kind === "assignment_submit") {
      if (text.length < 2) {
        await ctx.reply("Paste a submission link or note.", {
          reply_markup: cancelKeyboard("assignment_submit"),
        });
        return;
      }
      const isUrl = /^https?:\/\/\S+$/i.test(text);
      const updated = await adapter.submitAssignment({
        assignmentId: flow.assignmentId,
        studentId: user.id,
        proofUrl: isUrl ? text : null,
        note: isUrl ? null : text,
      });
      ctx.session.flow = { kind: "idle" };
      await ctx.reply(updated ? `✅ Marked <b>${escHtml(updated.title)}</b> as submitted!` : "Not found.", {
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard(user.role),
      });
      return;
    }

    if (flow.kind === "logbook_week") {
      const wk = Number(text);
      if (!Number.isInteger(wk) || wk < 1 || wk > 52) {
        await ctx.reply("Enter a week number between 1 and 52 (or tap W1–W8).", {
          reply_markup: weekPickerKeyboard(),
        });
        return;
      }
      ctx.session.flow = { kind: "logbook_hours", part: flow.part, weekNumber: wk };
      await ctx.reply(
        `⏱ Step 3/5 — How many hours for <b>${PART_LABELS[flow.part]}</b> (Week ${wk})?`,
        { parse_mode: "HTML", reply_markup: quickHoursKeyboard() }
      );
      return;
    }

    if (flow.kind === "logbook_hours") {
      const hrs = Number(text);
      if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 24) {
        await ctx.reply("Enter hours between 0.25 and 24.", { reply_markup: quickHoursKeyboard() });
        return;
      }
      ctx.session.flow = {
        kind: "logbook_summary",
        part: flow.part,
        weekNumber: flow.weekNumber,
        hours: hrs,
      };
      await ctx.reply(`📝 Step 4/5 — Type a short summary of what you completed (${hrs}h, W${flow.weekNumber}):`, {
        reply_markup: cancelKeyboard("logbook_summary"),
      });
      return;
    }

    if (flow.kind === "logbook_summary") {
      if (text.length < 3) {
        await ctx.reply("Write at least a short sentence.", {
          reply_markup: cancelKeyboard("logbook_summary"),
        });
        return;
      }
      ctx.session.flow = {
        kind: "logbook_proof",
        part: flow.part,
        weekNumber: flow.weekNumber,
        hours: flow.hours,
        summary: text,
      };
      await ctx.reply(
        "📸 Step 5/5 — Send a <b>photo/screenshot</b>, <b>document</b>, paste a <b>proof URL</b>, or tap Skip:",
        { parse_mode: "HTML", reply_markup: skipProofKeyboard() }
      );
      return;
    }

    if (flow.kind === "logbook_proof") {
      let proofRef: string | null = null;
      if (ctx.message.photo?.length) {
        proofRef = `telegram-file:photo:${ctx.message.photo[ctx.message.photo.length - 1].file_id}`;
      } else if (ctx.message.document) {
        proofRef = `telegram-file:document:${ctx.message.document.file_id}`;
      } else if (/^https?:\/\/\S+$/i.test(text)) {
        proofRef = text;
      }
      if (!proofRef) {
        await ctx.reply("Send a photo, document, valid http(s) link, or tap Skip Proof.", {
          reply_markup: skipProofKeyboard(),
        });
        return;
      }
      await submitStudentEntry(
        ctx,
        user,
        flow.part,
        flow.weekNumber,
        flow.hours,
        flow.summary,
        proofRef
      );
      return;
    }

    if (flow.kind === "student_doubt") {
      if (text.length < 3) {
        await ctx.reply("Please type your question.", { reply_markup: cancelKeyboard("doubt") });
        return;
      }
      const doubt = await adapter.createDoubt({ student: user, text, source: "dm" });
      ctx.session.flow = { kind: "idle" };
      if (!doubt) {
        await ctx.reply("No mentor assigned yet.", { reply_markup: mainMenuKeyboard(user.role) });
        return;
      }
      await ctx.reply("✅ Doubt sent to your mentor!", { reply_markup: mainMenuKeyboard(user.role) });
      await notifyMentorOfDoubt(doubt.id, doubt.mentorId, user.name, doubt.text, "dm");
      return;
    }

    if (flow.kind === "revision_note") {
      if (text.length < 2) {
        await ctx.reply("Enter a short revision note.", {
          reply_markup: cancelKeyboard("revision_note"),
        });
        return;
      }
      const res = await adapter.verifyLogbookEntry({
        entryId: flow.entryId,
        reviewer: user,
        status: "NEEDS_REVISION",
        note: text,
      });
      ctx.session.flow = { kind: "idle" };
      if ("error" in res) {
        await ctx.reply(`⛔ ${res.error}`, { reply_markup: mainMenuKeyboard(user.role) });
        return;
      }
      await ctx.reply("⚠️ Revision request sent to student.", { reply_markup: mainMenuKeyboard(user.role) });
      const stu = await adapter.findUserById(res.entry.userId);
      if (stu?.telegramChatId) {
        await bot.api
          .sendMessage(
            stu.telegramChatId,
            `⚠️ <b>Revision Requested</b>\nYour <b>${res.entry.hoursCompleted}h</b> entry needs revision.\n<i>Note:</i> ${escHtml(text)}`,
            { parse_mode: "HTML" }
          )
          .catch(() => {});
      }
      return;
    }

    if (flow.kind === "notice_text") {
      if (text.length < 2) {
        await ctx.reply("Please enter a notice message.", { reply_markup: cancelKeyboard("notice") });
        return;
      }
      const [rawTitle, ...rest] = text.split("|");
      const title = rest.length > 0 ? rawTitle.trim() : "Batch Notice";
      const body = rest.length > 0 ? rest.join("|").trim() : text;
      const targetBatches = (
        await Promise.all(flow.batchIds.map((id) => adapter.getBatchById(id)))
      ).filter((b): b is NonNullable<typeof b> => Boolean(b));
      const uniqueChannels = groupBatchesByChannel(targetBatches).length;
      const unlinkedCount = targetBatches.filter((b) => !b.telegramChannelId).length;

      ctx.session.flow = {
        kind: "notice_confirm",
        batchIds: flow.batchIds,
        pin: flow.pin,
        title,
        body,
      };
      const preview = [
        `<b>👀 Preview Broadcast</b>`,
        `Targets: <b>${uniqueChannels}</b> channel(s)${
          unlinkedCount > 0 ? ` (${unlinkedCount} unlinked batch skipped)` : ""
        } · Pin: <b>${flow.pin ? "ON" : "OFF"}</b>`,
        ``,
        `──────────────`,
        `<b>📢 ${escHtml(title)}</b>`,
        ``,
        escHtml(body),
        ``,
        `<i>— ${escHtml(user.name)} (${escHtml(user.role)})</i>`,
        `──────────────`,
      ].join("\n");

      await ctx.reply(preview, {
        parse_mode: "HTML",
        reply_markup: broadcastConfirmKeyboard(),
      });
      return;
    }

    if (text && (await tryAutoFaqAnswer(ctx, user, text))) {
      return;
    }

    await sendHomeMenu(ctx, user);
  });

  bot.catch((err) => {
    console.error("[TELEGRAM-BOT] handler error:", err.error);
  });

  return bot;
}
