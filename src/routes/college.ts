import { Router, Response } from "express";
import { authMiddleware, type CustomRequest } from "../middleware/auth";
import { asyncHandler } from "../middleware/async-handler";
import { collegePortalService, resolveCollegeScope } from "../services/college-portal.service";
import { logbookExportService } from "../services/logbook-pdf.service";

export const collegeRouter: Router = Router();

collegeRouter.use(authMiddleware);

function getReqCollegeId(req: CustomRequest): string | undefined {
  return typeof req.query.collegeId === "string" ? req.query.collegeId : undefined;
}

collegeRouter.get(
  "/me",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const data = await collegePortalService.getMeAndSummary(scope);
    res.json(data);
  })
);

collegeRouter.get(
  "/colleges",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const data = await collegePortalService.listCollegesForAdmin(scope);
    res.json(data);
  })
);

collegeRouter.get(
  "/students",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const data = await collegePortalService.listStudents(scope, { search });
    res.json(data);
  })
);

collegeRouter.get(
  "/batches",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const data = await collegePortalService.listBatches(scope);
    res.json(data);
  })
);

collegeRouter.get(
  "/logbooks",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const data = await collegePortalService.listLogbooks(scope, status);
    res.json(data);
  })
);

collegeRouter.get(
  "/logbooks/export-pdf",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const studentId = typeof req.query.studentId === "string" ? req.query.studentId.trim() : "";
    if (!studentId) {
      res.status(400).json({ error: "studentId query parameter is required" });
      return;
    }
    await logbookExportService.assertCollegeOwnsStudent(scope, studentId);
    const pathwayId = typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined;
    const inline = req.query.inline === "1";
    const { buffer, filename } = await logbookExportService.generateLogbookPdf({
      studentUserId: studentId,
      pathwayId,
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename="${filename}"`
    );
    res.send(buffer);
  })
);

collegeRouter.get(
  "/reports/export-xlsx",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const { buffer, filename } = await logbookExportService.generateCollegeBatchExcel(scope);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  })
);

collegeRouter.patch(
  "/logbooks/:id/verify",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const note = typeof req.body?.reviewerNote === "string" ? req.body.reviewerNote : null;
    const data = await collegePortalService.verifyLogbookEntry(scope, req.params.id, note);
    res.json(data);
  })
);

collegeRouter.get(
  "/reports",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const data = await collegePortalService.listReports(scope);
    res.json(data);
  })
);

collegeRouter.get(
  "/faculty",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const data = await collegePortalService.listFacultyUsers(scope);
    res.json(data);
  })
);

collegeRouter.post(
  "/faculty",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const data = await collegePortalService.upsertFacultyUser(scope, req.body || {});
    res.status(data.created ? 201 : 200).json(data);
  })
);

collegeRouter.delete(
  "/faculty/:userId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const scope = await resolveCollegeScope(req.user!, getReqCollegeId(req));
    const data = await collegePortalService.removeFacultyRole(scope, req.params.userId);
    res.json(data);
  })
);
