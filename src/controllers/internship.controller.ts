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
        selectedPathwayId: typeof body.selectedPathwayId === "string" ? body.selectedPathwayId : null,
        customProjectTitle: typeof body.customProjectTitle === "string" ? body.customProjectTitle : null,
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
};
