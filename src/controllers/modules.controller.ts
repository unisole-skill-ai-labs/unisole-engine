import { Request, Response } from "express";
import { modulesService } from "../services/modules.service";
import { asyncHandler } from "../middleware/async-handler";

export const modulesController = {
  list: asyncHandler(async (_req: Request, res: Response) => {
    res.json(await modulesService.list());
  }),
  getById: asyncHandler(async (req: Request, res: Response) => {
    res.json(await modulesService.getById(req.params.id));
  }),
  create: asyncHandler(async (req: Request, res: Response) => {
    const created = await modulesService.create(req.body);
    res.status(201).json(created);
  }),
  update: asyncHandler(async (req: Request, res: Response) => {
    res.json(await modulesService.update(req.params.id, req.body));
  }),
  createAndAttachLesson: asyncHandler(async (req: Request, res: Response) => {
    const created = await modulesService.createAndAttachLesson(req.params.id, req.body);
    res.status(201).json(created);
  }),
  attachLesson: asyncHandler(async (req: Request, res: Response) => {
    const link = await modulesService.attachLesson(req.params.id, req.body.lessonId, req.body.position);
    res.json({ ok: true, ...link });
  }),
  detachLesson: asyncHandler(async (req: Request, res: Response) => {
    const force = req.query.force === "true" || req.query.force === "1";
    await modulesService.detachLesson(req.params.id, req.params.lessonId, force);
    res.json({ ok: true });
  }),
  reorderLessons: asyncHandler(async (req: Request, res: Response) => {
    await modulesService.reorderLessons(req.params.id, req.body.lessonIds || []);
    res.json({ ok: true, message: "Lessons reordered successfully" });
  }),
  moveLesson: asyncHandler(async (req: Request, res: Response) => {
    await modulesService.moveLesson(
      req.params.id,
      req.body.targetModuleId,
      req.body.lessonId,
      req.body.targetPosition
    );
    res.json({ ok: true, message: "Lesson moved successfully" });
  }),
  getLessons: asyncHandler(async (req: Request, res: Response) => {
    res.json(await modulesService.getLessons(req.params.id));
  }),
};
