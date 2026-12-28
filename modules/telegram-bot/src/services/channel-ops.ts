import { InlineKeyboard, type Bot } from "grammy";
import type { BotDataAdapter } from "../store/adapter";
import type {
  Assignment,
  Batch,
  BatchHealthSnapshot,
  BotUser,
  OpsSummary,
  PendingJoinRequest,
} from "../types";

export function escHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function progressBar(pct: number, width = 10): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.round((clamped / 100) * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

export function formatPinnedSummary(health: BatchHealthSnapshot, botUsername: string) {
  const b = health.batch;
  const html = [
    `<b>👋 Welcome to ${escHtml(b.name)}!</b>`,
    `${escHtml(b.pathwayTitle)} · ${escHtml(b.collegeName)}`,
    ``,
    `👨‍🏫 <b>Mentor:</b> ${escHtml(health.mentorName)}`,
    `🗓 <b>Schedule:</b> ${escHtml(b.scheduleText || "TBA")}`,
    ``,
    `<b>What happens in this channel:</b>`,
    `• Official announcements &amp; notices`,
    `• Live class reminders &amp; session join links`,
    `• Assignment deadlines &amp; important updates`,
    ``,
    `<b>For personal work</b> (log hours, check progress, download your logbook PDF, submit assignments, or ask your mentor doubts), open our bot privately: @${escHtml(botUsername)}`,
  ].join("\n");

  return { html, keyboard: new InlineKeyboard() };
}

export async function upsertPinnedBatchSummary(params: {
  bot: Bot<any>;
  adapter: BotDataAdapter;
  batchId: string;
  botUsername: string;
}): Promise<{ ok: boolean; action?: "edited" | "posted"; reason?: string }> {
  const health = await params.adapter.getBatchHealth(params.batchId);
  if (!health) return { ok: false, reason: "Batch not found." };
  const channelId = health.batch.telegramChannelId;
  if (!channelId) return { ok: false, reason: "Batch has no linked Telegram channel." };

  const { html } = formatPinnedSummary(health, params.botUsername);

  if (health.batch.pinnedSummaryMessageId) {
    try {
      await params.bot.api.editMessageText(channelId, health.batch.pinnedSummaryMessageId, html, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      });
      return { ok: true, action: "edited" };
    } catch {
      // Deleted or expired — repost below
    }
  }

  try {
    const sent = await params.bot.api.sendMessage(channelId, html, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    await params.adapter.setBatchPinnedMessageId(params.batchId, sent.message_id);
    try {
      await params.bot.api.pinChatMessage(channelId, sent.message_id, { disable_notification: true });
    } catch {
      // Optional pin permission
    }
    return { ok: true, action: "posted" };
  } catch (err: any) {
    return { ok: false, reason: err?.message || "Failed to post to channel." };
  }
}

export async function broadcastToBatches(params: {
  bot: Bot<any>;
  adapter: BotDataAdapter;
  batches: Batch[];
  title: string;
  body: string;
  senderName: string;
  senderRole: string;
  pin?: boolean;
}): Promise<{ sentCount: number; skippedCount: number; errors: string[] }> {
  let sentCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  const html = [
    `<b>📢 ${escHtml(params.title)}</b>`,
    ``,
    escHtml(params.body),
    ``,
    `<i>— ${escHtml(params.senderName)} (${escHtml(params.senderRole)})</i>`,
  ].join("\n");

  const seenChannels = new Set<string>();
  for (const batch of params.batches) {
    if (!batch.telegramChannelId) {
      skippedCount += 1;
      continue;
    }
    if (seenChannels.has(batch.telegramChannelId)) {
      continue;
    }
    seenChannels.add(batch.telegramChannelId);
    try {
      const msg = await params.bot.api.sendMessage(batch.telegramChannelId, html, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      });
      if (params.pin) {
        try {
          await params.bot.api.pinChatMessage(batch.telegramChannelId, msg.message_id, {
            disable_notification: true,
          });
        } catch {
          // Optional pin permission
        }
      }
      sentCount += 1;
    } catch (err: any) {
      errors.push(`${batch.name}: ${err?.message || "send failed"}`);
    }
  }

  return { sentCount, skippedCount, errors };
}

export async function createSingleUseInvite(params: {
  bot: Bot<any>;
  batch: Batch;
  label?: string;
}): Promise<{ ok: true; link: string } | { ok: false; reason: string }> {
  if (!params.batch.telegramChannelId) {
    return { ok: false, reason: "Link a Telegram channel to this batch first." };
  }
  try {
    const expireDate = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
    const res = await params.bot.api.createChatInviteLink(params.batch.telegramChannelId, {
      name: (params.label || params.batch.name).slice(0, 32),
      member_limit: 1,
      expire_date: expireDate,
    });
    return { ok: true, link: res.invite_link };
  } catch (err: any) {
    return { ok: false, reason: err?.message || "Ensure bot is Admin with Invite permission." };
  }
}

export async function createVerifiedJoinRequestLink(params: {
  bot: Bot<any>;
  batch: Batch;
}): Promise<{ ok: true; link: string } | { ok: false; reason: string }> {
  if (!params.batch.telegramChannelId) {
    return { ok: false, reason: "Link a Telegram channel to this batch first." };
  }
  try {
    const res = await params.bot.api.createChatInviteLink(params.batch.telegramChannelId, {
      name: "Phone-Verified Join",
      creates_join_request: true,
    });
    return { ok: true, link: res.invite_link };
  } catch (err: any) {
    return { ok: false, reason: err?.message || "Ensure bot is Admin with Invite permission." };
  }
}

export function isUserAuthorizedForBatch(user: BotUser, batch: Batch): boolean {
  if (user.role === "ADMIN") return true;
  if (user.role === "MENTOR") return batch.mentorId === user.id;
  return user.batchIds.includes(batch.id);
}

export async function resolveJoinRequestDecision(params: {
  bot: Bot<any>;
  adapter: BotDataAdapter;
  user: BotUser;
  req: PendingJoinRequest;
}): Promise<"approved" | "declined" | "error"> {
  const batch = await params.adapter.getBatchById(params.req.batchId);
  if (!batch) {
    await params.adapter.removePendingJoinRequest(params.req.telegramUserId, params.req.channelId);
    return "error";
  }

  const allowed = isUserAuthorizedForBatch(params.user, batch);
  try {
    if (allowed) {
      await params.bot.api.approveChatJoinRequest(params.req.channelId, params.req.telegramUserId);
      await params.adapter.removePendingJoinRequest(params.req.telegramUserId, params.req.channelId);
      await params.bot.api
        .sendMessage(
          params.req.userChatId,
          `✅ <b>Verified &amp; Approved!</b>\n\nWelcome to <b>${escHtml(batch.name)}</b>! You've been added to the channel.\nTap /start anytime to log hours, view assignments, or ask your mentor doubts.`,
          { parse_mode: "HTML" }
        )
        .catch(() => {});
      return "approved";
    }

    await params.bot.api.declineChatJoinRequest(params.req.channelId, params.req.telegramUserId);
    await params.adapter.removePendingJoinRequest(params.req.telegramUserId, params.req.channelId);
    await params.bot.api
      .sendMessage(
        params.req.userChatId,
        `❌ <b>Request Declined</b>\n\nYour verified phone number (<code>${escHtml(params.user.phone)}</code>) is not enrolled in <b>${escHtml(batch.name)}</b>.`,
        { parse_mode: "HTML" }
      )
      .catch(() => {});
    return "declined";
  } catch (err) {
    console.error("[telegram-bot][join-request] failed:", err);
    return "error";
  }
}

export async function revokeAndKickFromBatchChannel(params: {
  bot: Bot<any>;
  batch: Batch;
  telegramUserId?: number | null;
  inviteLinks: string[];
}): Promise<{ revokedLinks: number; kicked: boolean; notes: string[] }> {
  let revokedLinks = 0;
  let kicked = false;
  const notes: string[] = [];

  if (!params.batch.telegramChannelId) {
    notes.push("No Telegram channel linked to this batch.");
    return { revokedLinks, kicked, notes };
  }

  for (const link of params.inviteLinks) {
    try {
      await params.bot.api.revokeChatInviteLink(params.batch.telegramChannelId, link);
      revokedLinks += 1;
    } catch (err: any) {
      notes.push(`Could not revoke link: ${err?.message || "error"}`);
    }
  }

  if (params.telegramUserId) {
    try {
      await params.bot.api.banChatMember(params.batch.telegramChannelId, params.telegramUserId);
      await params.bot.api.unbanChatMember(params.batch.telegramChannelId, params.telegramUserId, {
        only_if_banned: true,
      });
      kicked = true;
    } catch (err: any) {
      notes.push(`Could not remove from channel: ${err?.message || "missing Ban permission"}`);
    }
  } else {
    notes.push("Student not linked on Telegram (invite links revoked only).");
  }

  return { revokedLinks, kicked, notes };
}

export async function sendClassReminderToBatch(params: {
  bot: Bot<any>;
  batch: Batch;
  minutesBefore: number;
}): Promise<{ ok: boolean; reason?: string }> {
  if (!params.batch.telegramChannelId) return { ok: false, reason: "No channel linked." };
  const lead = params.minutesBefore <= 0 ? "LIVE NOW!" : `starts in ${params.minutesBefore} min!`;
  const html = [
    `<b>⏰ Class Reminder — ${escHtml(lead)}</b>`,
    ``,
    `📚 <b>${escHtml(params.batch.name)}</b>`,
    `🗓 ${escHtml(params.batch.scheduleText)}`,
    ...(params.batch.meetingLink && !params.batch.meetingLink.endsWith("/new")
      ? [`🔗 Join here: ${escHtml(params.batch.meetingLink)}`]
      : [`<i>Check the latest class post for today's live meeting link.</i>`]),
  ].join("\n");
  try {
    await params.bot.api.sendMessage(params.batch.telegramChannelId, html, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    return { ok: true };
  } catch (err: any) {
    return { ok: false, reason: err?.message || "send failed" };
  }
}

export async function sendScheduledClassReminderToChannel(params: {
  bot: Bot<any>;
  channelId: string;
  channelTitle: string;
  timeIst: string;
  customMessage?: string | null;
  minutesBefore?: number | null; // null = exact scheduled time
}): Promise<{ ok: boolean; reason?: string }> {
  const lead =
    params.minutesBefore == null
      ? `Class at ${params.timeIst} IST`
      : params.minutesBefore <= 0
      ? "LIVE NOW!"
      : `starts in ${params.minutesBefore} min!`;

  const lines = [
    `<b>⏰ Class Reminder — ${escHtml(lead)}</b>`,
    ``,
    `📺 <b>${escHtml(params.channelTitle)}</b>`,
  ];
  if (params.customMessage && params.customMessage.trim()) {
    lines.push(``, escHtml(params.customMessage.trim()));
  } else {
    lines.push(``, `<i>Check the latest class post for today's live meeting link.</i>`);
  }

  try {
    await params.bot.api.sendMessage(params.channelId, lines.join("\n"), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    return { ok: true };
  } catch (err: any) {
    return { ok: false, reason: err?.message || "send failed" };
  }
}

export async function sendWeeklyLogbookNudge(params: {
  bot: Bot<any>;
  adapter: BotDataAdapter;
  botUsername: string;
  minHours?: number;
}): Promise<{ channelsSent: number; studentsNudged: number; studentsSkipped: number }> {
  const minHours = params.minHours ?? 6;
  const ops = await params.adapter.getOpsSummary();
  let channelsSent = 0;
  let studentsNudged = 0;
  let studentsSkipped = 0;

  for (const h of ops.batches) {
    if (h.batch.telegramChannelId) {
      const kb = new InlineKeyboard().url(
        "📝 Log Hours Now",
        `https://t.me/${params.botUsername}?start=logbook`
      );
      await params.bot.api
        .sendMessage(
          h.batch.telegramChannelId,
          `<b>🗓 Weekly Logbook Deadline Reminder</b>\n\nPlease make sure you've logged at least <b>${minHours}h</b> this week under Part A / B / C for <b>${escHtml(h.batch.name)}</b>.`,
          { parse_mode: "HTML", reply_markup: kb }
        )
        .then(() => {
          channelsSent += 1;
        })
        .catch(() => {});
    }

    const students = await params.adapter.listStudentsInBatch(h.batch.id);
    for (const s of students) {
      const hrs = await params.adapter.getStudentHoursLastDays(s.id, 7);
      if (hrs >= minHours) continue;
      if (!s.telegramChatId) {
        studentsSkipped += 1;
        continue;
      }
      await params.bot.api
        .sendMessage(
          s.telegramChatId,
          `⏰ <b>Weekly Hours Check</b>\n\nHi ${escHtml(s.name)}, you logged <b>${hrs}h</b> in the last 7 days for <b>${escHtml(h.batch.name)}</b> (target: ${minHours}h/week).\nTap /start → <b>Log Hours</b> to update your logbook.`,
          { parse_mode: "HTML" }
        )
        .then(() => {
          studentsNudged += 1;
        })
        .catch(() => {});
    }
  }

  return { channelsSent, studentsNudged, studentsSkipped };
}

export async function sendDailyLogHoursReminder(params: {
  bot: Bot<any>;
  adapter: BotDataAdapter;
  botUsername: string;
}): Promise<{ studentsReminded: number; studentsSkipped: number }> {
  const students = await params.adapter.listUsersByRole("STUDENT");
  let studentsReminded = 0;
  let studentsSkipped = 0;
  const kb = new InlineKeyboard().url(
    "📝 Log Hours",
    `https://t.me/${params.botUsername}?start=logbook`
  );

  for (const s of students) {
    if (!s.telegramChatId) {
      studentsSkipped += 1;
      continue;
    }
    await params.bot.api
      .sendMessage(
        s.telegramChatId,
        `📝 <b>Daily Logbook Reminder</b>\n\nHi ${escHtml(s.name)}, don't forget to log today's internship hours!\n\n<i>If you've already logged them today, please ignore this message.</i>`,
        { parse_mode: "HTML", reply_markup: kb }
      )
      .then(() => {
        studentsReminded += 1;
      })
      .catch(() => {
        studentsSkipped += 1;
      });
  }

  return { studentsReminded, studentsSkipped };
}

export async function sendAssignmentDeadlineAlert(params: {
  bot: Bot<any>;
  adapter: BotDataAdapter;
  assignment: Assignment;
  label: string;
  botUsername: string;
}): Promise<{ channelSent: boolean; studentsDmCount: number }> {
  const batch = await params.adapter.getBatchById(params.assignment.batchId);
  if (!batch) return { channelSent: false, studentsDmCount: 0 };

  const dueStr = new Date(params.assignment.dueAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  let channelSent = false;
  let studentsDmCount = 0;

  const kb = new InlineKeyboard().url(
    "📋 View & Submit",
    `https://t.me/${params.botUsername}?start=assignments`
  );

  if (batch.telegramChannelId) {
    await params.bot.api
      .sendMessage(
        batch.telegramChannelId,
        `<b>⏳ Assignment Deadline (${escHtml(params.label)})</b>\n\n<b>${escHtml(params.assignment.title)}</b>\n${escHtml(params.assignment.description)}\n\n🗓 Due: <b>${escHtml(dueStr)} IST</b>`,
        { parse_mode: "HTML", reply_markup: kb }
      )
      .then(() => {
        channelSent = true;
      })
      .catch(() => {});
  }

  const submittedIds = new Set(params.assignment.submissions.map((s) => s.studentId));
  const students = await params.adapter.listStudentsInBatch(batch.id);
  for (const s of students) {
    if (submittedIds.has(s.id) || !s.telegramChatId) continue;
    await params.bot.api
      .sendMessage(
        s.telegramChatId,
        `⏳ <b>Reminder: ${escHtml(params.assignment.title)}</b>\nDue in <b>${escHtml(params.label)}</b> (${escHtml(dueStr)} IST).\nTap /start → <b>Assignments</b> to mark it submitted!`,
        { parse_mode: "HTML" }
      )
      .then(() => {
        studentsDmCount += 1;
      })
      .catch(() => {});
  }

  return { channelSent, studentsDmCount };
}

export function parseCsvRows(csvText: string): Array<{
  name: string;
  phone: string;
  rollNumber?: string;
  batchId?: string;
}> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: Array<{ name: string; phone: string; rollNumber?: string; batchId?: string }> = [];

  for (let i = 0; i < lines.length; i += 1) {
    const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    if (cols.length < 2) continue;
    if (i === 0 && /name/i.test(cols[0]) && /phone|mobile/i.test(cols[1])) continue;
    const [name, phone, rollNumber, batchId] = cols;
    if (!name || !phone) continue;
    out.push({ name, phone, rollNumber: rollNumber || undefined, batchId: batchId || undefined });
  }
  return out;
}

function batchTrafficLight(h: BatchHealthSnapshot): "🔴" | "🟡" | "🟢" {
  if (!h.batch.telegramChannelId || h.pendingLogbooks >= 15 || h.openDoubts >= 5) return "🔴";
  if (h.pendingLogbooks > 0 || h.openDoubts > 0 || h.inactiveStudentIds.length > 0) return "🟡";
  return "🟢";
}

export function formatSingleBatchOpsHtml(h: BatchHealthSnapshot): string {
  const chStatus = h.batch.telegramChannelId
    ? `✅ Linked (${escHtml(h.batch.telegramChannelTitle || h.batch.telegramChannelId)})`
    : `⚠️ Not linked yet`;
  const discStatus = h.batch.telegramDiscussionGroupId ? `✅ Linked` : `Not linked`;
  return [
    `<b>${batchTrafficLight(h)} ${escHtml(h.batch.name)}</b>`,
    `<i>Updated: ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</i>`,
    ``,
    `• Channel: ${chStatus}`,
    `• Discussion Group: ${discStatus}`,
    `• Assigned Mentor: <b>${escHtml(h.mentorName)}</b>`,
    `• Students: <b>${h.studentCount}</b> (${h.linkedStudentCount} on bot)`,
    `• Logbooks: <b>${h.pendingLogbooks}</b> waiting review · <b>${h.verifiedLogbooks}</b> verified · <b>${h.revisionLogbooks}</b> sent back`,
    `• Hours Progress: <b>${h.verifiedHours}h verified</b> out of ${h.totalHours}h logged`,
    `• Unanswered Doubts: <b>${h.openDoubts}</b>`,
    `• Upcoming Assignments: <b>${h.upcomingAssignments}</b> active`,
    `• Inactive Students (0 entries in last 7 days): <b>${h.inactiveStudentIds.length}</b>`,
  ].join("\n");
}

export function buildOpsActionKeyboard(
  ops: OpsSummary,
  view: "detailed" | "compact"
): InlineKeyboard {
  const kb = new InlineKeyboard();
  const totalInactive = ops.batches.reduce((s, b) => s + b.inactiveStudentIds.length, 0);

  if (view === "compact" && ops.batches.length > 0) {
    for (const h of ops.batches.slice(0, 12)) {
      kb.text(
        `${batchTrafficLight(h)} ${h.batch.name}`.slice(0, 40),
        `opsbatch:${h.batch.id}`
      ).row();
    }
  }

  kb.text("🔄 Refresh", view === "compact" ? "adm:ops:compact" : "adm:ops").text(
    view === "compact" ? "📋 Detailed View" : "📊 Compact View",
    view === "compact" ? "adm:ops" : "adm:ops:compact"
  );
  kb.row();

  const row2: Array<{ label: string; data: string }> = [];
  if (totalInactive > 0) row2.push({ label: `😴 Inactive (${totalInactive})`, data: "adm:inactive" });
  if (ops.totalPendingLogbooks > 0 || ops.totalOpenDoubts > 0) {
    row2.push({ label: "⚠️ Ping Mentors", data: "adm:ping" });
  }
  if (row2.length > 0) {
    for (const btn of row2) kb.text(btn.label, btn.data);
    kb.row();
  }

  if (ops.unlinkedBatches > 0) {
    kb.text("📺 Link Channel", "adm:link").text("📑 All-Batches Excel", "adm:rollup").row();
  } else {
    kb.text("📑 All-Batches Excel", "adm:rollup").row();
  }

  kb.text("🏠 Main Menu", "flow:cancel");
  return kb;
}

export function formatOpsDigestHtml(
  ops: OpsSummary,
  opts?: { view?: "detailed" | "compact"; title?: string }
): string {
  const view = opts?.view ?? (ops.batches.length > 6 ? "compact" : "detailed");
  const title = opts?.title ?? "🛰 Admin Ops Dashboard (Live Report)";

  const needsAttention: string[] = [];
  if (ops.unlinkedBatches > 0) {
    needsAttention.push(`${ops.unlinkedBatches} batch channel(s) not linked yet`);
  }
  if (ops.unlinkedStudents > 0) {
    needsAttention.push(`${ops.unlinkedStudents} student(s) haven't linked Telegram`);
  }
  if (ops.totalPendingLogbooks > 0) {
    needsAttention.push(`${ops.totalPendingLogbooks} logbook entries waiting for mentor review`);
  }
  if (ops.totalOpenDoubts > 0) {
    needsAttention.push(`${ops.totalOpenDoubts} student doubt(s) waiting for an answer`);
  }

  const lines = [
    `<b>${escHtml(title)}</b>`,
    `<i>Updated: ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</i>`,
    ``,
    `<b>📊 Overall Summary</b>`,
    `• Total Batches: <b>${ops.totalBatches}</b>`,
    `  └ Telegram Channel linked: <b>${ops.linkedChannels} of ${ops.totalBatches}</b> (${ops.unlinkedBatches} still not linked)`,
    `  └ Discussion Group linked: <b>${ops.linkedDiscussionGroups} of ${ops.totalBatches}</b>`,
    `• Students: <b>${ops.totalStudents}</b> total`,
    `  └ Connected on Telegram bot: <b>${ops.linkedStudents}</b> · Not connected yet: <b>${ops.unlinkedStudents}</b>`,
    `• Mentors: <b>${ops.totalMentors}</b> total`,
    `  └ Connected on Telegram bot: <b>${ops.linkedMentors}</b> · Not connected yet: <b>${Math.max(0, ops.totalMentors - ops.linkedMentors)}</b>`,
    `• Waiting for Action:`,
    `  └ Logbook entries to verify: <b>${ops.totalPendingLogbooks}</b>`,
    `  └ Unanswered student doubts: <b>${ops.totalOpenDoubts}</b>`,
    ``,
    view === "compact"
      ? `<b>📋 Batch Overview (Tap a batch button below for full details)</b>`
      : `<b>📋 Batch-by-Batch Details</b>`,
  ];

  if (ops.batches.length === 0) {
    lines.push(`<i>No batches created yet. Tap "New Batch" to create one.</i>`);
  } else if (view === "compact") {
    for (const h of ops.batches) {
      lines.push(
        `${batchTrafficLight(h)} <b>${escHtml(h.batch.name)}</b> — ${h.pendingLogbooks} pending · ${h.openDoubts} doubts · ${h.inactiveStudentIds.length} inactive`
      );
    }
  } else {
    for (const h of ops.batches) {
      const chStatus = h.batch.telegramChannelId
        ? `✅ Linked (${escHtml(h.batch.telegramChannelTitle || h.batch.telegramChannelId)})`
        : `⚠️ Not linked yet`;
      const discStatus = h.batch.telegramDiscussionGroupId ? `✅ Linked` : `Not linked`;
      lines.push(
        ``,
        `<b>${batchTrafficLight(h)} ${escHtml(h.batch.name)}</b>`,
        `  • Channel: ${chStatus}`,
        `  • Discussion Group: ${discStatus}`,
        `  • Assigned Mentor: <b>${escHtml(h.mentorName)}</b>`,
        `  • Students: <b>${h.studentCount}</b> (${h.linkedStudentCount} on bot)`,
        `  • Logbooks: <b>${h.pendingLogbooks}</b> waiting review · <b>${h.verifiedLogbooks}</b> verified · <b>${h.revisionLogbooks}</b> sent back`,
        `  • Hours Progress: <b>${h.verifiedHours}h verified</b> out of ${h.totalHours}h logged`,
        `  • Unanswered Doubts: <b>${h.openDoubts}</b>`,
        `  • Upcoming Assignments: <b>${h.upcomingAssignments}</b> active`,
        `  • Inactive Students (0 entries in last 7 days): <b>${h.inactiveStudentIds.length}</b>`
      );
    }
  }

  lines.push(``, `<b>👨‍🏫 Mentor Workload (Pending Work)</b>`);
  if (ops.mentorBacklog.length === 0) {
    lines.push(`<i>No mentors found.</i>`);
  } else {
    for (const m of ops.mentorBacklog) {
      const bLabel = m.batchCount === 1 ? "1 batch" : `${m.batchCount} batches`;
      const status =
        m.pendingCount === 0 && m.openDoubts === 0
          ? `✅ All clear`
          : `<b>${m.pendingCount}</b> logbooks to verify · <b>${m.openDoubts}</b> doubts to reply`;
      lines.push(`• <b>${escHtml(m.mentorName)}</b> (${bLabel}) — ${status}`);
    }
  }

  if (needsAttention.length > 0) {
    lines.push(``, `<b>🚨 Quick Next Steps</b>`);
    for (const item of needsAttention) {
      lines.push(`• ${item}`);
    }
  }

  const out = lines.join("\n");
  if (out.length > 3950 && view !== "compact") {
    return formatOpsDigestHtml(ops, { view: "compact", title });
  }
  return out.slice(0, 4050);
}
