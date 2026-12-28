import { Router, Request, Response, NextFunction } from "express";
import { paymentsController } from "../../controllers/payments.controller";
import { adminPaymentsAnalyticsService } from "../../services/admin-payments-analytics.service";

export const adminPaymentsRouter: Router = Router();

adminPaymentsRouter.get("/analytics", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await adminPaymentsAnalyticsService.getAnalytics();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});
adminPaymentsRouter.get("/", paymentsController.list);
adminPaymentsRouter.get("/:id", paymentsController.getById);
