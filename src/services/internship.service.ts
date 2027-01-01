import { pool } from "../db";
import { collegePricingService } from "./college-pricing.service";
import { normalizePhone, toTitleCase } from "../helpers/formatters";
import { matchCollegeText } from "../utils/college-matcher";
import { matchProgramText } from "../utils/program-matcher";

export interface GoogleSheetSyncInput {
  fullName?: string | null;
  name?: string | null;
  collegeName?: string | null;
  college?: string | null;
  yearOfStudy?: string | number | null;
  currentYearOfStudy?: string | number | null;
  academicBranch?: string | null;
  branch?: string | null;
  whatsappNumber?: string | null;
  phone?: string | null;
  email?: string | null;
  emailAddress?: string | null;
  subject?: string | null;
  preferredProject?: string | null;
  universityRollNumber?: string | null;
}

import {
  getPartnerCollegeLabel,
  getSubsidizedPartnerCollege,
  verifyPartnerCollegeCode,
} from "./razorpay.service";

export interface RegisterInternshipInput {
  studentName?: string | null;
  collegeId?: string | null;
  collegeName?: string | null;
  programId?: string | null;
  programName?: string | null;
  streamId?: string | null;
  streamName?: string | null;
  yearOfStudy: number;
  universityRollNumber?: string | null;
  selectedPathwayId?: string | null;
  customProjectTitle?: string | null;
  collegeAccessCode?: string | null;
}

export interface AdminInternshipCourseInput {
  title: string;
  description?: string;
  streamLabel?: string;
  streamGroup?: string;
  duration?: string;
  pricePaise?: number;
  eligibleProgramIds?: string[];
  eligibleStreamIds?: string[];
  excludeStreamIds?: string[];
  highlights?: string[];
  existingCourseId?: string | null;
  isActive?: boolean;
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

const OPTIONS_CACHE_TTL_MS = 60 * 1000;
type InternshipOptionsResult = Awaited<ReturnType<typeof fetchInternshipOptionsFromDb>>;
let cachedOptions: { data: InternshipOptionsResult; expiresAt: number } | null = null;
let optionsInFlight: Promise<InternshipOptionsResult> | null = null;

async function fetchInternshipOptionsFromDb() {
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
         AND op.is_public = true
         AND p.is_active = true
         AND p.status = 'PUBLISHED'
         AND (op.metadata->>'isInternship')::boolean IS TRUE
         AND COALESCE((op.metadata->>'isCustomPlaceholder')::boolean, false) = false
       ORDER BY op.created_at ASC, op.item_id ASC`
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
      subject: meta.subject || null,
      eligibleProgramIds: Array.isArray(meta.eligibleProgramIds) ? meta.eligibleProgramIds : [],
      eligibleStreamIds: Array.isArray(meta.eligibleStreamIds) ? meta.eligibleStreamIds : [],
      excludeStreamIds: Array.isArray(meta.excludeStreamIds) ? meta.excludeStreamIds : [],
      highlights: Array.isArray(meta.highlights) ? meta.highlights : [],
    };
  });

  const collegePricingOverrides = await collegePricingService.listActiveOverrides();

  return {
    colleges: collegesRes.rows,
    programs,
    yearOptions: YEAR_OF_STUDY_OPTIONS,
    internshipCourses,
    collegePricingOverrides,
  };
}

export const internshipService = {
  invalidateOptionsCache() {
    cachedOptions = null;
  },

  async getOptions() {
    const now = Date.now();
    if (cachedOptions && now < cachedOptions.expiresAt) {
      return cachedOptions.data;
    }
    if (!optionsInFlight) {
      optionsInFlight = fetchInternshipOptionsFromDb()
        .then((data) => {
          cachedOptions = { data, expiresAt: Date.now() + OPTIONS_CACHE_TTL_MS };
          return data;
        })
        .finally(() => {
          optionsInFlight = null;
        });
    }
    return optionsInFlight;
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
                university_roll_number AS "universityRollNumber",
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
                branch, program_id AS "programId", stream_id AS "streamId", year_of_study AS "yearOfStudy",
                university_roll_number AS "universityRollNumber",
                metadata
         FROM public.users
         WHERE id = $1
         LIMIT 1`,
        [userId]
      ),
      pool.query(
        `SELECT e.id AS "enrollmentId",
                e.pathway_id AS "pathwayId",
                e.source,
                e.order_id AS "orderId",
                e.payment_id AS "paymentId",
                e.enrolled_at AS "enrolledAt",
                o.order_number AS "orderNumber",
                o.total_paise AS "totalPaise",
                o.status AS "orderStatus",
                o.is_pay_later AS "isPayLater",
                o.due_date AS "dueDate"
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

    const gfPrefill =
      user.metadata && typeof user.metadata === "object" && user.metadata.googleFormPrefill
        ? (user.metadata.googleFormPrefill as {
            selectedPathwayId?: string | null;
            customProjectTitle?: string | null;
          })
        : null;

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
        universityRollNumber: user.universityRollNumber || "",
        selectedPathwayId: gfPrefill?.selectedPathwayId || null,
        customProjectTitle: gfPrefill?.customProjectTitle || null,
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

    let resolvedCollegeSlug: string | null = null;
    if (resolvedCollegeId) {
      const colRes = await pool.query(
        `SELECT id, name, slug FROM public.colleges WHERE id = $1 AND is_active = true LIMIT 1`,
        [resolvedCollegeId]
      );
      if (!colRes.rows[0]) {
        throw new ValidationError("Selected college was not found or is inactive");
      }
      resolvedCollegeName = colRes.rows[0].name;
      resolvedCollegeSlug = colRes.rows[0].slug || null;
    } else {
      if (resolvedCollegeName.length < 2 || resolvedCollegeName.length > 150) {
        throw new ValidationError("College name must be between 2 and 150 characters");
      }
    }

    const partnerCollege = getSubsidizedPartnerCollege({
      collegeId: resolvedCollegeId,
      collegeName: resolvedCollegeName,
      collegeSlug: resolvedCollegeSlug,
    });
    if (partnerCollege) {
      if (!verifyPartnerCollegeCode(partnerCollege, input.collegeAccessCode)) {
        const label = getPartnerCollegeLabel(partnerCollege);
        throw new ValidationError(
          `Invalid ${label} access code. Please enter the code provided by your college coordinator.`
        );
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

    const cleanRollNumber = input.universityRollNumber ? input.universityRollNumber.trim() : null;
    if (cleanRollNumber && cleanRollNumber.length > 64) {
      throw new ValidationError("University roll number must be 64 characters or fewer");
    }

    let resolvedPathwayId: string | null = input.selectedPathwayId ? input.selectedPathwayId.trim() : null;
    let resolvedPathwayTitle: string | null = null;
    const customProjectTitle = input.customProjectTitle ? input.customProjectTitle.trim() : "";

    if (resolvedPathwayId === "other_project" || resolvedPathwayId === "pwy_int_custom_project") {
      if (customProjectTitle.length < 2 || customProjectTitle.length > 200) {
        throw new ValidationError("Please enter your preferred project topic (2 to 200 characters)");
      }
      resolvedPathwayId = "pwy_int_custom_project";
      resolvedPathwayTitle = customProjectTitle;
    } else if (resolvedPathwayId) {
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
           (user_id, college_id, college_name, program_id, program_name, stream_id, stream_name, year_of_study, university_roll_number, selected_pathway_id, selected_pathway_title, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           college_id = EXCLUDED.college_id,
           college_name = EXCLUDED.college_name,
           program_id = EXCLUDED.program_id,
           program_name = EXCLUDED.program_name,
           stream_id = EXCLUDED.stream_id,
           stream_name = EXCLUDED.stream_name,
           year_of_study = EXCLUDED.year_of_study,
           university_roll_number = COALESCE(NULLIF(TRIM(EXCLUDED.university_roll_number), ''), public.internship_registrations.university_roll_number),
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
           university_roll_number AS "universityRollNumber",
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
          cleanRollNumber || null,
          resolvedPathwayId,
          resolvedPathwayTitle,
        ]
      );

      await client.query(
        `UPDATE public.users
         SET
           name = CASE WHEN NULLIF(TRIM($2::varchar), '') IS NOT NULL THEN $2 ELSE name END,
           college_id = $3,
           college_name = $4,
           program_id = $5,
           stream_id = $6,
           year_of_study = $7,
           university_roll_number = COALESCE(NULLIF(TRIM($8::varchar), ''), university_roll_number),
           program_source = CASE WHEN $5::varchar IS NOT NULL THEN 'self_reported' ELSE program_source END,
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
          cleanRollNumber || null,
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

  async listAdminCourses() {
    const [coursesRes, existingCoursesRes, programsRes, streamsRes] = await Promise.all([
      pool.query(
        `SELECT op.id AS "pricingId",
                op.item_id AS "pathwayId",
                op.slug,
                op.title,
                op.description,
                op.price_paise AS "pricePaise",
                op.mrp_paise AS "mrpPaise",
                op.is_active AS "isActive",
                op.is_public AS "isPublic",
                op.metadata,
                pc.course_id AS "linkedCourseId",
                c.title AS "linkedCourseTitle"
         FROM public.offerings_pricing op
         JOIN public.pathways p ON p.id = op.item_id
         LEFT JOIN public.pathway_courses pc ON pc.pathway_id = p.id
         LEFT JOIN public.courses c ON c.id = pc.course_id
         WHERE op.item_type = 'PATHWAY'
           AND (op.metadata->>'isInternship')::boolean IS TRUE
           AND COALESCE((op.metadata->>'isCustomPlaceholder')::boolean, false) = false
         ORDER BY op.is_active DESC, op.created_at ASC, op.item_id ASC`
      ),
      pool.query(
        `SELECT id, title, slug, status, is_active AS "isActive"
         FROM public.courses
         WHERE is_active = true
         ORDER BY title ASC`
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
    ]);

    const streamsByProgram = new Map<string, Array<{ id: string; name: string }>>();
    for (const s of streamsRes.rows) {
      const list = streamsByProgram.get(s.programId) || [];
      list.push({ id: s.id, name: s.name });
      streamsByProgram.set(s.programId, list);
    }

    const courses = coursesRes.rows.map((r) => {
      const meta = (r.metadata && typeof r.metadata === "object" ? r.metadata : {}) as Record<string, any>;
      return {
        pricingId: r.pricingId,
        pathwayId: r.pathwayId,
        slug: r.slug,
        title: r.title,
        description: r.description || "",
        pricePaise: Number(r.pricePaise) || 98800,
        mrpPaise: Number(r.mrpPaise) || 299900,
        isActive: Boolean(r.isActive),
        isPublic: Boolean(r.isPublic),
        linkedCourseId: r.linkedCourseId || null,
        linkedCourseTitle: r.linkedCourseTitle || null,
        streamLabel: meta.streamLabel || "",
        streamGroup: meta.streamGroup || "GENERAL",
        duration: meta.duration || "120 Hours (8–10 Weeks)",
        eligibleProgramIds: Array.isArray(meta.eligibleProgramIds) ? meta.eligibleProgramIds : [],
        eligibleStreamIds: Array.isArray(meta.eligibleStreamIds) ? meta.eligibleStreamIds : [],
        excludeStreamIds: Array.isArray(meta.excludeStreamIds) ? meta.excludeStreamIds : [],
        highlights: Array.isArray(meta.highlights) ? meta.highlights : [],
      };
    });

    return {
      courses,
      existingCourses: existingCoursesRes.rows,
      programs: programsRes.rows.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        streams: streamsByProgram.get(p.id) || [],
      })),
    };
  },

  async createAdminCourse(input: AdminInternshipCourseInput) {
    const title = (input.title || "").trim();
    if (title.length < 2 || title.length > 240) {
      throw new ValidationError("Course title must be between 2 and 240 characters");
    }

    const pricePaise = Number.isFinite(Number(input.pricePaise)) && Number(input.pricePaise) >= 0
      ? Math.round(Number(input.pricePaise))
      : 98800;
    const basePaise = Math.round(pricePaise / 1.18);
    const gstPaise = pricePaise - basePaise;

    const slugBase = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60);
    const suffix = Date.now().toString(36).slice(-5);
    const pathwayId = `pwy_int_${slugBase.slice(0, 28)}_${suffix}`;
    const slug = `internship-${slugBase}-${suffix}`;
    const description = (input.description || "").trim() || `${title} — 120-hour structured internship project.`;

    const metadataJson = JSON.stringify({
      isInternship: true,
      streamGroup: input.streamGroup || "GENERAL",
      streamLabel: (input.streamLabel || "").trim() || "Internship Track",
      eligibleProgramIds: Array.isArray(input.eligibleProgramIds) ? input.eligibleProgramIds : [],
      eligibleStreamIds: Array.isArray(input.eligibleStreamIds) ? input.eligibleStreamIds : [],
      excludeStreamIds: Array.isArray(input.excludeStreamIds) ? input.excludeStreamIds : [],
      duration: (input.duration || "").trim() || "120 Hours (8–10 Weeks)",
      totalHours: 120,
      basePaise,
      gstPaise,
      gstRate: 18,
      highlights: Array.isArray(input.highlights) ? input.highlights : [],
    });

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      await client.query(
        `INSERT INTO public.pathways (id, title, slug, short_description, description, price_paise, status, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, 'PUBLISHED', $7)`,
        [pathwayId, title, slug, description.slice(0, 480), description, pricePaise, input.isActive !== false]
      );

      let linkedCourseId = input.existingCourseId ? input.existingCourseId.trim() : "";
      if (linkedCourseId) {
        const crsCheck = await client.query(`SELECT id FROM public.courses WHERE id = $1 LIMIT 1`, [linkedCourseId]);
        if (!crsCheck.rows[0]) {
          throw new ValidationError("Selected existing course was not found");
        }
      } else {
        linkedCourseId = `crs_int_${slugBase.slice(0, 28)}_${suffix}`;
        await client.query(
          `INSERT INTO public.courses (id, title, slug, short_description, description, price_paise, mrp_paise, metadata, status, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 'PUBLISHED', $9)`,
          [linkedCourseId, title, `${slug}-course`, description.slice(0, 480), description, pricePaise, 299900, metadataJson, input.isActive !== false]
        );
      }

      await client.query(
        `INSERT INTO public.pathway_courses (pathway_id, course_id, position)
         VALUES ($1, $2, 1)
         ON CONFLICT (pathway_id, course_id) DO NOTHING`,
        [pathwayId, linkedCourseId]
      );

      await client.query(
        `INSERT INTO public.offerings_pricing
           (item_type, item_id, title, description, slug, price_paise, mrp_paise, currency, is_free, is_active, is_public, metadata)
         VALUES
           ('PATHWAY', $1, $2, $3, $4, $5, 299900, 'INR', false, $6, true, $7::jsonb)`,
        [pathwayId, title, description, slug, pricePaise, input.isActive !== false, metadataJson]
      );

      await client.query("COMMIT");
      this.invalidateOptionsCache();
      return { pathwayId, slug, title, linkedCourseId };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  },

  async updateAdminCourse(pathwayId: string, input: Partial<AdminInternshipCourseInput>) {
    const existingRes = await pool.query(
      `SELECT op.item_id AS "pathwayId", op.title, op.description, op.price_paise AS "pricePaise",
              op.is_active AS "isActive", op.metadata
       FROM public.offerings_pricing op
       WHERE op.item_type = 'PATHWAY' AND op.item_id = $1
         AND (op.metadata->>'isInternship')::boolean IS TRUE
       LIMIT 1`,
      [pathwayId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new ValidationError("Internship course not found");
    }

    const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
    if (!nextTitle || nextTitle.length < 2 || nextTitle.length > 240) {
      throw new ValidationError("Course title must be between 2 and 240 characters");
    }

    const nextDesc = input.description !== undefined ? input.description.trim() : (existing.description || "");
    const nextPricePaise =
      input.pricePaise !== undefined && Number.isFinite(Number(input.pricePaise)) && Number(input.pricePaise) >= 0
        ? Math.round(Number(input.pricePaise))
        : Number(existing.pricePaise);
    const basePaise = Math.round(nextPricePaise / 1.18);
    const gstPaise = nextPricePaise - basePaise;
    const nextActive = input.isActive !== undefined ? Boolean(input.isActive) : Boolean(existing.isActive);

    const prevMeta = (existing.metadata && typeof existing.metadata === "object" ? existing.metadata : {}) as Record<string, any>;
    const nextMeta = {
      ...prevMeta,
      isInternship: true,
      streamGroup: input.streamGroup !== undefined ? input.streamGroup : prevMeta.streamGroup,
      streamLabel: input.streamLabel !== undefined ? input.streamLabel.trim() : prevMeta.streamLabel,
      duration: input.duration !== undefined ? input.duration.trim() : prevMeta.duration,
      eligibleProgramIds: input.eligibleProgramIds !== undefined ? input.eligibleProgramIds : (prevMeta.eligibleProgramIds || []),
      eligibleStreamIds: input.eligibleStreamIds !== undefined ? input.eligibleStreamIds : (prevMeta.eligibleStreamIds || []),
      excludeStreamIds: input.excludeStreamIds !== undefined ? input.excludeStreamIds : (prevMeta.excludeStreamIds || []),
      highlights: input.highlights !== undefined ? input.highlights : (prevMeta.highlights || []),
      basePaise,
      gstPaise,
      gstRate: 18,
    };

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      await client.query(
        `UPDATE public.pathways
         SET title = $2, short_description = $3, description = $4, price_paise = $5, is_active = $6, updated_at = NOW()
         WHERE id = $1`,
        [pathwayId, nextTitle, nextDesc.slice(0, 480), nextDesc, nextPricePaise, nextActive]
      );

      await client.query(
        `UPDATE public.offerings_pricing
         SET title = $2, description = $3, price_paise = $4, is_active = $5, metadata = $6::jsonb, updated_at = NOW()
         WHERE item_type = 'PATHWAY' AND item_id = $1`,
        [pathwayId, nextTitle, nextDesc, nextPricePaise, nextActive, JSON.stringify(nextMeta)]
      );

      if (input.existingCourseId) {
        const crsCheck = await client.query(`SELECT id FROM public.courses WHERE id = $1 LIMIT 1`, [input.existingCourseId]);
        if (!crsCheck.rows[0]) {
          throw new ValidationError("Selected existing course was not found");
        }
        await client.query(`DELETE FROM public.pathway_courses WHERE pathway_id = $1`, [pathwayId]);
        await client.query(
          `INSERT INTO public.pathway_courses (pathway_id, course_id, position) VALUES ($1, $2, 1)`,
          [pathwayId, input.existingCourseId]
        );
      }

      await client.query("COMMIT");
      this.invalidateOptionsCache();
      return { pathwayId, title: nextTitle, pricePaise: nextPricePaise, isActive: nextActive };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  },

  async syncFromGoogleSheet(input: GoogleSheetSyncInput) {
    const rawPhone = input.whatsappNumber ?? input.phone ?? "";
    const normalizedPhone = normalizePhone(String(rawPhone));
    if (!normalizedPhone) {
      return {
        status: "skipped" as const,
        reason: "invalid_or_missing_phone",
      };
    }
    const tenDigitPhone = normalizedPhone.slice(-10);

    const rawName = (input.fullName ?? input.name ?? "").trim();
    const cleanName =
      rawName.length >= 2 && !/^(test|na|n\/a|none|null)$/i.test(rawName)
        ? toTitleCase(rawName).slice(0, 150)
        : null;

    const rawEmail = (input.email ?? input.emailAddress ?? "").trim().toLowerCase();
    const cleanEmail =
      rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
        ? rawEmail.slice(0, 255)
        : null;

    const rawRollNumber = (input.universityRollNumber ?? "").trim();
    const cleanRollNumber = rawRollNumber ? rawRollNumber.slice(0, 64) : null;

    const parsedYear = parseGoogleFormYearOfStudy(input.yearOfStudy ?? input.currentYearOfStudy);
    const rawBranch = (input.academicBranch ?? input.branch ?? "").trim();
    const mappedBranch = mapGoogleFormAcademicBranch(rawBranch);
    const resolvedStreamId =
      mappedBranch.streamId ||
      (mappedBranch.programId === "prg_bsc" ? mapGoogleFormSubjectToStreamId(input.subject) : null);

    const rawProject = (input.preferredProject ?? "").trim();
    const options = await this.getOptions();
    const resolvedProject = matchInternshipPathwayTitle(rawProject, options.internshipCourses);
    const metadataPatch = resolvedProject.selectedPathwayId
      ? JSON.stringify({
          googleFormPrefill: {
            selectedPathwayId: resolvedProject.selectedPathwayId,
            customProjectTitle: resolvedProject.customProjectTitle,
          },
        })
      : null;

    const rawCollege = (input.collegeName ?? input.college ?? "").trim();
    const collegesRes = await pool.query<{
      id: string;
      name: string;
      shortName: string | null;
      slug: string;
    }>(
      `SELECT id, name, short_name AS "shortName", slug
       FROM public.colleges
       WHERE is_active = true`
    );
    const collegeMatch = matchCollegeText(rawCollege, collegesRes.rows);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const existingRes = await client.query<{
        id: string;
        phone: string;
        name: string | null;
        email: string | null;
        collegeId: string | null;
        collegeName: string | null;
        programId: string | null;
        streamId: string | null;
        yearOfStudy: number | null;
        branch: string | null;
      }>(
        `SELECT id, phone, name, email,
                college_id AS "collegeId", college_name AS "collegeName",
                program_id AS "programId", stream_id AS "streamId",
                year_of_study AS "yearOfStudy", branch
         FROM public.users
         WHERE phone = $1 OR phone = $2
         ORDER BY CASE WHEN phone = $1 THEN 0 ELSE 1 END
         LIMIT 1`,
        [normalizedPhone, tenDigitPhone]
      );

      const existingUser = existingRes.rows[0];
      if (!existingUser) {
        const insertRes = await client.query<{ id: string }>(
          `INSERT INTO public.users
             (phone, name, email, college_id, college_name, program_id, stream_id, year_of_study, branch, university_roll_number, program_source, signup_source, metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'google_form', 'SURVEY', COALESCE($11::jsonb, '{}'::jsonb))
           RETURNING id`,
          [
            normalizedPhone,
            cleanName,
            cleanEmail,
            collegeMatch.collegeId,
            collegeMatch.collegeName,
            mappedBranch.programId,
            resolvedStreamId,
            parsedYear,
            rawBranch ? rawBranch.slice(0, 100) : null,
            cleanRollNumber,
            metadataPatch,
          ]
        );
        await client.query("COMMIT");
        void this.notifyInternshipWelcomeWhatsApp(normalizedPhone, cleanName, insertRes.rows[0].id);
        return {
          status: "created" as const,
          userId: insertRes.rows[0].id,
          phone: normalizedPhone,
          collegeMatched: collegeMatch.matched,
          collegeId: collegeMatch.collegeId,
          programId: mappedBranch.programId,
          streamId: resolvedStreamId,
          selectedPathwayId: resolvedProject.selectedPathwayId,
          paymentStatus: "UNPAID" as const,
          orderNumber: null,
          pathwayTitle: null,
        };
      }

      const [regCheck, paidCheck] = await Promise.all([
        client.query<{ id: string }>(
          `SELECT id FROM public.internship_registrations WHERE user_id = $1 LIMIT 1`,
          [existingUser.id]
        ),
        client.query<{ orderNumber: string | null; pathwayTitle: string | null }>(
          `SELECT o.order_number AS "orderNumber",
                  COALESCE(ir.selected_pathway_title, op.title) AS "pathwayTitle"
           FROM public.enrollments e
           JOIN public.offerings_pricing op
             ON op.item_type = 'PATHWAY' AND op.item_id = COALESCE(e.pathway_id, e.item_id)
             AND (op.metadata->>'isInternship')::boolean IS TRUE
           LEFT JOIN public.orders o ON o.id = e.order_id
           LEFT JOIN public.internship_registrations ir ON ir.user_id = e.user_id
           WHERE e.user_id = $1
             AND e.status = 'ACTIVE'
           ORDER BY COALESCE(e.enrolled_at, e.created_at) DESC
           LIMIT 1`,
          [existingUser.id]
        ),
      ]);
      const paidInfo = paidCheck.rows[0] || null;

      const isPlaceholderName =
        !existingUser.name ||
        /^Learner \d{4}$/i.test(existingUser.name.trim()) ||
        /^Student$/i.test(existingUser.name.trim());

      if (regCheck.rows[0]) {
        // Student already submitted /internship — preserve their verified academic details
        await client.query(
          `UPDATE public.users
           SET
             name = CASE WHEN $2::boolean AND $3::varchar IS NOT NULL THEN $3 ELSE name END,
             email = COALESCE(NULLIF(TRIM(email), ''), $4),
             updated_at = NOW()
           WHERE id = $1`,
          [existingUser.id, isPlaceholderName, cleanName, cleanEmail]
        );
        await client.query("COMMIT");
        return {
          status: "preserved_existing_registration" as const,
          userId: existingUser.id,
          phone: existingUser.phone,
          collegeMatched: collegeMatch.matched,
          collegeId: existingUser.collegeId,
          programId: existingUser.programId,
          streamId: existingUser.streamId,
          paymentStatus: (paidInfo ? "PAID" : "UNPAID") as "PAID" | "UNPAID",
          orderNumber: paidInfo?.orderNumber || null,
          pathwayTitle: paidInfo?.pathwayTitle || null,
        };
      }

      await client.query(
        `UPDATE public.users
         SET
           phone = $2,
           name = CASE WHEN $3::boolean AND $4::varchar IS NOT NULL THEN $4 ELSE name END,
           email = COALESCE(NULLIF(TRIM(email), ''), $5),
           college_id = COALESCE(college_id, $6),
           college_name = COALESCE(NULLIF(TRIM(college_name), ''), $7),
           program_id = COALESCE(program_id, $8),
           stream_id = COALESCE(stream_id, $9),
           year_of_study = COALESCE(year_of_study, $10),
           branch = COALESCE(NULLIF(TRIM(branch), ''), $11),
           university_roll_number = COALESCE(NULLIF(TRIM(university_roll_number), ''), $12),
           program_source = COALESCE(program_source, CASE WHEN $8::varchar IS NOT NULL THEN 'google_form' ELSE NULL END),
           metadata = CASE
             WHEN $13::jsonb IS NOT NULL THEN COALESCE(metadata, '{}'::jsonb) || $13::jsonb
             ELSE metadata
           END,
           updated_at = NOW()
         WHERE id = $1`,
        [
          existingUser.id,
          normalizedPhone,
          isPlaceholderName,
          cleanName,
          cleanEmail,
          collegeMatch.collegeId,
          collegeMatch.collegeName,
          mappedBranch.programId,
          resolvedStreamId,
          parsedYear,
          rawBranch ? rawBranch.slice(0, 100) : null,
          cleanRollNumber,
          metadataPatch,
        ]
      );

      await client.query("COMMIT");
      return {
        status: "updated" as const,
        userId: existingUser.id,
        phone: normalizedPhone,
        collegeMatched: collegeMatch.matched,
        collegeId: existingUser.collegeId || collegeMatch.collegeId,
        programId: existingUser.programId || mappedBranch.programId,
        streamId: existingUser.streamId || resolvedStreamId,
        selectedPathwayId: resolvedProject.selectedPathwayId,
        paymentStatus: (paidInfo ? "PAID" : "UNPAID") as "PAID" | "UNPAID",
        orderNumber: paidInfo?.orderNumber || null,
        pathwayTitle: paidInfo?.pathwayTitle || null,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  },

  async notifyInternshipWelcomeWhatsApp(
    phone: string | null | undefined,
    fullName?: string | null,
    userId?: string | null
  ): Promise<void> {
    const templateId = (process.env.FAST2SMS_INTERNSHIP_TEMPLATE_ID || "").trim();
    if (!templateId) return;

    const digits = String(phone || "").replace(/\D/g, "");
    const tenDigitPhone = digits.length >= 10 ? digits.slice(-10) : "";
    if (!tenDigitPhone) return;

    const firstName =
      String(fullName || "")
        .trim()
        .split(/\s+/)[0] || "Student";

    // Atomic duplicate guard: claim welcomeWhatsappSentAt before calling Fast2SMS
    if (userId) {
      const claimRes = await pool.query(
        `UPDATE public.users
         SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{welcomeWhatsappSentAt}', to_jsonb($2::text), true)
         WHERE id = $1
           AND (metadata->>'welcomeWhatsappSentAt') IS NULL
         RETURNING id`,
        [userId, new Date().toISOString()]
      );
      if (claimRes.rowCount === 0) {
        console.log(
          `[InternshipWhatsApp] Skipping duplicate welcome send for ***${tenDigitPhone.slice(-4)}`
        );
        return;
      }
    }

    if (process.env.FAST2SMS_DRY_RUN === "true") {
      console.log(
        `[InternshipWhatsApp][DRY_RUN] Would send Fast2SMS template ${templateId} to ***${tenDigitPhone.slice(-4)} (name="${firstName}")`
      );
      return;
    }

    const apiKey = (process.env.FAST2SMS_API_KEY || "").trim();
    if (!apiKey) {
      console.warn("[InternshipWhatsApp] FAST2SMS_API_KEY is not set; skipping template send.");
      return;
    }

    try {
      const url = new URL("https://www.fast2sms.com/dev/whatsapp");
      url.searchParams.set("authorization", apiKey);
      url.searchParams.set("message_id", templateId);
      url.searchParams.set("numbers", tenDigitPhone);
      if (process.env.FAST2SMS_INTERNSHIP_SEND_NAME !== "false") {
        url.searchParams.set("variables_values", firstName);
      }

      const res = await fetch(url.toString(), {
        method: "GET",
        signal: AbortSignal.timeout(10000),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok || data?.return === false) {
        console.warn(
          `[InternshipWhatsApp] Fast2SMS returned HTTP ${res.status} for ***${tenDigitPhone.slice(-4)}:`,
          data
        );
        return;
      }
      console.log(
        `[InternshipWhatsApp] Sent template ${templateId} to ***${tenDigitPhone.slice(-4)} (name="${firstName}")`
      );
    } catch (err) {
      console.warn(
        `[InternshipWhatsApp] Failed sending template ${templateId} to ***${tenDigitPhone.slice(-4)}:`,
        err
      );
    }
  },

  async notifyGoogleSheetPaymentPaid(params: {
    userId: string;
    phone?: string | null;
    studentName?: string | null;
    universityRollNumber?: string | null;
    orderNumber?: string | null;
    paymentId?: string | null;
    totalPaise?: number | null;
    itemIds: string[];
  }): Promise<void> {
    const webAppUrls = (process.env.GOOGLE_SHEET_PAYMENT_WEBHOOK_URL || "")
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean);
    if (webAppUrls.length === 0) return;

    const normalizedPhone = normalizePhone(params.phone);
    if (!normalizedPhone) return;

    try {
      const cleanIds = params.itemIds.filter(Boolean);
      if (cleanIds.length === 0) return;

      const intRes = await pool.query<{ pathwayId: string; title: string }>(
        `SELECT op.item_id AS "pathwayId", op.title
         FROM public.offerings_pricing op
         WHERE op.item_type = 'PATHWAY'
           AND op.item_id = ANY($1::varchar[])
           AND (op.metadata->>'isInternship')::boolean IS TRUE
         LIMIT 1`,
        [cleanIds]
      );
      if (!intRes.rows[0]) return;

      const regRes = await pool.query<{
        universityRollNumber: string | null;
        selectedPathwayTitle: string | null;
      }>(
        `SELECT university_roll_number AS "universityRollNumber",
                selected_pathway_title AS "selectedPathwayTitle"
         FROM public.internship_registrations
         WHERE user_id = $1
         LIMIT 1`,
        [params.userId]
      );

      const secret = (process.env.GOOGLE_SHEET_WEBHOOK_SECRET || "").trim();
      const amountRupees =
        params.totalPaise != null ? Math.round(Number(params.totalPaise) / 100) : null;

      const payloadBody = JSON.stringify({
        secret,
        phone: normalizedPhone,
        tenDigitPhone: normalizedPhone.slice(-10),
        studentName: params.studentName || "",
        universityRollNumber:
          regRes.rows[0]?.universityRollNumber || params.universityRollNumber || "",
        paymentStatus: "PAID",
        orderNumber: params.orderNumber || "",
        paymentId: params.paymentId || "",
        amountRupees,
        pathwayTitle:
          regRes.rows[0]?.selectedPathwayTitle || intRes.rows[0].title || "",
        paidAt: new Date().toISOString(),
      });

      await Promise.allSettled(
        webAppUrls.map(async (url) => {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: payloadBody,
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            console.warn(
              `[InternshipSheet] Payment webhook returned HTTP ${res.status} for ***${normalizedPhone.slice(-4)} (${url})`
            );
          }
        })
      );
    } catch (err: any) {
      console.warn(
        `[InternshipSheet] Failed to notify sheet of payment for ***${normalizedPhone.slice(-4)}:`,
        err?.message || err
      );
    }
  },
};

export function parseGoogleFormYearOfStudy(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw >= 0 && raw <= 6 ? raw : null;
  }
  const text = String(raw).trim().toLowerCase();
  if (!text) return null;
  if (/^1(st)?(\s+year)?$/i.test(text)) return 1;
  if (/^2(nd)?(\s+year)?$/i.test(text)) return 2;
  if (/^3(rd)?(\s+year)?$/i.test(text)) return 3;
  if (/^4(th)?(\s+year)?$/i.test(text)) return 4;
  if (/^5(th)?(\s+year)?$/i.test(text)) return 5;
  if (/^6(th)?(\s+year)?$/i.test(text)) return 6;
  if (/other|pass(ed)?\s*out/i.test(text)) return 0;
  const numMatch = text.match(/\b([1-6])\b/);
  return numMatch ? Number(numMatch[1]) : null;
}

export function mapGoogleFormAcademicBranch(raw: string | null | undefined): {
  programId: string | null;
  streamId: string | null;
} {
  const text = (raw || "").trim().toLowerCase();
  if (!text) return { programId: null, streamId: null };

  if (text.startsWith("ba ") || text.startsWith("ba–") || text.startsWith("ba-") || text === "ba") {
    return { programId: "prg_ba", streamId: null };
  }
  if (text.includes("b.com") || text.includes("bcom") || text.includes("bba")) {
    return { programId: "prg_bcom", streamId: null };
  }
  if ((text.includes("b.sc") || text.includes("bsc")) && text.includes("computer science")) {
    return { programId: "prg_bsc", streamId: "str_bsc_cs" };
  }
  if (text.includes("bca") || text.includes("computer applications")) {
    return { programId: "prg_bca", streamId: null };
  }
  if (text.includes("biotech")) {
    return { programId: "prg_bsc", streamId: "str_bsc_biotech" };
  }
  if (text.includes("b.sc. medical") || text.includes("bsc medical") || text.includes("botany / zoology")) {
    return { programId: "prg_bsc", streamId: "str_bsc_med" };
  }
  if (text.includes("b.sc.") || text.includes("bsc") || text.includes("physics / mathematics / chemistry")) {
    return { programId: "prg_bsc", streamId: null };
  }

  const fallback = matchProgramText(raw || "");
  if (fallback.confidence === "high" && fallback.programId) {
    return { programId: fallback.programId, streamId: fallback.streamId };
  }
  return { programId: null, streamId: null };
}

export function mapGoogleFormSubjectToStreamId(raw: string | null | undefined): string | null {
  const text = (raw || "").trim().toLowerCase();
  if (!text) return null;
  if (text.includes("phys")) return "str_bsc_phy";
  if (text.includes("math")) return "str_bsc_math";
  if (text.includes("chem")) return "str_bsc_chem";
  if (text.includes("botan") || text.includes("zoolog") || text.includes("medical")) return "str_bsc_med";
  if (text.includes("biotech")) return "str_bsc_biotech";
  return null;
}

function normTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function matchInternshipPathwayTitle(
  rawProject: string | null | undefined,
  courses: Array<{ pathwayId: string; title: string }>
): { selectedPathwayId: string | null; customProjectTitle: string | null } {
  const trimmed = (rawProject || "").trim();
  const normalized = normTitle(trimmed);
  if (!normalized) {
    return { selectedPathwayId: null, customProjectTitle: null };
  }

  if (normalized === "other" || normalized === "other project" || normalized === "custom") {
    return { selectedPathwayId: "pwy_int_custom_project", customProjectTitle: null };
  }

  const exact = courses.find((c) => normTitle(c.title) === normalized);
  if (exact) {
    return { selectedPathwayId: exact.pathwayId, customProjectTitle: null };
  }

  const partial = courses.filter((c) => {
    const ct = normTitle(c.title);
    return ct.includes(normalized) || normalized.includes(ct);
  });
  if (partial.length === 1) {
    return { selectedPathwayId: partial[0].pathwayId, customProjectTitle: null };
  }

  // Unmatched custom topic entered in Google Form
  return { selectedPathwayId: "pwy_int_custom_project", customProjectTitle: trimmed.slice(0, 200) };
}
