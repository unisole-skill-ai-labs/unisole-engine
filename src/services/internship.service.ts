import { pool } from "../db";
import { matchProgramText } from "../utils/program-matcher";

export interface RegisterInternshipInput {
  studentName?: string | null;
  collegeId?: string | null;
  collegeName?: string | null;
  programId?: string | null;
  programName?: string | null;
  streamId?: string | null;
  streamName?: string | null;
  yearOfStudy: number;
  selectedPathwayId?: string | null;
}

export class ValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export const YEAR_OF_STUDY_OPTIONS = [
  { value: 1, label: "1st Year" },
  { value: 2, label: "2nd Year" },
  { value: 3, label: "3rd Year" },
  { value: 4, label: "4th Year" },
  { value: 0, label: "Other" },
] as const;

export const internshipService = {
  async getOptions() {
    const [collegesRes, programsRes, streamsRes, coursesRes] = await Promise.all([
      pool.query(
        `SELECT id, name, short_name AS "shortName"
         FROM public.colleges
         WHERE is_active = true
         ORDER BY name ASC`
      ),
      pool.query(
        `SELECT id, code, name, sort_order AS "sortOrder"
         FROM public.programs
         WHERE is_active = true
         ORDER BY sort_order ASC, name ASC`
      ),
      pool.query(
        `SELECT id, program_id AS "programId", name, sort_order AS "sortOrder"
         FROM public.program_streams
         WHERE is_active = true
         ORDER BY sort_order ASC, name ASC`
      ),
      pool.query(
        `SELECT op.item_id AS "pathwayId",
                op.slug,
                op.title,
                op.description,
                op.price_paise AS "pricePaise",
                op.mrp_paise AS "mrpPaise",
                op.metadata
         FROM public.offerings_pricing op
         JOIN public.pathways p ON p.id = op.item_id
         WHERE op.item_type = 'PATHWAY'
           AND op.is_active = true
           AND p.is_active = true
           AND p.status = 'PUBLISHED'
           AND (op.metadata->>'isInternship')::boolean IS TRUE
         ORDER BY op.item_id ASC`
      ),
    ]);

    const streamsByProgram = new Map<string, Array<{ id: string; name: string; sortOrder: number }>>();
    for (const row of streamsRes.rows) {
      const list = streamsByProgram.get(row.programId) || [];
      list.push({ id: row.id, name: row.name, sortOrder: row.sortOrder });
      streamsByProgram.set(row.programId, list);
    }

    const programs = programsRes.rows.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      sortOrder: p.sortOrder,
      streams: streamsByProgram.get(p.id) || [],
    }));

    const internshipCourses = coursesRes.rows.map((c) => {
      const meta = (c.metadata && typeof c.metadata === "object" ? c.metadata : {}) as Record<string, any>;
      return {
        pathwayId: c.pathwayId,
        slug: c.slug,
        title: c.title,
        description: c.description || "",
        pricePaise: Number(c.pricePaise) || 98800,
        mrpPaise: Number(c.mrpPaise) || 299900,
        basePaise: Number(meta.basePaise) || 83729,
        gstPaise: Number(meta.gstPaise) || 15071,
        gstRate: Number(meta.gstRate) || 18,
        duration: meta.duration || "120 Hours (8–10 Weeks)",
        streamGroup: meta.streamGroup || "GENERAL",
        streamLabel: meta.streamLabel || "",
        eligibleProgramIds: Array.isArray(meta.eligibleProgramIds) ? meta.eligibleProgramIds : [],
        eligibleStreamIds: Array.isArray(meta.eligibleStreamIds) ? meta.eligibleStreamIds : [],
        excludeStreamIds: Array.isArray(meta.excludeStreamIds) ? meta.excludeStreamIds : [],
        highlights: Array.isArray(meta.highlights) ? meta.highlights : [],
      };
    });

    return {
      colleges: collegesRes.rows,
      programs,
      yearOptions: YEAR_OF_STUDY_OPTIONS,
      internshipCourses,
    };
  },

  async getMyRegistration(userId: string) {
    const [regRes, userRes, enrollmentRes] = await Promise.all([
      pool.query(
        `SELECT id,
                user_id AS "userId",
                college_id AS "collegeId",
                college_name AS "collegeName",
                program_id AS "programId",
                program_name AS "programName",
                stream_id AS "streamId",
                stream_name AS "streamName",
                year_of_study AS "yearOfStudy",
                selected_pathway_id AS "selectedPathwayId",
                selected_pathway_title AS "selectedPathwayTitle",
                created_at AS "createdAt",
                updated_at AS "updatedAt"
         FROM public.internship_registrations
         WHERE user_id = $1
         LIMIT 1`,
        [userId]
      ),
      pool.query(
        `SELECT id, name, phone, college_id AS "collegeId", college_name AS "collegeName",
                branch, program_id AS "programId", stream_id AS "streamId", year_of_study AS "yearOfStudy"
         FROM public.users
         WHERE id = $1
         LIMIT 1`,
        [userId]
      ),
      pool.query(
        `SELECT e.id AS "enrollmentId",
                e.pathway_id AS "pathwayId",
                e.order_id AS "orderId",
                e.payment_id AS "paymentId",
                e.enrolled_at AS "enrolledAt",
                o.order_number AS "orderNumber",
                o.total_paise AS "totalPaise"
         FROM public.enrollments e
         JOIN public.offerings_pricing op
           ON op.item_type = 'PATHWAY' AND op.item_id = e.pathway_id
           AND (op.metadata->>'isInternship')::boolean IS TRUE
         LEFT JOIN public.orders o ON o.id = e.order_id
         WHERE e.user_id = $1
           AND e.status = 'ACTIVE'
         ORDER BY e.created_at DESC
         LIMIT 1`,
        [userId]
      ),
    ]);

    const user = userRes.rows[0];
    if (!user) {
      throw new ValidationError("User not found");
    }

    let validCollegeId: string | null = null;
    let validCollegeName: string | null = user.collegeName || null;
    if (user.collegeId) {
      const colCheck = await pool.query(
        `SELECT id, name FROM public.colleges WHERE id = $1 AND is_active = true LIMIT 1`,
        [user.collegeId]
      );
      if (colCheck.rows[0]) {
        validCollegeId = colCheck.rows[0].id;
        validCollegeName = validCollegeName || colCheck.rows[0].name;
      }
    }

    let suggestedProgramId: string | null = user.programId || null;
    let suggestedStreamId: string | null = user.streamId || null;
    let suggestedYear: number | null =
      user.yearOfStudy !== null && user.yearOfStudy !== undefined ? Number(user.yearOfStudy) : null;

    if (!suggestedProgramId && user.branch) {
      const match = matchProgramText(user.branch);
      if (match.confidence === "high" && match.programId) {
        suggestedProgramId = match.programId;
        if (!suggestedStreamId) {
          suggestedStreamId = match.streamId;
        }
      }
      if (suggestedYear === null && match.yearHint !== null) {
        suggestedYear = match.yearHint;
      }
    }

    return {
      registration: regRes.rows[0] || null,
      enrollment: enrollmentRes.rows[0] || null,
      prefill: {
        name: user.name || "",
        phone: user.phone || "",
        collegeId: validCollegeId,
        collegeName: validCollegeName || "",
        programId: suggestedProgramId,
        streamId: suggestedStreamId,
        yearOfStudy: suggestedYear,
        legacyBranch: user.branch || "",
      },
    };
  },

  async register(userId: string, input: RegisterInternshipInput) {
    const yearOfStudy = Number(input.yearOfStudy);
    if (!Number.isInteger(yearOfStudy) || yearOfStudy < 0 || yearOfStudy > 6) {
      throw new ValidationError("yearOfStudy must be an integer between 0 and 6");
    }

    let resolvedCollegeId: string | null =
      input.collegeId && input.collegeId !== "other" ? input.collegeId.trim() : null;
    let resolvedCollegeName = (input.collegeName || "").trim();

    if (resolvedCollegeId) {
      const colRes = await pool.query(
        `SELECT id, name FROM public.colleges WHERE id = $1 AND is_active = true LIMIT 1`,
        [resolvedCollegeId]
      );
      if (!colRes.rows[0]) {
        throw new ValidationError("Selected college was not found or is inactive");
      }
      resolvedCollegeName = colRes.rows[0].name;
    } else {
      if (resolvedCollegeName.length < 2 || resolvedCollegeName.length > 150) {
        throw new ValidationError("College name must be between 2 and 150 characters");
      }
    }

    let resolvedProgramId: string | null =
      input.programId && input.programId !== "prg_other" && input.programId !== "other"
        ? input.programId.trim()
        : null;
    let resolvedProgramName = (input.programName || "").trim();

    if (resolvedProgramId) {
      const progRes = await pool.query(
        `SELECT id, code, name FROM public.programs WHERE id = $1 AND is_active = true LIMIT 1`,
        [resolvedProgramId]
      );
      if (!progRes.rows[0]) {
        throw new ValidationError("Selected course/program was not found or is inactive");
      }
      if (progRes.rows[0].code === "OTHER") {
        resolvedProgramId = null;
        if (resolvedProgramName.length < 2 || resolvedProgramName.length > 150) {
          throw new ValidationError("Course name must be between 2 and 150 characters");
        }
      } else {
        resolvedProgramName = progRes.rows[0].name;
      }
    } else {
      if (resolvedProgramName.length < 2 || resolvedProgramName.length > 150) {
        throw new ValidationError("Course name must be between 2 and 150 characters");
      }
    }

    let resolvedStreamId: string | null = input.streamId ? input.streamId.trim() : null;
    let resolvedStreamName: string | null = input.streamName ? input.streamName.trim() : null;
    if (resolvedStreamName === "") resolvedStreamName = null;

    if (resolvedStreamId) {
      if (!resolvedProgramId) {
        throw new ValidationError("Cannot select a predefined stream without a canonical program");
      }
      const strRes = await pool.query(
        `SELECT id, name FROM public.program_streams
         WHERE id = $1 AND program_id = $2 AND is_active = true
         LIMIT 1`,
        [resolvedStreamId, resolvedProgramId]
      );
      if (!strRes.rows[0]) {
        throw new ValidationError("Selected stream does not belong to the chosen program");
      }
      resolvedStreamName = strRes.rows[0].name;
    } else if (resolvedStreamName && resolvedStreamName.length > 150) {
      throw new ValidationError("Stream name must be 150 characters or fewer");
    }

    const cleanStudentName = input.studentName ? input.studentName.trim() : "";
    if (cleanStudentName && cleanStudentName.length > 150) {
      throw new ValidationError("Name must be 150 characters or fewer");
    }

    let resolvedPathwayId: string | null = input.selectedPathwayId ? input.selectedPathwayId.trim() : null;
    let resolvedPathwayTitle: string | null = null;
    if (resolvedPathwayId) {
      const pwyRes = await pool.query(
        `SELECT p.id, p.title
         FROM public.pathways p
         JOIN public.offerings_pricing op
           ON op.item_type = 'PATHWAY' AND op.item_id = p.id
         WHERE p.id = $1
           AND p.is_active = true
           AND p.status = 'PUBLISHED'
           AND op.is_active = true
           AND (op.metadata->>'isInternship')::boolean IS TRUE
         LIMIT 1`,
        [resolvedPathwayId]
      );
      if (!pwyRes.rows[0]) {
        throw new ValidationError("Selected internship course was not found or is inactive");
      }
      resolvedPathwayTitle = pwyRes.rows[0].title;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const upsertRes = await client.query(
        `INSERT INTO public.internship_registrations
           (user_id, college_id, college_name, program_id, program_name, stream_id, stream_name, year_of_study, selected_pathway_id, selected_pathway_title, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           college_id = EXCLUDED.college_id,
           college_name = EXCLUDED.college_name,
           program_id = EXCLUDED.program_id,
           program_name = EXCLUDED.program_name,
           stream_id = EXCLUDED.stream_id,
           stream_name = EXCLUDED.stream_name,
           year_of_study = EXCLUDED.year_of_study,
           selected_pathway_id = COALESCE(EXCLUDED.selected_pathway_id, public.internship_registrations.selected_pathway_id),
           selected_pathway_title = COALESCE(EXCLUDED.selected_pathway_title, public.internship_registrations.selected_pathway_title),
           updated_at = NOW()
         RETURNING
           id,
           user_id AS "userId",
           college_id AS "collegeId",
           college_name AS "collegeName",
           program_id AS "programId",
           program_name AS "programName",
           stream_id AS "streamId",
           stream_name AS "streamName",
           year_of_study AS "yearOfStudy",
           selected_pathway_id AS "selectedPathwayId",
           selected_pathway_title AS "selectedPathwayTitle",
           created_at AS "createdAt",
           updated_at AS "updatedAt"`,
        [
          userId,
          resolvedCollegeId,
          resolvedCollegeName,
          resolvedProgramId,
          resolvedProgramName,
          resolvedStreamId,
          resolvedStreamName,
          yearOfStudy,
          resolvedPathwayId,
          resolvedPathwayTitle,
        ]
      );

      await client.query(
        `UPDATE public.users
         SET
           name = CASE WHEN NULLIF(TRIM(name), '') IS NULL AND $2 <> '' THEN $2 ELSE name END,
           college_id = CASE WHEN college_id IS NULL THEN $3 ELSE college_id END,
           college_name = CASE WHEN NULLIF(TRIM(college_name), '') IS NULL THEN $4 ELSE college_name END,
           program_id = CASE WHEN program_id IS NULL THEN $5 ELSE program_id END,
           stream_id = CASE WHEN stream_id IS NULL THEN $6 ELSE stream_id END,
           year_of_study = CASE WHEN year_of_study IS NULL THEN $7 ELSE year_of_study END,
           program_source = CASE WHEN program_source IS NULL AND $5 IS NOT NULL THEN 'self_reported' ELSE program_source END,
           updated_at = NOW()
         WHERE id = $1`,
        [
          userId,
          cleanStudentName,
          resolvedCollegeId,
          resolvedCollegeName,
          resolvedProgramId,
          resolvedStreamId,
          yearOfStudy,
        ]
      );

      await client.query("COMMIT");
      return { registration: upsertRes.rows[0] };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  },

  async getAllRegistrations(limit = 50, offset = 0) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    const [rowsRes, countRes] = await Promise.all([
      pool.query(
        `SELECT r.id,
                r.user_id AS "userId",
                u.name AS "studentName",
                u.phone AS "phone",
                u.email AS "email",
                r.college_id AS "collegeId",
                r.college_name AS "collegeName",
                r.program_id AS "programId",
                r.program_name AS "programName",
                r.stream_id AS "streamId",
                r.stream_name AS "streamName",
                r.year_of_study AS "yearOfStudy",
                r.selected_pathway_id AS "selectedPathwayId",
                r.selected_pathway_title AS "selectedPathwayTitle",
                r.created_at AS "createdAt",
                r.updated_at AS "updatedAt"
         FROM public.internship_registrations r
         JOIN public.users u ON u.id = r.user_id
         ORDER BY r.created_at DESC
         LIMIT $1 OFFSET $2`,
        [safeLimit, safeOffset]
      ),
      pool.query(`SELECT COUNT(*)::int AS total FROM public.internship_registrations`),
    ]);

    return {
      registrations: rowsRes.rows,
      total: countRes.rows[0]?.total || 0,
      limit: safeLimit,
      offset: safeOffset,
    };
  },
};
