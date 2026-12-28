import { Router } from "express";
import { authMiddleware, requireRole } from "../../middleware/auth";
import { adminStudentsRouter } from "./students";
import { adminCollegesRouter } from "./colleges";
import { adminBranchesRouter } from "./branches";
import { adminCategoriesRouter } from "./categories";
import { adminPathwaysRouter } from "./pathways";
import { adminCoursesRouter } from "./courses";
import { adminModulesRouter } from "./modules";
import { adminLessonsRouter } from "./lessons";
import { adminEnrollmentsRouter } from "./enrollments";
import { adminPaymentsRouter } from "./payments";
import { adminPresentationsRouter } from "./presentations";
import { adminLeadsRouter } from "./leads";
import { adminTasksRouter } from "./tasks";
import { adminProjectsRouter, adminSubProjectsRouter } from "./projects";
import { adminHierarchyRouter } from "./hierarchy";
import { adminTeamRouter } from "./team";
import { adminTemplatesRouter } from "./templates";
import { adminDailyLogsRouter } from "./daily-logs";
import { adminMyWorkRouter } from "./my-work";
import { adminOrdersRouter } from "./orders";
import { adminPricingRouter } from "./pricing";
import { adminCollegePricingRouter } from "./college-pricing";
import { adminCouponsRouter } from "./coupons";
import { adminFormsRouter } from "./forms";
import { adminDashboardRouter } from "./dashboard";
import { adminMentorshipRouter } from "./mentorship";
import { adminSubmissionsRouter } from "./submissions";
import { adminAiStatusRouter } from "./ai-content";
import { adminAttendanceRouter } from "./attendance";
import { adminCertificatesRouter } from "./certificates";
import { adminInternshipCoursesRouter } from "./internship-courses";
import { adminNoticesRouter } from "./notices";

export const adminRouter: Router = Router();

// Protect all admin routes with authentication and role check (SUPER_ADMIN, ADMIN, MEMBER, SALES, MENTOR, COURSE_MANAGER, PROGRAM_MANAGER)
adminRouter.use(authMiddleware, requireRole(["SUPER_ADMIN", "ADMIN", "MEMBER", "SALES", "MENTOR", "COURSE_MANAGER", "PROGRAM_MANAGER"]));

// Dashboard Stats & Academic Metrics
adminRouter.use("/dashboard", adminDashboardRouter);

// My Work - Centralized Staff Task & Lead Workspace
adminRouter.use("/my-work", adminMyWorkRouter);

// Lead Management CRM
adminRouter.use("/leads", adminLeadsRouter);

// WorkSole Projects & Hierarchy Management
adminRouter.use("/projects", adminProjectsRouter);
adminRouter.use("/sub-projects", adminSubProjectsRouter);
adminRouter.use("/hierarchy", adminHierarchyRouter);

// Team & Task Management
adminRouter.use("/tasks", adminTasksRouter);
adminRouter.use("/team", adminTeamRouter);
adminRouter.use("/templates", adminTemplatesRouter);
adminRouter.use("/daily-logs", adminDailyLogsRouter);

// Platform entities & content
adminRouter.use("/students", adminStudentsRouter);
adminRouter.use("/colleges", adminCollegesRouter);
adminRouter.use("/branches", adminBranchesRouter);
adminRouter.use("/categories", adminCategoriesRouter);
adminRouter.use("/pathways", adminPathwaysRouter);
adminRouter.use("/internship-courses", adminInternshipCoursesRouter);
adminRouter.use("/courses", adminCoursesRouter);
adminRouter.use("/modules", adminModulesRouter);
adminRouter.use("/lessons", adminLessonsRouter);
adminRouter.use("/ai", adminAiStatusRouter);
adminRouter.use("/enrollments", adminEnrollmentsRouter);
adminRouter.use("/attendance", adminAttendanceRouter);
adminRouter.use("/certificates", adminCertificatesRouter);
adminRouter.use("/submissions", adminSubmissionsRouter);
adminRouter.use("/presentations", adminPresentationsRouter);
adminRouter.use("/forms", adminFormsRouter);
adminRouter.use("/surveys", adminFormsRouter);
adminRouter.use("/mentorship", adminMentorshipRouter);
adminRouter.use("/notices", adminNoticesRouter);

// Financial Management & Pricing Suite (Super Admin & Admin)
adminRouter.use("/orders", requireRole(["SUPER_ADMIN", "ADMIN"]), adminOrdersRouter);
adminRouter.use("/pricing", requireRole(["SUPER_ADMIN", "ADMIN"]), adminPricingRouter);
adminRouter.use("/college-pricing", requireRole(["SUPER_ADMIN", "ADMIN"]), adminCollegePricingRouter);
adminRouter.use("/coupons", requireRole(["SUPER_ADMIN", "ADMIN"]), adminCouponsRouter);
adminRouter.use("/payments", requireRole(["SUPER_ADMIN", "ADMIN"]), adminPaymentsRouter);


