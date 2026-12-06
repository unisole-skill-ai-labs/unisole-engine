import { Router } from "express";
import rateLimit from "express-rate-limit";
import { internshipController } from "../controllers/internship.controller";
import { authMiddleware, requireRole, type CustomRequest } from "../middleware/auth";

export const internshipRouter: Router = Router();

const optionsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests, please try again in a minute." },
});

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: CustomRequest) => req.user?.id || "anon",
  message: { error: "Too many registration updates, please wait a few minutes." },
});

internshipRouter.get("/options", optionsLimiter, internshipController.getOptions);
internshipRouter.get("/my-registration", authMiddleware, internshipController.getMyRegistration);
internshipRouter.post("/register", authMiddleware, registerLimiter, internshipController.register);
internshipRouter.get(
  "/registrations",
  authMiddleware,
  requireRole(["ADMIN", "SUPER_ADMIN"]),
  internshipController.getAllRegistrations
);
