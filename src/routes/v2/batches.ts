import { Router, Response } from "express";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, requireRole } from "../../middleware/auth";
import { batchesService } from "../../services/batches.service";

export const v2BatchesRouter: Router = Router();

v2BatchesRouter.use(requireRole(["SUPER_ADMIN", "ADMIN", "PROGRAM_MANAGER", "MENTOR"]));

// GET /api/v2/batches — Reuse batchesService (mentors see only their assigned batches)
v2BatchesRouter.get(
  "/",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const role = String(req.user?.role || "").toUpperCase();
    const result =
      role === "MENTOR"
        ? await batchesService.listMyBatches(req.user!.id)
        : await batchesService.listBatches({
            status: typeof req.query.status === "string" ? (req.query.status as any) : undefined,
          });
    res.json({ batches: result.batches });
  })
);

// GET /api/v2/batches/topics — Distinct active internship field/topic titles across all branches
v2BatchesRouter.get(
  "/topics",
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    const result = await batchesService.listInternshipTopics();
    res.json({ topics: result.topics });
  })
);

// POST /api/v2/batches
v2BatchesRouter.post(
  "/",
  requireRole(["SUPER_ADMIN", "ADMIN", "PROGRAM_MANAGER"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await batchesService.createBatch(req.body);
    res.status(201).json(result);
  })
);

// GET /api/v2/batches/:batchId
v2BatchesRouter.get(
  "/:batchId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await batchesService.getBatchById(req.params.batchId);
    res.json({ batch });
  })
);

// PATCH /api/v2/batches/:batchId
v2BatchesRouter.patch(
  "/:batchId",
  requireRole(["SUPER_ADMIN", "ADMIN", "PROGRAM_MANAGER"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await batchesService.updateBatch(req.params.batchId, req.body);
    res.json(result);
  })
);

// DELETE /api/v2/batches/:batchId
v2BatchesRouter.delete(
  "/:batchId",
  requireRole(["SUPER_ADMIN", "ADMIN"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await batchesService.deleteBatch(req.params.batchId);
    res.json(result);
  })
);

// GET /api/v2/batches/:batchId/unassigned-students — Filter paid existing students by college, program, field/topic, search
v2BatchesRouter.get(
  "/:batchId/unassigned-students",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const fieldOrPathway =
      typeof req.query.field === "string"
        ? req.query.field
        : typeof req.query.pathwayId === "string"
          ? req.query.pathwayId
          : undefined;
    const result = await batchesService.listUnassignedStudents({
      batchId: req.params.batchId,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      college: typeof req.query.college === "string" ? req.query.college : undefined,
      program: typeof req.query.program === "string" ? req.query.program : undefined,
      pathwayId: fieldOrPathway,
      includeUnpaid: false,
    });
    res.json({ students: result.students });
  })
);

// GET /api/v2/batches/:batchId/students
v2BatchesRouter.get(
  "/:batchId/students",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { members } = await batchesService.getRoster(req.params.batchId);
    res.json({ students: members });
  })
);

// GET /api/v2/batches/topics — Distinct active internship field/topic titles across all branches
v2BatchesRouter.get(
  "/topics",
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    const result = await batchesService.listInternshipTopics();
    res.json({ topics: result.topics });
  })
);

// POST /api/v2/batches/:batchId/students
v2BatchesRouter.post(
  "/:batchId/students",
  requireRole(["SUPER_ADMIN", "ADMIN", "PROGRAM_MANAGER"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const userIds = Array.isArray(req.body?.userIds)
      ? req.body.userIds
      : req.body?.userId
      ? [req.body.userId]
      : [];
    const result = await batchesService.assignStudents(req.params.batchId, req.user!.id, userIds);
    res.status(201).json(result);
  })
);

// DELETE /api/v2/batches/:batchId/students/:studentUserId
v2BatchesRouter.delete(
  "/:batchId/students/:studentUserId",
  requireRole(["SUPER_ADMIN", "ADMIN", "PROGRAM_MANAGER"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await batchesService.removeStudent(
      req.params.batchId,
      req.params.studentUserId
    );
    res.json(result);
  })
);
