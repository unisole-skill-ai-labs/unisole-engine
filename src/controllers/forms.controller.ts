import { Request, Response } from "express";
import { asyncHandler } from "../middleware/async-handler";
import { formsService } from "../services/forms.service";
import { CustomRequest } from "../middleware/auth";

export const formsController = {
  // Public
  getPublicForm: asyncHandler(async (req: Request, res: Response) => {
    const slug = req.params.slug;
    const result = await formsService.getPublicForm(slug);
    res.status(200).json(result);
  }),

  submitForm: asyncHandler(async (req: Request, res: Response) => {
    const slug = req.params.slug;
    const metadata = {
      ip: req.ip || req.headers["x-forwarded-for"] || "",
      userAgent: req.headers["user-agent"] || "",
      referrer: req.headers["referer"] || "",
    };

    const result = await formsService.submitForm(slug, {
      ...req.body,
      metadata: {
        ...metadata,
        ...(req.body.metadata || {}),
      },
    });
    res.status(201).json(result);
  }),

  // Admin
  listForms: asyncHandler(async (_req: CustomRequest, res: Response) => {
    const result = await formsService.listForms();
    res.status(200).json(result);
  }),

  createForm: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await formsService.createForm(req.body);
    res.status(201).json(result);
  }),

  getFormDetail: asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = req.params.slug;
    const result = await formsService.getFormDetail(slug);
    res.status(200).json(result);
  }),

  updateForm: asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = req.params.slug;
    const result = await formsService.updateForm(slug, req.body);
    res.status(200).json(result);
  }),

  deleteForm: asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = req.params.slug;
    const result = await formsService.deleteForm(slug);
    res.status(200).json(result);
  }),

  listResponses: asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = req.params.slug;
    const { collegeName, stream, yearOfStudy, search, limit, offset } = req.query;

    const result = await formsService.listResponses(slug, {
      collegeName: collegeName as string | undefined,
      stream: stream as string | undefined,
      yearOfStudy: yearOfStudy as string | undefined,
      search: search as string | undefined,
      limit: limit ? parseInt(limit as string, 10) : undefined,
      offset: offset ? parseInt(offset as string, 10) : undefined,
    });
    res.status(200).json(result);
  }),

  getStats: asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = req.params.slug;
    const result = await formsService.getStats(slug);
    res.status(200).json(result);
  }),

  exportCsv: asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = req.params.slug;
    const csvContent = await formsService.exportCsv(slug);
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="${slug}-responses.csv"`);
    res.status(200).send(csvContent);
  }),
};
