import crypto from "crypto";
import { pool } from "../db";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { InternshipBatchGrouping, InternshipBatchStatus } from "../db/schema";

const VALID_GROUPINGS: ReadonlySet<InternshipBatchGrouping> = new Set(["PROJECT", "DOMAIN"]);
const VALID_STATUSES: ReadonlySet<InternshipBatchStatus> = new Set([
  "DRAFT",
  "ACTIVE",
  "COMPLETED",
  "ARCHIVED",
]);

export interface InternshipBatchRecord {
  id: string;
  name: string;
  groupingLevel: InternshipBatchGrouping;
  pathwayId: string | null;
  collegeId: string | null;
  mentorId: string | null;
  supervisorId: string | null;
  capacity: number;
  meetingLink: string | null;
  scheduleText: string | null;
  status: InternshipBatchStatus;
  createdAt: string;
  updatedAt: string;
  studentCount?: number;
  pathwayTitle?: string | null;
  collegeName?: string | null;
  mentorName?: string | null;
  supervisorName?: string | null;
}

export interface BatchRosterMember {
  id: string;
  batchId: string;
  userId: string;
  assignedBy: string | null;
  assignedAt: string;
  studentName: string | null;
  studentPhone: string | null;
  studentEmail: string | null;
  collegeName: string | null;
  programName: string | null;
  universityRollNumber: string | null;
  selectedPathwayTitle: string | null;
}

export interface UnassignedStudentCandidate {
  userId: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  collegeId: string | null;
  collegeName: string | null;
  programName: string | null;
  universityRollNumber: string | null;
  selectedPathwayId: string | null;
  selectedPathwayTitle: string | null;
}

function generateBatchId(): string {
  return `batch_${crypto.randomBytes(12).toString("hex")}`;
}

function parseName(raw: unknown): string {
  if (typeof raw !== "string") throw new ValidationError("Batch name is required.");
  const trimmed = raw.trim();
  if (trimmed.length < 2 || trimmed.length > 160) {
    throw new ValidationError("Batch name must be between 2 and 160 characters.");
  }
  return trimmed;
}

function parseOptionalId(raw: unknown, fieldName: string): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ValidationError(`${fieldName} must be a string.`);
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 50) throw new ValidationError(`${fieldName} must be at most 50 characters.`);
  return trimmed;
}

function parseGrouping(
  raw: unknown,
  fallback: InternshipBatchGrouping = "PROJECT"
): InternshipBatchGrouping {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const upper = String(raw).trim().toUpperCase() as InternshipBatchGrouping;
  if (!VALID_GROUPINGS.has(upper)) {
    throw new ValidationError("groupingLevel must be PROJECT or DOMAIN.");
  }
  return upper;
}

function parseStatus(
  raw: unknown,
  fallback: InternshipBatchStatus = "ACTIVE"
): InternshipBatchStatus {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const upper = String(raw).trim().toUpperCase() as InternshipBatchStatus;
  if (!VALID_STATUSES.has(upper)) {
    throw new ValidationError("status must be DRAFT, ACTIVE, COMPLETED, or ARCHIVED.");
  }
  return upper;
}

function parseCapacity(raw: unknown, fallback = 45): number {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 200) {
    throw new ValidationError("capacity must be an integer between 1 and 200.");
  }
  return num;
}

function parseMeetingLink(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ValidationError("meetingLink must be a string.");
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 500) throw new ValidationError("meetingLink must be at most 500 characters.");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError("meetingLink must be a valid http(s) URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ValidationError("meetingLink must use http or https protocol.");
  }
  return trimmed;
}

function parseScheduleText(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ValidationError("scheduleText must be a string.");
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 250) {
    throw new ValidationError("scheduleText must be at most 250 characters.");
  }
  return trimmed;
}

function mapBatchRow(row: any): InternshipBatchRecord {
  return {
    id: row.id,
    name: row.name,
    groupingLevel: row.groupingLevel,
    pathwayId: row.pathwayId ?? null,
    collegeId: row.collegeId ?? null,
    mentorId: row.mentorId ?? null,
    supervisorId: row.supervisorId ?? null,
    capacity: Number(row.capacity),
    meetingLink: row.meetingLink ?? null,
    scheduleText: row.scheduleText ?? null,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.studentCount !== undefined ? { studentCount: Number(row.studentCount) } : {}),
    ...(row.pathwayTitle !== undefined ? { pathwayTitle: row.pathwayTitle ?? null } : {}),
    ...(row.collegeName !== undefined ? { collegeName: row.collegeName ?? null } : {}),
    ...(row.mentorName !== undefined ? { mentorName: row.mentorName ?? null } : {}),
    ...(row.supervisorName !== undefined ? { supervisorName: row.supervisorName ?? null } : {}),
  };
}

const BATCH_SELECT_JOIN = `
  b.id,
  b.name,
  b.grouping_level AS "groupingLevel",
  b.pathway_id AS "pathwayId",
  b.college_id AS "collegeId",
  b.mentor_id AS "mentorId",
  b.supervisor_id AS "supervisorId",
  b.capacity,
  b.meeting_link AS "meetingLink",
  b.schedule_text AS "scheduleText",
  b.status,
  b.created_at AS "createdAt",
  b.updated_at AS "updatedAt",
  p.title AS "pathwayTitle",
  c.name AS "collegeName",
  m.name AS "mentorName",
  s.name AS "supervisorName",
  COALESCE(cnt.student_count, 0)::int AS "studentCount"
`;

const BATCH_FROM_JOIN = `
  FROM public.internship_batches b
  LEFT JOIN public.pathways p ON p.id = b.pathway_id
  LEFT JOIN public.colleges c ON c.id = b.college_id
  LEFT JOIN public.users m ON m.id = b.mentor_id
  LEFT JOIN public.users s ON s.id = b.supervisor_id
  LEFT JOIN (
    SELECT batch_id, COUNT(*)::int AS student_count
    FROM public.internship_batch_members
    GROUP BY batch_id
  ) cnt ON cnt.batch_id = b.id
`;

export const batchesService = {
  async listMyBatches(userId: string): Promise<{ batches: InternshipBatchRecord[] }> {
    const res = await pool.query(
      `SELECT ${BATCH_SELECT_JOIN}
       ${BATCH_FROM_JOIN}
       JOIN public.internship_batch_members bm ON bm.batch_id = b.id
       WHERE bm.user_id = $1
         AND b.status IN ('ACTIVE', 'COMPLETED')
       ORDER BY b.created_at DESC`,
      [userId]
    );
    return { batches: res.rows.map(mapBatchRow) };
  },

  async listBatches(filters: {
    status?: string;
    pathwayId?: string;
    collegeId?: string;
    mentorId?: string;
  }): Promise<{ batches: InternshipBatchRecord[] }> {
    const status = filters.status?.trim() ? parseStatus(filters.status) : null;
    const pathwayId = filters.pathwayId?.trim() || null;
    const collegeId = filters.collegeId?.trim() || null;
    const mentorId = filters.mentorId?.trim() || null;

    const res = await pool.query(
      `SELECT ${BATCH_SELECT_JOIN}
       ${BATCH_FROM_JOIN}
       WHERE ($1::varchar IS NULL OR b.status = $1::varchar)
         AND ($2::varchar IS NULL OR b.pathway_id = $2::varchar)
         AND ($3::varchar IS NULL OR b.college_id = $3::varchar)
         AND ($4::varchar IS NULL OR b.mentor_id = $4::varchar)
       ORDER BY
         CASE b.status WHEN 'ACTIVE' THEN 0 WHEN 'DRAFT' THEN 1 WHEN 'COMPLETED' THEN 2 ELSE 3 END,
         b.created_at DESC`,
      [status, pathwayId, collegeId, mentorId]
    );
    return { batches: res.rows.map(mapBatchRow) };
  },

  async getBatchById(batchId: string): Promise<InternshipBatchRecord> {
    const id = parseOptionalId(batchId, "batchId");
    if (!id) throw new ValidationError("batchId is required.");
    const res = await pool.query(
      `SELECT ${BATCH_SELECT_JOIN}
       ${BATCH_FROM_JOIN}
       WHERE b.id = $1`,
      [id]
    );
    if (!res.rows[0]) throw new NotFoundError("Batch not found.");
    return mapBatchRow(res.rows[0]);
  },

  async createBatch(body: {
    name?: unknown;
    groupingLevel?: unknown;
    pathwayId?: unknown;
    collegeId?: unknown;
    mentorId?: unknown;
    supervisorId?: unknown;
    capacity?: unknown;
    meetingLink?: unknown;
    scheduleText?: unknown;
    status?: unknown;
  }): Promise<{ batch: InternshipBatchRecord }> {
    const id = generateBatchId();
    const name = parseName(body.name);
    const groupingLevel = parseGrouping(body.groupingLevel, "PROJECT");
    const pathwayId = parseOptionalId(body.pathwayId, "pathwayId");
    const collegeId = parseOptionalId(body.collegeId, "collegeId");
    const mentorId = parseOptionalId(body.mentorId, "mentorId");
    const supervisorId = parseOptionalId(body.supervisorId, "supervisorId");
    const capacity = parseCapacity(body.capacity, 45);
    const meetingLink = parseMeetingLink(body.meetingLink);
    const scheduleText = parseScheduleText(body.scheduleText);
    const status = parseStatus(body.status, "ACTIVE");

    await pool.query(
      `INSERT INTO public.internship_batches (
         id, name, grouping_level, pathway_id, college_id, mentor_id, supervisor_id,
         capacity, meeting_link, schedule_text, status, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), NOW())`,
      [
        id,
        name,
        groupingLevel,
        pathwayId,
        collegeId,
        mentorId,
        supervisorId,
        capacity,
        meetingLink,
        scheduleText,
        status,
      ]
    );

    const batch = await this.getBatchById(id);
    return { batch };
  },

  async updateBatch(
    batchId: string,
    body: {
      name?: unknown;
      groupingLevel?: unknown;
      pathwayId?: unknown;
      collegeId?: unknown;
      mentorId?: unknown;
      supervisorId?: unknown;
      capacity?: unknown;
      meetingLink?: unknown;
      scheduleText?: unknown;
      status?: unknown;
    }
  ): Promise<{ batch: InternshipBatchRecord }> {
    const existing = await this.getBatchById(batchId);

    const name = body.name !== undefined ? parseName(body.name) : existing.name;
    const groupingLevel =
      body.groupingLevel !== undefined
        ? parseGrouping(body.groupingLevel)
        : existing.groupingLevel;
    const pathwayId =
      body.pathwayId !== undefined ? parseOptionalId(body.pathwayId, "pathwayId") : existing.pathwayId;
    const collegeId =
      body.collegeId !== undefined ? parseOptionalId(body.collegeId, "collegeId") : existing.collegeId;
    const mentorId =
      body.mentorId !== undefined ? parseOptionalId(body.mentorId, "mentorId") : existing.mentorId;
    const supervisorId =
      body.supervisorId !== undefined
        ? parseOptionalId(body.supervisorId, "supervisorId")
        : existing.supervisorId;
    const capacity =
      body.capacity !== undefined ? parseCapacity(body.capacity) : existing.capacity;
    const meetingLink =
      body.meetingLink !== undefined ? parseMeetingLink(body.meetingLink) : existing.meetingLink;
    const scheduleText =
      body.scheduleText !== undefined ? parseScheduleText(body.scheduleText) : existing.scheduleText;
    const status = body.status !== undefined ? parseStatus(body.status) : existing.status;

    await pool.query(
      `UPDATE public.internship_batches
       SET
         name = $2,
         grouping_level = $3,
         pathway_id = $4,
         college_id = $5,
         mentor_id = $6,
         supervisor_id = $7,
         capacity = $8,
         meeting_link = $9,
         schedule_text = $10,
         status = $11,
         updated_at = NOW()
       WHERE id = $1`,
      [
        existing.id,
        name,
        groupingLevel,
        pathwayId,
        collegeId,
        mentorId,
        supervisorId,
        capacity,
        meetingLink,
        scheduleText,
        status,
      ]
    );

    const batch = await this.getBatchById(existing.id);
    return { batch };
  },

  async deleteBatch(batchId: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.getBatchById(batchId);
    await pool.query(`DELETE FROM public.internship_batches WHERE id = $1`, [existing.id]);
    return { deleted: true, id: existing.id };
  },

  async getRoster(batchId: string): Promise<{ batch: InternshipBatchRecord; members: BatchRosterMember[] }> {
    const batch = await this.getBatchById(batchId);
    const res = await pool.query<BatchRosterMember>(
      `SELECT
         bm.id,
         bm.batch_id AS "batchId",
         bm.user_id AS "userId",
         bm.assigned_by AS "assignedBy",
         bm.assigned_at AS "assignedAt",
         u.name AS "studentName",
         u.phone AS "studentPhone",
         u.email AS "studentEmail",
         COALESCE(ir.college_name, c.name) AS "collegeName",
         ir.program_name AS "programName",
         COALESCE(ir.university_roll_number, u.university_roll_number) AS "universityRollNumber",
         ir.selected_pathway_title AS "selectedPathwayTitle"
       FROM public.internship_batch_members bm
       JOIN public.users u ON u.id = bm.user_id
       LEFT JOIN public.internship_registrations ir ON ir.user_id = bm.user_id
       LEFT JOIN public.colleges c ON c.id = ir.college_id
       WHERE bm.batch_id = $1
       ORDER BY u.name ASC NULLS LAST, bm.assigned_at ASC`,
      [batch.id]
    );
    return { batch, members: res.rows };
  },

  async assignStudents(
    batchId: string,
    assignedBy: string,
    userIdsRaw: unknown
  ): Promise<{ added: number; skipped: number; batch: InternshipBatchRecord }> {
    const batch = await this.getBatchById(batchId);
    if (!Array.isArray(userIdsRaw) || userIdsRaw.length === 0) {
      throw new ValidationError("userIds must be a non-empty array of student IDs.");
    }

    const uniqueUserIds = Array.from(
      new Set(
        userIdsRaw
          .map((id) => (typeof id === "string" ? id.trim() : ""))
          .filter((id) => id.length > 0 && id.length <= 50)
      )
    );
    if (uniqueUserIds.length === 0) {
      throw new ValidationError("No valid student userIds provided.");
    }

    const existingRes = await pool.query<{ user_id: string }>(
      `SELECT user_id FROM public.internship_batch_members WHERE batch_id = $1`,
      [batch.id]
    );
    const existingSet = new Set(existingRes.rows.map((r) => r.user_id));
    const toInsert = uniqueUserIds.filter((id) => !existingSet.has(id));

    if (existingSet.size + toInsert.length > batch.capacity) {
      throw new ConflictError(
        `Batch capacity (${batch.capacity}) would be exceeded. Current: ${existingSet.size}, trying to add: ${toInsert.length}.`
      );
    }

    let added = 0;
    const mentorRowRes = batch.mentorId
      ? await pool.query<{ id: string }>(
          `SELECT id FROM public.mentors WHERE user_id = $1 AND is_active = true LIMIT 1`,
          [batch.mentorId]
        )
      : { rows: [] as Array<{ id: string }> };
    const mentorRowId = mentorRowRes.rows[0]?.id || null;

    for (const userId of toInsert) {
      const insertRes = await pool.query(
        `INSERT INTO public.internship_batch_members (batch_id, user_id, assigned_by, assigned_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (batch_id, user_id) DO NOTHING`,
        [batch.id, userId, assignedBy]
      );
      if ((insertRes.rowCount || 0) > 0) {
        added += 1;
        if (mentorRowId) {
          const mmCheck = await pool.query(
            `SELECT id FROM public.mentor_mentees WHERE mentor_id = $1 AND mentee_id = $2 LIMIT 1`,
            [mentorRowId, userId]
          );
          if (mmCheck.rows.length === 0) {
            await pool.query(
              `INSERT INTO public.mentor_mentees (id, mentor_id, mentee_id, pathway_id, status, assigned_at, updated_at)
               VALUES ($1, $2, $3, $4, 'ACTIVE', NOW(), NOW())`,
              [
                `mm_${batch.id.slice(0, 12)}_${userId.slice(0, 16)}_${Date.now().toString(36).slice(-4)}`,
                mentorRowId,
                userId,
                batch.pathwayId,
              ]
            );
          } else {
            await pool.query(
              `UPDATE public.mentor_mentees SET status = 'ACTIVE', updated_at = NOW() WHERE id = $1`,
              [mmCheck.rows[0].id]
            );
          }
        }
      }
    }

    const updatedBatch = await this.getBatchById(batch.id);
    return {
      added,
      skipped: uniqueUserIds.length - added,
      batch: updatedBatch,
    };
  },

  async removeStudent(
    batchId: string,
    userId: string
  ): Promise<{ removed: true; batch: InternshipBatchRecord }> {
    const cleanBatchId = parseOptionalId(batchId, "batchId");
    const cleanUserId = parseOptionalId(userId, "userId");
    if (!cleanBatchId || !cleanUserId) {
      throw new ValidationError("batchId and userId are required.");
    }

    await pool.query(
      `DELETE FROM public.internship_batch_members WHERE batch_id = $1 AND user_id = $2`,
      [cleanBatchId, cleanUserId]
    );
    const batch = await this.getBatchById(cleanBatchId);
    return { removed: true, batch };
  },

  async listUnassignedStudents(filters: {
    batchId?: string;
    search?: string;
    pathwayId?: string;
    college?: string;
    program?: string;
    includeUnpaid?: boolean;
    limit?: number;
  }): Promise<{ students: UnassignedStudentCandidate[] }> {
    const batchId = filters.batchId?.trim() || null;
    const search = filters.search?.trim() ? `%${filters.search.trim()}%` : null;
    const pathwayId = filters.pathwayId?.trim() || null;
    const college = filters.college?.trim() || null;
    const program = filters.program?.trim() || null;
    const includeUnpaid = Boolean(filters.includeUnpaid);
    const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500);

    const queryParams: any[] = [batchId, search, limit, includeUnpaid];
    let fieldClause = "";
    if (pathwayId) {
      const fTokens = pathwayId
        .split(/[\s,&/+.-]+/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      const fieldTextExpr = `LOWER(COALESCE(ir.selected_pathway_id, ep.pathway_id, '') || ' ' || COALESCE(ir.selected_pathway_title, irp.title, ep.pathway_title, '') || ' ' || COALESCE(irp.slug, ep.pathway_slug, ''))`;
      const fClauses: string[] = [];
      for (const tok of fTokens) {
        if (tok === "genai") {
          fClauses.push(
            `((${fieldTextExpr} LIKE '%generative%' AND ${fieldTextExpr} LIKE '%ai%') OR ${fieldTextExpr} LIKE '%genai%')`
          );
        } else if (tok === "ml") {
          fClauses.push(
            `((${fieldTextExpr} LIKE '%machine%' AND ${fieldTextExpr} LIKE '%learning%') OR ${fieldTextExpr} LIKE '%ml%')`
          );
        } else if (tok === "cv") {
          fClauses.push(
            `((${fieldTextExpr} LIKE '%computer%' AND ${fieldTextExpr} LIKE '%vision%') OR ${fieldTextExpr} LIKE '%cv%')`
          );
        } else if (tok === "dataeng") {
          fClauses.push(
            `(${fieldTextExpr} LIKE '%data%' AND ${fieldTextExpr} LIKE '%engineering%')`
          );
        } else if (tok === "pinns" || tok === "pinn") {
          fClauses.push(`${fieldTextExpr} LIKE '%pinn%'`);
        } else {
          queryParams.push(`%${tok}%`);
          const pIdx = queryParams.length;
          fClauses.push(`${fieldTextExpr} LIKE $${pIdx}::text`);
        }
      }
      if (fClauses.length > 0) {
        fieldClause = `AND (${fClauses.join(" AND ")})`;
      }
    }

    let programClause = "";
    if (program) {
      const pTokens = program
        .replace(/['’]/g, "")
        .split(/[\s,./()-]+/)
        .map((t) => t.trim().toLowerCase().replace(/[^a-z0-9]/g, ""))
        .filter(Boolean);
      const progNormExpr = `REGEXP_REPLACE(LOWER(COALESCE(ir.program_name, 'NEP Internship')), '[^a-z0-9]', '', 'g')`;
      const slugNormExpr = `REGEXP_REPLACE(LOWER(COALESCE(irp.slug, ep.pathway_slug, '') || ' ' || COALESCE(ir.selected_pathway_title, irp.title, ep.pathway_title, '')), '[^a-z0-9]', '', 'g')`;
      const pClauses: string[] = [];

      // If the user typed a single combined token like "bcom", "bsc", "bca", "ba", match normalized program or stream
      for (const tok of pTokens) {
        if (tok === "maths" || tok === "math" || tok === "mathematics") {
          pClauses.push(`(${progNormExpr} LIKE '%math%' OR ${slugNormExpr} LIKE '%math%')`);
        } else if (tok === "chem" || tok === "chemistry") {
          pClauses.push(`(${progNormExpr} LIKE '%chem%' OR ${slugNormExpr} LIKE '%chem%')`);
        } else if (tok === "phy" || tok === "physics") {
          pClauses.push(`(${progNormExpr} LIKE '%phy%' OR ${slugNormExpr} LIKE '%phy%')`);
        } else if (tok === "med" || tok === "medical") {
          pClauses.push(`(${progNormExpr} LIKE '%med%' OR ${slugNormExpr} LIKE '%med%')`);
        } else if (tok === "bio" || tok === "biotech" || tok === "biotechnology") {
          pClauses.push(`(${progNormExpr} LIKE '%bio%' OR ${slugNormExpr} LIKE '%bio%')`);
        } else {
          queryParams.push(`%${tok}%`);
          const pIdx = queryParams.length;
          pClauses.push(`(${progNormExpr} LIKE $${pIdx}::text OR ${slugNormExpr} LIKE $${pIdx}::text)`);
        }
      }
      if (pClauses.length > 0) {
        programClause = `AND (${pClauses.join(" AND ")})`;
      }
    }

    let collegeClause = "";
    if (college) {
      const tokens = college
        .replace(/['’]/g, "")
        .split(/[\s,."()-]+/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      const tokenClauses: string[] = [];
      const collegeTextExpr = `COALESCE(ir.college_name, c.name, '') || ' ' || COALESCE(c.short_name, '')`;
      const collegeNormExpr = `REGEXP_REPLACE(LOWER(${collegeTextExpr}), '[^a-z0-9]', '', 'g')`;

      for (const tok of tokens) {
        if (tok === "gdc" || tok === "gpgc") {
          tokenClauses.push(
            `(${collegeTextExpr} ILIKE '%gdc%' OR ${collegeTextExpr} ILIKE '%gpgc%' OR ${collegeTextExpr} ILIKE '%government%' OR ${collegeTextExpr} ILIKE '%govt%')`
          );
        } else if (tok === "gc") {
          tokenClauses.push(
            `(${collegeTextExpr} ILIKE '%gc%' OR ${collegeTextExpr} ILIKE '%government%' OR ${collegeTextExpr} ILIKE '%govt%')`
          );
        } else if (tok === "govt" || tok === "government") {
          tokenClauses.push(
            `(${collegeTextExpr} ILIKE '%govt%' OR ${collegeTextExpr} ILIKE '%government%')`
          );
        } else {
          const cleanTok = tok.replace(/[^a-z0-9]/g, "");
          queryParams.push(`%${tok}%`);
          const pIdx = queryParams.length;
          if (cleanTok) {
            queryParams.push(`%${cleanTok}%`);
            const nIdx = queryParams.length;
            tokenClauses.push(`(${collegeTextExpr} ILIKE $${pIdx}::text OR ${collegeNormExpr} LIKE $${nIdx}::text)`);
          } else {
            tokenClauses.push(`${collegeTextExpr} ILIKE $${pIdx}::text`);
          }
        }
      }

      const wholeNorm = college.toLowerCase().replace(/[^a-z0-9]/g, "");
      queryParams.push(college);
      const exactIdx = queryParams.length;
      const tokenCombined = tokenClauses.length > 0 ? tokenClauses.join(" AND ") : "true";
      if (wholeNorm) {
        queryParams.push(`%${wholeNorm}%`);
        const wholeNormIdx = queryParams.length;
        collegeClause = `AND (COALESCE(ir.college_id, u.college_id) = $${exactIdx}::varchar OR ${collegeNormExpr} LIKE $${wholeNormIdx}::text OR (${tokenCombined}))`;
      } else {
        collegeClause = `AND (COALESCE(ir.college_id, u.college_id) = $${exactIdx}::varchar OR (${tokenCombined}))`;
      }
    }

    const res = await pool.query<UnassignedStudentCandidate>(
      `SELECT DISTINCT ON (u.id)
         u.id AS "userId",
         u.name,
         u.phone,
         u.email,
         COALESCE(ir.college_id, u.college_id) AS "collegeId",
         COALESCE(ir.college_name, c.name) AS "collegeName",
         COALESCE(ir.program_name, 'NEP Internship') AS "programName",
         COALESCE(ir.university_roll_number, u.university_roll_number) AS "universityRollNumber",
         COALESCE(ir.selected_pathway_id, ep.pathway_id) AS "selectedPathwayId",
         COALESCE(ir.selected_pathway_title, irp.title, ep.pathway_title) AS "selectedPathwayTitle",
         CASE
           WHEN COALESCE(irp.slug, ep.pathway_slug, '') ILIKE '%bsc-physics%' THEN 'B.Sc. Physics'
           WHEN COALESCE(irp.slug, ep.pathway_slug, '') ILIKE '%bsc-chem%' THEN 'B.Sc. Chemistry'
           WHEN COALESCE(irp.slug, ep.pathway_slug, '') ILIKE '%bsc-math%' THEN 'B.Sc. Mathematics'
           WHEN COALESCE(irp.slug, ep.pathway_slug, '') ILIKE '%bsc-medical%' THEN 'B.Sc. Medical'
           WHEN COALESCE(irp.slug, ep.pathway_slug, '') ILIKE '%biotechnology%' THEN 'B.Sc. Biotechnology'
           ELSE NULL
         END AS "streamLabel"
       FROM public.users u
       LEFT JOIN LATERAL (
         SELECT r.*
         FROM public.internship_registrations r
         WHERE r.user_id = u.id
         ORDER BY r.created_at DESC
         LIMIT 1
       ) ir ON true
       LEFT JOIN public.pathways irp ON irp.id = ir.selected_pathway_id
       LEFT JOIN LATERAL (
         SELECT p.id AS pathway_id, p.title AS pathway_title, p.slug AS pathway_slug
         FROM public.enrollments e
         JOIN public.pathways p ON p.id = COALESCE(e.pathway_id, e.item_id)
         WHERE e.user_id = u.id
           AND e.status = 'ACTIVE'
           AND p.slug LIKE 'internship-%'
         ORDER BY e.enrolled_at DESC NULLS LAST
         LIMIT 1
       ) ep ON true
       LEFT JOIN public.colleges c ON c.id = COALESCE(ir.college_id, u.college_id)
       WHERE u.role = 'STUDENT'
         AND u.is_active = true
         AND ($1::varchar IS NULL OR NOT EXISTS (
           SELECT 1 FROM public.internship_batch_members bm
           WHERE bm.batch_id = $1::varchar AND bm.user_id = u.id
         ))
         AND (
           $4::boolean = true
           OR EXISTS (
             SELECT 1
             FROM public.enrollments e
             JOIN public.pathways p ON p.id = COALESCE(e.pathway_id, e.item_id)
             WHERE e.user_id = u.id
               AND e.status = 'ACTIVE'
               AND p.slug LIKE 'internship-%'
               AND (
                 e.source IN ('ADMIN_MANUAL', 'CAMPUS_SPONSORED')
                 OR EXISTS (
                   SELECT 1
                   FROM public.orders o
                   JOIN public.order_items oi ON oi.order_id = o.id
                   WHERE o.user_id = e.user_id
                     AND o.status = 'PAID'
                     AND oi.item_id = p.id
                 )
               )
           )
           OR ($1::varchar IS NOT NULL AND EXISTS (
             SELECT 1
             FROM public.internship_batches b
             JOIN public.mentors m ON m.user_id = b.mentor_id AND m.is_active = true
             JOIN public.mentor_mentees mm ON mm.mentor_id = m.id AND mm.mentee_id = u.id AND mm.status = 'ACTIVE'
             WHERE b.id = $1::varchar
           ))
         )
         ${fieldClause}
         ${collegeClause}
         ${programClause}
         AND ($2::text IS NULL OR
           u.name ILIKE $2::text OR
           u.phone ILIKE $2::text OR
           u.email ILIKE $2::text OR
           COALESCE(ir.college_name, c.name, '') ILIKE $2::text OR
           COALESCE(ir.university_roll_number, u.university_roll_number, '') ILIKE $2::text
         )
       ORDER BY u.id, u.name ASC NULLS LAST
       LIMIT $3`,
      queryParams
    );

    const sorted = [...res.rows].sort((a, b) =>
      String(a.name || "").localeCompare(String(b.name || ""))
    );
    return { students: sorted };
  },

  async listInternshipTopics(): Promise<{ topics: string[]; colleges: string[] }> {
    const [topicsRes, collegesRes] = await Promise.all([
      pool.query<{ title: string }>(
        `SELECT DISTINCT title
         FROM public.pathways
         WHERE slug LIKE 'internship-%'
           AND COALESCE(is_active, true) = true
           AND title IS NOT NULL
           AND TRIM(title) <> ''
         ORDER BY title ASC`
      ),
      pool.query<{ name: string }>(
        `SELECT DISTINCT name FROM (
           SELECT TRIM(name) AS name FROM public.colleges WHERE name IS NOT NULL AND TRIM(name) <> ''
           UNION
           SELECT TRIM(college_name) AS name FROM public.internship_registrations WHERE college_name IS NOT NULL AND TRIM(college_name) <> ''
         ) t
         ORDER BY name ASC`
      ),
    ]);
    return {
      topics: topicsRes.rows.map((r) => r.title),
      colleges: collegesRes.rows.map((r) => r.name),
    };
  },
};
