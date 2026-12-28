import { Response, Router } from "express";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import { noticesService } from "../../services/notices.service";
import { extractUserRoles } from "../../utils/admin-roles";

export const adminNoticesRouter: Router = Router();

// Capabilities for the current logged-in staff user (which roles they can notify)
adminNoticesRouter.get(
  "/meta",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    res.json(noticesService.getMeta(roles));
  })
);

// Notices received by the logged-in staff member's role(s)
adminNoticesRouter.get(
  "/inbox",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    const limit = Number(req.query.limit) || 50;
    const data = await noticesService.getInbox(req.user!.id, roles, limit);
    res.json(data);
  })
);

// Notices sent by the logged-in user (admins can pass ?scope=all)
adminNoticesRouter.get(
  "/sent",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    const limit = Number(req.query.limit) || 50;
    const scope = String(req.query.scope || "mine");
    const data = await noticesService.getSent(req.user!.id, roles, limit, scope);
    res.json(data);
  })
);

// Create & broadcast a notice (RBAC hierarchy enforced in noticesService.createNotice)
adminNoticesRouter.post(
  "/",
  validateBody({ required: ["title", "body", "targetRoles"] }),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    const created = await noticesService.createNotice({
      senderId: req.user!.id,
      senderRoles: roles,
      title: req.body.title,
      body: req.body.body,
      priority: req.body.priority,
      targetRoles: req.body.targetRoles,
    });
    res.status(201).json({ success: true, data: created });
  })
);

// Mark a single received notice as read
adminNoticesRouter.patch(
  "/:id/read",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    const updated = await noticesService.markRead(req.user!.id, roles, req.params.id);
    if (!updated) {
      res.status(404).json({ error: "Notice not found" });
      return;
    }
    res.json(updated);
  })
);

// Mark all received notices as read
adminNoticesRouter.post(
  "/read-all",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    const result = await noticesService.markAllRead(req.user!.id, roles);
    res.json(result);
  })
);

// Delete (soft-delete) a sent notice (sender or ADMIN/SUPER_ADMIN)
adminNoticesRouter.delete(
  "/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const roles = extractUserRoles(req.user);
    const result = await noticesService.deleteNotice(req.user!.id, roles, req.params.id);
    res.json(result);
  })
);
