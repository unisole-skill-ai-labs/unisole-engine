/**
 * Friendly plain-English Help guides for every menu & wizard step.
 * Keeps explanations short, crystal-clear, and actionable for first-time users.
 */
export const HELP_GUIDES: Record<string, { title: string; body: string }> = {
  general: {
    title: "Need Help?",
    body: "Follow the instruction right above the buttons, or tap <b>Cancel</b> to return to your main menu.\nType /start anytime if you feel lost, or /clean to clear temporary prompts.",
  },
  menu_student: {
    title: "Student Menu Guide",
    body: [
      "• <b>📝 Log Hours:</b> Submit your daily/weekly NEP internship hours (Theory 30h, Practical 30h, Field Work 60h).",
      "• <b>📊 My Progress:</b> See verified hours, remaining hours, live attendance %, and Part A/B/C progress bars.",
      "• <b>↩️ My Entries:</b> View entries you submitted that are NOT verified yet — revoke any mistake instantly!",
      "• <b>📋 Assignments:</b> Check upcoming deadlines and mark work submitted with a link/note.",
      "• <b>📄 Download PDF:</b> Get your official NEP 2020 Digital Logbook PDF (same format as the LMS).",
      "• <b>💬 Ask Mentor:</b> Send a question straight to your assigned mentor.",
      "• <b>🗂 My Doubts:</b> View all your past questions and mentor replies in one list.",
      "• <b>📢 My Batch Info:</b> View your mentor and schedule.",
      "• <b>💡 Quick FAQ:</b> Instant answers to common questions.",
      "• <b>/clean:</b> Clear temporary bot prompts while keeping PDFs &amp; important messages safe.",
      "• <b>/logout:</b> Unlink your Telegram account from this phone number.",
    ].join("\n"),
  },
  menu_mentor: {
    title: "Mentor Menu Guide",
    body: [
      "You only see <b>your own assigned batches and channels</b>.",
      "• <b>⏳ Pending Queue:</b> Organized <b>by channel</b> (with mentor name). Review 1 entry at a time — tap Verify or Needs Revision (students see your name).",
      "• <b>❓ Open Doubts:</b> Organized <b>by channel</b> (1 at a time). Reply with text, a <b>voice note</b>, photo, or PDF.",
      "• <b>📚 My Batches:</b> Quick summary of your batches.",
      "• <b>📢 Post Notice:</b> Announce directly in your batch's Telegram channel (with preview before send).",
      "• <b>📊 Batch Excel:</b> Export by <b>Channel</b> (default) or <b>Batch</b> (.xlsx).",
      "• <b>🔔 Nudge Inactive:</b> Remind students who logged 0 hours in the last 7 days.",
    ].join("\n"),
  },
  menu_admin: {
    title: "Admin Command Center Guide",
    body: [
      "• <b>🛰 Ops Dashboard:</b> Live health check across every batch &amp; mentor (Detailed/Compact views + nightly 11 PM IST report).",
      "• <b>📺 Link Channel:</b> Paginated manager to view, link, change, or remove Telegram channels from batches.",
      "• <b>💬 Link Discussion:</b> Paginated manager to view, link, change, or remove discussion groups (<code>#doubt</code> auto-forwarding).",
      "• <b>📣 Broadcast:</b> Send notices <b>By Channel</b> (default) or <b>By Batch</b>, paginated, with Pin toggle &amp; preview before sending.",
      "• <b>🔐 Verified Join Link:</b> Reusable join links per channel — ONLY enrolled phone numbers are auto-approved. Generate for 1 channel, multiple channels, or ALL at once, or Regenerate to expire an old link.",
      "• <b>🎟 1-Time Invite:</b> Channel-wise single-use link (7-day expiry, skips phone verification — manual exceptions only).",
      "• <b>🚫 Remove Student:</b> Paginated batch &amp; student picker with confirmation — removes from batch &amp; kicks from channel (keeps student in unassigned list).",
      "• <b>🩺 Unlinked Tracker:</b> Export Excel of unlinked mentors/students for <b>All</b> or <b>Selected Channels</b> (includes Channel Name &amp; Verified Join Link).",
      "• <b>🔔 Class Remind:</b> Set automatic per-channel reminders (custom days, IST time, custom message, ON/OFF) or send 30m/10m/LIVE now.",
      "• <b>⏰ Weekly Nudge:</b> Configurable auto reminder (Day, IST Time, Target Hours/week, ON/OFF) with confirmation before manual send.",
      "• <b>➕ New Assignment:</b> Create deadlines <b>By Channel</b> (default) or <b>By Batch</b> with configurable 1st &amp; 2nd alert timers.",
      "• <b>📑 All-Batches Excel:</b> 1 workbook with Overview (includes Telegram Channel &amp; Verified Link) + 1 tab per batch.",
      "• <b>⚠️ Ping Mentors:</b> Multi-select checklist showing each mentor's per-channel backlog + optional custom note.",
      "• <b>⏳ Pending Queue / ❓ Open Doubts:</b> Channel-wise, paginated 1-by-1 review with reviewer name attribution.",
      "• <b>📊 Batch Excel:</b> Export by <b>Channel</b> (default) or <b>Batch</b> (.xlsx).",
    ].join("\n"),
  },
  logbook: {
    title: "Log Hours — Step 1 of 5 (Category)",
    body: [
      "Pick which part of your <b>120-hour NEP internship</b> this activity counts toward:",
      "• <b>Part A · Theory (30h):</b> Orientation, lectures, concepts, safety &amp; ethics.",
      "• <b>Part B · Practical (30h):</b> Hands-on coding, labs, guided practice.",
      "• <b>Part C · Field Work (60h):</b> Real project work, surveys, field visits, testing, reports.",
    ].join("\n"),
  },
  logbook_week: {
    title: "Log Hours — Step 2 of 5 (Week Number)",
    body: "Tap the internship week this work was done in (<b>W1–W8</b>), or simply <b>type a number</b> (1 to 52) if you're past Week 8.",
  },
  logbook_hours: {
    title: "Log Hours — Step 3 of 5 (Hours)",
    body: "Tap a quick button (<b>1h, 2h, 3h, 4h, 6h</b>) or <b>type any number</b> between 0.25 and 24 (for example, <code>1.5</code>).",
  },
  logbook_summary: {
    title: "Log Hours — Step 4 of 5 (Summary)",
    body: "Write 1–2 short sentences about what you actually learned or completed.\n<i>Example: Built prompt-chaining workflow and tested 3 API calls.</i>",
  },
  logbook_proof: {
    title: "Log Hours — Step 5 of 5 (Proof — Optional)",
    body: "You can:\n• <b>Send a photo/screenshot</b> directly from your phone camera/gallery\n• <b>Send a PDF/document</b>\n• <b>Paste a link</b> (GitHub, Google Drive, Doc)\n• Or tap <b>Skip Proof &amp; Submit</b> to finish right away.",
  },
  doubt: {
    title: "Ask Mentor Doubt",
    body: "Type your question clearly in one message. It goes straight to your assigned mentor's private inbox, and their answer (text, voice note, or photo) arrives right back here.",
  },
  assignment_submit: {
    title: "Submit Assignment",
    body: "Paste your work link (GitHub / Drive / Doc) OR type a short completion note. It marks the assignment as submitted and stops future deadline reminders for you.",
  },
  revision_note: {
    title: "Request Revision",
    body: "Write one short sentence explaining what the student should fix or add. They receive this note immediately in their private chat.",
  },
  doubt_reply: {
    title: "Reply to Student Doubt",
    body: "Send your answer in whichever format is easiest:\n• Normal <b>text message</b>\n• Quick <b>voice note</b>\n• <b>Photo / screenshot</b> (with optional caption)\n• <b>PDF / document</b>\nIt is forwarded straight to the student's chat.",
  },
  broadcast: {
    title: "Broadcast (Channel-wise / Batch-wise)",
    body: "1. Choose <b>By Channel</b> (default) or <b>By Batch</b>.\n2. Toggle checkboxes <b>☑️ ON</b> / <b>⬜ OFF</b> (or Select All / Clear).\n3. Toggle <b>Pin: ON</b> if you want the message pinned.\n4. Tap <b>Continue</b>, send <code>Title | Message body</code>, then review the <b>Preview</b> before tapping <b>Send Now</b>.",
  },
  notice: {
    title: "Post Batch Notice",
    body: "Send your announcement as:\n<code>Title | Message body</code>\nYou'll see a <b>Preview</b> with <b>Send Now / Edit / Cancel</b> before it posts.",
  },
  link_channel: {
    title: "Link / Manage Telegram Channels",
    body: "Tap any batch to view its linked channel, <b>Link / Change</b> it, or <b>Remove</b> it (unlinking only disconnects in the bot — the Telegram channel itself is never deleted).\n\nTo link: add this bot as <b>Admin</b> (Post, Edit, Invite, Ban), then forward any post from the channel OR run <code>/chatid</code> inside it and paste the <code>-100...</code> ID.",
  },
  link_discussion: {
    title: "Link / Manage Discussion Groups",
    body: "Tap any batch to view its linked discussion group, <b>Link / Change</b> it, or <b>Remove</b> it.\n\nTo link: add this bot to the discussion group, run <code>/chatid</code> inside the group, and paste the <code>-100...</code> ID here. Messages starting with <code>#doubt</code> auto-forward to the mentor!",
  },
  new_assignment: {
    title: "New Assignment Deadline",
    body: "1. Pick a target <b>By Channel</b> (default) or <b>By Batch</b>.\n2. Tap <b>⚙️ Timers</b> anytime to customize the 1st &amp; 2nd automatic deadline alerts.\n3. Send:\n<code>Title | YYYY-MM-DD HH:mm | Description</code>\nExample: <code>Week 3 Report | 2026-12-30 18:00 | Upload 1-page PDF</code>",
  },
  verified_join: {
    title: "Phone-Verified Join Links",
    body: "Each channel gets 1 reusable link. When someone clicks <b>Request to Join Channel</b>, the bot checks their verified phone number:\n• Enrolled → Auto-approved!\n• Outsider → Auto-declined!\n\nUse <b>Generate All Links</b> or <b>Multi-Select</b> to copy links for many channels at once, or <b>Regenerate Link</b> to expire a leaked link.",
  },
};
