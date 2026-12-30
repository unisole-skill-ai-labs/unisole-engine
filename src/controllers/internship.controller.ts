import crypto from "crypto";
import { Request, Response } from "express";
import type { CustomRequest } from "../middleware/auth";
import { internshipService, ValidationError } from "../services/internship.service";

export const internshipController = {
  async getOptions(_req: Request, res: Response): Promise<void> {
    try {
      const data = await internshipService.getOptions();
      res.set("Cache-Control", "public, max-age=300");
      res.status(200).json(data);
    } catch (err) {
      console.error("Failed to fetch internship options:", err);
      res.status(500).json({ error: "Failed to load internship options" });
    }
  },

  async getMyRegistration(req: CustomRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      const data = await internshipService.getMyRegistration(userId);
      res.status(200).json(data);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error("Failed to fetch internship registration:", err);
      res.status(500).json({ error: "Failed to load registration" });
    }
  },

  async register(req: CustomRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const body = req.body || {};
      const result = await internshipService.register(userId, {
        studentName: typeof body.studentName === "string" ? body.studentName : undefined,
        collegeId: typeof body.collegeId === "string" ? body.collegeId : null,
        collegeName: typeof body.collegeName === "string" ? body.collegeName : null,
        programId: typeof body.programId === "string" ? body.programId : null,
        programName: typeof body.programName === "string" ? body.programName : null,
        streamId: typeof body.streamId === "string" ? body.streamId : null,
        streamName: typeof body.streamName === "string" ? body.streamName : null,
        yearOfStudy: body.yearOfStudy,
        universityRollNumber: typeof body.universityRollNumber === "string" ? body.universityRollNumber : null,
        selectedPathwayId: typeof body.selectedPathwayId === "string" ? body.selectedPathwayId : null,
        customProjectTitle: typeof body.customProjectTitle === "string" ? body.customProjectTitle : null,
        collegeAccessCode: typeof body.collegeAccessCode === "string" ? body.collegeAccessCode : null,
      });

      res.status(200).json(result);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error("Failed to save internship registration:", err);
      res.status(500).json({ error: "Failed to save internship registration" });
    }
  },

  async getAllRegistrations(req: CustomRequest, res: Response): Promise<void> {
    try {
      const limit = Number(req.query.limit) || 50;
      const offset = Number(req.query.offset) || 0;
      const data = await internshipService.getAllRegistrations(limit, offset);
      res.status(200).json(data);
    } catch (err) {
      console.error("Failed to fetch all internship registrations:", err);
      res.status(500).json({ error: "Failed to fetch internship registrations" });
    }
  },

  async listAdminCourses(_req: CustomRequest, res: Response): Promise<void> {
    try {
      const data = await internshipService.listAdminCourses();
      res.status(200).json(data);
    } catch (err) {
      console.error("Failed to list admin internship courses:", err);
      res.status(500).json({ error: "Failed to list internship courses" });
    }
  },

  async createAdminCourse(req: CustomRequest, res: Response): Promise<void> {
    try {
      const data = await internshipService.createAdminCourse(req.body || {});
      res.status(201).json(data);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error("Failed to create internship course:", err);
      res.status(500).json({ error: "Failed to create internship course" });
    }
  },

  async updateAdminCourse(req: CustomRequest, res: Response): Promise<void> {
    try {
      const data = await internshipService.updateAdminCourse(req.params.pathwayId, req.body || {});
      res.status(200).json(data);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error("Failed to update internship course:", err);
      res.status(500).json({ error: "Failed to update internship course" });
    }
  },

  async sheetSync(req: Request, res: Response): Promise<void> {
    try {
      const expectedSecret = (process.env.GOOGLE_SHEET_WEBHOOK_SECRET || "").trim();
      if (!expectedSecret) {
        res.status(503).json({ error: "Google Sheet webhook secret is not configured" });
        return;
      }

      const providedHeader = req.headers["x-webhook-secret"];
      const providedSecret = Array.isArray(providedHeader) ? providedHeader[0] : providedHeader || "";
      const expectedBuf = Buffer.from(expectedSecret, "utf8");
      const providedBuf = Buffer.from(providedSecret, "utf8");

      if (
        providedBuf.length !== expectedBuf.length ||
        !crypto.timingSafeEqual(providedBuf, expectedBuf)
      ) {
        res.status(401).json({ error: "Unauthorized webhook request" });
        return;
      }

      const body = req.body || {};
      const result = await internshipService.syncFromGoogleSheet({
        fullName: typeof body.fullName === "string" ? body.fullName : undefined,
        name: typeof body.name === "string" ? body.name : undefined,
        collegeName: typeof body.collegeName === "string" ? body.collegeName : undefined,
        college: typeof body.college === "string" ? body.college : undefined,
        yearOfStudy: body.yearOfStudy ?? body.currentYearOfStudy,
        academicBranch: typeof body.academicBranch === "string" ? body.academicBranch : undefined,
        branch: typeof body.branch === "string" ? body.branch : undefined,
        whatsappNumber: typeof body.whatsappNumber === "string" ? body.whatsappNumber : undefined,
        phone: typeof body.phone === "string" ? body.phone : undefined,
        email: typeof body.email === "string" ? body.email : undefined,
        emailAddress: typeof body.emailAddress === "string" ? body.emailAddress : undefined,
        subject: typeof body.subject === "string" ? body.subject : undefined,
        preferredProject: typeof body.preferredProject === "string" ? body.preferredProject : undefined,
        universityRollNumber:
          typeof body.universityRollNumber === "string" ? body.universityRollNumber : undefined,
      });

      res.status(200).json(result);
    } catch (err) {
      console.error("Failed to sync Google Sheet internship row:", err);
      res.status(500).json({ error: "Failed to sync Google Sheet row" });
    }
  },
};
