import { Router, Response } from "express";
import { authMiddleware, CustomRequest } from "../middleware/auth";
import { asyncHandler } from "../middleware/async-handler";
import { validateBody } from "../middleware/validate";
import { smartboardService } from "../services/smartboard.service";

export const smartboardRouter: Router = Router();

smartboardRouter.use(authMiddleware);

smartboardRouter.post(
  "/plan",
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

smartboardRouter.get(
  "/notes",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const notes = await smartboardService.listNotes(req.user!.id);
    res.json({ notes });
  })
);

smartboardRouter.post(
  "/notes",
  validateBody({ required: ["title"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const note = await smartboardService.saveNote(req.user!.id, req.body);
    res.status(201).json({ note });
  })
);

smartboardRouter.delete(
  "/notes/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const deleted = await smartboardService.deleteNote(req.user!.id, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: "Smartboard note not found" });
      return;
    }
    res.json({ deleted: true });
  })
);
