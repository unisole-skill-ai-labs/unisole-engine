import { Router, Request, Response, NextFunction } from "express";
import { authMiddleware, requireRole } from "../middleware/auth";
import {
  runGoogleWorkspaceDiagnostics,
  listWorkspaceUsersViaAdminSdk,
  testCreateMeetSpace,
} from "../services/google-workspace.service";

export const googleWorkspaceRouter: Router = Router();

// Restrict diagnostics to authenticated Admin / Super Admin users in staging/production.
// In local/dev environments, allow direct testing without requiring login.
const guardDiagnostics = (req: Request, res: Response, next: NextFunction) => {
  if (process.env.NODE_ENV === "production" || process.env.NODE_ENV === "staging") {
    return authMiddleware(req, res, () =>
      requireRole(["SUPER_ADMIN", "ADMIN"])(req, res, next)
    );
  }
  return next();
};

googleWorkspaceRouter.use(guardDiagnostics);

googleWorkspaceRouter.get("/diagnostics", async (_req, res) => {
  try {
    const report = await runGoogleWorkspaceDiagnostics();
    res.json({ status: "ok", ...report });
  } catch (err: any) {
    res.status(500).json({
      status: "error",
      message: err?.message || "Failed to run Google Workspace diagnostics",
    });
  }
});

googleWorkspaceRouter.get("/users", async (_req, res) => {
  try {
    const users = await listWorkspaceUsersViaAdminSdk();
    res.json({ status: "ok", count: users.length, users });
  } catch (err: any) {
    res.status(400).json({
      status: "error",
      message: err?.message || "Failed to list Workspace users",
    });
  }
});

googleWorkspaceRouter.post("/test-meet", async (req, res) => {
  try {
    const { hostEmail, accessType, autoRecord, autoTranscribe } = req.body || {};
    const result = await testCreateMeetSpace({
      hostEmail: typeof hostEmail === "string" ? hostEmail : undefined,
      accessType:
        accessType === "OPEN" || accessType === "TRUSTED" || accessType === "RESTRICTED"
          ? accessType
          : "OPEN",
      autoRecord: typeof autoRecord === "boolean" ? autoRecord : true,
      autoTranscribe: typeof autoTranscribe === "boolean" ? autoTranscribe : true,
    });
    res.json({ status: "ok", ...result });
  } catch (err: any) {
    res.status(err?.status || err?.code || 400).json({
      status: "error",
      httpStatus: err?.status || err?.code || err?.response?.status,
      message:
        err?.response?.data?.error?.message ||
        err?.message ||
        "Failed to create test Meet space",
      raw: err?.response?.data || null,
    });
  }
});
