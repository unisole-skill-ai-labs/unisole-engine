import { Router } from "express";
import { pathwaysController } from "../../controllers/pathways.controller";
import { categoriesController } from "../../controllers/categories.controller";
import { collegesController } from "../../controllers/colleges.controller";
import { branchesController } from "../../controllers/branches.controller";
import { coursesController } from "../../controllers/courses.controller";
import { presentationsController } from "../../controllers/presentations.controller";
import { pricingController } from "../../controllers/pricing.controller";
import { asyncHandler } from "../../middleware/async-handler";
import { validateBody } from "../../middleware/validate";
import { certificatesService } from "../../services/certificates.service";
export const publicRouter: Router = Router();

// Public catalog and metadata
publicRouter.get("/courses", coursesController.listPublished);
publicRouter.get("/courses/:slug", coursesController.getBySlug);
publicRouter.get("/pathways", pathwaysController.listPublished);
publicRouter.get("/pathways/:slug", pathwaysController.getBySlug);
publicRouter.get("/programs", pathwaysController.getPublicPrograms);
publicRouter.get("/categories", categoriesController.listActive);
publicRouter.get("/colleges", collegesController.listActive);
publicRouter.get("/branches", branchesController.listActive);

// Dynamic Pricing & Coupons Catalog
publicRouter.get("/pricing", pricingController.getPublicPricing);
publicRouter.post(
  "/coupons/validate",
  validateBody({ required: ["code"] }),
  pricingController.validateCoupon
);

// Public presentation & live roadshow endpoints
publicRouter.get(
  "/presentations/sessions/:sessionCode",
  presentationsController.getPublicSessionByCode
);
publicRouter.post(
  "/presentations/sessions/:sessionCode/join",
  validateBody({ required: ["name", "phone"] }),
  presentationsController.joinPublicSession
);

// Public Certificate Verification (/api/public/verify?cert=... or /api/public/verify/:certificateNumber)
publicRouter.get(
  "/verify",
  asyncHandler(async (req, res) => {
    const certNumber = typeof req.query.cert === "string" ? req.query.cert : "";
    const result = await certificatesService.verifyPublic(certNumber);
    res.json(result);
  })
);

publicRouter.get(
  "/verify/:certificateNumber",
  asyncHandler(async (req, res) => {
    const result = await certificatesService.verifyPublic(req.params.certificateNumber);
    res.json(result);
  })
);

