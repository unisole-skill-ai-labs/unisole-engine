import crypto from "crypto";
import { Router, Response } from "express";
import { pool } from "../../db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, blockDuringImpersonation, requireRole } from "../../middleware/auth";
import {
  generateTemporaryPassword,
  hashPassword,
  logAuthAudit,
} from "../../services/password.service";
import { ADMIN_ROLES, STAFF_ROLES, isAdminUser } from "./authz";

export const v2MentorsRouter: Router = Router();

async function generateUniqueMentorUsername(
  name: string,
  email: string | null,
  excludeUserId: string
): Promise<string> {
  const rawBase = (email ? email.split("@")[0] : name)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, ".")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 20);
  const base = rawBase.length >= 3 ? rawBase : `mentor.${crypto.randomBytes(2).toString("hex")}`;

  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate =
      attempt === 0
        ? base
        : `${base.slice(0, 18)}${crypto.randomInt(10, 9999)}`;
    const exists = await pool.query(
      `SELECT 1 FROM public.users WHERE LOWER(BTRIM(COALESCE(username, ''))) = $1 AND id <> $2 LIMIT 1`,
      [candidate.toLowerCase(), excludeUserId]
    );
    if (!exists.rows[0]) return candidate;
  }
  return `mnt_${crypto.randomBytes(4).toString("hex")}`;
}

async function issueMentorCredentials(
  mentorId: string,
  actorUserId: string | null,
  ip?: string | null
) {
  const userRes = await pool.query<{
    id: string;
    name: string | null;
    email: string | null;
    phone: string;
    username: string | null;
    has_password: boolean;
  }>(
    `SELECT u.id, u.name, u.email, u.phone, u.username, (u.password IS NOT NULL) AS has_password
     FROM public.users u
     LEFT JOIN public.mentors m ON m.user_id = u.id
     WHERE u.id = $1 AND (u.role = 'MENTOR' OR m.id IS NOT NULL)
     LIMIT 1`,
    [mentorId]
  );
  const user = userRes.rows[0];
  if (!user) {
    throw new NotFoundError("Mentor not found.");
  }

  const isReset = Boolean(user.has_password);
  const username =
    user.username && user.username.trim().length > 0
      ? user.username.trim()
      : await generateUniqueMentorUsername(user.name || "mentor", user.email, user.id);

  const tempPassword = generateTemporaryPassword(10);
  const passwordHash = await hashPassword(tempPassword);

  await pool.query(
    `UPDATE public.users
     SET username = $1,
         password = $2,
         must_change_password = true,
         password_updated_at = NOW(),
         password_expires_at = NULL,
         failed_login_count = 0,
         locked_until = NULL,
         updated_at = NOW()
     WHERE id = $3`,
    [username, passwordHash, user.id]
  );

  await logAuthAudit({
    actorUserId,
    targetUserId: user.id,
    action: isReset ? "ADMIN_RESET_MENTOR_PASSWORD" : "ADMIN_GENERATE_MENTOR_CREDENTIALS",
    ip: ip || null,
  });

  return {
    username,
    email: user.email || null,
    phone: user.phone && !user.phone.startsWith("mnt_") ? user.phone : null,
    tempPassword,
    mustChangePassword: true,
    isReset,
  };
}

// All mentor management routes require staff/admin privileges
v2MentorsRouter.use(requireRole([...STAFF_ROLES]));

// GET /api/v2/mentors — Admin only deduplicated mentor directory with real ratings & batch counts
v2MentorsRouter.get(
  "/",
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    const result = await pool.query(`
      WITH dedup_mentors AS (
        SELECT DISTINCT ON (m.user_id)
          m.user_id,
          m.specialization,
          m.is_active
        FROM public.mentors m
        ORDER BY m.user_id, m.is_active DESC, m.updated_at DESC NULLS LAST, m.created_at DESC NULLS LAST
      ),
      batch_counts AS (
        SELECT mentor_id, COUNT(DISTINCT id)::int AS batch_count
        FROM public.internship_batches
        WHERE status != 'ARCHIVED' AND mentor_id IS NOT NULL
        GROUP BY mentor_id
      ),
      rating_stats AS (
        SELECT
          mentor_user_id,
          ROUND(AVG(rating)::numeric, 1)::float AS student_rating,
          COUNT(*)::int AS rating_count
        FROM public.mentor_ratings
        GROUP BY mentor_user_id
      )
      SELECT
        u.id,
        COALESCE(u.name, 'Mentor') AS name,
        u.email,
        u.phone,
        u.username,
        (u.password IS NOT NULL) AS "hasLogin",
        COALESCE(u.must_change_password, false) AS "mustChangePassword",
        COALESCE(dm.specialization, 'General Mentorship') AS specialization,
        CASE WHEN COALESCE(dm.is_active, true) AND u.is_active THEN 'active' ELSE 'inactive' END AS status,
        rs.student_rating AS "studentRating",
        COALESCE(rs.rating_count, 0)::int AS "ratingCount",
        NULL::float AS "aiRating",
        NULL::int AS "attendanceRate",
        u.created_at AS "joinedAt",
        COALESCE(bc.batch_count, 0)::int AS "batchCount"
      FROM public.users u
      LEFT JOIN dedup_mentors dm ON dm.user_id = u.id
      LEFT JOIN batch_counts bc ON bc.mentor_id = u.id
      LEFT JOIN rating_stats rs ON rs.mentor_user_id = u.id
      WHERE u.role = 'MENTOR' OR dm.user_id IS NOT NULL
      ORDER BY u.created_at DESC
    `);
    res.json({ mentors: result.rows });
  })
);

// POST /api/v2/mentors — Onboard a new mentor (creates user with MENTOR role + mentors row)
v2MentorsRouter.post(
  "/",
  blockDuringImpersonation("Create mentor"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const phone = String(req.body?.phone || "").trim().replace(/[^\d+]/g, "");
    const specialization = String(req.body?.specialization || "General Mentorship").trim();

    if (!name || (!email && !phone)) {
      throw new ValidationError("Mentor name and either email or phone are required.");
    }
    if (phone && !/^\+[1-9]\d{6,14}$/.test(phone)) {
      throw new ValidationError("Phone must include country code (e.g. +919876543210).");
    }

    const userId = `usr_${crypto.randomBytes(8).toString("hex")}`;
    const mentorRowId = `mnt_${crypto.randomBytes(8).toString("hex")}`;
    const safePhone = phone || `mnt_${crypto.randomBytes(4).toString("hex")}`;

    const existing = await pool.query(
      `SELECT id FROM public.users WHERE phone = $1 OR ($2 <> '' AND LOWER(BTRIM(COALESCE(email, ''))) = $2) LIMIT 1`,
      [safePhone, email]
    );
    if (existing.rows[0]) {
      throw new ConflictError("A user with this phone or email already exists.");
    }

    await pool.query("BEGIN");
    try {
      await pool.query(
        `INSERT INTO public.users (id, phone, email, name, role, is_active)
         VALUES ($1, $2, $3, $4, 'MENTOR', true)`,
        [userId, safePhone, email || null, name]
      );
      await pool.query(
        `INSERT INTO public.mentors (id, user_id, specialization, is_active)
         VALUES ($1, $2, $3, true)`,
        [mentorRowId, userId, specialization]
      );
      await pool.query("COMMIT");
    } catch (err) {
      await pool.query("ROLLBACK");
      throw err;
    }

    const generateCredentials = Boolean(req.body?.generateCredentials);
    const credentials = generateCredentials
      ? await issueMentorCredentials(userId, req.user?.id || null, req.ip || null)
      : null;

    res.status(201).json({
      mentor: {
        id: userId,
        name,
        email: email || null,
        phone: safePhone,
        username: credentials?.username || null,
        hasLogin: Boolean(credentials),
        mustChangePassword: Boolean(credentials?.mustChangePassword),
        specialization,
        status: "active",
        studentRating: null,
        ratingCount: 0,
        aiRating: null,
        attendanceRate: null,
        joinedAt: new Date().toISOString(),
        batchCount: 0,
      },
      ...(credentials ? { credentials } : {}),
    });
  })
);

// POST /api/v2/mentors/:mentorId/credentials — Generate or reset mentor login credentials (Admin only)
v2MentorsRouter.post(
  "/:mentorId/credentials",
  blockDuringImpersonation("Generate mentor credentials"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const credentials = await issueMentorCredentials(
      req.params.mentorId,
      req.user?.id || null,
      req.ip || null
    );
    res.json({
      credentials,
      mentor: {
        id: req.params.mentorId,
        username: credentials.username,
        hasLogin: true,
        mustChangePassword: true,
      },
    });
  })
);

// GET /api/v2/mentors/:mentorId — Admin or self mentor details + assigned batches + ratings
v2MentorsRouter.get(
  "/:mentorId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { mentorId } = req.params;
    if (!isAdminUser(req.user) && req.user?.id !== mentorId) {
      throw new ForbiddenError("You can only view your own mentor profile.");
    }
    const mentorRes = await pool.query(
      `SELECT
         u.id,
         COALESCE(u.name, 'Mentor') AS name,
         u.email,
         u.phone,
         u.username,
         (u.password IS NOT NULL) AS "hasLogin",
         COALESCE(u.must_change_password, false) AS "mustChangePassword",
         COALESCE(dm.specialization, 'General Mentorship') AS specialization,
         CASE WHEN COALESCE(dm.is_active, true) AND u.is_active THEN 'active' ELSE 'inactive' END AS status,
         u.created_at AS "joinedAt"
       FROM public.users u
       LEFT JOIN LATERAL (
         SELECT m.specialization, m.is_active
         FROM public.mentors m
         WHERE m.user_id = u.id
         ORDER BY m.is_active DESC, m.updated_at DESC NULLS LAST, m.created_at DESC NULLS LAST
         LIMIT 1
       ) dm ON true
       WHERE u.id = $1 AND (u.role = 'MENTOR' OR dm.is_active IS NOT NULL)
       LIMIT 1`,
      [mentorId]
    );
    if (!mentorRes.rows[0]) {
      throw new NotFoundError("Mentor not found.");
    }

    const batchesRes = await pool.query(
      `SELECT id, name, schedule_text AS schedule, status
       FROM public.internship_batches
       WHERE mentor_id = $1 AND status != 'ARCHIVED'
       ORDER BY created_at DESC`,
      [mentorId]
    );

    const ratingsRes = await pool.query(
      `SELECT mr.id, mr.rating, mr.feedback, mr.created_at AS "createdAt",
              mr.lecture_id AS "lectureId",
              COALESCE(l.title, 'Session Feedback') AS "lectureTitle",
              COALESCE(u.name, 'Student') AS "studentName"
       FROM public.mentor_ratings mr
       LEFT JOIN public.users u ON u.id = mr.student_id
       LEFT JOIN public.lessons l ON l.id = mr.lecture_id
       WHERE mr.mentor_user_id = $1
       ORDER BY mr.created_at DESC
       LIMIT 30`,
      [mentorId]
    );

    const ratingVals = ratingsRes.rows.map((r: any) => Number(r.rating)).filter((n: number) => Number.isFinite(n));
    const avgRating =
      ratingVals.length > 0
        ? Math.round((ratingVals.reduce((a: number, b: number) => a + b, 0) / ratingVals.length) * 10) / 10
        : null;

    res.json({
      mentor: {
        ...mentorRes.rows[0],
        studentRating: avgRating,
        ratingCount: ratingVals.length,
        aiRating: null,
        attendanceRate: null,
      },
      batches: batchesRes.rows,
      ratings: ratingsRes.rows,
    });
  })
);

// POST /api/v2/mentors/:mentorId/assign-batch — Single source of truth for mentor↔batch assignment
v2MentorsRouter.post(
  "/:mentorId/assign-batch",
  blockDuringImpersonation("Assign batch to mentor"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { mentorId } = req.params;
    const batchId = String(req.body?.batchId || "").trim();
    if (!batchId) throw new ValidationError("batchId is required.");

    const mentorCheck = await pool.query(
      `SELECT u.id FROM public.users u
       LEFT JOIN public.mentors m ON m.user_id = u.id
       WHERE u.id = $1 AND u.is_active = true AND (u.role IN ('MENTOR', 'ADMIN', 'SUPER_ADMIN') OR m.id IS NOT NULL)
       LIMIT 1`,
      [mentorId]
    );
    if (!mentorCheck.rows[0]) throw new NotFoundError("Active mentor not found.");

    const upd = await pool.query(
      `UPDATE public.internship_batches
       SET mentor_id = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id, name, mentor_id AS "mentorId"`,
      [mentorId, batchId]
    );
    if (!upd.rows[0]) throw new NotFoundError("Batch not found.");
    res.json({ batch: upd.rows[0] });
  })
);

// POST /api/v2/mentors/:mentorId/unassign-batch
v2MentorsRouter.post(
  "/:mentorId/unassign-batch",
  blockDuringImpersonation("Unassign batch from mentor"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { mentorId } = req.params;
    const batchId = String(req.body?.batchId || "").trim();
    if (!batchId) throw new ValidationError("batchId is required.");

    const upd = await pool.query(
      `UPDATE public.internship_batches
       SET mentor_id = NULL, updated_at = NOW()
       WHERE id = $1 AND mentor_id = $2
       RETURNING id, name, mentor_id AS "mentorId"`,
      [batchId, mentorId]
    );
    if (!upd.rows[0]) throw new NotFoundError("Assigned batch not found for this mentor.");
    res.json({ batch: upd.rows[0] });
  })
);

// POST /api/v2/mentors/:mentorId/transfer-batch
v2MentorsRouter.post(
  "/:mentorId/transfer-batch",
  blockDuringImpersonation("Transfer batch between mentors"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { mentorId } = req.params;
    const batchId = String(req.body?.batchId || "").trim();
    const targetMentorId = String(req.body?.targetMentorId || "").trim();
    if (!batchId || !targetMentorId) {
      throw new ValidationError("batchId and targetMentorId are required.");
    }

    const targetCheck = await pool.query(
      `SELECT u.id FROM public.users u
       LEFT JOIN public.mentors m ON m.user_id = u.id
       WHERE u.id = $1 AND u.is_active = true AND (u.role IN ('MENTOR', 'ADMIN', 'SUPER_ADMIN') OR m.id IS NOT NULL)
       LIMIT 1`,
      [targetMentorId]
    );
    if (!targetCheck.rows[0]) throw new NotFoundError("Target active mentor not found.");

    const upd = await pool.query(
      `UPDATE public.internship_batches
       SET mentor_id = $1, updated_at = NOW()
       WHERE id = $2 AND mentor_id = $3
       RETURNING id, name, mentor_id AS "mentorId"`,
      [targetMentorId, batchId, mentorId]
    );
    if (!upd.rows[0]) throw new NotFoundError("Batch not found for source mentor.");
    res.json({ batch: upd.rows[0] });
  })
);

// PATCH /api/v2/mentors/:mentorId — Update mentor profile (Admin only)
v2MentorsRouter.patch(
  "/:mentorId",
  blockDuringImpersonation("Edit mentor"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { mentorId } = req.params;

    const existingRes = await pool.query<{
      id: string;
      name: string | null;
      email: string | null;
      phone: string;
      role: string;
      is_active: boolean;
      specialization: string | null;
      mentor_row_id: string | null;
      mentor_active: boolean | null;
    }>(
      `SELECT
         u.id,
         u.name,
         u.email,
         u.phone,
         u.role,
         u.is_active,
         dm.id AS mentor_row_id,
         dm.specialization,
         dm.is_active AS mentor_active
       FROM public.users u
       LEFT JOIN LATERAL (
         SELECT m.id, m.specialization, m.is_active
         FROM public.mentors m
         WHERE m.user_id = u.id
         ORDER BY m.is_active DESC, m.updated_at DESC NULLS LAST, m.created_at DESC NULLS LAST
         LIMIT 1
       ) dm ON true
       WHERE u.id = $1 AND (u.role = 'MENTOR' OR dm.id IS NOT NULL)
       LIMIT 1`,
      [mentorId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new NotFoundError("Mentor not found.");
    }

    const nextName =
      req.body?.name !== undefined
        ? String(req.body.name || "").trim()
        : (existing.name || "Mentor");
    if (!nextName) {
      throw new ValidationError("Mentor name is required.");
    }

    const hasEmailField = req.body?.email !== undefined;
    const nextEmail = hasEmailField
      ? String(req.body.email || "").trim().toLowerCase() || null
      : existing.email;

    const hasPhoneField = req.body?.phone !== undefined;
    const rawPhone = hasPhoneField
      ? String(req.body.phone || "").trim().replace(/[^\d+]/g, "")
      : "";
    if (hasPhoneField && rawPhone && !/^\+[1-9]\d{6,14}$/.test(rawPhone)) {
      throw new ValidationError("Phone must include country code (e.g. +919876543210).");
    }
    const nextPhone = hasPhoneField
      ? rawPhone ||
        (existing.phone?.startsWith("mnt_")
          ? existing.phone
          : `mnt_${crypto.randomBytes(4).toString("hex")}`)
      : existing.phone;

    const nextSpecialization =
      req.body?.specialization !== undefined
        ? String(req.body.specialization || "").trim() || "General Mentorship"
        : existing.specialization || "General Mentorship";

    const currentStatus =
      Boolean(existing.mentor_active ?? true) && Boolean(existing.is_active)
        ? "active"
        : "inactive";
    let nextStatus: "active" | "inactive" = currentStatus;
    if (req.body?.status !== undefined) {
      const s = String(req.body.status || "").trim().toLowerCase();
      if (s !== "active" && s !== "inactive") {
        throw new ValidationError("Status must be 'active' or 'inactive'.");
      }
      nextStatus = s;
    }
    const nextActive = nextStatus === "active";

    if (nextEmail && nextEmail !== (existing.email || "").toLowerCase()) {
      const dupEmail = await pool.query(
        `SELECT id FROM public.users WHERE LOWER(BTRIM(COALESCE(email, ''))) = $1 AND id <> $2 LIMIT 1`,
        [nextEmail, mentorId]
      );
      if (dupEmail.rows[0]) {
        throw new ConflictError("A user with this email already exists.");
      }
    }
    if (nextPhone && nextPhone !== existing.phone) {
      const dupPhone = await pool.query(
        `SELECT id FROM public.users WHERE phone = $1 AND id <> $2 LIMIT 1`,
        [nextPhone, mentorId]
      );
      if (dupPhone.rows[0]) {
        throw new ConflictError("A user with this phone already exists.");
      }
    }

    await pool.query("BEGIN");
    try {
      if (existing.role === "MENTOR") {
        await pool.query(
          `UPDATE public.users
           SET name = $1, email = $2, phone = $3, is_active = $4, updated_at = NOW()
           WHERE id = $5`,
          [nextName, nextEmail, nextPhone, nextActive, mentorId]
        );
      } else {
        await pool.query(
          `UPDATE public.users
           SET name = $1, email = $2, phone = $3, updated_at = NOW()
           WHERE id = $4`,
          [nextName, nextEmail, nextPhone, mentorId]
        );
      }

      if (existing.mentor_row_id) {
        await pool.query(
          `UPDATE public.mentors
           SET specialization = $1, is_active = $2, updated_at = NOW()
           WHERE user_id = $3`,
          [nextSpecialization, nextActive, mentorId]
        );
      } else {
        const mentorRowId = `mnt_${crypto.randomBytes(8).toString("hex")}`;
        await pool.query(
          `INSERT INTO public.mentors (id, user_id, specialization, is_active)
           VALUES ($1, $2, $3, $4)`,
          [mentorRowId, mentorId, nextSpecialization, nextActive]
        );
      }

      if (!nextActive && currentStatus === "active") {
        await pool.query(
          `UPDATE public.internship_batches SET mentor_id = NULL, updated_at = NOW() WHERE mentor_id = $1`,
          [mentorId]
        );
      }

      await pool.query("COMMIT");
    } catch (err) {
      await pool.query("ROLLBACK");
      throw err;
    }

    const updatedRes = await pool.query(
      `SELECT
         u.id,
         COALESCE(u.name, 'Mentor') AS name,
         u.email,
         u.phone,
         u.username,
         (u.password IS NOT NULL) AS "hasLogin",
         COALESCE(u.must_change_password, false) AS "mustChangePassword",
         COALESCE(dm.specialization, 'General Mentorship') AS specialization,
         CASE WHEN COALESCE(dm.is_active, true) AND u.is_active THEN 'active' ELSE 'inactive' END AS status,
         u.created_at AS "joinedAt",
         (
           SELECT COUNT(DISTINCT b.id)::int
           FROM public.internship_batches b
           WHERE b.mentor_id = u.id AND b.status != 'ARCHIVED'
         ) AS "batchCount"
       FROM public.users u
       LEFT JOIN LATERAL (
         SELECT m.specialization, m.is_active
         FROM public.mentors m
         WHERE m.user_id = u.id
         ORDER BY m.is_active DESC, m.updated_at DESC NULLS LAST, m.created_at DESC NULLS LAST
         LIMIT 1
       ) dm ON true
       WHERE u.id = $1
       LIMIT 1`,
      [mentorId]
    );

    res.json({ mentor: updatedRes.rows[0] });
  })
);

// DELETE /api/v2/mentors/:mentorId — Soft-deactivate mentor & unassign batches
v2MentorsRouter.delete(
  "/:mentorId",
  blockDuringImpersonation("Delete mentor"),
  requireRole([...ADMIN_ROLES]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { mentorId } = req.params;
    const existsRes = await pool.query(
      `SELECT u.id FROM public.users u
       LEFT JOIN public.mentors m ON m.user_id = u.id
       WHERE u.id = $1 AND (u.role = 'MENTOR' OR m.id IS NOT NULL)
       LIMIT 1`,
      [mentorId]
    );
    if (!existsRes.rows[0]) {
      throw new NotFoundError("Mentor not found.");
    }
    await pool.query("BEGIN");
    try {
      await pool.query(
        `UPDATE public.internship_batches SET mentor_id = NULL, updated_at = NOW() WHERE mentor_id = $1`,
        [mentorId]
      );
      await pool.query(
        `UPDATE public.mentors SET is_active = false, updated_at = NOW() WHERE user_id = $1`,
        [mentorId]
      );
      await pool.query(
        `UPDATE public.users SET is_active = false, updated_at = NOW() WHERE id = $1 AND role = 'MENTOR'`,
        [mentorId]
      );
      await pool.query("COMMIT");
    } catch (err) {
      await pool.query("ROLLBACK");
      throw err;
    }
    res.json({ success: true });
  })
);
