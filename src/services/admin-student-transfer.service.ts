import { pool } from "../db";
import { ConflictError, NotFoundError, ValidationError } from "../errors";

export interface UpdateFullStudentProfileInput {
  // Account fields
  name?: string;
  phone?: string;
  email?: string | null;
  role?: string;
  isActive?: boolean;
  // Academic / Internship fields
  collegeId?: string | null;
  programId?: string | null;
  streamId?: string | null;
  yearOfStudy?: number | null;
  universityRollNumber?: string | null;
  // Course Transfer (optional — keeps orders/payments 100% untouched)
  transferFromEnrollmentId?: string | null;
  transferToPathwayId?: string | null;
  reason?: string | null;
}

export const adminStudentTransferService = {
  async getFullProfile(studentId: string) {
    const [userRes, regRes, enrRes, collegesRes, programsRes, streamsRes, pathwaysRes] =
      await Promise.all([
        pool.query(
          `SELECT id, name, phone, email, role, is_active AS "isActive",
                  college_id AS "collegeId", college_name AS "collegeName",
                  branch, university_roll_number AS "universityRollNumber",
                  metadata
           FROM public.users
           WHERE id = $1
           LIMIT 1`,
          [studentId]
        ),
        pool.query(
          `SELECT id, college_id AS "collegeId", college_name AS "collegeName",
                  program_id AS "programId", stream_id AS "streamId",
                  year_of_study AS "yearOfStudy",
                  university_roll_number AS "universityRollNumber",
                  selected_pathway_id AS "selectedPathwayId",
                  selected_pathway_title AS "selectedPathwayTitle"
           FROM public.internship_registrations
           WHERE user_id = $1
           ORDER BY updated_at DESC
           LIMIT 1`,
          [studentId]
        ),
        pool.query(
          `SELECT e.id, e.pathway_id AS "pathwayId", e.item_id AS "itemId",
                  e.item_type AS "itemType", e.status, e.source,
                  e.order_id AS "orderId", e.enrolled_at AS "enrolledAt",
                  p.title AS "pathwayTitle",
                  o.order_number AS "orderNumber", o.total_paise AS "orderTotalPaise",
                  o.status AS "orderStatus"
           FROM public.enrollments e
           LEFT JOIN public.pathways p ON p.id = COALESCE(e.pathway_id, e.item_id)
           LEFT JOIN public.orders o ON o.id = e.order_id
           WHERE e.user_id = $1
           ORDER BY (CASE WHEN e.status = 'ACTIVE' THEN 0 ELSE 1 END) ASC, e.enrolled_at DESC`,
          [studentId]
        ),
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
          `SELECT id, title, slug, status, is_active AS "isActive"
           FROM public.pathways
           WHERE is_active = true AND status = 'PUBLISHED'
           ORDER BY title ASC`
        ),
      ]);

    const user = userRes.rows[0];
    if (!user) throw new NotFoundError("Student not found.");

    const streamsByProgram = new Map<string, any[]>();
    for (const st of streamsRes.rows) {
      const list = streamsByProgram.get(st.programId) || [];
      list.push(st);
      streamsByProgram.set(st.programId, list);
    }

    return {
      user: {
        id: user.id,
        name: user.name || "",
        phone: user.phone || "",
        email: user.email || "",
        role: user.role || "STUDENT",
        isActive: user.isActive !== false,
        collegeId: user.collegeId || null,
        collegeName: user.collegeName || null,
        branch: user.branch || null,
        universityRollNumber: user.universityRollNumber || null,
      },
      internshipRegistration: regRes.rows[0] || null,
      enrollments: enrRes.rows,
      options: {
        colleges: collegesRes.rows,
        programs: programsRes.rows.map((p) => ({
          ...p,
          streams: streamsByProgram.get(p.id) || [],
        })),
        pathways: pathwaysRes.rows,
      },
      auditLog: Array.isArray(user.metadata?.adminAuditLog)
        ? user.metadata.adminAuditLog.slice(0, 10)
        : [],
    };
  },

  async updateFullProfile(
    studentId: string,
    adminId: string,
    input: UpdateFullStudentProfileInput
  ) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const uRes = await client.query(
        `SELECT id, name, phone, email, role, is_active AS "isActive",
                college_id AS "collegeId", college_name AS "collegeName",
                branch, university_roll_number AS "universityRollNumber", metadata
         FROM public.users
         WHERE id = $1
         LIMIT 1`,
        [studentId]
      );
      const existingUser = uRes.rows[0];
      if (!existingUser) throw new NotFoundError("Student not found.");

      const changes: Record<string, { from: any; to: any }> = {};

      // Resolve college name if collegeId changed
      let nextCollegeId = existingUser.collegeId;
      let nextCollegeName = existingUser.collegeName;
      if (input.collegeId !== undefined) {
        if (input.collegeId) {
          const cRes = await client.query(
            `SELECT id, name FROM public.colleges WHERE id = $1 LIMIT 1`,
            [input.collegeId]
          );
          if (!cRes.rows[0]) throw new ValidationError("Selected college does not exist.");
          nextCollegeId = cRes.rows[0].id;
          nextCollegeName = cRes.rows[0].name;
        } else {
          nextCollegeId = null;
          nextCollegeName = null;
        }
        if (nextCollegeId !== existingUser.collegeId) {
          changes.college = { from: existingUser.collegeName, to: nextCollegeName };
        }
      }

      // Resolve branch label from program/stream if provided
      let nextBranch = existingUser.branch;
      if (input.programId !== undefined || input.streamId !== undefined) {
        const parts: string[] = [];
        if (input.programId) {
          const pRes = await client.query(
            `SELECT name FROM public.programs WHERE id = $1 LIMIT 1`,
            [input.programId]
          );
          if (pRes.rows[0]?.name) parts.push(pRes.rows[0].name);
        }
        if (input.streamId) {
          const sRes = await client.query(
            `SELECT name FROM public.program_streams WHERE id = $1 LIMIT 1`,
            [input.streamId]
          );
          if (sRes.rows[0]?.name) parts.push(sRes.rows[0].name);
        }
        if (parts.length > 0) {
          nextBranch = parts.join(" - ");
          if (nextBranch !== existingUser.branch) {
            changes.branch = { from: existingUser.branch, to: nextBranch };
          }
        }
      }

      const nextName = input.name !== undefined ? input.name.trim() : existingUser.name;
      const nextPhone = input.phone !== undefined ? input.phone.trim() : existingUser.phone;
      const nextEmail = input.email !== undefined ? (input.email?.trim() || null) : existingUser.email;
      const nextRole = input.role !== undefined ? input.role : existingUser.role;
      const nextIsActive = input.isActive !== undefined ? Boolean(input.isActive) : existingUser.isActive;
      const nextRoll =
        input.universityRollNumber !== undefined
          ? input.universityRollNumber?.trim() || null
          : existingUser.universityRollNumber;

      if (nextName !== existingUser.name) changes.name = { from: existingUser.name, to: nextName };
      if (nextPhone !== existingUser.phone) changes.phone = { from: existingUser.phone, to: nextPhone };
      if (nextEmail !== existingUser.email) changes.email = { from: existingUser.email, to: nextEmail };
      if (nextRole !== existingUser.role) changes.role = { from: existingUser.role, to: nextRole };
      if (nextIsActive !== existingUser.isActive) changes.isActive = { from: existingUser.isActive, to: nextIsActive };
      if (nextRoll !== existingUser.universityRollNumber) {
        changes.universityRollNumber = { from: existingUser.universityRollNumber, to: nextRoll };
      }

      // Optional Course Transfer (keeps orders & payments 100% immutable!)
      let transferredPathway: { id: string; title: string } | null = null;
      if (input.transferFromEnrollmentId && input.transferToPathwayId) {
        const oldEnrRes = await client.query(
          `SELECT id, user_id AS "userId", pathway_id AS "pathwayId", item_id AS "itemId",
                  order_id AS "orderId", status, source
           FROM public.enrollments
           WHERE id = $1 AND user_id = $2
           LIMIT 1`,
          [input.transferFromEnrollmentId, studentId]
        );
        const oldEnr = oldEnrRes.rows[0];
        if (!oldEnr) throw new NotFoundError("Source enrollment not found for this student.");

        const newPwyRes = await client.query(
          `SELECT id, title FROM public.pathways WHERE id = $1 AND is_active = true LIMIT 1`,
          [input.transferToPathwayId]
        );
        const newPwy = newPwyRes.rows[0];
        if (!newPwy) throw new ValidationError("Target course/pathway is not active.");

        const oldPathwayId = oldEnr.pathwayId || oldEnr.itemId;
        if (oldPathwayId === newPwy.id) {
          throw new ValidationError("Target course is the same as the current course.");
        }

        // Check if already actively enrolled in target pathway
        const dupRes = await client.query(
          `SELECT id FROM public.enrollments
           WHERE user_id = $1 AND COALESCE(pathway_id, item_id) = $2 AND status = 'ACTIVE'
           LIMIT 1`,
          [studentId, newPwy.id]
        );
        if (dupRes.rows[0]) {
          throw new ConflictError(`Student is already actively enrolled in ${newPwy.title}.`);
        }

        const nowIso = new Date().toISOString();
        const reason = input.reason?.trim() || "Admin course transfer";

        // 1. Cancel old enrollment (never delete — preserve audit history)
        await client.query(
          `UPDATE public.enrollments
           SET status = 'CANCELLED',
               updated_at = NOW()
           WHERE id = $1`,
          [oldEnr.id]
        );

        // 2. Create new ACTIVE enrollment linked to the SAME immutable order_id
        const newEnrId = `enr_trf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        await client.query(
          `INSERT INTO public.enrollments
             (id, user_id, pathway_id, item_type, item_id, status, source, order_id, enrolled_at, updated_at)
           VALUES ($1, $2, $3, 'PATHWAY', $3, 'ACTIVE', $4, $5, NOW(), NOW())`,
          [newEnrId, studentId, newPwy.id, oldEnr.source || "ADMIN_GRANT", oldEnr.orderId || null]
        );

        transferredPathway = { id: newPwy.id, title: newPwy.title };
        changes.courseTransfer = {
          from: { enrollmentId: oldEnr.id, pathwayId: oldPathwayId },
          to: { enrollmentId: newEnrId, pathwayId: newPwy.id, title: newPwy.title, orderId: oldEnr.orderId || null, reason, at: nowIso },
        };
      }

      // Sync internship_registrations if row exists
      const regRes = await client.query(
        `SELECT id, college_id AS "collegeId", program_id AS "programId",
                stream_id AS "streamId", year_of_study AS "yearOfStudy",
                university_roll_number AS "universityRollNumber",
                selected_pathway_id AS "selectedPathwayId",
                selected_pathway_title AS "selectedPathwayTitle"
         FROM public.internship_registrations
         WHERE user_id = $1
         ORDER BY updated_at DESC
         LIMIT 1`,
        [studentId]
      );
      if (regRes.rows[0]) {
        const reg = regRes.rows[0];
        const regProgramId = input.programId !== undefined ? (input.programId || null) : reg.programId;
        const regStreamId = input.streamId !== undefined ? (input.streamId || null) : reg.streamId;
        const regYear = input.yearOfStudy !== undefined ? (input.yearOfStudy === null ? null : Number(input.yearOfStudy)) : reg.yearOfStudy;
        const regPathwayId = transferredPathway ? transferredPathway.id : reg.selectedPathwayId;
        const regPathwayTitle = transferredPathway ? transferredPathway.title : reg.selectedPathwayTitle;

        if (regYear !== reg.yearOfStudy) changes.yearOfStudy = { from: reg.yearOfStudy, to: regYear };
        if (regProgramId !== reg.programId) changes.programId = { from: reg.programId, to: regProgramId };
        if (regStreamId !== reg.streamId) changes.streamId = { from: reg.streamId, to: regStreamId };

        await client.query(
          `UPDATE public.internship_registrations
           SET college_id = $1,
               college_name = $2,
               program_id = $3,
               stream_id = $4,
               year_of_study = $5,
               university_roll_number = $6,
               selected_pathway_id = $7,
               selected_pathway_title = $8,
               updated_at = NOW()
           WHERE id = $9`,
          [
            nextCollegeId,
            nextCollegeName,
            regProgramId,
            regStreamId,
            regYear,
            nextRoll,
            regPathwayId,
            regPathwayTitle,
            reg.id,
          ]
        );
      }

      // Append audit entry inside users.metadata.adminAuditLog
      const prevMeta =
        existingUser.metadata && typeof existingUser.metadata === "object"
          ? existingUser.metadata
          : {};
      const prevLog = Array.isArray(prevMeta.adminAuditLog) ? prevMeta.adminAuditLog : [];
      const nextLog =
        Object.keys(changes).length > 0
          ? [
              {
                action: transferredPathway ? "PROFILE_UPDATE_AND_TRANSFER" : "PROFILE_UPDATE",
                adminId,
                reason: input.reason?.trim() || null,
                at: new Date().toISOString(),
                changes,
              },
              ...prevLog,
            ].slice(0, 25)
          : prevLog;

      await client.query(
        `UPDATE public.users
         SET name = $1,
             phone = $2,
             email = $3,
             role = $4,
             is_active = $5,
             college_id = $6,
             college_name = $7,
             branch = $8,
             university_roll_number = $9,
             metadata = $10::jsonb,
             updated_at = NOW()
         WHERE id = $11`,
        [
          nextName,
          nextPhone,
          nextEmail,
          nextRole,
          nextIsActive,
          nextCollegeId,
          nextCollegeName,
          nextBranch,
          nextRoll,
          JSON.stringify({ ...prevMeta, adminAuditLog: nextLog }),
          studentId,
        ]
      );

      await client.query("COMMIT");

      return {
        success: true,
        transferredPathway,
        changes,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  },
};
