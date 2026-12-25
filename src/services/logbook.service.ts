import { pool } from "../db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { LogbookStatus } from "../db/schema";

export const LOGBOOK_TARGET_HOURS = 120;

const VALID_STATUSES: ReadonlySet<LogbookStatus> = new Set([
  "DRAFT",
  "SUBMITTED",
  "VERIFIED",
  "NEEDS_REVISION",
]);

const STUDENT_WRITABLE_STATUSES: ReadonlySet<LogbookStatus> = new Set(["DRAFT", "SUBMITTED"]);
const REVIEW_STATUSES: ReadonlySet<LogbookStatus> = new Set(["VERIFIED", "NEEDS_REVISION"]);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface LogbookEntryRecord {
  id: string;
  userId: string;
  pathwayId: string;
  batchId: string | null;
  weekNumber: number;
  entryDate: string;
  hoursCompleted: number;
  summary: string;
  proofUrl: string | null;
  status: LogbookStatus;
  verifiedBy: string | null;
  verifiedAt: string | null;
  reviewerNote: string | null;
  createdAt: string;
  updatedAt: string;
  studentName?: string | null;
  studentPhone?: string | null;
  studentEmail?: string | null;
  pathwayTitle?: string | null;
  verifierName?: string | null;
}

export interface LogbookSummary {
  totalHours: number;
  verifiedHours: number;
  targetHours: number;
  progressPct: number;
}

interface RawLogbookRow extends Omit<LogbookEntryRecord, "hoursCompleted"> {
  hoursCompleted: string | number;
}

function mapRow(row: RawLogbookRow): LogbookEntryRecord {
  return {
    ...row,
    hoursCompleted: Number(row.hoursCompleted),
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeLogbookSummary(entries: Array<{ hoursCompleted: number; status: LogbookStatus }>): LogbookSummary {
  let totalHours = 0;
  let verifiedHours = 0;

  for (const entry of entries) {
    const hrs = Number(entry.hoursCompleted) || 0;
    totalHours += hrs;
    if (entry.status === "VERIFIED") {
      verifiedHours += hrs;
    }
  }

  totalHours = round2(totalHours);
  verifiedHours = round2(verifiedHours);
  const progressPct = Math.min(100, round2((verifiedHours / LOGBOOK_TARGET_HOURS) * 100));

  return {
    totalHours,
    verifiedHours,
    targetHours: LOGBOOK_TARGET_HOURS,
    progressPct,
  };
}

function assertUuid(id: string): string {
  const trimmed = (id || "").trim();
  if (!UUID_REGEX.test(trimmed)) {
    throw new ValidationError("Invalid logbook entry id.");
  }
  return trimmed;
}

function parseWeekNumber(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 52) {
    throw new ValidationError("weekNumber must be an integer between 1 and 52.");
  }
  return num;
}

function parseEntryDate(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ValidationError("entryDate must be a YYYY-MM-DD string.");
  }
  const trimmed = raw.trim();
  if (!ISO_DATE_REGEX.test(trimmed)) {
    throw new ValidationError("entryDate must be a YYYY-MM-DD string.");
  }
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    throw new ValidationError("entryDate is not a valid calendar date.");
  }
  return trimmed;
}

function parseHoursCompleted(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0 || num > 168) {
    throw new ValidationError("hoursCompleted must be greater than 0 and at most 168.");
  }
  return round2(num);
}

function parseSummary(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ValidationError("summary is required.");
  }
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 4000) {
    throw new ValidationError("summary must be between 3 and 4000 characters.");
  }
  return trimmed;
}

function parseProofUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new ValidationError("proofUrl must be a valid http(s) URL.");
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 2000) {
    throw new ValidationError("proofUrl is too long.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError("proofUrl must be a valid http(s) URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ValidationError("proofUrl must use http or https protocol.");
  }
  return trimmed;
}

function parseOptionalId(raw: unknown, fieldName: string): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new ValidationError(`${fieldName} must be a string.`);
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 50) {
    throw new ValidationError(`${fieldName} must be at most 50 characters.`);
  }
  return trimmed;
}

function parseRequiredPathwayId(raw: unknown): string {
  const val = parseOptionalId(raw, "pathwayId");
  if (!val) {
    throw new ValidationError("pathwayId is required.");
  }
  return val;
}

function parseStudentStatus(raw: unknown, fallback: LogbookStatus = "DRAFT"): LogbookStatus {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const upper = String(raw).trim().toUpperCase() as LogbookStatus;
  if (!STUDENT_WRITABLE_STATUSES.has(upper)) {
    throw new ValidationError("Students can only set status to DRAFT or SUBMITTED.");
  }
  return upper;
}

const ENTRY_SELECT_COLS = `
  e.id,
  e.user_id AS "userId",
  e.pathway_id AS "pathwayId",
  e.batch_id AS "batchId",
  e.week_number AS "weekNumber",
  e.entry_date::text AS "entryDate",
  e.hours_completed AS "hoursCompleted",
  e.summary,
  e.proof_url AS "proofUrl",
  e.status,
  e.verified_by AS "verifiedBy",
  e.verified_at AS "verifiedAt",
  e.reviewer_note AS "reviewerNote",
  e.created_at AS "createdAt",
  e.updated_at AS "updatedAt"
`;

export const logbookService = {
  async listStudentEntries(
    userId: string,
    pathwayId?: string
  ): Promise<{ entries: LogbookEntryRecord[]; summary: LogbookSummary }> {
    const cleanPathwayId = pathwayId?.trim() || null;
    const res = await pool.query<RawLogbookRow>(
      `SELECT ${ENTRY_SELECT_COLS}
       FROM public.internship_logbook_entries e
       WHERE e.user_id = $1
         AND ($2::varchar IS NULL OR e.pathway_id = $2::varchar)
       ORDER BY e.week_number ASC, e.entry_date ASC, e.created_at ASC`,
      [userId, cleanPathwayId]
    );
    const entries = res.rows.map(mapRow);
    return {
      entries,
      summary: computeLogbookSummary(entries),
    };
  },

  async createEntry(
    userId: string,
    body: {
      pathwayId?: unknown;
      batchId?: unknown;
      weekNumber?: unknown;
      entryDate?: unknown;
      hoursCompleted?: unknown;
      summary?: unknown;
      proofUrl?: unknown;
      status?: unknown;
    }
  ): Promise<{ entry: LogbookEntryRecord; summary: LogbookSummary }> {
    const pathwayId = parseRequiredPathwayId(body.pathwayId);
    const batchId = parseOptionalId(body.batchId, "batchId");
    const weekNumber = parseWeekNumber(body.weekNumber);
    const entryDate = parseEntryDate(body.entryDate);
    const hoursCompleted = parseHoursCompleted(body.hoursCompleted);
    const summaryText = parseSummary(body.summary);
    const proofUrl = parseProofUrl(body.proofUrl);
    const status = parseStudentStatus(body.status, "DRAFT");

    const res = await pool.query<RawLogbookRow>(
      `INSERT INTO public.internship_logbook_entries (
         user_id, pathway_id, batch_id, week_number, entry_date,
         hours_completed, summary, proof_url, status, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5::date, $6::numeric, $7, $8, $9, NOW(), NOW())
       RETURNING
         id,
         user_id AS "userId",
         pathway_id AS "pathwayId",
         batch_id AS "batchId",
         week_number AS "weekNumber",
         entry_date::text AS "entryDate",
         hours_completed AS "hoursCompleted",
         summary,
         proof_url AS "proofUrl",
         status,
         verified_by AS "verifiedBy",
         verified_at AS "verifiedAt",
         reviewer_note AS "reviewerNote",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [userId, pathwayId, batchId, weekNumber, entryDate, hoursCompleted, summaryText, proofUrl, status]
    );

    const entry = mapRow(res.rows[0]);
    const { summary } = await this.listStudentEntries(userId, pathwayId);
    return { entry, summary };
  },

  async updateEntry(
    userId: string,
    entryId: string,
    body: {
      pathwayId?: unknown;
      batchId?: unknown;
      weekNumber?: unknown;
      entryDate?: unknown;
      hoursCompleted?: unknown;
      summary?: unknown;
      proofUrl?: unknown;
      status?: unknown;
    }
  ): Promise<{ entry: LogbookEntryRecord; summary: LogbookSummary }> {
    const id = assertUuid(entryId);
    const existingRes = await pool.query<RawLogbookRow>(
      `SELECT ${ENTRY_SELECT_COLS}
       FROM public.internship_logbook_entries e
       WHERE e.id = $1`,
      [id]
    );
    const existingRow = existingRes.rows[0];
    if (!existingRow) {
      throw new NotFoundError("Logbook entry not found.");
    }
    if (existingRow.userId !== userId) {
      throw new ForbiddenError("You can only edit your own logbook entries.");
    }
    if (existingRow.status === "VERIFIED") {
      throw new ConflictError("Verified logbook entries cannot be edited.");
    }

    const pathwayId =
      body.pathwayId !== undefined ? parseRequiredPathwayId(body.pathwayId) : existingRow.pathwayId;
    const batchId =
      body.batchId !== undefined ? parseOptionalId(body.batchId, "batchId") : existingRow.batchId;
    const weekNumber =
      body.weekNumber !== undefined ? parseWeekNumber(body.weekNumber) : existingRow.weekNumber;
    const entryDate =
      body.entryDate !== undefined ? parseEntryDate(body.entryDate) : existingRow.entryDate;
    const hoursCompleted =
      body.hoursCompleted !== undefined
        ? parseHoursCompleted(body.hoursCompleted)
        : Number(existingRow.hoursCompleted);
    const summaryText =
      body.summary !== undefined ? parseSummary(body.summary) : existingRow.summary;
    const proofUrl =
      body.proofUrl !== undefined ? parseProofUrl(body.proofUrl) : existingRow.proofUrl;
    const status =
      body.status !== undefined
        ? parseStudentStatus(body.status)
        : (existingRow.status as LogbookStatus);

    const updatedRes = await pool.query<RawLogbookRow>(
      `UPDATE public.internship_logbook_entries
       SET
         pathway_id = $2,
         batch_id = $3,
         week_number = $4,
         entry_date = $5::date,
         hours_completed = $6::numeric,
         summary = $7,
         proof_url = $8,
         status = $9,
         updated_at = NOW()
       WHERE id = $1
       RETURNING
         id,
         user_id AS "userId",
         pathway_id AS "pathwayId",
         batch_id AS "batchId",
         week_number AS "weekNumber",
         entry_date::text AS "entryDate",
         hours_completed AS "hoursCompleted",
         summary,
         proof_url AS "proofUrl",
         status,
         verified_by AS "verifiedBy",
         verified_at AS "verifiedAt",
         reviewer_note AS "reviewerNote",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [id, pathwayId, batchId, weekNumber, entryDate, hoursCompleted, summaryText, proofUrl, status]
    );

    const entry = mapRow(updatedRes.rows[0]);
    const { summary } = await this.listStudentEntries(userId, pathwayId);
    return { entry, summary };
  },

  async deleteEntry(
    userId: string,
    entryId: string
  ): Promise<{ deleted: true; id: string; summary: LogbookSummary }> {
    const id = assertUuid(entryId);
    const existingRes = await pool.query<RawLogbookRow>(
      `SELECT ${ENTRY_SELECT_COLS}
       FROM public.internship_logbook_entries e
       WHERE e.id = $1`,
      [id]
    );
    const existingRow = existingRes.rows[0];
    if (!existingRow) {
      throw new NotFoundError("Logbook entry not found.");
    }
    if (existingRow.userId !== userId) {
      throw new ForbiddenError("You can only delete your own logbook entries.");
    }
    if (existingRow.status === "VERIFIED") {
      throw new ConflictError("Verified logbook entries cannot be deleted.");
    }

    await pool.query(`DELETE FROM public.internship_logbook_entries WHERE id = $1`, [id]);
    const { summary } = await this.listStudentEntries(userId, existingRow.pathwayId);
    return { deleted: true, id, summary };
  },

  async listReviewEntries(filters: {
    status?: string;
    pathwayId?: string;
    batchId?: string;
    userId?: string;
    limit?: number;
  }): Promise<{ entries: LogbookEntryRecord[] }> {
    const rawStatus = filters.status?.trim().toUpperCase();
    let status: LogbookStatus | null = null;
    if (rawStatus) {
      if (!VALID_STATUSES.has(rawStatus as LogbookStatus)) {
        throw new ValidationError(
          "status must be one of DRAFT, SUBMITTED, VERIFIED, or NEEDS_REVISION."
        );
      }
      status = rawStatus as LogbookStatus;
    }

    const pathwayId = filters.pathwayId?.trim() || null;
    const batchId = filters.batchId?.trim() || null;
    const userId = filters.userId?.trim() || null;
    const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500);

    const res = await pool.query<RawLogbookRow>(
      `SELECT
         ${ENTRY_SELECT_COLS},
         u.name AS "studentName",
         u.phone AS "studentPhone",
         u.email AS "studentEmail",
         p.title AS "pathwayTitle",
         v.name AS "verifierName"
       FROM public.internship_logbook_entries e
       JOIN public.users u ON u.id = e.user_id
       LEFT JOIN public.pathways p ON p.id = e.pathway_id
       LEFT JOIN public.users v ON v.id = e.verified_by
       WHERE ($1::varchar IS NULL OR e.status = $1::varchar)
         AND ($2::varchar IS NULL OR e.pathway_id = $2::varchar)
         AND ($3::varchar IS NULL OR e.batch_id = $3::varchar)
         AND ($4::varchar IS NULL OR e.user_id = $4::varchar)
       ORDER BY
         CASE e.status
           WHEN 'SUBMITTED' THEN 0
           WHEN 'NEEDS_REVISION' THEN 1
           WHEN 'DRAFT' THEN 2
           ELSE 3
         END,
         e.updated_at DESC
       LIMIT $5`,
      [status, pathwayId, batchId, userId, limit]
    );

    return { entries: res.rows.map(mapRow) };
  },

  async verifyEntry(
    reviewerId: string,
    entryId: string,
    body: { status?: unknown; reviewerNote?: unknown }
  ): Promise<{ entry: LogbookEntryRecord; summary: LogbookSummary }> {
    const id = assertUuid(entryId);
    const status = String(body.status || "").trim().toUpperCase() as LogbookStatus;
    if (!REVIEW_STATUSES.has(status)) {
      throw new ValidationError("status must be VERIFIED or NEEDS_REVISION.");
    }

    let reviewerNote: string | null = null;
    if (body.reviewerNote !== undefined && body.reviewerNote !== null) {
      if (typeof body.reviewerNote !== "string") {
        throw new ValidationError("reviewerNote must be a string.");
      }
      const trimmed = body.reviewerNote.trim();
      if (trimmed.length > 2000) {
        throw new ValidationError("reviewerNote must be at most 2000 characters.");
      }
      reviewerNote = trimmed || null;
    }

    const res = await pool.query<RawLogbookRow>(
      `UPDATE public.internship_logbook_entries
       SET
         status = $2::varchar,
         verified_by = $3::varchar,
         verified_at = CASE WHEN $2::varchar = 'VERIFIED' THEN NOW() ELSE NULL END,
         reviewer_note = COALESCE($4::text, reviewer_note),
         updated_at = NOW()
       WHERE id = $1
       RETURNING
         id,
         user_id AS "userId",
         pathway_id AS "pathwayId",
         batch_id AS "batchId",
         week_number AS "weekNumber",
         entry_date::text AS "entryDate",
         hours_completed AS "hoursCompleted",
         summary,
         proof_url AS "proofUrl",
         status,
         verified_by AS "verifiedBy",
         verified_at AS "verifiedAt",
         reviewer_note AS "reviewerNote",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [id, status, reviewerId, reviewerNote]
    );

    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError("Logbook entry not found.");
    }

    const entry = mapRow(row);
    const { summary } = await this.listStudentEntries(entry.userId, entry.pathwayId);
    return { entry, summary };
  },

  async adminUpdateEntry(
    reviewerId: string,
    entryId: string,
    body: {
      pathwayId?: unknown;
      batchId?: unknown;
      weekNumber?: unknown;
      entryDate?: unknown;
      hoursCompleted?: unknown;
      summary?: unknown;
      proofUrl?: unknown;
      status?: unknown;
      reviewerNote?: unknown;
    }
  ): Promise<{ entry: LogbookEntryRecord; summary: LogbookSummary }> {
    const id = assertUuid(entryId);
    const existingRes = await pool.query<RawLogbookRow>(
      `SELECT ${ENTRY_SELECT_COLS}
       FROM public.internship_logbook_entries e
       WHERE e.id = $1`,
      [id]
    );
    const existingRow = existingRes.rows[0];
    if (!existingRow) {
      throw new NotFoundError("Logbook entry not found.");
    }

    const pathwayId =
      body.pathwayId !== undefined ? parseRequiredPathwayId(body.pathwayId) : existingRow.pathwayId;
    const batchId =
      body.batchId !== undefined ? parseOptionalId(body.batchId, "batchId") : existingRow.batchId;
    const weekNumber =
      body.weekNumber !== undefined ? parseWeekNumber(body.weekNumber) : existingRow.weekNumber;
    const entryDate =
      body.entryDate !== undefined ? parseEntryDate(body.entryDate) : existingRow.entryDate;
    const hoursCompleted =
      body.hoursCompleted !== undefined
        ? parseHoursCompleted(body.hoursCompleted)
        : Number(existingRow.hoursCompleted);
    const summaryText =
      body.summary !== undefined ? parseSummary(body.summary) : existingRow.summary;
    const proofUrl =
      body.proofUrl !== undefined ? parseProofUrl(body.proofUrl) : existingRow.proofUrl;

    let status: LogbookStatus = existingRow.status as LogbookStatus;
    if (body.status !== undefined && body.status !== null && body.status !== "") {
      const upper = String(body.status).trim().toUpperCase() as LogbookStatus;
      if (!VALID_STATUSES.has(upper)) {
        throw new ValidationError(
          "status must be one of DRAFT, SUBMITTED, VERIFIED, or NEEDS_REVISION."
        );
      }
      status = upper;
    }

    let reviewerNote: string | null = existingRow.reviewerNote;
    if (body.reviewerNote !== undefined) {
      if (body.reviewerNote === null) {
        reviewerNote = null;
      } else if (typeof body.reviewerNote !== "string") {
        throw new ValidationError("reviewerNote must be a string.");
      } else {
        const trimmed = body.reviewerNote.trim();
        if (trimmed.length > 2000) {
          throw new ValidationError("reviewerNote must be at most 2000 characters.");
        }
        reviewerNote = trimmed || null;
      }
    }

    const verifiedBy =
      status === "VERIFIED" || status === "NEEDS_REVISION" ? reviewerId : existingRow.verifiedBy;
    const shouldSetVerifiedAt = status === "VERIFIED";
    const hadVerifiedStatus = existingRow.status === "VERIFIED";

    const updatedRes = await pool.query<RawLogbookRow>(
      `UPDATE public.internship_logbook_entries
       SET
         pathway_id = $2,
         batch_id = $3,
         week_number = $4,
         entry_date = $5::date,
         hours_completed = $6::numeric,
         summary = $7,
         proof_url = $8,
         status = $9,
         verified_by = $10,
         verified_at = CASE
           WHEN $11::boolean AND $12::boolean THEN COALESCE(verified_at, NOW())
           WHEN $11::boolean THEN NOW()
           ELSE NULL
         END,
         reviewer_note = $13,
         updated_at = NOW()
       WHERE id = $1
       RETURNING
         id,
         user_id AS "userId",
         pathway_id AS "pathwayId",
         batch_id AS "batchId",
         week_number AS "weekNumber",
         entry_date::text AS "entryDate",
         hours_completed AS "hoursCompleted",
         summary,
         proof_url AS "proofUrl",
         status,
         verified_by AS "verifiedBy",
         verified_at AS "verifiedAt",
         reviewer_note AS "reviewerNote",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [
        id,
        pathwayId,
        batchId,
        weekNumber,
        entryDate,
        hoursCompleted,
        summaryText,
        proofUrl,
        status,
        verifiedBy,
        shouldSetVerifiedAt,
        hadVerifiedStatus,
        reviewerNote,
      ]
    );

    const entry = mapRow(updatedRes.rows[0]);
    const { summary } = await this.listStudentEntries(entry.userId, entry.pathwayId);
    return { entry, summary };
  },
};
