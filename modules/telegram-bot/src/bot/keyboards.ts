import { InlineKeyboard, Keyboard } from "grammy";
import type { Batch, BotUser, UserRole } from "../types";

/**
 * Android-safe persistent reply keyboard!
 * Note: Removed `.oneTime()` and added `.persistent()` so Telegram Android
 * keeps the "Share Phone Number" button visible right above the chat box
 * even after pressing /start or switching screens.
 */
export function shareContactKeyboard(): Keyboard {
  return new Keyboard()
    .requestContact("📱 Share Phone Number")
    .resized()
    .persistent()
    .placeholder("Tap 'Share Phone Number' below ↓");
}

export function removeReplyKeyboard() {
  return { remove_keyboard: true as const };
}

/** Standard bottom row: ALWAYS puts ❓ Help BEFORE ✖ Cancel */
export function helpAndCancelRow(kb: InlineKeyboard, helpKey: string): InlineKeyboard {
  return kb.text("❓ Help", `help:${helpKey}`).text("✖ Cancel", "flow:cancel");
}

export function cancelKeyboard(helpKey = "general"): InlineKeyboard {
  return helpAndCancelRow(new InlineKeyboard(), helpKey);
}

export function mainMenuKeyboard(
  role: UserRole,
  adminViewMode?: "ADMIN" | "MENTOR"
): InlineKeyboard {
  if (role === "STUDENT") {
    return new InlineKeyboard()
      .text("📝 Log Hours", "stu:log")
      .text("📊 My Progress", "stu:progress")
      .row()
      .text("↩️ My Entries", "stu:entries")
      .text("📋 Assignments", "stu:assignments")
      .row()
      .text("📄 Download PDF", "stu:pdf")
      .text("💬 Ask Mentor", "stu:doubt")
      .row()
      .text("🗂 My Doubts", "stu:mydoubts")
      .text("📢 My Batch Info", "stu:batch")
      .row()
      .text("💡 Quick FAQ", "stu:faq")
      .text("❓ Help", "help:menu_student");
  }

  if (role === "MENTOR" || (role === "ADMIN" && adminViewMode === "MENTOR")) {
    const kb = new InlineKeyboard()
      .text("⏳ Pending Queue", "rev:queue")
      .text("❓ Open Doubts", "rev:doubts")
      .row()
      .text("📚 My Batches", "rev:batches")
      .text("📢 Post Notice", "rev:notice")
      .row()
      .text("📊 Batch Excel", "rev:excel")
      .text("🔔 Nudge Inactive", "rev:nudge")
      .row()
      .text("🔔 Class Remind", "adm:classremind")
      .text("❓ Help", "help:menu_mentor");
    if (role === "ADMIN") {
      kb.row().text("🛰 Back to Admin View", "mode:admin");
    }
    return kb;
  }

  return new InlineKeyboard()
    .text("🛰 Ops Dashboard", "adm:ops")
    .text("📺 Link Channel", "adm:link")
    .row()
    .text("💬 Link Discussion", "adm:linkdisc")
    .text("📣 Broadcast", "adm:broadcast")
    .row()
    .text("🔐 Verified Join Link", "adm:joinlink")
    .text("🎟 1-Time Invite", "adm:invite")
    .row()
    .text("🚫 Remove Student", "adm:remove")
    .text("🩺 Unlinked Tracker", "adm:unlinked")
    .row()
    .text("🔔 Class Remind", "adm:classremind")
    .text("⏰ Weekly Nudge", "adm:weekly")
    .row()
    .text("➕ New Assignment", "adm:newasg")
    .text("📑 All-Batches Excel", "adm:rollup")
    .row()
    .text("⚠️ Ping Mentors", "adm:ping")
    .text("⏳ Pending Queue", "rev:queue")
    .row()
    .text("❓ Open Doubts", "rev:doubts")
    .text("📊 Batch Excel", "rev:excel")
    .row()
    .text("👨‍🏫 Mentor View", "mode:mentor")
    .text("👀 Student Preview", "demo:student")
    .row()
    .text("❓ Help", "help:menu_admin");
}

export function demoStudentMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("📝 Log Hours", "demostu:log")
    .text("📊 My Progress", "demostu:progress")
    .row()
    .text("↩️ My Entries", "demostu:entries")
    .text("📋 Assignments", "demostu:assignments")
    .row()
    .text("📄 Download PDF", "demostu:pdf")
    .text("💬 Ask Mentor", "demostu:doubt")
    .row()
    .text("🗂 My Doubts", "demostu:mydoubts")
    .text("📢 My Batch Info", "demostu:batch")
    .row()
    .text("💡 Quick FAQ", "demostu:faq")
    .text("🛰 Back to Admin View", "mode:admin");
}

export function activityPartKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text("Part A · Theory (30h)", "lbpart:THEORY")
    .row()
    .text("Part B · Practical (30h)", "lbpart:PRACTICAL")
    .row()
    .text("Part C · Field Work (60h)", "lbpart:FIELD_WORK")
    .row();
  return helpAndCancelRow(kb, "logbook");
}

export function weekPickerKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text("W1", "lbwk:1")
    .text("W2", "lbwk:2")
    .text("W3", "lbwk:3")
    .text("W4", "lbwk:4")
    .row()
    .text("W5", "lbwk:5")
    .text("W6", "lbwk:6")
    .text("W7", "lbwk:7")
    .text("W8", "lbwk:8")
    .row();
  return helpAndCancelRow(kb, "logbook_week");
}

export function quickHoursKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text("1h", "lbhrs:1")
    .text("2h", "lbhrs:2")
    .text("3h", "lbhrs:3")
    .text("4h", "lbhrs:4")
    .text("6h", "lbhrs:6")
    .row();
  return helpAndCancelRow(kb, "logbook_hours");
}

export function skipProofKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text("⏭ Skip Proof & Submit", "lbproof:skip")
    .row();
  return helpAndCancelRow(kb, "logbook_proof");
}

export function batchPickerKeyboard(
  batches: Batch[],
  prefix: string,
  helpKey = "general"
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const b of batches) {
    const icon = b.telegramChannelId ? "📺" : "⚪";
    kb.text(`${icon} ${b.name}`.slice(0, 42), `${prefix}:${b.id}`).row();
  }
  return helpAndCancelRow(kb, helpKey);
}

export function userPickerKeyboard(
  users: BotUser[],
  prefix: string,
  helpKey = "general"
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const u of users) {
    kb.text(`${u.name} (${u.phone})`.slice(0, 42), `${prefix}:${u.id}`).row();
  }
  return helpAndCancelRow(kb, helpKey);
}

export interface LinkedChannelGroup {
  channelId: string;
  title: string;
  batches: Batch[];
}

export function groupBatchesByChannel(batches: Batch[]): LinkedChannelGroup[] {
  const map = new Map<string, LinkedChannelGroup>();
  for (const b of batches) {
    if (!b.telegramChannelId) continue;
    const existing = map.get(b.telegramChannelId);
    if (existing) {
      existing.batches.push(b);
    } else {
      map.set(b.telegramChannelId, {
        channelId: b.telegramChannelId,
        title: b.telegramChannelTitle || b.telegramChannelId,
        batches: [b],
      });
    }
  }
  return Array.from(map.values());
}

export function broadcastSelectorKeyboard(
  batches: Batch[],
  selectedIds: string[],
  pin: boolean,
  mode: "channel" | "batch" = "channel",
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const selected = new Set(selectedIds);
  const kb = new InlineKeyboard();

  // Mode switcher row (Channel-wise is default / preferred)
  kb.text(mode === "channel" ? "📺 By Channel ✓" : "📺 By Channel", "bcast:mode:channel")
    .text(mode === "batch" ? "🗂 By Batch ✓" : "🗂 By Batch", "bcast:mode:batch")
    .row();

  let selectedCount = 0;

  if (mode === "channel") {
    const channels = groupBatchesByChannel(batches);
    for (const ch of channels) {
      if (ch.batches.some((b) => selected.has(b.id))) selectedCount += 1;
    }
    const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);

    for (const ch of slice) {
      const allSelected = ch.batches.every((b) => selected.has(b.id));
      const anySelected = ch.batches.some((b) => selected.has(b.id));
      const mark = allSelected ? "☑️" : anySelected ? "▫️" : "⬜";
      const suffix = ch.batches.length > 1 ? ` (${ch.batches.length})` : "";
      kb.text(`${mark} ${ch.title}${suffix}`.slice(0, 42), `bcast:ch:${ch.channelId}`).row();
    }

    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `bcast:pg:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `bcast:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `bcast:pg:${safePage + 1}`);
      kb.row();
    }
  } else {
    for (const b of batches) {
      if (selected.has(b.id)) selectedCount += 1;
    }
    const totalPages = Math.max(1, Math.ceil(batches.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = batches.slice(safePage * pageSize, (safePage + 1) * pageSize);

    for (const b of slice) {
      const isSel = selected.has(b.id);
      const mark = isSel ? "☑️" : "⬜";
      const ch = b.telegramChannelId ? " 📺" : " ⚪";
      kb.text(`${mark}${ch} ${b.name}`.slice(0, 42), `bcast:toggle:${b.id}`).row();
    }

    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `bcast:pg:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `bcast:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `bcast:pg:${safePage + 1}`);
      kb.row();
    }
  }

  kb.text("Select All", "bcast:all")
    .text("Clear", "bcast:none")
    .row()
    .text(pin ? "📌 Pin: ON" : "📌 Pin: OFF", "bcast:pin")
    .row()
    .text(
      `✅ Continue (${selectedCount} ${mode === "channel" ? "ch" : "batch"})`,
      "bcast:go"
    )
    .row();
  return helpAndCancelRow(kb, "broadcast");
}

export function broadcastConfirmKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("✅ Send Now", "bcast:send")
    .text("✏️ Edit", "bcast:edit")
    .row()
    .text("❌ Cancel", "flow:cancel");
}

export function verifiedJoinChannelKeyboard(
  batches: Batch[],
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const channels = groupBatchesByChannel(batches);
  const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const kb = new InlineKeyboard();
  for (const ch of slice) {
    const suffix = ch.batches.length > 1 ? ` (${ch.batches.length})` : "";
    kb.text(`🔐 ${ch.title}${suffix}`.slice(0, 42), `vjch:${ch.channelId}:${safePage}`).row();
  }

  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️ Prev", `vjpg:${safePage - 1}`);
    kb.text(`${safePage + 1}/${totalPages}`, `vjnoop:${safePage}`);
    if (safePage < totalPages - 1) kb.text("Next ➡️", `vjpg:${safePage + 1}`);
    kb.row();
  }

  if (channels.length > 0) {
    kb.text("🌐 Generate All Links", "vjall")
      .text("☑️ Multi-Select", "vjm:open")
      .row();
  }

  return helpAndCancelRow(kb, "verified_join");
}

export function verifiedJoinMultiSelectKeyboard(
  batches: Batch[],
  selectedChannelIds: string[],
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const channels = groupBatchesByChannel(batches);
  const selected = new Set(selectedChannelIds);
  const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const kb = new InlineKeyboard();
  for (const ch of slice) {
    const mark = selected.has(ch.channelId) ? "☑️" : "⬜";
    const suffix = ch.batches.length > 1 ? ` (${ch.batches.length})` : "";
    kb.text(`${mark} ${ch.title}${suffix}`.slice(0, 42), `vjm:tog:${ch.channelId}`).row();
  }

  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️ Prev", `vjm:pg:${safePage - 1}`);
    kb.text(`${safePage + 1}/${totalPages}`, `vjm:noop:${safePage}`);
    if (safePage < totalPages - 1) kb.text("Next ➡️", `vjm:pg:${safePage + 1}`);
    kb.row();
  }

  kb.text("Select All", "vjm:all")
    .text("Clear", "vjm:clr")
    .row()
    .text(`✅ Generate Selected (${selected.size})`, "vjm:go")
    .row();
  return helpAndCancelRow(kb, "verified_join");
}

export function batchExcelPickerKeyboard(
  batches: Batch[],
  mode: "channel" | "batch" = "channel",
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const kb = new InlineKeyboard();
  kb.text(mode === "channel" ? "📺 By Channel ✓" : "📺 By Channel", "xls:mode:channel")
    .text(mode === "batch" ? "🗂 By Batch ✓" : "🗂 By Batch", "xls:mode:batch")
    .row();

  if (mode === "channel") {
    const channels = groupBatchesByChannel(batches);
    const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);
    for (const ch of slice) {
      const suffix = ch.batches.length > 1 ? ` (${ch.batches.length})` : "";
      kb.text(`📺 ${ch.title}${suffix}`.slice(0, 42), `xls:ch:${ch.channelId}`).row();
    }
    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `xls:pg:ch:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `xls:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `xls:pg:ch:${safePage + 1}`);
      kb.row();
    }
  } else {
    const totalPages = Math.max(1, Math.ceil(batches.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = batches.slice(safePage * pageSize, (safePage + 1) * pageSize);
    for (const b of slice) {
      const icon = b.telegramChannelId ? "📺" : "⚪";
      kb.text(`${icon} ${b.name}`.slice(0, 42), `xls:b:${b.id}`).row();
    }
    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `xls:pg:b:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `xls:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `xls:pg:b:${safePage + 1}`);
      kb.row();
    }
  }

  return helpAndCancelRow(kb, "general");
}

export function mentorNoticePickerKeyboard(
  batches: Batch[],
  mode: "channel" | "batch" = "channel",
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const kb = new InlineKeyboard();
  kb.text(mode === "channel" ? "📺 By Channel ✓" : "📺 By Channel", "ntc:mode:channel")
    .text(mode === "batch" ? "🗂 By Batch ✓" : "🗂 By Batch", "ntc:mode:batch")
    .row();

  if (mode === "channel") {
    const channels = groupBatchesByChannel(batches);
    const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);
    for (const ch of slice) {
      const suffix = ch.batches.length > 1 ? ` (${ch.batches.length})` : "";
      kb.text(`📢 ${ch.title}${suffix}`.slice(0, 42), `ntc:ch:${ch.channelId}`).row();
    }
    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `ntc:pg:ch:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `ntc:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `ntc:pg:ch:${safePage + 1}`);
      kb.row();
    }
  } else {
    const totalPages = Math.max(1, Math.ceil(batches.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = batches.slice(safePage * pageSize, (safePage + 1) * pageSize);
    for (const b of slice) {
      const icon = b.telegramChannelId ? "📺" : "⚪";
      kb.text(`${icon} ${b.name}`.slice(0, 42), `ntc:b:${b.id}`).row();
    }
    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `ntc:pg:b:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `ntc:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `ntc:pg:b:${safePage + 1}`);
      kb.row();
    }
  }

  return helpAndCancelRow(kb, "notice");
}

export function verifiedJoinDetailKeyboard(channelId: string, page: number): InlineKeyboard {
  return new InlineKeyboard()
    .text("🔄 Regenerate Link", `vjregen:${channelId}:${page}`)
    .row()
    .text("⬅️ Back to Channels", `vjpg:${page}`)
    .row()
    .text("🏠 Main Menu", "flow:cancel");
}

export function oneTimeInviteChannelKeyboard(
  batches: Batch[],
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const channels = groupBatchesByChannel(batches);
  const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const kb = new InlineKeyboard();
  for (const ch of slice) {
    const suffix = ch.batches.length > 1 ? ` (${ch.batches.length})` : "";
    kb.text(`🎟 ${ch.title}${suffix}`.slice(0, 42), `invch:${ch.channelId}`).row();
  }

  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️ Prev", `invpg:${safePage - 1}`);
    kb.text(`${safePage + 1}/${totalPages}`, `invnoop:${safePage}`);
    if (safePage < totalPages - 1) kb.text("Next ➡️", `invpg:${safePage + 1}`);
    kb.row();
  }

  return helpAndCancelRow(kb, "menu_admin");
}

export function removeBatchPickerKeyboard(
  batches: Batch[],
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const totalPages = Math.max(1, Math.ceil(batches.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = batches.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const kb = new InlineKeyboard();
  for (const b of slice) {
    const icon = b.telegramChannelId ? "📺" : "⚪";
    kb.text(`${icon} ${b.name}`.slice(0, 42), `rmb:${b.id}:${safePage}`).row();
  }

  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️ Prev", `rmpg:${safePage - 1}`);
    kb.text(`${safePage + 1}/${totalPages}`, `rmnoop:${safePage}`);
    if (safePage < totalPages - 1) kb.text("Next ➡️", `rmpg:${safePage + 1}`);
    kb.row();
  }

  return helpAndCancelRow(kb, "menu_admin");
}

export function removeStudentPickerKeyboard(
  students: BotUser[],
  batchId: string,
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const totalPages = Math.max(1, Math.ceil(students.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = students.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const kb = new InlineKeyboard();
  for (const u of slice) {
    kb.text(`${u.name} (${u.phone})`.slice(0, 42), `rms:${batchId}:${u.id}:${safePage}`).row();
  }

  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️ Prev", `rmspg:${batchId}:${safePage - 1}`);
    kb.text(`${safePage + 1}/${totalPages}`, `rmnoop:${safePage}`);
    if (safePage < totalPages - 1) kb.text("Next ➡️", `rmspg:${batchId}:${safePage + 1}`);
    kb.row();
  }

  kb.text("⬅️ Back to Batches", "rmpg:0").row();
  return helpAndCancelRow(kb, "menu_admin");
}

export function removeStudentConfirmKeyboard(
  batchId: string,
  studentId: string,
  page: number
): InlineKeyboard {
  return new InlineKeyboard()
    .text("✅ Yes, Remove", `rmc:${batchId}:${studentId}:${page}`)
    .text("↩️ Cancel", `rmspg:${batchId}:${page}`);
}

export function unlinkedScopeKeyboard(): InlineKeyboard {
  return helpAndCancelRow(
    new InlineKeyboard()
      .text("🌐 All Channels & Unlinked", "unlk:all")
      .row()
      .text("📺 Select Channels", "unlk:sel:0")
      .row(),
    "menu_admin"
  );
}

export function unlinkedChannelSelectorKeyboard(
  batches: Batch[],
  selectedChannelIds: string[],
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const channels = groupBatchesByChannel(batches);
  const selected = new Set(selectedChannelIds);
  const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const kb = new InlineKeyboard();
  for (const ch of slice) {
    const mark = selected.has(ch.channelId) ? "☑️" : "⬜";
    const suffix = ch.batches.length > 1 ? ` (${ch.batches.length})` : "";
    kb.text(`${mark} ${ch.title}${suffix}`.slice(0, 42), `unlk:tog:${ch.channelId}`).row();
  }

  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️ Prev", `unlk:pg:${safePage - 1}`);
    kb.text(`${safePage + 1}/${totalPages}`, `unlk:noop:${safePage}`);
    if (safePage < totalPages - 1) kb.text("Next ➡️", `unlk:pg:${safePage + 1}`);
    kb.row();
  }

  kb.text("Select All", "unlk:sall")
    .text("Clear", "unlk:clr")
    .row()
    .text(`✅ Export Selected (${selected.size})`, "unlk:go")
    .row();
  return helpAndCancelRow(kb, "menu_admin");
}

export function classRemindChannelKeyboard(
  batches: Batch[],
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const channels = groupBatchesByChannel(batches);
  const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const kb = new InlineKeyboard();
  for (const ch of slice) {
    const suffix = ch.batches.length > 1 ? ` (${ch.batches.length})` : "";
    kb.text(`🔔 ${ch.title}${suffix}`.slice(0, 42), `crmd:ch:${ch.channelId}:${safePage}`).row();
  }

  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️ Prev", `crmd:pg:${safePage - 1}`);
    kb.text(`${safePage + 1}/${totalPages}`, `crmd:noop:${safePage}`);
    if (safePage < totalPages - 1) kb.text("Next ➡️", `crmd:pg:${safePage + 1}`);
    kb.row();
  }

  return helpAndCancelRow(kb, "menu_admin");
}

export function classRemindDetailKeyboard(
  channelId: string,
  enabled: boolean,
  page: number
): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text("🗓 Set Days", `crmd:days:${channelId}:${page}`)
    .text("⏰ Set Time (IST)", `crmd:time:${channelId}:${page}`)
    .row()
    .text("💬 Custom Message", `crmd:msg:${channelId}:${page}`)
    .text(enabled ? "🟢 Auto: ON" : "⚪ Auto: OFF", `crmd:tog:${channelId}:${page}`)
    .row()
    .text("🔔 30m", `crmd:now:${channelId}:30`)
    .text("🔔 10m", `crmd:now:${channelId}:10`)
    .text("🔴 LIVE", `crmd:now:${channelId}:0`)
    .row()
    .text("⬅️ Back to Channels", `crmd:pg:${page}`)
    .row();
  return helpAndCancelRow(kb, "menu_admin");
}

const DAY_LABELS: Array<{ d: number; label: string }> = [
  { d: 1, label: "Mon" },
  { d: 2, label: "Tue" },
  { d: 3, label: "Wed" },
  { d: 4, label: "Thu" },
  { d: 5, label: "Fri" },
  { d: 6, label: "Sat" },
  { d: 0, label: "Sun" },
];

export function classRemindDaysKeyboard(
  channelId: string,
  daysOfWeek: number[],
  page: number
): InlineKeyboard {
  const set = new Set(daysOfWeek);
  const kb = new InlineKeyboard();
  DAY_LABELS.slice(0, 4).forEach(({ d, label }) => {
    kb.text(`${set.has(d) ? "✅" : "⬜"} ${label}`, `crmd:d:${channelId}:${d}:${page}`);
  });
  kb.row();
  DAY_LABELS.slice(4).forEach(({ d, label }) => {
    kb.text(`${set.has(d) ? "✅" : "⬜"} ${label}`, `crmd:d:${channelId}:${d}:${page}`);
  });
  kb.row();
  kb.text("💾 Done", `crmd:ch:${channelId}:${page}`).row();
  return kb;
}

export function weeklyNudgeSettingsKeyboard(enabled: boolean): InlineKeyboard {
  return helpAndCancelRow(
    new InlineKeyboard()
      .text("🗓 Set Day", "wn:day")
      .text("⏰ Set Time (IST)", "wn:time")
      .row()
      .text("🎯 Target Hours", "wn:hrs")
      .text(enabled ? "🟢 Auto: ON" : "⚪ Auto: OFF", "wn:tog")
      .row()
      .text("🚀 Send Nudge Now", "wn:sendask")
      .row(),
    "menu_admin"
  );
}

export function weeklyNudgeDayKeyboard(currentDay: number): InlineKeyboard {
  const kb = new InlineKeyboard();
  DAY_LABELS.slice(0, 4).forEach(({ d, label }) => {
    kb.text(`${d === currentDay ? "✅" : "⬜"} ${label}`, `wn:d:${d}`);
  });
  kb.row();
  DAY_LABELS.slice(4).forEach(({ d, label }) => {
    kb.text(`${d === currentDay ? "✅" : "⬜"} ${label}`, `wn:d:${d}`);
  });
  kb.row();
  kb.text("⬅️ Back", "wn:open").row();
  return kb;
}

export function assignmentReminderSettingsKeyboard(enabled: boolean): InlineKeyboard {
  return helpAndCancelRow(
    new InlineKeyboard()
      .text("1️⃣ 1st Alert (hrs)", "asgcfg:first")
      .text("2️⃣ 2nd Alert (hrs)", "asgcfg:second")
      .row()
      .text(enabled ? "🟢 Alerts: ON" : "⚪ Alerts: OFF", "asgcfg:tog")
      .row()
      .text("⬅️ Back to New Assignment", "adm:newasg")
      .row(),
    "new_assignment"
  );
}

export function newAssignmentPickerKeyboard(
  batches: Batch[],
  mode: "channel" | "batch" = "channel",
  timerLabel = "24h / 3h",
  page = 0,
  pageSize = 5
): InlineKeyboard {
  const kb = new InlineKeyboard();
  kb.text(mode === "channel" ? "📺 By Channel ✓" : "📺 By Channel", "asgp:mode:channel")
    .text(mode === "batch" ? "🗂 By Batch ✓" : "🗂 By Batch", "asgp:mode:batch")
    .row();

  if (mode === "channel") {
    const channels = groupBatchesByChannel(batches);
    const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = channels.slice(safePage * pageSize, (safePage + 1) * pageSize);

    for (const ch of slice) {
      const suffix = ch.batches.length > 1 ? ` (${ch.batches.length})` : "";
      kb.text(`📺 ${ch.title}${suffix}`.slice(0, 42), `asgp:ch:${ch.channelId}`).row();
    }
    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `asgp:pg:ch:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `asgp:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `asgp:pg:ch:${safePage + 1}`);
      kb.row();
    }
  } else {
    const totalPages = Math.max(1, Math.ceil(batches.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = batches.slice(safePage * pageSize, (safePage + 1) * pageSize);

    for (const b of slice) {
      const icon = b.telegramChannelId ? "📺" : "⚪";
      kb.text(`${icon} ${b.name}`.slice(0, 42), `asgp:b:${b.id}`).row();
    }
    if (totalPages > 1) {
      if (safePage > 0) kb.text("⬅️ Prev", `asgp:pg:b:${safePage - 1}`);
      kb.text(`${safePage + 1}/${totalPages}`, `asgp:noop:${safePage}`);
      if (safePage < totalPages - 1) kb.text("Next ➡️", `asgp:pg:b:${safePage + 1}`);
      kb.row();
    }
  }

  kb.text(`⚙️ Timers (${timerLabel})`, "asgcfg:open").row();
  return helpAndCancelRow(kb, "new_assignment");
}

export interface MentorPingItem {
  mentorId: string;
  mentorName: string;
  linked: boolean;
  pendingCount: number;
  openDoubts: number;
}

export function pingMentorsSelectorKeyboard(
  mentors: MentorPingItem[],
  selectedIds: string[],
  page = 0,
  hasNote = false,
  pageSize = 5
): InlineKeyboard {
  const selected = new Set(selectedIds);
  const totalPages = Math.max(1, Math.ceil(mentors.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = mentors.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const kb = new InlineKeyboard();
  for (const m of slice) {
    const mark = selected.has(m.mentorId) ? "☑️" : "⬜";
    const status = m.linked ? "📱" : "⚪";
    kb.text(
      `${mark} ${status} ${m.mentorName} (${m.pendingCount}L/${m.openDoubts}D)`.slice(0, 42),
      `png:tog:${m.mentorId}`
    ).row();
  }

  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️ Prev", `png:pg:${safePage - 1}`);
    kb.text(`${safePage + 1}/${totalPages}`, `png:noop:${safePage}`);
    if (safePage < totalPages - 1) kb.text("Next ➡️", `png:pg:${safePage + 1}`);
    kb.row();
  }

  kb.text("Select All", "png:all")
    .text("Clear", "png:clr")
    .row()
    .text(hasNote ? "💬 Edit Note ✓" : "💬 Add Note (optional)", "png:note")
    .row()
    .text(`📨 Ping Selected (${selected.size})`, "png:go")
    .row();
  return helpAndCancelRow(kb, "menu_admin");
}

export const LINK_MANAGER_PAGE_SIZE = 5;

export function linkManagerKeyboard(
  batches: Batch[],
  mode: "ch" | "dc",
  page: number,
  pageSize = LINK_MANAGER_PAGE_SIZE
): InlineKeyboard {
  const totalPages = Math.max(1, Math.ceil(batches.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = batches.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const kb = new InlineKeyboard();
  for (const b of slice) {
    const linked = mode === "ch" ? Boolean(b.telegramChannelId) : Boolean(b.telegramDiscussionGroupId);
    const icon = linked ? "✅" : "⚪";
    kb.text(`${icon} ${b.name}`.slice(0, 42), `lnkv:${mode}:${b.id}:${safePage}`).row();
  }

  if (totalPages > 1) {
    if (safePage > 0) {
      kb.text("⬅️ Prev", `lnkpg:${mode}:${safePage - 1}`);
    }
    kb.text(`${safePage + 1}/${totalPages}`, `lnknoop:${mode}:${safePage}`);
    if (safePage < totalPages - 1) {
      kb.text("Next ➡️", `lnkpg:${mode}:${safePage + 1}`);
    }
    kb.row();
  }

  return helpAndCancelRow(kb, mode === "ch" ? "link_channel" : "link_discussion");
}

export function linkBatchDetailKeyboard(
  batch: Batch,
  mode: "ch" | "dc",
  page: number
): InlineKeyboard {
  const isLinked = mode === "ch" ? Boolean(batch.telegramChannelId) : Boolean(batch.telegramDiscussionGroupId);
  const label = mode === "ch" ? "Channel" : "Discussion Group";
  const kb = new InlineKeyboard();
  kb.text(isLinked ? `🔄 Change ${label}` : `🔗 Link ${label}`, `lnks:${mode}:${batch.id}`).row();
  if (isLinked) {
    kb.text(`🗑 Remove ${label}`, `lnkr:${mode}:${batch.id}:${page}`).row();
  }
  kb.text("⬅️ Back to List", `lnkpg:${mode}:${page}`).row();
  return helpAndCancelRow(kb, mode === "ch" ? "link_channel" : "link_discussion");
}

export function linkUnlinkConfirmKeyboard(
  batchId: string,
  mode: "ch" | "dc",
  page: number
): InlineKeyboard {
  return new InlineKeyboard()
    .text("✅ Yes, Remove", `lnkc:${mode}:${batchId}:${page}`)
    .text("↩️ Keep Linked", `lnkv:${mode}:${batchId}:${page}`);
}
