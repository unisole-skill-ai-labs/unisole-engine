import { Router, Request, Response, NextFunction } from "express";
import { collegePricingService } from "../../services/college-pricing.service";
import { internshipService } from "../../services/internship.service";

export const adminCollegePricingRouter: Router = Router();

adminCollegePricingRouter.get("/", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const items = await collegePricingService.adminList();
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

adminCollegePricingRouter.post("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const created = await collegePricingService.adminCreate(req.body || {});
    internshipService.invalidateOptionsCache();
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

adminCollegePricingRouter.put("/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updated = await collegePricingService.adminUpdate(req.params.id, req.body || {});
    internshipService.invalidateOptionsCache();
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

adminCollegePricingRouter.delete("/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    await collegePricingService.adminDelete(req.params.id);
    internshipService.invalidateOptionsCache();
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});
