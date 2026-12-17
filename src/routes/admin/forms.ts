import { Router } from "express";
import { formsController } from "../../controllers/forms.controller";
import { validateBody } from "../../middleware/validate";

export const adminFormsRouter: Router = Router();

// List all forms
adminFormsRouter.get("/", formsController.listForms);

// Create a new form
adminFormsRouter.post("/", validateBody({ required: ["title"] }), formsController.createForm);

// Export responses to CSV
adminFormsRouter.get("/:slug/export", formsController.exportCsv);

// Aggregate stats for form
adminFormsRouter.get("/:slug/stats", formsController.getStats);

// List responses for form
adminFormsRouter.get("/:slug/responses", formsController.listResponses);

// Get form detail with schema
adminFormsRouter.get("/:slug", formsController.getFormDetail);

// Update form schema/settings
adminFormsRouter.put("/:slug", formsController.updateForm);

// Delete form
adminFormsRouter.delete("/:slug", formsController.deleteForm);
