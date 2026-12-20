import { Router } from "express";
import { ordersController } from "../controllers/orders.controller";
import { authMiddleware, blockDuringImpersonation, optionalAuthMiddleware } from "../middleware/auth";
import { validateBody } from "../middleware/validate";

export const ordersRouter: Router = Router();

// Create checkout order (can be authenticated user or guest registration)
ordersRouter.post("/checkout", optionalAuthMiddleware, blockDuringImpersonation("Checkout"), ordersController.createCheckout);

// Authenticated user order queries
ordersRouter.get("/", authMiddleware, ordersController.listMyOrders);
ordersRouter.get("/my-orders", authMiddleware, ordersController.listMyOrders);
ordersRouter.get("/dues", authMiddleware, ordersController.listMyDues);
ordersRouter.post("/:id/pay-due", authMiddleware, blockDuringImpersonation("Payment"), ordersController.payDueOrder);
ordersRouter.post("/:id/reconcile", authMiddleware, ordersController.reconcileMyOrder);
ordersRouter.get("/:id", authMiddleware, ordersController.getById);
