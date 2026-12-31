import { Router } from "express";
import { pool } from "../../db";
import { ForbiddenError, NotFoundError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, authMiddleware } from "../../middleware/auth";
import { getStorageProviderForRecord } from "../../services/file-storage.service";
import { isAdminUser } from "./authz";
import { v2BatchesRouter } from "./batches";
import { v2CommsRouter } from "./comms";
import { v2MentorsRouter } from "./mentors";
import { v2OperationsRouter } from "./operations";
import { v2StudentRouter } from "./student";

export const v2Router: Router = Router();

v2Router.get("/health", (_req, res) => {
  res.json({ status: "ok", apiVersion: "v2" });
});

v2Router.use(authMiddleware);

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

v2Router.use("/mentors", v2MentorsRouter);
v2Router.use("/batches", v2BatchesRouter);
v2Router.use("/batches/:batchId", v2OperationsRouter);
v2Router.use("/batches/:batchId", v2CommsRouter);
v2Router.use("/student", v2StudentRouter);
