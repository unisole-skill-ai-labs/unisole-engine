import { Router } from "express";
import { formsController } from "../controllers/forms.controller";
import { validateBody } from "../middleware/validate";

export const formsPublicRouter: Router = Router();

// Get public form definition by slug
formsPublicRouter.get("/:slug", formsController.getPublicForm);

// Submit form response
formsPublicRouter.post(
  "/:slug/responses",
  validateBody({ required: ["answers"] }),
  formsController.submitForm
);
