import { Router } from "express";
import { pool } from "../../db";
import { ForbiddenError, NotFoundError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, authMiddleware } from "../../middleware/auth";
import { getStorageProviderForRecord } from "../../services/file-storage.service";
import { isAdminUser } from "./authz";
import { v2AdminTelegramRouter } from "./admin-telegram";
import { v2AnalyticsRouter } from "./analytics";
import { v2BatchesRouter } from "./batches";
import { v2CommsRouter } from "./comms";
import { v2FormsAdminRouter, v2FormsPublicRouter } from "./forms";
import { v2MentorsRouter } from "./mentors";
import { v2OperationsRouter } from "./operations";
import { v2ScheduleRouter } from "./schedule";
import { v2StudentRouter } from "./student";
import { v2TeamTasksRouter } from "./team-tasks";

export const v2Router: Router = Router();

v2Router.get("/health", (_req, res) => {
  res.json({ status: "ok", apiVersion: "v2" });
});

// Public unauthenticated form endpoints (used by /f/:slug)
v2Router.use("/forms/public", v2FormsPublicRouter);

v2Router.use(authMiddleware);

// GET /api/v2/admin/overview — Single lightweight KPI + review-queue endpoint (eliminates N+1 batch hydration)
v2Router.get(
  "/admin/overview",
  asyncHandler(async (req: CustomRequest, res) => {
    if (!isAdminUser(req.user)) {
      throw new ForbiddenError("Admin access required.");
    }

    const [statsRes, pendingLogsRes, pendingSubsRes] = await Promise.all([
      pool.query<{
        activeMentors: number;
        totalMentors: number;
        activeBatches: number;
        totalBatches: number;
        totalStudents: number;
        telegramVerified: number;
        pendingLogsCount: number;
        pendingSubsCount: number;
      }>(`
        SELECT
          (SELECT COUNT(*)::int FROM public.users WHERE role::text = 'MENTOR' AND is_active = true) AS "activeMentors",
          (SELECT COUNT(*)::int FROM public.users WHERE role::text = 'MENTOR') AS "totalMentors",
          (SELECT COUNT(*)::int FROM public.internship_batches WHERE status = 'ACTIVE') AS "activeBatches",
          (SELECT COUNT(*)::int FROM public.internship_batches WHERE status != 'ARCHIVED') AS "totalBatches",
          (SELECT COUNT(DISTINCT ibm.user_id)::int FROM public.internship_batch_members ibm JOIN public.internship_batches ib ON ib.id = ibm.batch_id WHERE ib.status != 'ARCHIVED') AS "totalStudents",
          (SELECT COUNT(DISTINCT ibm.user_id)::int FROM public.internship_batch_members ibm JOIN public.internship_batches ib ON ib.id = ibm.batch_id JOIN public.users u ON u.id = ibm.user_id WHERE ib.status != 'ARCHIVED' AND u.telegram_chat_id IS NOT NULL) AS "telegramVerified",
          (SELECT COUNT(*)::int
           FROM public.internship_logbook_entries e
           JOIN public.internship_batches ib ON ib.id = e.batch_id
           WHERE e.status = 'SUBMITTED' AND ib.status != 'ARCHIVED') AS "pendingLogsCount",
          (SELECT COUNT(*)::int
           FROM public.lesson_assignment_submissions s
           WHERE s.review_status IN ('NOT_REVIEWED', 'PENDING')
             AND EXISTS (
               SELECT 1
               FROM public.internship_batch_members ibm
               JOIN public.internship_batches ib ON ib.id = ibm.batch_id
               JOIN public.pathway_courses pc ON pc.pathway_id = ib.pathway_id
               JOIN public.course_modules cm ON cm.course_id = pc.course_id
               JOIN public.module_lessons ml ON ml.module_id = cm.module_id
               WHERE ibm.user_id = s.student_id
                 AND ib.status != 'ARCHIVED'
                 AND ml.lesson_id = s.assignment_id
             )) AS "pendingSubsCount"
      `),
      pool.query(`
        SELECT
          e.id,
          e.batch_id AS "batchId",
          e.user_id AS "studentId",
          u.name AS "studentName",
          e.title,
          e.hours_completed::float AS hours,
          e.entry_date::text AS date
        FROM public.internship_logbook_entries e
        JOIN public.internship_batches ib ON ib.id = e.batch_id
        LEFT JOIN public.users u ON u.id = e.user_id
        WHERE e.status = 'SUBMITTED' AND ib.status != 'ARCHIVED'
        ORDER BY e.created_at DESC
        LIMIT 5
      `),
      pool.query(`
        SELECT
          s.id,
          s.assignment_id AS "assignmentId",
          s.student_id AS "studentId",
          u.name AS "studentName",
          ib.id AS "batchId",
          s.created_at::text AS "submittedAt"
        FROM public.lesson_assignment_submissions s
        LEFT JOIN public.users u ON u.id = s.student_id
        JOIN LATERAL (
          SELECT ib.id AS id
          FROM public.internship_batch_members ibm
          JOIN public.internship_batches ib ON ib.id = ibm.batch_id
          JOIN public.pathway_courses pc ON pc.pathway_id = ib.pathway_id
          JOIN public.course_modules cm ON cm.course_id = pc.course_id
          JOIN public.module_lessons ml ON ml.module_id = cm.module_id
          WHERE ibm.user_id = s.student_id
            AND ib.status != 'ARCHIVED'
            AND ml.lesson_id = s.assignment_id
          ORDER BY ibm.assigned_at DESC
          LIMIT 1
        ) ib ON true
        WHERE s.review_status IN ('NOT_REVIEWED', 'PENDING')
        ORDER BY s.created_at DESC
        LIMIT 5
      `),
    ]);

    const s = statsRes.rows[0];
    res.json({
      stats: {
        activeMentors: s?.activeMentors || 0,
        totalMentors: s?.totalMentors || 0,
        activeBatches: s?.activeBatches || 0,
        totalBatches: s?.totalBatches || 0,
        totalStudents: s?.totalStudents || 0,
        telegramVerified: s?.telegramVerified || 0,
        pendingLogsCount: s?.pendingLogsCount || 0,
        pendingSubsCount: s?.pendingSubsCount || 0,
      },
      pendingLogs: pendingLogsRes.rows,
      pendingSubmissions: pendingSubsRes.rows,
    });
  })
);

// GET /api/v2/materials/:materialId/file — Stream uploaded study material to authorized admin/mentor/enrolled student
v2Router.get(
  "/materials/:materialId/file",
  asyncHandler(async (req: CustomRequest, res) => {
    const { materialId } = req.params;
    const matRes = await pool.query<{ lesson_resources: any }>(
      `SELECT l.lesson_resources FROM public.lessons l WHERE l.id = $1 AND l.is_active = true LIMIT 1`,
      [materialId]
    );
    const resources = Array.isArray(matRes.rows[0]?.lesson_resources)
      ? matRes.rows[0].lesson_resources
      : [];
    const fileRes = resources.find((r: any) => r && r.fileId);
    if (!fileRes) throw new NotFoundError("Material file not found.");

    if (!isAdminUser(req.user)) {
      const access = await pool.query(
        `SELECT 1
         FROM public.module_lessons ml
         JOIN public.course_modules cm ON cm.module_id = ml.module_id
         JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
         JOIN public.internship_batches ib ON ib.pathway_id = pc.pathway_id
         LEFT JOIN public.internship_batch_members ibm
           ON ibm.batch_id = ib.id AND ibm.user_id = $2
         WHERE ml.lesson_id = $1
           AND (ib.mentor_id = $2 OR ib.supervisor_id = $2 OR ibm.user_id IS NOT NULL)
         LIMIT 1`,
        [materialId, req.user!.id]
      );
      if (!access.rows[0]) {
        throw new ForbiddenError("You do not have access to this study material.");
      }
    }

    const storage = getStorageProviderForRecord(fileRes.provider, fileRes.fileId);
    const streamed = await storage.streamFile(fileRes.fileId, req.headers.range);
    res.status(streamed.statusCode || 200);
    for (const [k, v] of Object.entries(streamed.headers || {})) {
      if (v) res.setHeader(k, v);
    }
    res.setHeader("Content-Type", fileRes.mime || streamed.headers?.["content-type"] || "application/octet-stream");
    const safeName = String(fileRes.originalName || fileRes.storedName || "material").replace(/["\r\n]/g, "_");
    res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
    streamed.stream.pipe(res);
  })
);

v2Router.use("/admin/telegram", v2AdminTelegramRouter);
v2Router.use("/admin/team-tasks", v2TeamTasksRouter);
v2Router.use("/analytics", v2AnalyticsRouter);
v2Router.use("/forms", v2FormsAdminRouter);
v2Router.use("/mentors", v2MentorsRouter);
v2Router.use("/batches", v2BatchesRouter);
v2Router.use("/schedule", v2ScheduleRouter);
v2Router.use("/batches/:batchId", v2OperationsRouter);
v2Router.use("/batches/:batchId", v2CommsRouter);
v2Router.use("/student", v2StudentRouter);
