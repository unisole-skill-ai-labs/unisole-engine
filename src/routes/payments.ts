import { Router } from "express";
import { ordersController } from "../controllers/orders.controller";
import { paymentsController } from "../controllers/payments.controller";
import { blockDuringImpersonation, optionalAuthMiddleware } from "../middleware/auth";

export const paymentsRouter: Router = Router();

// Universal order checkout (compatible with both legacy and new multi-item formats)
paymentsRouter.post("/create-order", optionalAuthMiddleware, blockDuringImpersonation("Payment"), ordersController.createCheckout);

// Razorpay payment verification and auto-enrollment fulfillment
paymentsRouter.post(
  "/verify",
  paymentsController.verifyPayment
);

// Razorpay Webhook
paymentsRouter.post("/webhook", paymentsController.webhook);
