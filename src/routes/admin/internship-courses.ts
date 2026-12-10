import { Router } from "express";
import { internshipController } from "../../controllers/internship.controller";
import { requireRole } from "../../middleware/auth";

export const adminInternshipCoursesRouter: Router = Router();

const canManageInternshipCourses = requireRole([
  "SUPER_ADMIN",
  "ADMIN",
  "COURSE_MANAGER",
  "PROGRAM_MANAGER",
]);

adminInternshipCoursesRouter.use(canManageInternshipCourses);

adminInternshipCoursesRouter.get("/", internshipController.listAdminCourses);
adminInternshipCoursesRouter.post("/", internshipController.createAdminCourse);
adminInternshipCoursesRouter.put("/:pathwayId", internshipController.updateAdminCourse);
adminInternshipCoursesRouter.patch("/:pathwayId", internshipController.updateAdminCourse);
