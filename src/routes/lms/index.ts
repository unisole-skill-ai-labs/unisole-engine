import { Router, Response } from "express";
import rateLimit from "express-rate-limit";
import { authMiddleware, CustomRequest, requireRole } from "../../middleware/auth";
import { asyncHandler } from "../../middleware/async-handler";
import { assignmentAttachmentService } from "../../services/assignment-attachment.service";
import { lessonResourcesService } from "../../services/lesson-resources.service";
import { isAiFeaturesEnabled } from "../../services/transcript.service";
import { lmsService } from "../../services/lms.service";
import { aiGenerationService } from "../../services/ai-generation.service";
import { lessonRagService } from "../../services/lesson-rag.service";
import { smartboardService } from "../../services/smartboard.service";
import {
  assignmentSubmissionsService,
  MAX_SUBMISSION_FILES,
  MAX_SUBMISSION_TOTAL_BYTES,
  validateSubmissionFile,
} from "../../services/assignment-submissions.service";
import {
  cleanupTempFiles,
  parseMultipartToTempFiles,
} from "../../utils/multipart-upload";
import { authController } from "../../controllers/auth.controller";
import { lmsController } from "../../controllers/lms.controller";
import { mentorshipController } from "../../controllers/mentorship.controller";
import { enrollmentsController } from "../../controllers/enrollments.controller";
import { notificationsService } from "../../services/notifications.service";
import { noticesService } from "../../services/notices.service";
import { paymentsController } from "../../controllers/payments.controller";
import { validateBody } from "../../middleware/validate";
import { attendanceService } from "../../services/attendance.service";
import { assignmentDoubtsService } from "../../services/assignment-doubts.service";
import { logbookService } from "../../services/logbook.service";
import { logbookExportService } from "../../services/logbook-pdf.service";
import { batchesService } from "../../services/batches.service";
import { reportsService } from "../../services/reports.service";
import {
  assertInternshipEligible,
  getInternshipEligibility,
} from "../../services/internship-eligibility.service";
import { extractUserRoles } from "../../utils/admin-roles";

export const lmsRouter: Router = Router();

const canManageCalendar = requireRole(["SUPER_ADMIN", "ADMIN", "COURSE_MANAGER", "PROGRAM_MANAGER"]);
const canReviewSubmissions = requireRole(["SUPER_ADMIN", "ADMIN", "MENTOR"]);
const canManageBatches = requireRole([
  "SUPER_ADMIN",
  "ADMIN",
  "MENTOR",
  "PROGRAM_MANAGER",
  "COURSE_MANAGER",
]);
const canWriteBatches = requireRole([
  "SUPER_ADMIN",
  "ADMIN",
  "PROGRAM_MANAGER",
]);

function isMentorOnlyUser(user: any): boolean {
  const roles = extractUserRoles(user);
  const isElevated = roles.some((r) =>
    ["SUPER_ADMIN", "ADMIN", "PROGRAM_MANAGER"].includes(r)
  );
  return roles.includes("MENTOR") && !isElevated;
}

const submissionUploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  keyGenerator: (req: any) => req.user?.id || req.ip || "anon",
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many submission upload requests, please try again shortly." },
});

const askAiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 25,
  keyGenerator: (req: any) => req.user?.id || req.ip || "anon",
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many Ask Unisole AI requests, please wait a moment." },
});

// Signed HLS playlist delivery (authenticated via short-lived playJwt ?token= query param)

// Protect all LMS routes with authentication
lmsRouter.use(authMiddleware);

// Profile
lmsRouter.get("/me", authController.me);
lmsRouter.put("/me", lmsController.updateProfile);

// Dashboard Aggregation (B2)
lmsRouter.get("/dashboard/summary", lmsController.getDashboardSummary);
lmsRouter.get("/dashboard", lmsController.getDashboardSummary);
lmsRouter.post("/module-visit", validateBody({ required: ["pathwayId", "moduleId"] }), lmsController.recordModuleVisit);

// Pathways & Content
lmsRouter.get("/pathways", lmsController.getMyPathways);
lmsRouter.get("/pathways/:id", lmsController.getPathwayContent);
lmsRouter.get("/lessons/:id", lmsController.getLessonContent);
lmsRouter.get(
  "/lessons/:id/attachment",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const userId = req.user!.id;
    const userRoles = [
      req.user?.role,
      ...(Array.isArray((req.user as any)?.roles) ? (req.user as any).roles : []),
      ...(Array.isArray((req.user as any)?.metadata?.roles) ? (req.user as any).metadata.roles : []),
    ]
      .filter(Boolean)
      .map((r) => String(r).toUpperCase());
    const isStaffOrMentor = userRoles.some((r) =>
      ["ADMIN", "SUPER_ADMIN", "MENTOR", "MEMBER", "COURSE_MANAGER", "PROGRAM_MANAGER"].includes(r)
    );
    const result = await assignmentAttachmentService.stream(
      req.params.id,
      userId,
      isStaffOrMentor,
      req.headers.range
    );
    res.status(result.statusCode);
    Object.entries(result.headers).forEach(([k, v]) => res.setHeader(k, v));
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${encodeURIComponent(result.originalName)}"`
    );
    res.setHeader("Cache-Control", "private, no-store");
    result.stream.pipe(res);
  })
);
lmsRouter.get(
  "/lessons/:id/resources/:resourceId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const userId = req.user!.id;
    const userRoles = [
      req.user?.role,
      ...(Array.isArray((req.user as any)?.roles) ? (req.user as any).roles : []),
      ...(Array.isArray((req.user as any)?.metadata?.roles) ? (req.user as any).metadata.roles : []),
    ]
      .filter(Boolean)
      .map((r) => String(r).toUpperCase());
    const isStaffOrMentor = userRoles.some((r) =>
      ["ADMIN", "SUPER_ADMIN", "MENTOR", "MEMBER", "COURSE_MANAGER", "PROGRAM_MANAGER"].includes(r)
    );
    const result = await lessonResourcesService.stream(
      req.params.id,
      req.params.resourceId,
      userId,
      isStaffOrMentor,
      req.headers.range
    );
    res.status(result.statusCode);
    Object.entries(result.headers).forEach(([k, v]) => res.setHeader(k, v));
    const disp = req.query.download === "1" ? "attachment" : "inline";
    res.setHeader(
      "Content-Disposition",
      `${disp}; filename="${encodeURIComponent(result.originalName)}"`
    );
    res.setHeader("Cache-Control", "private, no-store");
    result.stream.pipe(res);
  })
);

lmsRouter.get(
  "/lessons/:id/study-aids",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    if (!isAiFeaturesEnabled()) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const userId = req.user!.id;
    const userRoles = [
      req.user?.role,
      ...(Array.isArray((req.user as any)?.roles) ? (req.user as any).roles : []),
      ...(Array.isArray((req.user as any)?.metadata?.roles) ? (req.user as any).metadata.roles : []),
    ]
      .filter(Boolean)
      .map((r) => String(r).toUpperCase());
    const isStaffOrMentor = userRoles.some((r) =>
      ["ADMIN", "SUPER_ADMIN", "MENTOR", "MEMBER", "COURSE_MANAGER", "PROGRAM_MANAGER"].includes(r)
    );
    await lmsService.getLessonContent(userId, req.params.id, isStaffOrMentor);

    const studyAids = await aiGenerationService.getPublishedStudentStudyAids(req.params.id);
    res.setHeader("Cache-Control", "private, max-age=60");
    res.json(studyAids);
  })
);

lmsRouter.get(
  "/lessons/:id/ask-ai/status",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    if (!isAiFeaturesEnabled()) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const userId = req.user!.id;
    const userRoles = extractUserRoles(req.user);
    const isStaffOrMentor = userRoles.some((r) =>
      ["ADMIN", "SUPER_ADMIN", "MENTOR", "MEMBER", "COURSE_MANAGER", "PROGRAM_MANAGER"].includes(r)
    );
    await lmsService.getLessonContent(userId, req.params.id, isStaffOrMentor);

    const status = await lessonRagService.getLessonAskStatus(req.params.id);
    res.setHeader("Cache-Control", "private, max-age=30");
    res.json(status);
  })
);

lmsRouter.post(
  "/lessons/:id/ask-ai",
  askAiLimiter,
  validateBody({ required: ["question"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    if (!isAiFeaturesEnabled()) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const userId = req.user!.id;
    const userRoles = extractUserRoles(req.user);
    const isStaffOrMentor = userRoles.some((r) =>
      ["ADMIN", "SUPER_ADMIN", "MENTOR", "MEMBER", "COURSE_MANAGER", "PROGRAM_MANAGER"].includes(r)
    );
    await lmsService.getLessonContent(userId, req.params.id, isStaffOrMentor);

    const rawHistory = Array.isArray(req.body.history) ? req.body.history : [];
    const history = rawHistory
      .filter(
        (h: any) =>
          h &&
          (h.role === "user" || h.role === "assistant") &&
          typeof h.content === "string" &&
          h.content.trim().length > 0
      )
      .slice(-6)
      .map((h: any) => ({ role: h.role, content: String(h.content) }));

    const result = await lessonRagService.askAboutLesson({
      lessonId: req.params.id,
      question: String(req.body.question || ""),
      history,
    });
    res.json(result);
  })
);

lmsRouter.get(
  "/smartboard/lectures",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    if (!isAiFeaturesEnabled()) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const userId = req.user!.id;
    const userRoles = [
      req.user?.role,
      ...(Array.isArray((req.user as any)?.roles) ? (req.user as any).roles : []),
      ...(Array.isArray((req.user as any)?.metadata?.roles) ? (req.user as any).metadata.roles : []),
    ]
      .filter(Boolean)
      .map((r) => String(r).toUpperCase());
    const isStaffOrMentor = userRoles.some((r) =>
      ["ADMIN", "SUPER_ADMIN", "MENTOR", "MEMBER", "COURSE_MANAGER", "PROGRAM_MANAGER"].includes(r)
    );
    const lectures = await aiGenerationService.listSmartBoardLecturesForStudent(userId, isStaffOrMentor);
    res.json({ lectures });
  })
);

lmsRouter.get(
  "/smartboard/lessons/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    if (!isAiFeaturesEnabled()) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const userId = req.user!.id;
    const userRoles = [
      req.user?.role,
      ...(Array.isArray((req.user as any)?.roles) ? (req.user as any).roles : []),
      ...(Array.isArray((req.user as any)?.metadata?.roles) ? (req.user as any).metadata.roles : []),
    ]
      .filter(Boolean)
      .map((r) => String(r).toUpperCase());
    const isStaffOrMentor = userRoles.some((r) =>
      ["ADMIN", "SUPER_ADMIN", "MENTOR", "MEMBER", "COURSE_MANAGER", "PROGRAM_MANAGER"].includes(r)
    );
    await lmsService.getLessonContent(userId, req.params.id, isStaffOrMentor);
    const rawLang = typeof req.query.language === "string" ? req.query.language.toLowerCase() : undefined;
    const lang = rawLang === "en" || rawLang === "hi" || rawLang === "hinglish" ? rawLang : undefined;
    const data = await aiGenerationService.getOrGenerateStudentStudyBoard(req.params.id, lang);
    res.setHeader("Cache-Control", "private, no-cache");
    res.json(data);
  })
);

lmsRouter.post(
  "/smartboard/plan",
  validateBody({ required: ["questionText"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const plan = await smartboardService.generatePlan({
      questionId: req.body.questionId,
      questionText: req.body.questionText,
      subject: req.body.subject,
      grade: req.body.grade,
    });
    res.json(plan);
  })
);

lmsRouter.get(
  "/smartboard/notes",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const notes = await smartboardService.listNotes(req.user!.id);
    res.json({ notes });
  })
);

lmsRouter.post(
  "/smartboard/notes",
  validateBody({ required: ["title"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const note = await smartboardService.saveNote(req.user!.id, req.body);
    res.status(201).json({ note });
  })
);

lmsRouter.delete(
  "/smartboard/notes/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const deleted = await smartboardService.deleteNote(req.user!.id, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: "Smartboard note not found" });
      return;
    }
    res.json({ deleted: true });
  })
);

// Progress & Submissions
lmsRouter.post("/progress", validateBody({ required: ["lessonId"] }), lmsController.markProgress);
lmsRouter.get("/progress", lmsController.getProgress);
lmsRouter.get("/progress/:pathwayId", lmsController.getProgress);
lmsRouter.get("/submissions/audit", canReviewSubmissions, lmsController.getSubmissionsAudit);
lmsRouter.post("/submissions", validateBody({ required: ["lessonId"] }), lmsController.submitAssignment);
lmsRouter.get("/submissions", lmsController.getSubmissions);
lmsRouter.get("/submissions/:pathwayId", lmsController.getSubmissions);
lmsRouter.get("/activities", lmsController.getActivities);

// Lecture Notes & Cohort Community
lmsRouter.post("/notes", validateBody({ required: ["lessonId", "content"] }), lmsController.saveNote);
lmsRouter.get("/notes", lmsController.getNotes);
lmsRouter.get("/notes/:pathwayId", lmsController.getNotes);
lmsRouter.get("/cohort", lmsController.getCohortData);
lmsRouter.get("/cohort/:pathwayId", lmsController.getCohortData);

// Mentorship System & Cockpit
lmsRouter.get("/mentors", mentorshipController.listMentors);
lmsRouter.get("/mentor/me", lmsController.getMyMentor);
lmsRouter.get("/mentor/cockpit", lmsController.getMentorCockpit);

// Course Assignments Studio (Practice vs Test)
lmsRouter.get("/assignments", lmsController.getAssignments);
// General Mentor Doubts (Student Ask Mentor -> Mentor /admin/doubts inbox)
lmsRouter.get(
  "/doubts",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const doubts = await assignmentDoubtsService.listAllMyDoubts(req.user!.id);
    res.json({ doubts });
  })
);
lmsRouter.post(
  "/doubts",
  validateBody({ required: ["doubtText"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const doubt = await assignmentDoubtsService.createGeneralDoubt(req.user!.id, req.body);
    res.status(201).json({ doubt });
  })
);

lmsRouter.get(
  "/assignments/doubts/admin",
  canReviewSubmissions,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : undefined;
    const doubts = await assignmentDoubtsService.listAllDoubts(status);
    res.json({ doubts });
  })
);
lmsRouter.get(
  "/assignments/:lessonId/doubts",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const doubts = await assignmentDoubtsService.listMyDoubts(req.user!.id, req.params.lessonId);
    res.json({ doubts });
  })
);
lmsRouter.post(
  "/assignments/:lessonId/doubts",
  validateBody({ required: ["questionNumbers", "doubtText"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const doubt = await assignmentDoubtsService.createDoubt(
      req.user!.id,
      req.params.lessonId,
      req.body
    );
    res.status(201).json({ doubt });
  })
);
lmsRouter.get(
  "/assignments/:lessonId/doubts/all",
  canReviewSubmissions,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const doubts = await assignmentDoubtsService.listLessonDoubts(req.params.lessonId);
    res.json({ doubts });
  })
);
lmsRouter.patch(
  "/assignments/doubts/:doubtId",
  canReviewSubmissions,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const doubt = await assignmentDoubtsService.resolveDoubt(req.params.doubtId, req.body);
    if (!doubt) {
      res.status(404).json({ error: "Doubt not found" });
      return;
    }
    res.json({ doubt });
  })
);
lmsRouter.post("/assignments", validateBody({ required: ["title", "category", "type"] }), lmsController.createAssignment);
lmsRouter.post("/assignments/submit", validateBody({ required: ["assignmentId"] }), lmsController.submitAssessmentTask);
lmsRouter.get(
  "/assignments/:assignmentId/submission",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const submission = await assignmentSubmissionsService.getMySubmission(
      req.user!.id,
      req.params.assignmentId
    );
    res.json({ submission });
  })
);
lmsRouter.post(
  "/assignments/:assignmentId/submission",
  submissionUploadLimiter,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const parsed = await parseMultipartToTempFiles(req, {
      maxFiles: MAX_SUBMISSION_FILES,
      maxTotalBytes: MAX_SUBMISSION_TOTAL_BYTES,
      validateFile: validateSubmissionFile,
    });
    try {
      const submission = await assignmentSubmissionsService.submit(
        {
          id: req.user!.id,
          phone: req.user!.phone,
          name: req.user!.name,
        },
        req.params.assignmentId,
        parsed.fields.text || "",
        parsed.files,
        parsed.fields.links
      );
      res.status(201).json({ submission });
    } finally {
      cleanupTempFiles(parsed.files);
    }
  })
);
lmsRouter.get(
  "/assignment-submissions/:submissionId/files/:fileIndex",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const userRoles = extractUserRoles(req.user);
    const result = await assignmentSubmissionsService.streamFile(
      req.params.submissionId,
      Number(req.params.fileIndex),
      req.user!.id,
      userRoles,
      req.headers.range
    );
    res.status(result.statusCode);
    Object.entries(result.headers).forEach(([k, v]) => res.setHeader(k, v));
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${encodeURIComponent(result.originalName)}"`
    );
    res.setHeader("Cache-Control", "private, no-store");
    result.stream.pipe(res);
  })
);
lmsRouter.post("/submissions/:id/grade", canReviewSubmissions, validateBody({ required: ["score"] }), lmsController.gradeSubmission);

// Enrollments
lmsRouter.get("/enrollments", enrollmentsController.list);

// Deadline Reminder Notifications
lmsRouter.get(
  "/notifications",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const limit = Number(req.query.limit) || 50;
    const data = await notificationsService.getUserNotifications(req.user!.id, limit);
    res.json(data);
  })
);

lmsRouter.patch(
  "/notifications/:id/read",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const updated = await notificationsService.markAsRead(req.user!.id, req.params.id);
    if (!updated) {
      res.status(404).json({ error: "Notification not found" });
      return;
    }
    res.json(updated);
  })
);

lmsRouter.post(
  "/notifications/read-all",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await notificationsService.markAllAsRead(req.user!.id);
    res.json(result);
  })
);

// Notices addressed to the logged-in learner/user role(s)
lmsRouter.get(
  "/notices",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    const limit = Number(req.query.limit) || 50;
    const data = await noticesService.getInbox(req.user!.id, roles, limit);
    res.json(data);
  })
);

lmsRouter.patch(
  "/notices/:id/read",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    const updated = await noticesService.markRead(req.user!.id, roles, req.params.id);
    if (!updated) {
      res.status(404).json({ error: "Notice not found" });
      return;
    }
    res.json(updated);
  })
);

lmsRouter.post(
  "/notices/read-all",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    const result = await noticesService.markAllRead(req.user!.id, roles);
    res.json(result);
  })
);

// Live Class Attendance
lmsRouter.get(
  "/attendance",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const pathway = typeof req.query.pathway === "string" ? req.query.pathway : undefined;
    const data = await attendanceService.getStudentAttendance(req.user!.id, pathway);
    res.json(data);
  })
);

// NEP Digital Logbook (120 Hours)
lmsRouter.get(
  "/logbook",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const pathwayId = typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined;
    const data = await logbookService.listStudentEntries(req.user!.id, pathwayId);
    res.json(data);
  })
);

lmsRouter.get(
  "/logbook/checklist",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const pathwayId = typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined;
    const data = await logbookExportService.getStudentChecklist(req.user!.id, pathwayId);
    res.json(data);
  })
);

lmsRouter.get(
  "/logbook/export-pdf",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const pathwayId = typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined;
    const requestedUserId = typeof req.query.userId === "string" ? req.query.userId : undefined;
    const roles = extractUserRoles(req.user);
    const isStaff = roles.some((r) =>
      ["SUPER_ADMIN", "ADMIN", "MENTOR", "PROGRAM_MANAGER", "COURSE_MANAGER"].includes(r)
    );
    const targetUserId = isStaff && requestedUserId ? requestedUserId : req.user!.id;
    if (isMentorOnlyUser(req.user) && targetUserId !== req.user!.id) {
      await logbookService.assertMentorOwnsStudent(req.user!.id, targetUserId);
    }
    const inline = req.query.inline === "1";

    const { buffer, filename } = await logbookExportService.generateLogbookPdf({
      studentUserId: targetUserId,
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

lmsRouter.get(
  "/logbook/export-batch-xlsx",
  canReviewSubmissions,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batchId = typeof req.query.batchId === "string" ? req.query.batchId : undefined;
    if (isMentorOnlyUser(req.user)) {
      if (!batchId) {
        res.status(403).json({ error: "Mentors must specify one of their assigned batches." });
        return;
      }
      const batch = await batchesService.getBatchById(batchId);
      if (batch.mentorId !== req.user!.id) {
        res.status(403).json({ error: "Forbidden: You can only export your own assigned batches." });
        return;
      }
    }
    const { buffer, filename } = await logbookExportService.generateBatchExcelById(batchId);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  })
);

lmsRouter.get(
  "/logbook/review",
  canReviewSubmissions,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await logbookService.listReviewEntries({
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      pathwayId: typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined,
      batchId: typeof req.query.batchId === "string" ? req.query.batchId : undefined,
      userId: typeof req.query.userId === "string" ? req.query.userId : undefined,
      mentorUserId: isMentorOnlyUser(req.user) ? req.user!.id : undefined,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
    });
    res.json(data);
  })
);

lmsRouter.post(
  "/logbook",
  validateBody({ required: ["pathwayId", "weekNumber", "entryDate", "hoursCompleted", "summary"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertInternshipEligible(req.user!.id, String(req.body.pathwayId || ""));
    const data = await logbookService.createEntry(req.user!.id, req.body);
    res.status(201).json(data);
  })
);

lmsRouter.patch(
  "/logbook/:id/verify",
  canReviewSubmissions,
  validateBody({ required: ["status"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    if (isMentorOnlyUser(req.user)) {
      await logbookService.assertMentorOwnsEntry(req.user!.id, req.params.id);
    }
    const data = await logbookService.verifyEntry(req.user!.id, req.params.id, req.body);
    res.json(data);
  })
);

lmsRouter.patch(
  "/logbook/:id/admin",
  canReviewSubmissions,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    if (isMentorOnlyUser(req.user)) {
      await logbookService.assertMentorOwnsEntry(req.user!.id, req.params.id);
    }
    const data = await logbookService.adminUpdateEntry(req.user!.id, req.params.id, req.body);
    res.json(data);
  })
);

lmsRouter.patch(
  "/logbook/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertInternshipEligible(
      req.user!.id,
      typeof req.body?.pathwayId === "string" ? req.body.pathwayId : undefined
    );
    const data = await logbookService.updateEntry(req.user!.id, req.params.id, req.body);
    res.json(data);
  })
);

lmsRouter.delete(
  "/logbook/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertInternshipEligible(req.user!.id);
    const data = await logbookService.deleteEntry(req.user!.id, req.params.id);
    res.json(data);
  })
);

// Internship Batches & Roster (40–50 students / batch)
lmsRouter.get(
  "/batches/my-batch",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await batchesService.listMyBatches(req.user!.id);
    res.json(data);
  })
);

lmsRouter.get(
  "/batches/unassigned-students",
  canWriteBatches,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await batchesService.listUnassignedStudents({
      batchId: typeof req.query.batchId === "string" ? req.query.batchId : undefined,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      pathwayId: typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined,
      college: typeof req.query.college === "string" ? req.query.college : undefined,
      program: typeof req.query.program === "string" ? req.query.program : undefined,
      includeUnpaid: req.query.includeUnpaid === "true" || req.query.includeUnpaid === "1",
      limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
    });
    res.json(data);
  })
);

lmsRouter.get(
  "/batches",
  canManageBatches,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const mentorOnly = isMentorOnlyUser(req.user);
    const data = await batchesService.listBatches({
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      pathwayId: typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined,
      collegeId: typeof req.query.collegeId === "string" ? req.query.collegeId : undefined,
      mentorId: mentorOnly
        ? req.user!.id
        : typeof req.query.mentorId === "string"
        ? req.query.mentorId
        : undefined,
    });
    res.json(data);
  })
);

lmsRouter.post(
  "/batches",
  canWriteBatches,
  validateBody({ required: ["name"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await batchesService.createBatch(req.body);
    res.status(201).json(data);
  })
);

lmsRouter.patch(
  "/batches/:id",
  canWriteBatches,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await batchesService.updateBatch(req.params.id, req.body);
    res.json(data);
  })
);

lmsRouter.delete(
  "/batches/:id",
  canWriteBatches,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await batchesService.deleteBatch(req.params.id);
    res.json(data);
  })
);

lmsRouter.get(
  "/batches/:id/roster",
  canManageBatches,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    if (isMentorOnlyUser(req.user)) {
      const batch = await batchesService.getBatchById(req.params.id);
      if (batch.mentorId !== req.user!.id) {
        res.status(403).json({ error: "Forbidden: You can only view students in your own batches." });
        return;
      }
    }
    const data = await batchesService.getRoster(req.params.id);
    res.json(data);
  })
);

lmsRouter.post(
  "/batches/:id/roster",
  canWriteBatches,
  validateBody({ required: ["userIds"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await batchesService.assignStudents(req.params.id, req.user!.id, req.body.userIds);
    res.json(data);
  })
);

lmsRouter.delete(
  "/batches/:id/roster/:userId",
  canWriteBatches,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await batchesService.removeStudent(req.params.id, req.params.userId);
    res.json(data);
  })
);

// HPU NEP 2025 Internship Reports & Marks (50 Report + 50 Viva)
lmsRouter.get(
  "/reports/template",
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    res.json(reportsService.getTemplate());
  })
);

lmsRouter.get(
  "/reports/me",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const pathwayId = typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined;
    const data = await reportsService.listStudentReports(req.user!.id, pathwayId);
    res.json(data);
  })
);

lmsRouter.put(
  "/reports/me",
  validateBody({ required: ["pathwayId"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertInternshipEligible(req.user!.id, String(req.body.pathwayId || ""));
    const data = await reportsService.upsertStudentReport(req.user!.id, req.body);
    res.json(data);
  })
);

lmsRouter.get(
  "/reports/review",
  canReviewSubmissions,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await reportsService.listReviewReports({
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      pathwayId: typeof req.query.pathwayId === "string" ? req.query.pathwayId : undefined,
      batchId: typeof req.query.batchId === "string" ? req.query.batchId : undefined,
      userId: typeof req.query.userId === "string" ? req.query.userId : undefined,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
    });
    res.json(data);
  })
);

lmsRouter.patch(
  "/reports/:id/evaluate",
  canReviewSubmissions,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await reportsService.evaluateReport(req.user!.id, req.params.id, req.body);
    res.json(data);
  })
);

// NEP Internship Eligibility (₹988 paid `internship-*` pathways only)
lmsRouter.get(
  "/internship-eligibility",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await getInternshipEligibility(req.user!.id);
    res.json(data);
  })
);

// Calendar & Scheduling
lmsRouter.get("/calendar/events", lmsController.getCalendarEvents);
lmsRouter.post("/calendar/events", canManageCalendar, validateBody({ required: ["title", "startTime", "endTime"] }), lmsController.createCalendarEvent);
lmsRouter.put("/calendar/events/:id", canManageCalendar, lmsController.updateCalendarEvent);
lmsRouter.delete("/calendar/events/:id", canManageCalendar, lmsController.deleteCalendarEvent);

// Payments
lmsRouter.post(
  "/payments/create-order",
  validateBody({ required: ["pathwayId"] }),
  paymentsController.createOrder
);
lmsRouter.post(
  "/payments/verify",
  validateBody({ required: ["providerOrderId", "providerPaymentId", "providerSignature"] }),
  paymentsController.verifyPayment
);
