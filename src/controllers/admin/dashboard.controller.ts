import { Request, Response } from "express";
import { dashboardService } from "../../services/dashboard.service";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest } from "../../middleware/auth";
import { extractUserRoles } from "../../utils/admin-roles";

export const adminDashboardController = {
  getStats: asyncHandler(async (req: Request, res: Response) => {
    const customReq = req as CustomRequest;
    const period = (req.query.period as "Weekly" | "Monthly" | "Yearly") || "Monthly";
    const courseId = req.query.courseId ? String(req.query.courseId) : undefined;

    const userRoles = extractUserRoles(customReq.user);
    const isAdmin = userRoles.includes("SUPER_ADMIN") || userRoles.includes("ADMIN");
    const isMentor = userRoles.includes("MENTOR") && !isAdmin;

    const mentorUserId = isMentor ? customReq.user?.id : undefined;

    const stats = await dashboardService.getLmsStats({
      period,
      courseId,
      mentorUserId,
    });
    res.json({ success: true, data: stats });
  }),

  getSummaryLite: asyncHandler(async (req: Request, res: Response) => {
    const customReq = req as CustomRequest;
    const callerUserId = customReq.user!.id;
    const callerRoles = extractUserRoles(customReq.user);
    const data = await dashboardService.getSummaryLite({
      callerUserId,
      callerRoles,
    });
    res.json({ success: true, data });
  }),
};
