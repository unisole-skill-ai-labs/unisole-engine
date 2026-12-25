import { pool } from "../db";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { InternshipReportStatus } from "../db/schema";

const VALID_STATUSES: ReadonlySet<InternshipReportStatus> = new Set([
  "DRAFT",
  "SUBMITTED",
  "NEEDS_REVISION",
  "APPROVED",
]);
const STUDENT_WRITABLE_STATUSES: ReadonlySet<InternshipReportStatus> = new Set([
  "DRAFT",
  "SUBMITTED",
]);
const REVIEW_STATUSES: ReadonlySet<InternshipReportStatus> = new Set([
  "NEEDS_REVISION",
  "APPROVED",
]);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const HPU_REPORT_TEMPLATE = {
  notificationRef: "HPU Notification No. 7-1/2025-HPU (Acad), dated 26 June 2025",
  credits: 4,
  durationHours: 120,
  totalMarks: 100,
  evaluationBreakdown: {
    reportMarksMax: 50,
    vivaMarksMax: 50,
  },
  organizationProfile: {
    name: "UNISOLE Skill AI Labs",
    mode: "100% Online / Digital Internship",
    summary:
      "UNISOLE Skill AI Labs is an EdTech and applied AI training organization partnering with Himachal Pradesh University (HPU) affiliated colleges to deliver NEP 2020-aligned 4-credit (120-hour) skill internships across Generative AI, Machine Learning, Climate & Agriculture, Scientific Computing, and Entrepreneurship.",
    deliverables: [
      "Structured mentor-guided online batches (40–50 students per batch)",
      "Hands-on domain mini-projects aligned with NEP 2020 outcomes",
      "120-hour weekly digital logbook tracking & External Mentor verification",
      "Official letterhead Completion Certificate with Marks Obtained & QR verification",
    ],
  },
  sections: [
    { number: 1, title: "Title Page", source: "Auto-filled from student profile" },
    {
      number: 2,
      title: "Certificate from External Mentor",
      source: "Issued by UNISOLE Skill AI Labs on official letterhead",
    },
    {
      number: 3,
      title: "Certificate from College Internship Supervisor",
      source: "Signed by College Supervisor on spiral-bound copies",
    },
    { number: 4, title: "Index / Table of Contents", source: "Auto-generated in print view" },
    {
      number: 5,
      title: "Industry / Organization Profile",
      source: "Pre-filled UNISOLE Skill AI Labs profile",
    },
    { number: 6, title: "Work Profile", source: "Entered by student" },
    { number: 7, title: "Summary of Learning", source: "Entered by student" },
    { number: 8, title: "Challenges Faced", source: "Entered by student" },
  ],
};

export interface InternshipReportRecord {
  id: string;
  userId: string;
  pathwayId: string;
  batchId: string | null;
  reportTitle: string | null;
  workProfile: string | null;
  learningSummary: string | null;
  challengesFaced: string | null;
  draftFileUrl: string | null;
  status: InternshipReportStatus;
  reportMarks: number | null;
  vivaMarks: number | null;
  externalMentorMarks: number | null;
  totalMarks: number | null;
  reviewerNote: string | null;
  evaluatedBy: string | null;
  evaluatedAt: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  studentName?: string | null;
  studentPhone?: string | null;
  studentEmail?: string | null;
  collegeName?: string | null;
  universityRollNumber?: string | null;
  pathwayTitle?: string | null;
  evaluatorName?: string | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toNullableNumber(val: unknown): number | null {
  if (val === undefined || val === null || val === "") return null;
  const num = Number(val);
  return Number.isFinite(num) ? round2(num) : null;
}

function mapReportRow(row: any): InternshipReportRecord {
  return {
    id: row.id,
    userId: row.userId,
    pathwayId: row.pathwayId,
    batchId: row.batchId ?? null,
    reportTitle: row.reportTitle ?? null,
    workProfile: row.workProfile ?? null,
    learningSummary: row.learningSummary ?? null,
    challengesFaced: row.challengesFaced ?? null,
    draftFileUrl: row.draftFileUrl ?? null,
    status: row.status,
    reportMarks: toNullableNumber(row.reportMarks),
    vivaMarks: toNullableNumber(row.vivaMarks),
    externalMentorMarks: toNullableNumber(row.externalMentorMarks),
    totalMarks: toNullableNumber(row.totalMarks),
    reviewerNote: row.reviewerNote ?? null,
    evaluatedBy: row.evaluatedBy ?? null,
    evaluatedAt: row.evaluatedAt ?? null,
    submittedAt: row.submittedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.studentName !== undefined ? { studentName: row.studentName ?? null } : {}),
    ...(row.studentPhone !== undefined ? { studentPhone: row.studentPhone ?? null } : {}),
    ...(row.studentEmail !== undefined ? { studentEmail: row.studentEmail ?? null } : {}),
    ...(row.collegeName !== undefined ? { collegeName: row.collegeName ?? null } : {}),
    ...(row.universityRollNumber !== undefined
      ? { universityRollNumber: row.universityRollNumber ?? null }
      : {}),
    ...(row.pathwayTitle !== undefined ? { pathwayTitle: row.pathwayTitle ?? null } : {}),
    ...(row.evaluatorName !== undefined ? { evaluatorName: row.evaluatorName ?? null } : {}),
  };
}

function assertUuid(id: string): string {
  const trimmed = (id || "").trim();
  if (!UUID_REGEX.test(trimmed)) {
    throw new ValidationError("Invalid report id.");
  }
  return trimmed;
}

function parseOptionalText(raw: unknown, fieldName: string, maxLen = 10000): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ValidationError(`${fieldName} must be a string.`);
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLen) {
    throw new ValidationError(`${fieldName} must be at most ${maxLen} characters.`);
  }
  return trimmed;
}

function parseOptionalUrl(raw: unknown): string | null {
  const trimmed = parseOptionalText(raw, "draftFileUrl", 1000);
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError("draftFileUrl must be a valid http(s) URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ValidationError("draftFileUrl must use http or https protocol.");
  }
  return trimmed;
}

function parseOptionalMark(raw: unknown, fieldName: string, maxVal: number): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > maxVal) {
    throw new ValidationError(`${fieldName} must be between 0 and ${maxVal}.`);
  }
  return round2(num);
}

const REPORT_SELECT_COLS = `
  r.id,
  r.user_id AS "userId",
  r.pathway_id AS "pathwayId",
  r.batch_id AS "batchId",
  r.report_title AS "reportTitle",
  r.work_profile AS "workProfile",
  r.learning_summary AS "learningSummary",
  r.challenges_faced AS "challengesFaced",
  r.draft_file_url AS "draftFileUrl",
  r.status,
  r.report_marks AS "reportMarks",
  r.viva_marks AS "vivaMarks",
  r.external_mentor_marks AS "externalMentorMarks",
  r.total_marks AS "totalMarks",
  r.reviewer_note AS "reviewerNote",
  r.evaluated_by AS "evaluatedBy",
  r.evaluated_at AS "evaluatedAt",
  r.submitted_at AS "submittedAt",
  r.created_at AS "createdAt",
  r.updated_at AS "updatedAt"
`;

export const reportsService = {
  getTemplate() {
    return HPU_REPORT_TEMPLATE;
  },

  async listStudentReports(
    userId: string,
    pathwayId?: string
  ): Promise<{ reports: InternshipReportRecord[] }> {
    const cleanPathwayId = pathwayId?.trim() || null;
    const res = await pool.query(
      `SELECT ${REPORT_SELECT_COLS}, p.title AS "pathwayTitle", ev.name AS "evaluatorName"
       FROM public.internship_reports r
       LEFT JOIN public.pathways p ON p.id = r.pathway_id
       LEFT JOIN public.users ev ON ev.id = r.evaluated_by
       WHERE r.user_id = $1
         AND ($2::varchar IS NULL OR r.pathway_id = $2::varchar)
       ORDER BY r.updated_at DESC`,
      [userId, cleanPathwayId]
    );
    return { reports: res.rows.map(mapReportRow) };
  },

  async upsertStudentReport(
    userId: string,
    body: {
      pathwayId?: unknown;
      batchId?: unknown;
      reportTitle?: unknown;
      workProfile?: unknown;
      learningSummary?: unknown;
      challengesFaced?: unknown;
      draftFileUrl?: unknown;
      status?: unknown;
    }
  ): Promise<{ report: InternshipReportRecord }> {
    const pathwayId = parseOptionalText(body.pathwayId, "pathwayId", 50);
    if (!pathwayId) throw new ValidationError("pathwayId is required.");

    const batchId = parseOptionalText(body.batchId, "batchId", 50);
    const reportTitle = parseOptionalText(body.reportTitle, "reportTitle", 250);
    const workProfile = parseOptionalText(body.workProfile, "workProfile", 10000);
    const learningSummary = parseOptionalText(body.learningSummary, "learningSummary", 10000);
    const challengesFaced = parseOptionalText(body.challengesFaced, "challengesFaced", 10000);
    const draftFileUrl = parseOptionalUrl(body.draftFileUrl);

    const status = (
      body.status ? String(body.status).trim().toUpperCase() : "DRAFT"
    ) as InternshipReportStatus;
    if (!STUDENT_WRITABLE_STATUSES.has(status)) {
      throw new ValidationError("Students can only save status as DRAFT or SUBMITTED.");
    }

    const existingRes = await pool.query(
      `SELECT id, status FROM public.internship_reports WHERE user_id = $1 AND pathway_id = $2`,
      [userId, pathwayId]
    );
    if (existingRes.rows[0]?.status === "APPROVED") {
      throw new ConflictError("Approved internship reports cannot be modified.");
    }

    const res = await pool.query(
      `INSERT INTO public.internship_reports (
         user_id, pathway_id, batch_id, report_title, work_profile,
         learning_summary, challenges_faced, draft_file_url, status,
         submitted_at, created_at, updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9,
         CASE WHEN $9::varchar = 'SUBMITTED' THEN NOW() ELSE NULL END,
         NOW(), NOW()
       )
       ON CONFLICT (user_id, pathway_id) DO UPDATE SET
         batch_id = COALESCE(EXCLUDED.batch_id, public.internship_reports.batch_id),
         report_title = EXCLUDED.report_title,
         work_profile = EXCLUDED.work_profile,
         learning_summary = EXCLUDED.learning_summary,
         challenges_faced = EXCLUDED.challenges_faced,
         draft_file_url = EXCLUDED.draft_file_url,
         status = EXCLUDED.status,
         submitted_at = CASE
           WHEN EXCLUDED.status = 'SUBMITTED' THEN NOW()
           ELSE public.internship_reports.submitted_at
         END,
         updated_at = NOW()
       RETURNING
         id,
         user_id AS "userId",
         pathway_id AS "pathwayId",
         batch_id AS "batchId",
         report_title AS "reportTitle",
         work_profile AS "workProfile",
         learning_summary AS "learningSummary",
         challenges_faced AS "challengesFaced",
         draft_file_url AS "draftFileUrl",
         status,
         report_marks AS "reportMarks",
         viva_marks AS "vivaMarks",
         external_mentor_marks AS "externalMentorMarks",
         total_marks AS "totalMarks",
         reviewer_note AS "reviewerNote",
         evaluated_by AS "evaluatedBy",
         evaluated_at AS "evaluatedAt",
         submitted_at AS "submittedAt",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [
        userId,
        pathwayId,
        batchId,
        reportTitle,
        workProfile,
        learningSummary,
        challengesFaced,
        draftFileUrl,
        status,
      ]
    );

    return { report: mapReportRow(res.rows[0]) };
  },

  async listReviewReports(filters: {
    status?: string;
    pathwayId?: string;
    batchId?: string;
    userId?: string;
    limit?: number;
  }): Promise<{ reports: InternshipReportRecord[] }> {
    const rawStatus = filters.status?.trim().toUpperCase();
    let status: InternshipReportStatus | null = null;
    if (rawStatus) {
      if (!VALID_STATUSES.has(rawStatus as InternshipReportStatus)) {
        throw new ValidationError("status must be DRAFT, SUBMITTED, NEEDS_REVISION, or APPROVED.");
      }
      status = rawStatus as InternshipReportStatus;
    }

    const pathwayId = filters.pathwayId?.trim() || null;
    const batchId = filters.batchId?.trim() || null;
    const userId = filters.userId?.trim() || null;
    const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500);

    const res = await pool.query(
      `SELECT
         ${REPORT_SELECT_COLS},
         u.name AS "studentName",
         u.phone AS "studentPhone",
         u.email AS "studentEmail",
         ir.college_name AS "collegeName",
         COALESCE(ir.university_roll_number, u.university_roll_number) AS "universityRollNumber",
         p.title AS "pathwayTitle",
         ev.name AS "evaluatorName"
       FROM public.internship_reports r
       JOIN public.users u ON u.id = r.user_id
       LEFT JOIN public.internship_registrations ir ON ir.user_id = r.user_id
       LEFT JOIN public.pathways p ON p.id = r.pathway_id
       LEFT JOIN public.users ev ON ev.id = r.evaluated_by
       WHERE ($1::varchar IS NULL OR r.status = $1::varchar)
         AND ($2::varchar IS NULL OR r.pathway_id = $2::varchar)
         AND ($3::varchar IS NULL OR r.batch_id = $3::varchar)
         AND ($4::varchar IS NULL OR r.user_id = $4::varchar)
       ORDER BY
         CASE r.status
           WHEN 'SUBMITTED' THEN 0
           WHEN 'NEEDS_REVISION' THEN 1
           WHEN 'DRAFT' THEN 2
           ELSE 3
         END,
         r.updated_at DESC
       LIMIT $5`,
      [status, pathwayId, batchId, userId, limit]
    );

    return { reports: res.rows.map(mapReportRow) };
  },

  async evaluateReport(
    reviewerId: string,
    reportId: string,
    body: {
      status?: unknown;
      reportMarks?: unknown;
      vivaMarks?: unknown;
      externalMentorMarks?: unknown;
      reviewerNote?: unknown;
    }
  ): Promise<{ report: InternshipReportRecord }> {
    const id = assertUuid(reportId);
    const existingRes = await pool.query(
      `SELECT ${REPORT_SELECT_COLS} FROM public.internship_reports r WHERE r.id = $1`,
      [id]
    );
    const existing = existingRes.rows[0];
    if (!existing) throw new NotFoundError("Report not found.");

    let status = existing.status as InternshipReportStatus;
    if (body.status !== undefined && body.status !== null && body.status !== "") {
      const upper = String(body.status).trim().toUpperCase() as InternshipReportStatus;
      if (!REVIEW_STATUSES.has(upper)) {
        throw new ValidationError("status must be NEEDS_REVISION or APPROVED.");
      }
      status = upper;
    }

    const parsedReportMarks = parseOptionalMark(body.reportMarks, "reportMarks", 50);
    const parsedVivaMarks = parseOptionalMark(body.vivaMarks, "vivaMarks", 50);
    const parsedExtMarks = parseOptionalMark(body.externalMentorMarks, "externalMentorMarks", 100);

    const reportMarks =
      parsedReportMarks !== undefined ? parsedReportMarks : toNullableNumber(existing.reportMarks);
    const vivaMarks =
      parsedVivaMarks !== undefined ? parsedVivaMarks : toNullableNumber(existing.vivaMarks);
    const externalMentorMarks =
      parsedExtMarks !== undefined
        ? parsedExtMarks
        : toNullableNumber(existing.externalMentorMarks);

    const totalMarks =
      reportMarks !== null || vivaMarks !== null
        ? round2((reportMarks ?? 0) + (vivaMarks ?? 0))
        : null;

    const reviewerNote =
      body.reviewerNote !== undefined
        ? parseOptionalText(body.reviewerNote, "reviewerNote", 2000)
        : existing.reviewerNote;

    const updatedRes = await pool.query(
      `UPDATE public.internship_reports
       SET
         status = $2::varchar,
         report_marks = $3::numeric,
         viva_marks = $4::numeric,
         external_mentor_marks = $5::numeric,
         total_marks = $6::numeric,
         reviewer_note = $7::text,
         evaluated_by = $8::varchar,
         evaluated_at = NOW(),
         updated_at = NOW()
       WHERE id = $1
       RETURNING
         id,
         user_id AS "userId",
         pathway_id AS "pathwayId",
         batch_id AS "batchId",
         report_title AS "reportTitle",
         work_profile AS "workProfile",
         learning_summary AS "learningSummary",
         challenges_faced AS "challengesFaced",
         draft_file_url AS "draftFileUrl",
         status,
         report_marks AS "reportMarks",
         viva_marks AS "vivaMarks",
         external_mentor_marks AS "externalMentorMarks",
         total_marks AS "totalMarks",
         reviewer_note AS "reviewerNote",
         evaluated_by AS "evaluatedBy",
         evaluated_at AS "evaluatedAt",
         submitted_at AS "submittedAt",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [id, status, reportMarks, vivaMarks, externalMentorMarks, totalMarks, reviewerNote, reviewerId]
    );

    return { report: mapReportRow(updatedRes.rows[0]) };
  },
};
