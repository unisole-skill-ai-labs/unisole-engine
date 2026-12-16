import { Router } from "express";
import { usersController } from "../../controllers/users.controller";
import { adminStudentPasswordController } from "../../controllers/admin-student-password.controller";
import { requireRole } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";

export const adminStudentsRouter: Router = Router();

const passwordAdminGuard = requireRole(["SUPER_ADMIN", "ADMIN"]);

adminStudentsRouter.get("/", usersController.list);
adminStudentsRouter.post("/", validateBody({ required: ["phone"] }), usersController.create);
adminStudentsRouter.post("/bulk-password", passwordAdminGuard, adminStudentPasswordController.bulkSetTempPasswords);
adminStudentsRouter.get("/:id/details", usersController.getDetailsById);
adminStudentsRouter.get("/:id", usersController.getById);
adminStudentsRouter.put("/:id", usersController.update);
adminStudentsRouter.delete("/:id", usersController.delete);
adminStudentsRouter.post("/:id/deactivate", usersController.deactivate);
adminStudentsRouter.post("/:id/unenroll", usersController.unenroll);
adminStudentsRouter.post("/:id/password", passwordAdminGuard, adminStudentPasswordController.setTempPassword);
adminStudentsRouter.delete("/:id/password", passwordAdminGuard, adminStudentPasswordController.clearPassword);
adminStudentsRouter.post("/:id/unlock", passwordAdminGuard, adminStudentPasswordController.unlockAccount);
adminStudentsRouter.get("/:id/password-status", passwordAdminGuard, adminStudentPasswordController.getPasswordStatus);
