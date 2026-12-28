/**
 * Friendly plain-English Help guides for every menu & wizard step.
 * Keeps explanations short, crystal-clear, and actionable for first-time users.
 */
export const HELP_GUIDES: Record<string, { title: string; body: string }> = {
  general: {
    title: "Need Help?",
    body: "Follow the instruction right above the buttons, or tap <b>Cancel</b> to return to your main menu.\nType /start anytime if you feel lost.",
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
      "• <b>📢 My Batch Info:</b> View your mentor, schedule, and Google Meet link.",
      "• <b>💡 Quick FAQ:</b> Instant answers to common questions (30/30/60 split, class link, PDF, proof, revoke).",
    ].join("\n"),
  },
  menu_mentor: {
    title: "Mentor Menu Guide",
    body: [
      "You only see <b>your own assigned batches and students</b>.",
      "• <b>⏳ Pending Queue:</b> Tap Verify or Needs Revision on submitted student logbooks.",
      "• <b>❓ Open Doubts:</b> Reply to student questions with text, a <b>voice note</b>, photo, or PDF.",
      "• <b>📚 My Batches:</b> Quick summary of your batches.",
      "• <b>📢 Post Notice:</b> Announce directly in your batch's Telegram channel.",
      "• <b>📊 Export Excel:</b> Download your batch's logbook report (.xlsx).",
      "• <b>🔔 Nudge Inactive:</b> Remind students who logged 0 hours in the last 7 days.",
    ].join("\n"),
  },
  menu_admin: {
    title: "Admin Command Center Guide",
    body: [
      "• <b>🛰 Ops Dashboard:</b> 1-screen health check across every batch & mentor backlog.",
      "• <b>📺 Link Channel:</b> Bind a Telegram batch channel so the bot posts & pins updates there.",
      "• <b>💬 Link Discussion:</b> Forward <code>#doubt</code> messages from a discussion group to the mentor.",
      "• <b>📣 Broadcast:</b> Send one notice to multiple batch channels at once.",
      "• <b>📌 Refresh Pins:</b> Update the live progress card at the top of every linked channel.",
      "• <b>🔐 Verified Join Link:</b> 1 reusable link per batch — ONLY enrolled phone numbers are auto-approved.",
      "• <b>📥 Bulk CSV Invites:</b> Upload a CSV to onboard a whole batch & get an Excel sheet of invite links.",
      "• <b>🚫 Remove Student:</b> Removes student, cancels unused invites & removes them from channel.",
      "• <b>🩺 Unlinked Tracker:</b> Download Excel of mentors/students who haven't linked Telegram yet.",
      "• <b>📑 All-Batches Excel:</b> 1 workbook with Overview + 1 tab per batch.",
      "• <b>🔔 Class Remind / ⏰ Weekly Nudge / ➕ New Assignment / ⚠️ Ping Mentors:</b> Quick automation actions.",
    ].join("\n"),
  },
  logbook: {
    title: "Log Hours — Step 1 of 5 (Category)",
    body: [
      "Pick which part of your <b>120-hour NEP internship</b> this activity counts toward:",
      "• <b>Part A · Theory (30h):</b> Orientation, lectures, concepts, safety & ethics.",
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
    title: "Multi-Batch Broadcast",
    body: "1. Tap batch rows to turn checkboxes <b>☑️ ON</b> or <b>⬜ OFF</b> (or use Select All).\n2. Toggle <b>Pin: ON</b> if you want the message pinned at the top.\n3. Tap <b>Continue</b>, then send your message as:\n<code>Title | Message body</code>",
  },
  notice: {
    title: "Post Batch Notice",
    body: "Send your announcement as:\n<code>Title | Message body</code>\n(Or just type the message directly — the title will default to 'Batch Notice'.)",
  },
  link_channel: {
    title: "Link a Telegram Channel",
    body: "1. Open your batch's Telegram channel.\n2. Add this bot as an <b>Admin</b> (Post, Edit, Invite, Ban permissions ON).\n3. Either:\n   • Forward <b>any post</b> from that channel into this chat, <b>OR</b>\n   • Type <code>/chatid</code> inside the channel, copy the <code>-100...</code> ID it replies with, and paste it here.\nThe bot connects them and pins a clean Welcome message!",
  },
  link_discussion: {
    title: "Link a Discussion Group",
    body: "1. Add this bot to the discussion group attached to the batch channel.\n2. Type <code>/chatid</code> inside that group and copy the number starting with <code>-100</code>.\n   <i>(Note: Telegram hides group IDs on forwarded messages, so <code>/chatid</code> is the reliable way.)</i>\n3. Paste that ID here. Any message starting with <code>#doubt</code> will ping the mentor!",
  },
  bulk_csv: {
    title: "Bulk CSV Onboarding",
    body: "Upload a <b>.csv file</b> or paste lines formatted like:\n<code>Name,Phone,RollNo\nRavi Kumar,9816001122,GCS2410</code>\nThe bot enrolls them, makes a personal 1-time invite link per student, and sends you back an Excel sheet with all links.",
  },
  new_batch: {
    title: "New Batch Wizard",
    body: "Creates a new batch directly in PostgreSQL.\nStep 1: Type the batch name.\nStep 2: Pick a mentor.\nStep 3: Clone schedule/link from an existing batch OR send custom details:\n<code>College | Schedule | 18:00 | Meet URL</code>",
  },
  new_assignment: {
    title: "New Assignment Deadline",
    body: "Send in this exact format:\n<code>Title | YYYY-MM-DD HH:mm | Description</code>\nExample:\n<code>Week 3 Report | 2026-12-30 18:00 | Upload 1-page PDF</code>\nThe bot posts it immediately and sends automatic reminders 24h and 3h before due time (IST).",
  },
};
