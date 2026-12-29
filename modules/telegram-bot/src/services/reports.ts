import PDFDocument from "pdfkit";
import * as XLSX from "xlsx";
import {
  PART_LABELS,
  type Batch,
  type BatchHealthSnapshot,
  type BotUser,
  type LogbookEntry,
  type UnlinkedTracker,
} from "../types";
import { computeSummary } from "../store/adapter";

function safeName(raw: string): string {
  return (
    String(raw || "export")
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "export"
  );
}

function safeSheetName(raw: string, fallback: string, used: Set<string>): string {
  const cleaned =
    String(raw || fallback)
      .replace(/[\\/?*[\]:]/g, " ")
      .trim()
      .slice(0, 28) || fallback;
  let candidate = cleaned;
  let idx = 2;
  while (used.has(candidate)) {
    candidate = `${cleaned.slice(0, 24)}_${idx}`;
    idx += 1;
  }
  used.add(candidate);
  return candidate;
}

function formatProofLabel(proofUrl: string | null): string {
  if (!proofUrl) return "";
  if (proofUrl.startsWith("telegram-file:photo:")) return "[Photo proof attached via Telegram]";
  if (proofUrl.startsWith("telegram-file:document:")) return "[Document proof attached via Telegram]";
  return proofUrl;
}

function formatStatusLabel(status: string): string {
  const up = String(status || "").toUpperCase();
  if (up === "VERIFIED") return "Verified";
  if (up === "SUBMITTED") return "Submitted";
  if (up === "NEEDS_REVISION") return "Needs Revision";
  return "Draft";
}

/**
 * Generates an official A4 NEP 2020 Internship Digital Logbook PDF
 * styled to match the Unisole LMS print view.
 */
export function generateStudentLogbookPdf(
  student: BotUser,
  batch: Batch | undefined,
  entries: LogbookEntry[]
): Promise<{ buffer: Buffer; filename: string }> {
  return new Promise((resolve, reject) => {
    const summary = computeSummary(entries);
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 38, left: 38, right: 38, bottom: 42 },
      bufferPages: true,
      info: {
        Title: `UNISOLE NEP Logbook - ${student.name}`,
        Author: "UNISOLE AI LABS",
      },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () =>
      resolve({
        buffer: Buffer.concat(chunks),
        filename: `${safeName(student.rollNumber || student.name)}_NEP_Logbook.pdf`,
      })
    );
    doc.on("error", reject);

    const left = 38;
    const contentW = doc.page.width - left * 2;
    const bottomLimit = doc.page.height - 46;
    const borderCol = "#CBD5E1";
    const darkBorder = "#111827";
    const muted = "#6B7280";
    const ink = "#111827";
    const printedDate = new Date().toLocaleDateString("en-US", {
      month: "numeric",
      day: "numeric",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    });

    // ── Header (Matches LMS Print View) ─────────────────────────────────────
    let y = 38;
    doc.fillColor("#4B5563").font("Helvetica-Bold").fontSize(7.5)
      .text("UNISOLE AI LABS · NEP 2020 INTERNSHIP PROGRAM", left, y, { width: contentW * 0.65 });
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(17.5)
      .text("Internship Digital Logbook", left, y + 12, { width: contentW * 0.65 });
    doc.fillColor(muted).font("Helvetica").fontSize(7.8)
      .text("4 Credits · Mandatory 120 Hours · Official Activity & Verification Record", left, y + 34, {
        width: contentW * 0.65,
      });

    // Right stats column
    const rx = left + contentW * 0.66;
    const rw = contentW * 0.34;
    doc.fillColor("#374151").font("Helvetica-Bold").fontSize(8)
      .text(`Printed: ${printedDate}`, rx, y + 8, { width: rw, align: "right" });
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(8.2)
      .text(
        `Verified: ${summary.verifiedHours} / ${summary.targetHours} hrs (${summary.progressPct}%)`,
        rx,
        y + 20,
        { width: rw, align: "right" }
      );
    doc.fillColor("#4B5563").font("Helvetica").fontSize(7.9)
      .text(`Total Logged: ${summary.totalHours} / ${summary.targetHours} hrs`, rx, y + 32, {
        width: rw,
        align: "right",
      });

    y += 50;
    doc.moveTo(left, y).lineTo(left + contentW, y).lineWidth(1.5).strokeColor(darkBorder).stroke();
    y += 14;

    // ── Student Info Grid (3 rows, crisp thin borders) ──────────────────────
    const infoRows: Array<Array<{ label: string; value: string; wFrac: number }>> = [
      [
        { label: "Student Name", value: student.name || "—", wFrac: 0.21 },
        { label: "", value: "", wFrac: 0 },
      ],
    ];
    void infoRows;

    const r1Cols = [
      { text: "Student Name", w: contentW * 0.2, bold: true },
      { text: student.name || "—", w: contentW * 0.3, bold: false },
      { text: "University Roll No.", w: contentW * 0.22, bold: true },
      { text: student.rollNumber || "—", w: contentW * 0.28, bold: false },
    ];
    const r2Cols = [
      { text: "College / University", w: contentW * 0.2, bold: true },
      { text: student.collegeName || batch?.collegeName || "—", w: contentW * 0.3, bold: false },
      { text: "Internship Pathway", w: contentW * 0.22, bold: true },
      { text: batch?.pathwayTitle || "Agentic AI", w: contentW * 0.28, bold: false },
    ];
    const r3Cols = [
      { text: "Phone / Email", w: contentW * 0.2, bold: true },
      {
        text: `${student.phone ? (student.phone.startsWith("+") ? student.phone : `+91${student.phone}`) : "—"} · ${student.email || "—"}`,
        w: contentW * 0.8,
        bold: false,
      },
    ];

    const drawGridRow = (cols: Array<{ text: string; w: number; bold: boolean }>) => {
      let maxH = 22;
      for (const c of cols) {
        doc.font(c.bold ? "Helvetica-Bold" : "Helvetica").fontSize(8);
        const h = doc.heightOfString(c.text, { width: c.w - 14 });
        if (h + 10 > maxH) maxH = h + 10;
      }
      let cx = left;
      for (const c of cols) {
        doc.rect(cx, y, c.w, maxH).lineWidth(0.6).strokeColor(borderCol).stroke();
        doc
          .fillColor(c.bold ? "#374151" : ink)
          .font(c.bold ? "Helvetica-Bold" : "Helvetica")
          .fontSize(8)
          .text(c.text, cx + 7, y + (maxH - doc.heightOfString(c.text, { width: c.w - 14 })) / 2, {
            width: c.w - 14,
          });
        cx += c.w;
      }
      y += maxH;
    };

    drawGridRow(r1Cols);
    drawGridRow(r2Cols);
    drawGridRow(r3Cols);

    y += 14;

    // ── Logbook Table Header ────────────────────────────────────────────────
    const colW = [
      contentW * 0.08, // Week
      contentW * 0.13, // Date
      contentW * 0.08, // Hours
      contentW * 0.39, // Work Summary & Proof
      contentW * 0.12, // Status
      contentW * 0.2,  // Reviewer Note
    ];
    const headers = ["Week", "Date", "Hours", "Work Summary & Proof", "Status", "Reviewer Note"];

    const drawTableHead = () => {
      let cx = left;
      const hh = 21;
      doc.rect(left, y, contentW, hh).fill("#F3F4F6");
      headers.forEach((h, idx) => {
        doc.rect(cx, y, colW[idx], hh).lineWidth(0.6).strokeColor(borderCol).stroke();
        doc.fillColor("#111827").font("Helvetica-Bold").fontSize(7.6).text(h, cx + 5, y + 6.5, {
          width: colW[idx] - 10,
          align: idx === 2 ? "center" : "left",
        });
        cx += colW[idx];
      });
      y += hh;
    };

    drawTableHead();

    const ordered = [...entries].sort(
      (a, b) => a.weekNumber - b.weekNumber || a.entryDate.localeCompare(b.entryDate)
    );

    if (ordered.length === 0) {
      const emptyH = 38;
      doc.rect(left, y, contentW, emptyH).lineWidth(0.6).strokeColor(borderCol).stroke();
      doc.fillColor(muted).font("Helvetica").fontSize(8.2)
        .text("No logbook entries recorded.", left, y + 14, { width: contentW, align: "center" });
      y += emptyH;
    } else {
      for (const e of ordered) {
        const proofLabel = formatProofLabel(e.proofUrl);
        const summaryBlock = [
          `${PART_LABELS[e.activityType] || e.activityType}`,
          e.summary,
          ...(proofLabel ? [proofLabel] : []),
        ].join("\n");

        const cellTexts = [
          `W${e.weekNumber}`,
          e.entryDate,
          `${e.hoursCompleted}h`,
          summaryBlock,
          formatStatusLabel(e.status),
          e.reviewerNote || "—",
        ];

        doc.font("Helvetica").fontSize(7.5);
        let rowH = 22;
        cellTexts.forEach((txt, idx) => {
          const h = doc.heightOfString(txt, { width: colW[idx] - 10 });
          if (h + 10 > rowH) rowH = h + 10;
        });

        if (y + rowH > bottomLimit - 60) {
          doc.addPage();
          y = 38;
          drawTableHead();
        }

        let cx = left;
        cellTexts.forEach((txt, idx) => {
          doc.rect(cx, y, colW[idx], rowH).lineWidth(0.5).strokeColor(borderCol).stroke();
          doc
            .fillColor(idx === 4 && e.status === "VERIFIED" ? "#047857" : idx === 4 && e.status === "NEEDS_REVISION" ? "#B45309" : "#1F2937")
            .font(idx === 0 || idx === 2 || idx === 4 ? "Helvetica-Bold" : "Helvetica")
            .fontSize(7.4)
            .text(txt, cx + 5, y + 5, {
              width: colW[idx] - 10,
              align: idx === 2 ? "center" : "left",
            });
          cx += colW[idx];
        });
        y += rowH;
      }
    }

    // ── Summary Total Row (matches LMS!) ────────────────────────────────────
    const totH = 23;
    doc.rect(left, y, contentW, totH).fill("#F9FAFB");
    doc.rect(left, y, colW[0] + colW[1], totH).lineWidth(0.6).strokeColor(borderCol).stroke();
    doc.rect(left + colW[0] + colW[1], y, colW[2], totH).lineWidth(0.6).strokeColor(borderCol).stroke();
    doc.rect(left + colW[0] + colW[1] + colW[2], y, colW[3] + colW[4] + colW[5], totH)
      .lineWidth(0.6)
      .strokeColor(borderCol)
      .stroke();

    doc.fillColor(ink).font("Helvetica-Bold").fontSize(7.8)
      .text("Total / Target", left + 6, y + 7.5, { width: colW[0] + colW[1] - 12 });
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(7.8)
      .text(`${summary.totalHours}h`, left + colW[0] + colW[1], y + 7.5, {
        width: colW[2],
        align: "center",
      });
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(7.8)
      .text(
        `Verified: ${summary.verifiedHours} / ${summary.targetHours} hrs (${summary.progressPct}%)`,
        left + colW[0] + colW[1] + colW[2] + 6,
        y + 7.5,
        { width: colW[3] + colW[4] + colW[5] - 12 }
      );
    y += totH + 8;

    // Tiny Part A/B/C split line (30/30/60)
    doc.fillColor("#4B5563").font("Helvetica").fontSize(7.3)
      .text(
        `Part A (Theory): ${summary.byPart.THEORY.verifiedHours}/30h verified  ·  Part B (Practical): ${summary.byPart.PRACTICAL.verifiedHours}/30h verified  ·  Part C (Field Work): ${summary.byPart.FIELD_WORK.verifiedHours}/60h verified`,
        left,
        y,
        { width: contentW, align: "left" }
      );

    // ── Bottom Signature Block (matches LMS!) ───────────────────────────────
    const sigBlockH = 72;
    if (y + sigBlockH + 20 > bottomLimit) {
      doc.addPage();
      y = 38;
    } else {
      y += 42;
    }

    const sigGap = 20;
    const sigW = (contentW - sigGap * 2) / 3;
    const sigs = [
      { title: "Student Signature", name: student.name || "________________" },
      { title: "External Mentor (Unisole)", name: "________________" },
      { title: "College Faculty Supervisor", name: "________________" },
    ];
    sigs.forEach((s, idx) => {
      const sx = left + idx * (sigW + sigGap);
      doc.moveTo(sx, y).lineTo(sx + sigW, y).lineWidth(0.9).strokeColor("#111827").stroke();
      doc.fillColor(ink).font("Helvetica-Bold").fontSize(7.8).text(s.title, sx, y + 6, { width: sigW });
      doc.fillColor("#4B5563").font("Helvetica").fontSize(7.2)
        .text(`Name: ${s.name}`, sx, y + 18, { width: sigW })
        .text("Date: ________________", sx, y + 29, { width: sigW });
    });

    // Page footer (temporarily clear bottom margin so zero extra blank pages)
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const oldBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.fillColor("#9CA3AF").font("Helvetica").fontSize(7).text(
        `UNISOLE AI LABS · NEP 2020 Digital Logbook (${student.rollNumber || student.name}) · Page ${i + 1} of ${range.count}`,
        left,
        doc.page.height - 24,
        { width: contentW, align: "center", lineBreak: false }
      );
      doc.page.margins.bottom = oldBottom;
    }

    doc.end();
  });
}

function buildBatchRows(students: BotUser[], entries: LogbookEntry[]) {
  return students.map((s) => {
    const stuEntries = entries.filter((e) => e.userId === s.id);
    const sum = computeSummary(stuEntries);
    return {
      "Roll Number": s.rollNumber || "—",
      "Student Name": s.name,
      Phone: s.phone,
      "Telegram Linked": s.telegramChatId ? "Yes" : "No",
      "Theory Verified (h)": sum.byPart.THEORY.verifiedHours,
      "Practical Verified (h)": sum.byPart.PRACTICAL.verifiedHours,
      "Field Work Verified (h)": sum.byPart.FIELD_WORK.verifiedHours,
      "Total Verified (h)": sum.verifiedHours,
      "Total Logged (h)": sum.totalHours,
      "Target (h)": sum.targetHours,
      "Progress %": sum.progressPct,
      Pending: sum.pendingCount,
      "Needs Revision": sum.revisionCount,
    };
  });
}

export function generateBatchExcel(
  batch: Batch,
  students: BotUser[],
  entries: LogbookEntry[]
): { buffer: Buffer; filename: string } {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(buildBatchRows(students, entries)), "Batch Summary");
  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return { buffer, filename: `${safeName(batch.name)}_Logbooks.xlsx` };
}

export function generateAllBatchesRollupExcel(
  items: Array<{ health: BatchHealthSnapshot; students: BotUser[]; entries: LogbookEntry[] }>
): { buffer: Buffer; filename: string } {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>(["Overview"]);

  const overviewRows = items.map(({ health }) => ({
    Batch: health.batch.name,
    College: health.batch.collegeName,
    Mentor: health.mentorName,
    "Channel Linked": health.batch.telegramChannelId ? "Yes" : "No",
    "Telegram Channel": health.batch.telegramChannelTitle || (health.batch.telegramChannelId ? health.batch.telegramChannelId : "Not linked"),
    "Channel ID": health.batch.telegramChannelId || "—",
    "Verified Join Link": health.batch.joinRequestLink || "Not generated",
    "Discussion Group": health.batch.telegramDiscussionGroupId ? "Yes" : "No",
    Students: health.studentCount,
    "Linked on Bot": health.linkedStudentCount,
    "Pending Logbooks": health.pendingLogbooks,
    "Verified Logbooks": health.verifiedLogbooks,
    "Open Doubts": health.openDoubts,
    "Upcoming Assignments": health.upcomingAssignments,
    "Inactive (7d)": health.inactiveStudentIds.length,
    "Verified Hours": health.verifiedHours,
    "Total Logged Hours": health.totalHours,
  }));

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(overviewRows), "Overview");
  for (let i = 0; i < items.length; i += 1) {
    const { health, students, entries } = items[i];
    const sheetName = safeSheetName(health.batch.name, `Batch_${i + 1}`, used);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(buildBatchRows(students, entries)), sheetName);
  }

  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return {
    buffer,
    filename: `UNISOLE_All_Batches_Rollup_${new Date().toISOString().slice(0, 10)}.xlsx`,
  };
}

export function generateUnlinkedTrackerExcel(tracker: UnlinkedTracker): {
  buffer: Buffer;
  filename: string;
} {
  const wb = XLSX.utils.book_new();
  const mentorRows = tracker.mentors.map((m) => ({
    Name: m.name,
    Phone: m.phone,
    Batches: m.batchCount,
    "Channel Name": m.channelNames.join(", ") || "—",
    "Verified Join Link": m.verifiedLinks.join(" | ") || "Not generated",
    Status: "Not Linked on Telegram",
  }));
  const studentRows = tracker.students.map((s) => ({
    "Roll Number": s.rollNumber || "—",
    Name: s.name,
    Phone: s.phone,
    Batch: s.batchNames.join(", ") || "—",
    "Channel Name": s.channelNames.join(", ") || "—",
    "Verified Join Link": s.verifiedLinks.join(" | ") || "Not generated",
    Status: "Not Linked on Telegram",
  }));

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(studentRows.length ? studentRows : [{ Info: "All students linked!" }]),
    "Unlinked Students"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(mentorRows.length ? mentorRows : [{ Info: "All mentors linked!" }]),
    "Unlinked Mentors"
  );

  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return {
    buffer,
    filename: `UNISOLE_Unlinked_Tracker_${new Date().toISOString().slice(0, 10)}.xlsx`,
  };
}

export function generateOnboardingLinksExcel(
  rows: Array<{
    name: string;
    phone: string;
    batchName: string;
    rollNumber?: string;
    inviteLink: string;
    status: string;
  }>
): { buffer: Buffer; filename: string } {
  const wb = XLSX.utils.book_new();
  const sheetRows = rows.map((r) => ({
    Name: r.name,
    Phone: r.phone,
    "Roll Number": r.rollNumber || "—",
    Batch: r.batchName,
    "Single-Use Invite Link": r.inviteLink,
    Status: r.status,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), "Onboarding Invites");
  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return {
    buffer,
    filename: `UNISOLE_Bulk_Invites_${new Date().toISOString().slice(0, 10)}.xlsx`,
  };
}
