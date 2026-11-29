import { Router, Response } from "express";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import { attendanceService } from "../../services/attendance.service";

export const adminAttendanceRouter: Router = Router();

adminAttendanceRouter.get(
  "/enrolled",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const pathway = typeof req.query.pathway === "string" ? req.query.pathway : "cs-agentic";
    const data = await attendanceService.getEnrolledStudents(pathway);
    res.json(data);
  })
);

adminAttendanceRouter.get(
  "/sessions",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const pathway = typeof req.query.pathway === "string" ? req.query.pathway : undefined;
    const sessions = await attendanceService.listSessions(pathway);
    res.json({ sessions });
  })
);

adminAttendanceRouter.get(
  "/sessions/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const detail = await attendanceService.getSessionDetail(req.params.id);
    if (!detail) {
      res.status(404).json({ error: "Attendance session not found" });
      return;
    }
    res.json(detail);
  })
);

adminAttendanceRouter.post(
  "/sessions",
  validateBody({ required: ["title", "sessionDate", "records"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await attendanceService.saveSession(req.body, req.user?.id || null);
    res.status(201).json(result);
  })
);

adminAttendanceRouter.delete(
  "/sessions/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const deleted = await attendanceService.deleteSession(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: "Attendance session not found" });
      return;
    }
    res.json({ deleted: true });
  })
);

