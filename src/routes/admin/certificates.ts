import { Response, Router } from "express";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, requireRole } from "../../middleware/auth";
import { certificatesService } from "../../services/certificates.service";

export const adminCertificatesRouter: Router = Router();

const canManageCertificates = requireRole([
  "SUPER_ADMIN",
  "ADMIN",
  "COURSE_MANAGER",
  "PROGRAM_MANAGER",
]);

adminCertificatesRouter.use(canManageCertificates);

adminCertificatesRouter.get(
  "/",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    const items = await certificatesService.list(q);
    res.json({ certificates: items });
  })
);

adminCertificatesRouter.get(
  "/nep-batches",
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    const batches = await certificatesService.listNepBatches();
    res.json({ batches });
  })
);

adminCertificatesRouter.post(
  "/batch-generate",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await certificatesService.batchGenerateForNep(req.body, req.user?.id);
    res.status(201).json(result);
  })
);

adminCertificatesRouter.post(
  "/",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const cert = await certificatesService.create(req.body, req.user?.id);
    res.status(201).json({ certificate: cert });
  })
);

adminCertificatesRouter.patch(
  "/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const cert = await certificatesService.update(req.params.id, req.body);
    res.json({ certificate: cert });
  })
);

adminCertificatesRouter.delete(
  "/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await certificatesService.remove(req.params.id);
    res.json(result);
  })
);

adminCertificatesRouter.get(
  "/:id/qr",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const qr = await certificatesService.generateQrPayload(req.params.id);
    res.json(qr);
  })
);

