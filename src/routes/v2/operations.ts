import { Router, Response } from "express";
import { pool } from "../../db";
import { NotFoundError, ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, requireRole } from "../../middleware/auth";
import { batchesService } from "../../services/batches.service";
import { logbookService } from "../../services/logbook.service";

export const v2OperationsRouter: Router = Router({ mergeParams: true });

v2OperationsRouter.use(requireRole(["SUPER_ADMIN", "ADMIN", "PROGRAM_MANAGER", "MENTOR"]));

// GET /api/v2/batches/:batchId/lectures
v2OperationsRouter.get(
  "/lectures",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await batchesService.getBatchById(req.params.batchId);
    if (!batch.pathwayId) {
      return res.json({ lectures: [] });
    }

    const result = await pool.query(
      `SELECT
         l.id,
         l.title,
         l.type,
         l.duration_seconds AS "durationSeconds",
         l.created_at AS "createdAt",
         EXISTS (
           SELECT 1 FROM public.lesson_transcripts lt
           WHERE lt.lesson_id = l.id AND lt.is_active = true
         ) AS "hasTranscript"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       WHERE pc.pathway_id = $1
         AND l.type IN ('VIDEO', 'LIVE_CLASS', 'LECTURE')
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId]
    );
    res.json({ lectures: result.rows });
  })
);

// GET /api/v2/batches/:batchId/lectures/:lectureId/transcript
v2OperationsRouter.get(
  "/lectures/:lectureId/transcript",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { lectureId } = req.params;
    const result = await pool.query(
      `SELECT id, lesson_id AS "lessonId", language, normalized_text AS "normalizedText",
              segments, word_count AS "wordCount", created_at AS "createdAt"
       FROM public.lesson_transcripts
       WHERE lesson_id = $1 AND is_active = true
       ORDER BY version DESC
       LIMIT 1`,
      [lectureId]
    );
    if (!result.rows[0]) {
      throw new NotFoundError("Transcript not found for this lecture.");
    }
    res.json({ transcript: result.rows[0] });
  })
);

// GET /api/v2/batches/:batchId/materials
v2OperationsRouter.get(
  "/materials",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await batchesService.getBatchById(req.params.batchId);
    if (!batch.pathwayId) {
      return res.json({ materials: [] });
    }

    const result = await pool.query(
      `SELECT
         l.id,
         l.title,
         l.type,
         l.created_at AS "createdAt"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       WHERE pc.pathway_id = $1
         AND l.type IN ('PDF', 'DOCUMENT', 'SLIDES', 'ARTICLE', 'NOTES')
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId]
    );
    res.json({ materials: result.rows });
  })
);

// GET /api/v2/batches/:batchId/assignments
v2OperationsRouter.get(
  "/assignments",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await batchesService.getBatchById(req.params.batchId);
    if (!batch.pathwayId) {
      return res.json({ assignments: [] });
    }

    const result = await pool.query(
      `SELECT
         l.id,
         l.title,
         l.type,
         l.description,
         l.created_at AS "createdAt",
         COUNT(las.id)::int AS "submissionCount"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       LEFT JOIN public.lesson_assignment_submissions las
         ON las.assignment_id = l.id
         AND las.student_id IN (
           SELECT user_id FROM public.internship_batch_members WHERE batch_id = $2
         )
       WHERE pc.pathway_id = $1
         AND l.type IN ('ASSIGNMENT', 'LAB', 'CODING', 'SUBJECTIVE_TEST')
       GROUP BY l.id, cm.position, ml.position
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId, batch.id]
    );
    res.json({ assignments: result.rows });
  })
);

// GET /api/v2/batches/:batchId/assignments/:assignmentId/submissions
v2OperationsRouter.get(
  "/assignments/:assignmentId/submissions",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId, assignmentId } = req.params;
    const result = await pool.query(
      `SELECT
         las.id,
         las.assignment_id AS "assignmentId",
         las.student_id AS "studentId",
         COALESCE(u.name, 'Student') AS "studentName",
         u.university_roll_number AS "rollNumber",
         las.text,
         las.links,
         las.files,
         las.review_status AS "reviewStatus",
         las.admin_comment AS "adminComment",
         las.created_at AS "submittedAt"
       FROM public.lesson_assignment_submissions las
       JOIN public.internship_batch_members ibm
         ON ibm.user_id = las.student_id AND ibm.batch_id = $1
       JOIN public.users u ON u.id = las.student_id
       WHERE las.assignment_id = $2
       ORDER BY las.updated_at DESC`,
      [batchId, assignmentId]
    );
    res.json({ submissions: result.rows });
  })
);

// PATCH /api/v2/batches/:batchId/submissions/:submissionId/review
v2OperationsRouter.patch(
  "/submissions/:submissionId/review",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { submissionId } = req.params;
    const reviewStatus = String(req.body?.reviewStatus || "").trim().toUpperCase();
    const adminComment =
      typeof req.body?.adminComment === "string" ? req.body.adminComment.trim() : null;

    if (!["APPROVED", "REVISION_REQUESTED", "REJECTED", "NOT_REVIEWED"].includes(reviewStatus)) {
      throw new ValidationError("Invalid reviewStatus.");
    }

    const upd = await pool.query(
      `UPDATE public.lesson_assignment_submissions
       SET review_status = $1,
           admin_comment = $2,
           reviewed_by = $3,
           reviewed_at = NOW(),
           updated_at = NOW()
       WHERE id = $4
       RETURNING id, review_status AS "reviewStatus", admin_comment AS "adminComment"`,
      [reviewStatus, adminComment, req.user!.id, submissionId]
    );
    if (!upd.rows[0]) {
      throw new NotFoundError("Submission not found.");
    }
    res.json({ submission: upd.rows[0] });
  })
);

// GET /api/v2/batches/:batchId/logbooks — Reuse logbookService
v2OperationsRouter.get(
  "/logbooks",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await logbookService.listReviewEntries({
      batchId: req.params.batchId,
      status: typeof req.query.status === "string" ? (req.query.status as any) : undefined,
      userId: typeof req.query.studentId === "string" ? req.query.studentId : undefined,
    });
    res.json({ entries: data.entries });
  })
);

// PATCH /api/v2/batches/:batchId/logbooks/:entryId/verify
v2OperationsRouter.patch(
  "/logbooks/:entryId/verify",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    if (String(req.user?.role || "").toUpperCase() === "MENTOR") {
      await logbookService.assertMentorOwnsEntry(req.user!.id, req.params.entryId);
    }
    const updated = await logbookService.verifyEntry(req.user!.id, req.params.entryId, req.body);
    res.json({ entry: updated });
  })
);

