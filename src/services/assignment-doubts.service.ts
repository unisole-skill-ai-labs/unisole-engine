import crypto from "crypto";
import { pool } from "../db";
import { ValidationError } from "../errors";

export interface AssignmentDoubtRecord {
  id: string;
  userId: string;
  lessonId: string;
  courseId: string | null;
  questionNumbers: number[];
  doubtText: string;
  status: string;
  adminReply: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  studentName?: string | null;
  studentPhone?: string | null;
  lessonTitle?: string | null;
}

function normalizeQuestionNumbers(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const nums = raw
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 100);
  return Array.from(new Set(nums)).sort((a, b) => a - b);
}

export const assignmentDoubtsService = {
  async createDoubt(
    userId: string,
    lessonId: string,
    body: { questionNumbers?: unknown; doubtText?: unknown; courseId?: unknown }
  ): Promise<AssignmentDoubtRecord> {
    const cleanLessonId = (lessonId || "").trim();
    if (!cleanLessonId) {
      throw new ValidationError("Assignment lessonId is required.");
    }

    const questionNumbers = normalizeQuestionNumbers(body.questionNumbers);
    if (questionNumbers.length === 0) {
      throw new ValidationError("Please select at least one question number.");
    }

    const doubtText = typeof body.doubtText === "string" ? body.doubtText.trim() : "";
    if (doubtText.length < 3 || doubtText.length > 4000) {
      throw new ValidationError("Please write your doubt (3 to 4000 characters).");
    }

    const courseId =
      typeof body.courseId === "string" && body.courseId.trim() ? body.courseId.trim() : null;

    const id = `dbt_${crypto.randomBytes(10).toString("hex")}`;
    const res = await pool.query<AssignmentDoubtRecord>(
      `INSERT INTO public.assignment_doubts
         (id, user_id, lesson_id, course_id, question_numbers, doubt_text, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'OPEN', NOW(), NOW())
       RETURNING
         id,
         user_id AS "userId",
         lesson_id AS "lessonId",
         course_id AS "courseId",
         question_numbers AS "questionNumbers",
         doubt_text AS "doubtText",
         status,
         admin_reply AS "adminReply",
         resolved_at AS "resolvedAt",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [id, userId, cleanLessonId, courseId, JSON.stringify(questionNumbers), doubtText]
    );

    return res.rows[0];
  },

  async listAllMyDoubts(userId: string): Promise<AssignmentDoubtRecord[]> {
    const res = await pool.query<AssignmentDoubtRecord>(
      `SELECT
         d.id,
         d.user_id AS "userId",
         d.lesson_id AS "lessonId",
         l.title AS "lessonTitle",
         d.course_id AS "courseId",
         d.question_numbers AS "questionNumbers",
         d.doubt_text AS "doubtText",
         d.status,
         d.admin_reply AS "adminReply",
         d.resolved_at AS "resolvedAt",
         d.created_at AS "createdAt",
         d.updated_at AS "updatedAt"
       FROM public.assignment_doubts d
       LEFT JOIN public.lessons l ON l.id = d.lesson_id
       WHERE d.user_id = $1
       ORDER BY d.created_at DESC`,
      [userId]
    );
    return res.rows;
  },

  async createGeneralDoubt(
    userId: string,
    body: { doubtText?: unknown; courseId?: unknown; topic?: unknown }
  ): Promise<AssignmentDoubtRecord> {
    const rawText = typeof body.doubtText === "string" ? body.doubtText.trim() : "";
    const topic = typeof body.topic === "string" ? body.topic.trim() : "";
    const doubtText = topic ? `[${topic}] ${rawText}` : rawText;
    if (rawText.length < 3 || doubtText.length > 4000) {
      throw new ValidationError("Please describe your doubt (at least 3 characters).");
    }
    const courseId =
      typeof body.courseId === "string" && body.courseId.trim() ? body.courseId.trim() : null;

    const id = `dbt_${crypto.randomBytes(10).toString("hex")}`;
    const res = await pool.query<AssignmentDoubtRecord>(
      `INSERT INTO public.assignment_doubts
         (id, user_id, lesson_id, course_id, question_numbers, doubt_text, status, created_at, updated_at)
       VALUES ($1, $2, 'general-mentor', $3, '[]'::jsonb, $4, 'OPEN', NOW(), NOW())
       RETURNING
         id,
         user_id AS "userId",
         lesson_id AS "lessonId",
         course_id AS "courseId",
         question_numbers AS "questionNumbers",
         doubt_text AS "doubtText",
         status,
         admin_reply AS "adminReply",
         resolved_at AS "resolvedAt",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [id, userId, courseId, doubtText]
    );
    return res.rows[0];
  },

  async listMyDoubts(userId: string, lessonId: string): Promise<AssignmentDoubtRecord[]> {
    const res = await pool.query<AssignmentDoubtRecord>(
      `SELECT
         id,
         user_id AS "userId",
         lesson_id AS "lessonId",
         course_id AS "courseId",
         question_numbers AS "questionNumbers",
         doubt_text AS "doubtText",
         status,
         admin_reply AS "adminReply",
         resolved_at AS "resolvedAt",
         created_at AS "createdAt",
         updated_at AS "updatedAt"
       FROM public.assignment_doubts
       WHERE user_id = $1 AND lesson_id = $2
       ORDER BY created_at DESC`,
      [userId, lessonId]
    );
    return res.rows;
  },

  async listLessonDoubts(lessonId: string): Promise<AssignmentDoubtRecord[]> {
    const res = await pool.query<AssignmentDoubtRecord>(
      `SELECT
         d.id,
         d.user_id AS "userId",
         u.name AS "studentName",
         u.phone AS "studentPhone",
         d.lesson_id AS "lessonId",
         d.course_id AS "courseId",
         d.question_numbers AS "questionNumbers",
         d.doubt_text AS "doubtText",
         d.status,
         d.admin_reply AS "adminReply",
         d.resolved_at AS "resolvedAt",
         d.created_at AS "createdAt",
         d.updated_at AS "updatedAt"
       FROM public.assignment_doubts d
       JOIN public.users u ON u.id = d.user_id
       WHERE d.lesson_id = $1
       ORDER BY d.created_at DESC`,
      [lessonId]
    );
    return res.rows;
  },

  async listAllDoubts(status?: string): Promise<AssignmentDoubtRecord[]> {
    const cleanStatus =
      status === "OPEN" || status === "RESOLVED" ? status : null;
    const res = await pool.query<AssignmentDoubtRecord>(
      `SELECT
         d.id,
         d.user_id AS "userId",
         u.name AS "studentName",
         u.phone AS "studentPhone",
         d.lesson_id AS "lessonId",
         l.title AS "lessonTitle",
         d.course_id AS "courseId",
         d.question_numbers AS "questionNumbers",
         d.doubt_text AS "doubtText",
         d.status,
         d.admin_reply AS "adminReply",
         d.resolved_at AS "resolvedAt",
         d.created_at AS "createdAt",
         d.updated_at AS "updatedAt"
       FROM public.assignment_doubts d
       JOIN public.users u ON u.id = d.user_id
       LEFT JOIN public.lessons l ON l.id = d.lesson_id
       WHERE ($1::text IS NULL OR d.status = $1)
       ORDER BY
         CASE WHEN d.status = 'OPEN' THEN 0 ELSE 1 END,
         d.created_at DESC
       LIMIT 200`,
      [cleanStatus]
    );
    return res.rows;
  },

  async resolveDoubt(
    doubtId: string,
    body: { adminReply?: unknown; status?: unknown }
  ): Promise<AssignmentDoubtRecord | null> {
    const status = body.status === "OPEN" ? "OPEN" : "RESOLVED";
    const adminReply =
      typeof body.adminReply === "string" ? body.adminReply.trim() || null : null;

    const res = await pool.query<AssignmentDoubtRecord>(
      `UPDATE public.assignment_doubts
       SET
         status = $2::varchar,
         admin_reply = COALESCE($3::text, admin_reply),
         resolved_at = CASE WHEN $2::varchar = 'RESOLVED' THEN NOW() ELSE NULL END,
         updated_at = NOW()
       WHERE id = $1
       RETURNING
         id,
         user_id AS "userId",
         lesson_id AS "lessonId",
         course_id AS "courseId",
         question_numbers AS "questionNumbers",
         doubt_text AS "doubtText",
         status,
         admin_reply AS "adminReply",
         resolved_at AS "resolvedAt",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [doubtId, status, adminReply]
    );
    return res.rows[0] || null;
  },
};
