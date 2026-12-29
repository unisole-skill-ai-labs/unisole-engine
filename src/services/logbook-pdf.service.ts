import PDFDocument from "pdfkit";
import * as XLSX from "xlsx";
import { pool } from "../db";
import { ForbiddenError, NotFoundError } from "../errors";
import { logbookService, type LogbookEntryRecord } from "./logbook.service";
import type { LogbookActivityType } from "../db/schema";
import type { CollegePortalScope } from "./college-portal.service";

const PART_META: Array<{
  type: LogbookActivityType;
  heading: string;
  subtitle: string;
  target: number;
}> = [
  {
    type: "THEORY",
    heading: "Part A — Theory & Orientation Sessions",
    subtitle: "Concepts, lectures, rules, safety & ethics",
    target: 30,
  },
  {
    type: "PRACTICAL",
    heading: "Part B — Practical & Guided Lab Exercises",
    subtitle: "Hands-on labs, coding tasks, guided practice",
    target: 30,
  },
  {
    type: "FIELD_WORK",
    heading: "Part C — Field Work & Project Work",
    subtitle: "Project implementation, field work, testing & documentation",
    target: 60,
  },
];

async function tableExists(tableName: string): Promise<boolean> {
  const res = await pool.query<{ exists: boolean }>(
    `SELECT to_regclass($1) IS NOT NULL AS exists`,
    [`public.${tableName}`]
  );
  return Boolean(res.rows[0]?.exists);
}

function safeFilePart(raw: string): string {
  return String(raw || "student")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48) || "student";
}

function renderPdfBuffer(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 40,
      bufferPages: true,
      info: {
        Title: "UNISOLE NEP 2020 Internship Logbook",
        Author: "UNISOLE Skill AI Labs",
      },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    build(doc);
    doc.end();
  });
}

function drawTableHeader(
  doc: PDFKit.PDFDocument,
  cols: Array<{ label: string; width: number; align?: "left" | "right" | "center" }>,
  y: number
): number {
  const startX = doc.page.margins.left;
  const totalWidth = cols.reduce((acc, c) => acc + c.width, 0);
  const rowHeight = 20;

  doc.save();
  doc.rect(startX, y, totalWidth, rowHeight).fill("#EEF2FF");
  doc.strokeColor("#C7D2FE").lineWidth(0.5).rect(startX, y, totalWidth, rowHeight).stroke();
  doc.fillColor("#1E293B").font("Helvetica-Bold").fontSize(8.5);

  let x = startX;
  for (const col of cols) {
    doc.text(col.label, x + 5, y + 6, {
      width: col.width - 10,
      align: col.align ?? "left",
      lineBreak: false,
    });
    x += col.width;
  }
  doc.restore();
  return y + rowHeight;
}

export const logbookExportService = {
  async generateLogbookPdf(params: {
    studentUserId: string;
    pathwayId?: string;
  }): Promise<{ buffer: Buffer; filename: string }> {
    const userRes = await pool.query(
      `SELECT
         u.id,
         u.name,
         u.phone,
         u.email,
         u.university_roll_number AS "rollNumber",
         c.name AS "collegeName",
         c.short_name AS "collegeShortName"
       FROM public.users u
       LEFT JOIN public.colleges c ON c.id = u.college_id
       WHERE u.id = $1
       LIMIT 1`,
      [params.studentUserId]
    );
    const student = userRes.rows[0];
    if (!student) {
      throw new NotFoundError("Student not found.");
    }

    const logData = await logbookService.listStudentEntries(params.studentUserId, params.pathwayId);
    const entries: LogbookEntryRecord[] = logData.entries || [];
    const summary = logData.summary;

    // Resolve pathway title
    let pathwayTitle = "NEP 2020 Applied Internship";
    const activePathwayId = params.pathwayId || entries[0]?.pathwayId;
    if (activePathwayId) {
      const pRes = await pool.query(`SELECT title FROM public.pathways WHERE id = $1 LIMIT 1`, [
        activePathwayId,
      ]);
      if (pRes.rows[0]?.title) pathwayTitle = pRes.rows[0].title;
    }

    // Resolve mentor name if linked
    let mentorName = "UNISOLE Assigned Mentor";
    const mRes = await pool.query(
      `SELECT u.name
       FROM public.mentor_mentees mm
       JOIN public.mentors m ON m.id = mm.mentor_id
       JOIN public.users u ON u.id = m.user_id
       WHERE mm.mentee_id = $1 AND mm.status = 'ACTIVE'
       ORDER BY mm.assigned_at DESC
       LIMIT 1`,
      [params.studentUserId]
    );
    if (mRes.rows[0]?.name) mentorName = mRes.rows[0].name;

    // Group entries by 3-part activityType
    const grouped: Record<LogbookActivityType, LogbookEntryRecord[]> = {
      THEORY: [],
      PRACTICAL: [],
      FIELD_WORK: [],
    };
    for (const e of entries) {
      const t = (e.activityType || "PRACTICAL") as LogbookActivityType;
      if (grouped[t]) grouped[t].push(e);
      else grouped.PRACTICAL.push(e);
    }

    const buffer = await renderPdfBuffer((doc) => {
      const left = doc.page.margins.left;
      const contentWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const bottomLimit = doc.page.height - doc.page.margins.bottom - 24;

      // Top Title Banner
      doc.fillColor("#312E81").font("Helvetica-Bold").fontSize(15).text("UNISOLE SKILL AI LABS", {
        align: "center",
      });
      doc
        .fillColor("#0F172A")
        .font("Helvetica-Bold")
        .fontSize(12)
        .text("NEP 2020 Undergraduate Internship Logbook", { align: "center" });
      doc
        .fillColor("#475569")
        .font("Helvetica")
        .fontSize(9)
        .text(
          `${student.collegeName || "Himachal Pradesh University Affiliated College"} · Official Hours & Activity Record`,
          { align: "center" }
        );

      let y = doc.y + 8;
      doc.moveTo(left, y).lineTo(left + contentWidth, y).strokeColor("#4F46E5").lineWidth(1.5).stroke();
      y += 12;

      // Student Profile Box
      const boxH = 66;
      doc.roundedRect(left, y, contentWidth, boxH, 6).fillAndStroke("#F8FAFC", "#CBD5E1");
      doc.fillColor("#0F172A").fontSize(9);

      const col1X = left + 10;
      const col2X = left + contentWidth / 2 + 6;
      doc.font("Helvetica-Bold").text("Student Name:", col1X, y + 10, { continued: true }).font("Helvetica").text(` ${student.name || "—"}`);
      doc.font("Helvetica-Bold").text("Roll Number:", col2X, y + 10, { continued: true }).font("Helvetica").text(` ${student.rollNumber || "—"}`);
      doc.font("Helvetica-Bold").text("Pathway / Track:", col1X, y + 26, { continued: true }).font("Helvetica").text(` ${pathwayTitle}`, { width: contentWidth / 2 - 20 });
      doc.font("Helvetica-Bold").text("Assigned Mentor:", col2X, y + 26, { continued: true }).font("Helvetica").text(` ${mentorName}`);
      doc.font("Helvetica-Bold").text("Phone / Email:", col1X, y + 42, { continued: true }).font("Helvetica").text(` ${student.phone || "—"}${student.email ? ` · ${student.email}` : ""}`);
      doc.font("Helvetica-Bold").text("Generated On:", col2X, y + 42, { continued: true }).font("Helvetica").text(` ${new Date().toISOString().slice(0, 10)}`);

      y += boxH + 14;

      // Hours Summary Table
      doc.fillColor("#0F172A").font("Helvetica-Bold").fontSize(10.5).text("Hours Summary (Target: 120 Hours)", left, y);
      y += 16;

      const sumCols = [
        { label: "Category", width: contentWidth - 270 },
        { label: "Target (h)", width: 90, align: "right" as const },
        { label: "Logged (h)", width: 90, align: "right" as const },
        { label: "Verified (h)", width: 90, align: "right" as const },
      ];
      y = drawTableHeader(doc, sumCols, y);

      const drawSummaryRow = (label: string, target: number, logged: number, verified: number, bold = false) => {
        const rh = 18;
        doc.save();
        doc.strokeColor("#E2E8F0").lineWidth(0.5).rect(left, y, contentWidth, rh).stroke();
        doc.fillColor("#0F172A").font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8.5);
        let x = left;
        doc.text(label, x + 5, y + 5, { width: sumCols[0].width - 10, lineBreak: false });
        x += sumCols[0].width;
        doc.text(target.toFixed(1), x + 5, y + 5, { width: sumCols[1].width - 10, align: "right", lineBreak: false });
        x += sumCols[1].width;
        doc.text(logged.toFixed(1), x + 5, y + 5, { width: sumCols[2].width - 10, align: "right", lineBreak: false });
        x += sumCols[2].width;
        doc.text(verified.toFixed(1), x + 5, y + 5, { width: sumCols[3].width - 10, align: "right", lineBreak: false });
        doc.restore();
        y += rh;
      };

      for (const part of PART_META) {
        const b = summary.byActivityType[part.type];
        drawSummaryRow(part.heading, part.target, b?.totalHours ?? 0, b?.verifiedHours ?? 0);
      }
      drawSummaryRow("Total Internship Hours", summary.targetHours, summary.totalHours, summary.verifiedHours, true);
      y += 16;

      // Detailed Entry Tables by Part A / B / C
      const entryCols = [
        { label: "#", width: 24, align: "center" as const },
        { label: "Date / Wk", width: 64 },
        { label: "Topic / Activity", width: 130 },
        { label: "Work Done & Learning Outcome", width: contentWidth - 332 },
        { label: "Hours", width: 44, align: "right" as const },
        { label: "Status", width: 70, align: "center" as const },
      ];

      for (const part of PART_META) {
        const list = grouped[part.type];
        const partTotal = list.reduce((acc, item) => acc + Number(item.hoursCompleted || 0), 0);

        if (y + 56 > bottomLimit) {
          doc.addPage();
          y = doc.page.margins.top;
        }

        doc.fillColor("#312E81").font("Helvetica-Bold").fontSize(10.5).text(
          `${part.heading} (${partTotal.toFixed(1)} / ${part.target} hrs)`,
          left,
          y
        );
        y += 13;
        doc.fillColor("#64748B").font("Helvetica").fontSize(8).text(part.subtitle, left, y);
        y += 12;

        y = drawTableHeader(doc, entryCols, y);

        if (list.length === 0) {
          doc.save();
          doc.strokeColor("#E2E8F0").lineWidth(0.5).rect(left, y, contentWidth, 22).stroke();
          doc.fillColor("#64748B").font("Helvetica-Oblique").fontSize(8).text(
            "No entries recorded yet for this section.",
            left + 8,
            y + 7,
            { width: contentWidth - 16, align: "center" }
          );
          doc.restore();
          y += 30;
          continue;
        }

        list.forEach((item, idx) => {
          const topicText = `${item.title || part.heading}`;
          const descText = [item.summary, item.learningOutcome ? `Outcome: ${item.learningOutcome}` : ""]
            .filter(Boolean)
            .join("\n");

          doc.font("Helvetica").fontSize(7.5);
          const topicH = doc.heightOfString(topicText, { width: entryCols[2].width - 10 });
          const descH = doc.heightOfString(descText, { width: entryCols[3].width - 10 });
          const rowH = Math.max(24, Math.max(topicH, descH) + 10);

          if (y + rowH > bottomLimit) {
            doc.addPage();
            y = doc.page.margins.top;
            y = drawTableHeader(doc, entryCols, y);
          }

          doc.save();
          if (idx % 2 === 1) {
            doc.rect(left, y, contentWidth, rowH).fill("#F8FAFC");
          }
          doc.strokeColor("#E2E8F0").lineWidth(0.5).rect(left, y, contentWidth, rowH).stroke();

          let x = left;
          doc.fillColor("#0F172A").font("Helvetica").fontSize(7.5);
          doc.text(String(idx + 1), x + 2, y + 5, { width: entryCols[0].width - 4, align: "center" });
          x += entryCols[0].width;

          doc.text(
            `${item.entryDate}\nWk ${item.weekNumber}${item.startTime && item.endTime ? `\n${item.startTime}-${item.endTime}` : ""}`,
            x + 4,
            y + 5,
            { width: entryCols[1].width - 8 }
          );
          x += entryCols[1].width;

          doc.font("Helvetica-Bold").text(topicText, x + 5, y + 5, { width: entryCols[2].width - 10 });
          x += entryCols[2].width;

          doc.font("Helvetica").fillColor("#334155").text(descText, x + 5, y + 5, { width: entryCols[3].width - 10 });
          x += entryCols[3].width;

          doc.fillColor("#0F172A").font("Helvetica-Bold").text(
            `${Number(item.hoursCompleted).toFixed(1)}h`,
            x + 4,
            y + 5,
            { width: entryCols[4].width - 8, align: "right" }
          );
          x += entryCols[4].width;

          const statusColor =
            item.status === "VERIFIED"
              ? "#047857"
              : item.status === "SUBMITTED"
              ? "#B45309"
              : item.status === "NEEDS_REVISION"
              ? "#B91C1C"
              : "#475569";
          doc.fillColor(statusColor).font("Helvetica-Bold").fontSize(6.8).text(
            item.status.replace(/_/g, " "),
            x + 2,
            y + 6,
            { width: entryCols[5].width - 4, align: "center" }
          );
          doc.restore();
          y += rowH;
        });

        y += 14;
      }

      // Signature Blocks
      if (y + 90 > bottomLimit) {
        doc.addPage();
        y = doc.page.margins.top;
      }
      y += 20;
      const sigW = (contentWidth - 40) / 3;
      const sigs = ["Student Signature", "UNISOLE Mentor Signature", "College Coordinator Signature"];
      sigs.forEach((label, idx) => {
        const sx = left + idx * (sigW + 20);
        doc.moveTo(sx, y + 36).lineTo(sx + sigW, y + 36).strokeColor("#334155").lineWidth(0.8).stroke();
        doc.fillColor("#334155").font("Helvetica-Bold").fontSize(8.5).text(label, sx, y + 42, {
          width: sigW,
          align: "center",
        });
        doc.fillColor("#64748B").font("Helvetica").fontSize(7.5).text("Date: ____ / ____ / 202_", sx, y + 54, {
          width: sigW,
          align: "center",
        });
      });

      // Add page numbers footer across all buffered pages
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc
          .fillColor("#94A3B8")
          .font("Helvetica")
          .fontSize(7.5)
          .text(
            `UNISOLE Skill AI Labs · NEP 2020 Logbook (${student.rollNumber || student.name}) · Page ${i + 1} of ${range.count}`,
            left,
            doc.page.height - 28,
            { width: contentWidth, align: "center", lineBreak: false }
          );
      }
    });

    const filename = `${safeFilePart(student.rollNumber || student.name)}_NEP_Logbook.pdf`;
    return { buffer, filename };
  },

  async generateCollegeBatchExcel(scope: CollegePortalScope): Promise<{ buffer: Buffer; filename: string }> {
    const collegeFilter = scope.collegeId ? `AND u.college_id = $1` : "";
    const params = scope.collegeId ? [scope.collegeId] : [];

    const res = await pool.query(
      `SELECT
         u.id,
         u.university_roll_number AS "rollNumber",
         u.name AS "studentName",
         u.phone,
         u.email,
         c.name AS "collegeName",
         COALESCE(SUM(CASE WHEN l.activity_type = 'THEORY' AND l.status = 'VERIFIED' THEN l.hours_completed ELSE 0 END), 0)::float AS "theoryVerified",
         COALESCE(SUM(CASE WHEN l.activity_type = 'PRACTICAL' AND l.status = 'VERIFIED' THEN l.hours_completed ELSE 0 END), 0)::float AS "practicalVerified",
         COALESCE(SUM(CASE WHEN l.activity_type = 'FIELD_WORK' AND l.status = 'VERIFIED' THEN l.hours_completed ELSE 0 END), 0)::float AS "fieldVerified",
         COALESCE(SUM(CASE WHEN l.status = 'VERIFIED' THEN l.hours_completed ELSE 0 END), 0)::float AS "totalVerified",
         COALESCE(SUM(l.hours_completed), 0)::float AS "totalLogged",
         r.status AS "reportStatus",
         r.total_marks AS "totalMarks"
       FROM public.users u
       LEFT JOIN public.colleges c ON c.id = u.college_id
       LEFT JOIN public.internship_logbook_entries l ON l.user_id = u.id
       LEFT JOIN public.internship_reports r ON r.user_id = u.id
       WHERE u.role = 'STUDENT' AND u.is_active = true ${collegeFilter}
       GROUP BY u.id, u.university_roll_number, u.name, u.phone, u.email, c.name, r.status, r.total_marks
       ORDER BY u.name ASC`,
      params
    );

    const sheetRows = res.rows.map((r) => ({
      "Roll Number": r.rollNumber || "—",
      "Student Name": r.studentName || "—",
      College: r.collegeName || "—",
      Phone: r.phone || "—",
      Email: r.email || "—",
      "Theory Verified (h)": Number(r.theoryVerified || 0),
      "Practical Verified (h)": Number(r.practicalVerified || 0),
      "Field Work Verified (h)": Number(r.fieldVerified || 0),
      "Total Verified (h)": Number(r.totalVerified || 0),
      "Total Logged (h)": Number(r.totalLogged || 0),
      "Target (h)": 120,
      "Report Status": r.reportStatus || "NOT_STARTED",
      "Total Marks": r.totalMarks !== null && r.totalMarks !== undefined ? Number(r.totalMarks) : "—",
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, ws, "Batch College Report");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const filename = `${safeFilePart(scope.collegeName || "UNISOLE")}_Batch_Report.xlsx`;
    return { buffer, filename };
  },

  async generateBatchExcelById(batchId?: string): Promise<{ buffer: Buffer; filename: string }> {
    const cleanBatchId = batchId?.trim() || "";
    const hasBatch = Boolean(cleanBatchId && cleanBatchId !== "__unassigned__");
    const params: any[] = hasBatch ? [cleanBatchId] : [];

    let batchLabel = "All_Batches";
    if (hasBatch) {
      const bRes = await pool.query(`SELECT name FROM public.internship_batches WHERE id = $1 LIMIT 1`, [
        cleanBatchId,
      ]);
      if (bRes.rows[0]?.name) batchLabel = bRes.rows[0].name;
    }

    const whereClause = hasBatch
      ? `WHERE (e.batch_id = $1 OR EXISTS (SELECT 1 FROM public.internship_batch_members bm WHERE bm.user_id = u.id AND bm.batch_id = $1))`
      : cleanBatchId === "__unassigned__"
      ? `WHERE e.batch_id IS NULL`
      : "";

    const res = await pool.query(
      `SELECT
         u.id,
         u.university_roll_number AS "rollNumber",
         u.name AS "studentName",
         u.phone,
         u.email,
         c.name AS "collegeName",
         COALESCE(SUM(CASE WHEN e.activity_type = 'THEORY' THEN e.hours_completed ELSE 0 END), 0)::float AS "theoryLogged",
         COALESCE(SUM(CASE WHEN e.activity_type = 'THEORY' AND e.status = 'VERIFIED' THEN e.hours_completed ELSE 0 END), 0)::float AS "theoryVerified",
         COALESCE(SUM(CASE WHEN e.activity_type = 'PRACTICAL' THEN e.hours_completed ELSE 0 END), 0)::float AS "practicalLogged",
         COALESCE(SUM(CASE WHEN e.activity_type = 'PRACTICAL' AND e.status = 'VERIFIED' THEN e.hours_completed ELSE 0 END), 0)::float AS "practicalVerified",
         COALESCE(SUM(CASE WHEN e.activity_type = 'FIELD_WORK' THEN e.hours_completed ELSE 0 END), 0)::float AS "fieldLogged",
         COALESCE(SUM(CASE WHEN e.activity_type = 'FIELD_WORK' AND e.status = 'VERIFIED' THEN e.hours_completed ELSE 0 END), 0)::float AS "fieldVerified",
         COALESCE(SUM(e.hours_completed), 0)::float AS "totalLogged",
         COALESCE(SUM(CASE WHEN e.status = 'VERIFIED' THEN e.hours_completed ELSE 0 END), 0)::float AS "totalVerified",
         COUNT(CASE WHEN e.status = 'SUBMITTED' THEN 1 END)::int AS "pendingCount",
         COUNT(CASE WHEN e.status = 'VERIFIED' THEN 1 END)::int AS "verifiedCount",
         COUNT(CASE WHEN e.status = 'NEEDS_REVISION' THEN 1 END)::int AS "revisionCount"
       FROM public.internship_logbook_entries e
       JOIN public.users u ON u.id = e.user_id
       LEFT JOIN public.colleges c ON c.id = u.college_id
       ${whereClause}
       GROUP BY u.id, u.university_roll_number, u.name, u.phone, u.email, c.name
       ORDER BY u.name ASC`,
      params
    );

    const sheetRows = res.rows.map((r) => ({
      "Roll Number": r.rollNumber || "—",
      "Student Name": r.studentName || "—",
      College: r.collegeName || "—",
      Phone: r.phone || "—",
      Email: r.email || "—",
      "Theory Verified (h)": Number(r.theoryVerified || 0),
      "Theory Target (h)": 30,
      "Practical Verified (h)": Number(r.practicalVerified || 0),
      "Practical Target (h)": 30,
      "Field Work Verified (h)": Number(r.fieldVerified || 0),
      "Field Work Target (h)": 60,
      "Total Verified (h)": Number(r.totalVerified || 0),
      "Total Logged (h)": Number(r.totalLogged || 0),
      "To Verify (entries)": Number(r.pendingCount || 0),
      "Verified (entries)": Number(r.verifiedCount || 0),
      "Revision (entries)": Number(r.revisionCount || 0),
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, ws, "Batch Logbook Summary");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const filename = `${safeFilePart(batchLabel)}_Logbooks.xlsx`;
    return { buffer, filename };
  },

  async assertCollegeOwnsStudent(scope: CollegePortalScope, studentUserId: string) {
    const res = await pool.query(`SELECT id, college_id FROM public.users WHERE id = $1 LIMIT 1`, [
      studentUserId,
    ]);
    const row = res.rows[0];
    if (!row) throw new NotFoundError("Student not found.");
    if (!scope.isAdminPreview && scope.collegeId && row.college_id !== scope.collegeId) {
      throw new ForbiddenError("Cross-college student access denied.");
    }
  },

  async getStudentChecklist(userId: string, pathwayId?: string) {
    const [logData, reportRes, subRes, certRes, batchRes, attendanceCount] = await Promise.all([
      logbookService.listStudentEntries(userId, pathwayId),
      pool.query(
        `SELECT status, total_marks, report_marks, viva_marks
         FROM public.internship_reports
         WHERE user_id = $1 ${pathwayId ? "AND pathway_id = $2" : ""}
         ORDER BY updated_at DESC LIMIT 1`,
        pathwayId ? [userId, pathwayId] : [userId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS cnt FROM public.submissions WHERE user_id = $1`,
        [userId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS cnt
         FROM public.certificates c
         JOIN public.users u ON LOWER(TRIM(c.recipient_name)) = LOWER(TRIM(COALESCE(u.name, '')))
         WHERE u.id = $1 AND c.status = 'ACTIVE'`,
        [userId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS cnt FROM public.internship_batch_members WHERE user_id = $1`,
        [userId]
      ),
      (async (): Promise<number> => {
        const exists = await tableExists("live_attendance_records");
        if (!exists) return 0;
        const r = await pool.query(
          `SELECT COUNT(*)::int AS cnt FROM public.live_attendance_records WHERE student_id = $1`,
          [userId]
        );
        return Number(r.rows[0]?.cnt || 0);
      })(),
    ]);

    const s = logData.summary;
    const report = reportRes.rows[0] || null;
    const fieldHours = s.byActivityType.FIELD_WORK?.totalHours ?? 0;
    const fieldVerified = s.byActivityType.FIELD_WORK?.verifiedHours ?? 0;
    const submissionsCount = subRes.rows[0]?.cnt || 0;
    const certsCount = certRes.rows[0]?.cnt || 0;
    const hasBatch = (batchRes.rows[0]?.cnt || 0) > 0;

    const items = [
      {
        itemNumber: 1,
        key: "registration_declaration",
        title: "Registration form & batch enrollment",
        reviewedBy: "Coordinator",
        status: hasBatch || s.totalHours > 0 ? "APPROVED" : "IN_PROGRESS",
      },
      {
        itemNumber: 2,
        key: "logbook",
        title: "3-part digital logbook (Theory, Practical, Field Work)",
        reviewedBy: "Mentor & Coordinator",
        status:
          s.verifiedHours >= s.targetHours
            ? "APPROVED"
            : s.totalHours > 0
            ? "IN_PROGRESS"
            : "NOT_STARTED",
      },
      {
        itemNumber: 3,
        key: "field_work_record",
        title: "Field-work record (with proof)",
        reviewedBy: "Mentor & Field Supervisor",
        status:
          fieldVerified >= 60
            ? "APPROVED"
            : fieldHours > 0
            ? "IN_PROGRESS"
            : "NOT_STARTED",
      },
      {
        itemNumber: 4,
        key: "internship_report",
        title: "Internship report submission",
        reviewedBy: "Mentor & Coordinator",
        status:
          report?.status === "APPROVED"
            ? "APPROVED"
            : report?.status === "SUBMITTED" || report?.status === "DRAFT"
            ? "IN_PROGRESS"
            : "NOT_STARTED",
      },
      {
        itemNumber: 5,
        key: "college_report",
        title: "College evaluation report",
        reviewedBy: "Coordinator",
        status: report?.status === "APPROVED" ? "APPROVED" : "NOT_STARTED",
      },
      {
        itemNumber: 6,
        key: "hours_summary",
        title: "Hours summary (120h target verified)",
        reviewedBy: "Mentor & Coordinator",
        status:
          s.verifiedHours >= s.targetHours
            ? "APPROVED"
            : s.totalHours > 0
            ? "IN_PROGRESS"
            : "NOT_STARTED",
      },
      {
        itemNumber: 7,
        key: "assignments_projects",
        title: "Assignment and project submissions",
        reviewedBy: "Mentor",
        status: submissionsCount > 0 ? "IN_PROGRESS" : "NOT_STARTED",
      },
      {
        itemNumber: 8,
        key: "attendance_record",
        title: "Attendance and live session record",
        reviewedBy: "Mentor",
        status: attendanceCount > 0 ? "IN_PROGRESS" : "NOT_STARTED",
      },
      {
        itemNumber: 9,
        key: "viva_presentation",
        title: "Final presentation and viva record",
        reviewedBy: "College Committee",
        status:
          report?.viva_marks !== null && report?.viva_marks !== undefined
            ? "APPROVED"
            : "NOT_STARTED",
      },
      {
        itemNumber: 10,
        key: "certificates",
        title: "Completion certificate & QR verification",
        reviewedBy: "Admin / Public QR",
        status: certsCount > 0 ? "APPROVED" : "NOT_STARTED",
      },
    ];

    const approvedCount = items.filter((i) => i.status === "APPROVED").length;
    return { items, approvedCount, totalCount: items.length };
  },
};
