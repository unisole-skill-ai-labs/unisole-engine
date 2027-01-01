import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { Router, Request, Response, NextFunction } from "express";
import { authMiddleware, requireRole } from "../middleware/auth";
import {
  runGoogleWorkspaceDiagnostics,
  listWorkspaceUsersViaAdminSdk,
  testCreateMeetSpace,
} from "../services/google-workspace.service";

export const googleWorkspaceRouter: Router = Router();

interface BotHealthState {
  status: "LIVE" | "EXPIRED" | "NO_PROFILE" | "NOT_CHECKED" | "ERROR";
  ok: boolean;
  checkedAt: string | null;
  message: string;
  profileExists: boolean;
  profileDir: string;
}

function getBotProfileDir(): string {
  return (
    process.env.MEET_BOT_PROFILE_DIR ||
    (process.platform === "win32"
      ? "C:/secrets/gws-bot-profile"
      : path.resolve(process.cwd(), ".secrets/gws-bot-profile"))
  );
}

let lastBotHealth: BotHealthState | null = null;

function buildDefaultBotStatus(): BotHealthState {
  const profileDir = getBotProfileDir();
  const profileExists = fs.existsSync(profileDir);
  if (lastBotHealth) {
    return { ...lastBotHealth, profileExists, profileDir };
  }
  return {
    status: profileExists ? "NOT_CHECKED" : "NO_PROFILE",
    ok: false,
    checkedAt: null,
    message: profileExists
      ? "Profile found. Click 'Check Bot Login' to verify the session is live."
      : "Bot Chrome profile not found on this server. Run npm run meet:bot:login once.",
    profileExists,
    profileDir,
  };
}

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

googleWorkspaceRouter.get("/bot-status", async (_req, res) => {
  const botUrl = (process.env.MEET_BOT_SERVICE_URL || "").trim().replace(/\/+$/, "");
  if (botUrl) {
    try {
      const r = await fetch(`${botUrl}/status`, {
        headers: { "x-bot-secret": (process.env.MEET_BOT_SECRET || "").trim() },
      });
      const data = await r.json();
      return res.status(r.status).json(data);
    } catch (err: any) {
      return res.json({
        status: "ok",
        bot: {
          status: "ERROR",
          ok: false,
          checkedAt: new Date().toISOString(),
          message: `Cannot reach EC2 bot service (${botUrl}): ${err?.message || "network error"}`,
          profileExists: false,
          profileDir: botUrl,
        },
      });
    }
  }
  res.json({ status: "ok", bot: buildDefaultBotStatus() });
});

googleWorkspaceRouter.post("/bot-check", async (_req, res) => {
  const botUrl = (process.env.MEET_BOT_SERVICE_URL || "").trim().replace(/\/+$/, "");
  if (botUrl) {
    try {
      const r = await fetch(`${botUrl}/check-login`, {
        method: "POST",
        headers: { "x-bot-secret": (process.env.MEET_BOT_SECRET || "").trim() },
      });
      const data = await r.json();
      return res.status(r.status).json(data);
    } catch (err: any) {
      return res.json({
        status: "ok",
        bot: {
          status: "ERROR",
          ok: false,
          checkedAt: new Date().toISOString(),
          message: `Cannot reach EC2 bot service (${botUrl}): ${err?.message || "network error"}`,
          profileExists: false,
          profileDir: botUrl,
        },
      });
    }
  }

  const profileDir = getBotProfileDir();
  const profileExists = fs.existsSync(profileDir);
  if (!profileExists) {
    lastBotHealth = {
      status: "NO_PROFILE",
      ok: false,
      checkedAt: new Date().toISOString(),
      message: "Bot Chrome profile not found on this server. Run npm run meet:bot:login once.",
      profileExists: false,
      profileDir,
    };
    return res.json({ status: "ok", bot: lastBotHealth });
  }

  const scriptPath = path.resolve(process.cwd(), "src/scripts/meet-host-bot.ts");
  const npxBin = process.platform === "win32" ? "npx.cmd" : "npx";

  try {
    const out = await new Promise<string>((resolve, reject) => {
      execFile(
        npxBin,
        ["tsx", scriptPath, "--check-login"],
        { cwd: process.cwd(), timeout: 45000, shell: process.platform === "win32" },
        (err, stdout, stderr) => {
          if (stdout && stdout.trim()) return resolve(stdout);
          if (err) return reject(new Error(stderr?.trim() || err.message));
          resolve("");
        }
      );
    });
    const lastLine = out.trim().split(/\r?\n/).filter(Boolean).pop() || "{}";
    const parsed = JSON.parse(lastLine);
    lastBotHealth = {
      status: parsed.status || (parsed.ok ? "LIVE" : "EXPIRED"),
      ok: Boolean(parsed.ok),
      checkedAt: parsed.checkedAt || new Date().toISOString(),
      message: parsed.message || (parsed.ok ? "Session is live." : "Session expired."),
      profileExists: true,
      profileDir,
    };
    res.json({ status: "ok", bot: lastBotHealth });
  } catch (err: any) {
    lastBotHealth = {
      status: "ERROR",
      ok: false,
      checkedAt: new Date().toISOString(),
      message: err?.message || "Failed to run bot health check.",
      profileExists: true,
      profileDir,
    };
    res.json({ status: "ok", bot: lastBotHealth });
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
