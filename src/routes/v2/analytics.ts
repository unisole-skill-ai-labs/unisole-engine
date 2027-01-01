import { Router, Response } from "express";
import { pool } from "../../db";
import { ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest } from "../../middleware/auth";
import {
  getAdminAnalyticsOverview,
  getAdminAnalyticsUsers,
  getAdminUserTimeline,
  ingestAnalyticsBatch,
  runAnalyticsRollupForDate,
  IncomingAnalyticsEvent,
} from "../../services/analytics.service";
import {
  escapeCsvCell,
  extractClientIp,
  parseUserAgent,
} from "../../utils/user-agent";
import { isAdminUser } from "./authz";

export const v2AnalyticsRouter: Router = Router();

// Lightweight in-memory sliding-window rate limiter per user (max 120 batches/min)
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 120;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(userId);
  if (!entry || entry.resetAt <= now) {
    rateBuckets.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    if (rateBuckets.size > 5000) {
      for (const [k, v] of rateBuckets) {
        if (v.resetAt <= now) rateBuckets.delete(k);
      }
    }
    return true;
  }
  if (entry.count >= RATE_MAX_REQUESTS) return false;
  entry.count += 1;
  return true;
}

// POST /api/v2/analytics/events — Authenticated batched event ingestion
v2AnalyticsRouter.post(
  "/events",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const user = req.user;
    if (!user?.id) {
      throw new ForbiddenError("Authentication required.");
    }
    if (!checkRateLimit(user.id)) {
      res.status(429).json({ error: "Too many analytics batches. Slow down." });
      return;
    }

    const body = req.body || {};
    const rawEvents: IncomingAnalyticsEvent[] = Array.isArray(body.events)
      ? body.events
      : [];
    if (rawEvents.length > 50) {
      throw new ValidationError("Maximum 50 events allowed per batch.");
    }

    const ua = String(req.headers["user-agent"] || "");
    const parsedUa = parseUserAgent(ua);
    const ip = extractClientIp(req);

    const result = await ingestAnalyticsBatch(
      {
        userId: user.id,
        userRole: user.role || "STUDENT",
        isImpersonation: Boolean(user.isImpersonation),
        actorUserId: user.act?.sub || null,
        ip,
        userAgent: ua || null,
        parsedUa,
      },
      body.session,
      rawEvents
    );

    res.status(202).json({ ok: true, ...result });
  })
);

// All routes below are strictly Admin-only
const requireAdmin = (req: CustomRequest, _res: Response, next: (err?: any) => void) => {
  if (!isAdminUser(req.user)) {
    return next(new ForbiddenError("Admin access required."));
  }
  next();
};

// GET /api/v2/analytics/admin/overview
v2AnalyticsRouter.get(
  "/admin/overview",
  requireAdmin,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const days = Number(req.query.days || 14);
    const role = String(req.query.role || "ALL").trim().toUpperCase();
    const batchId = req.query.batchId ? String(req.query.batchId).trim() : null;
    const data = await getAdminAnalyticsOverview({ days, role, batchId });
    res.json(data);
  })
);

// GET /api/v2/analytics/admin/users
v2AnalyticsRouter.get(
  "/admin/users",
  requireAdmin,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const days = Number(req.query.days || 30);
    const role = String(req.query.role || "ALL").trim().toUpperCase();
    const batchId = req.query.batchId ? String(req.query.batchId).trim() : null;
    const q = String(req.query.q || "");
    const limit = Number(req.query.limit || 50);
    const offset = Number(req.query.offset || 0);
    const data = await getAdminAnalyticsUsers({ days, role, batchId, q, limit, offset });
    res.json(data);
  })
);

// GET /api/v2/analytics/admin/users/:userId/timeline
v2AnalyticsRouter.get(
  "/admin/users/:userId/timeline",
  requireAdmin,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const userId = String(req.params.userId || "").trim();
    const days = Number(req.query.days || 30);
    const limit = Number(req.query.limit || 100);
    const data = await getAdminUserTimeline({ userId, days, limit });
    if (!data.user) {
      throw new NotFoundError("User not found.");
    }
    res.json(data);
  })
);

// POST /api/v2/analytics/admin/rollup — Manual refresh of daily rollups
v2AnalyticsRouter.post(
  "/admin/rollup",
  requireAdmin,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const dateStr = req.body?.date ? String(req.body.date).trim() : undefined;
    const today = await runAnalyticsRollupForDate(dateStr);
    let yesterday = null;
    if (!dateStr) {
      const y = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      yesterday = await runAnalyticsRollupForDate(y);
    }
    res.json({ ok: true, today, yesterday });
  })
);

// GET /api/v2/analytics/admin/events/export — Stream CSV export (capped at 5000 rows)
v2AnalyticsRouter.get(
  "/admin/events/export",
  requireAdmin,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days || 14)));
    const role = String(req.query.role || "ALL").trim().toUpperCase();
    const batchId = req.query.batchId ? String(req.query.batchId).trim() : null;
    const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const params: any[] = [sinceIso];
    const where: string[] = [`e.occurred_at >= $1::timestamptz`, `e.is_impersonation = false`];
    if (["STUDENT", "MENTOR", "ADMIN"].includes(role)) {
      where.push(`e.user_role = $${params.push(role)}`);
    }
    if (batchId) {
      where.push(`e.batch_id = $${params.push(batchId)}`);
    }

    const result = await pool.query<any>(
      `SELECT
         e.occurred_at::text AS "occurredAt",
         e.user_id AS "userId",
         COALESCE(u.name, 'User') AS "userName",
         e.user_role AS role,
         COALESCE(e.batch_id, '') AS "batchId",
         e.event_name AS "eventName",
         e.event_category AS "eventCategory",
         COALESCE(e.route_path, '') AS "routePath",
         COALESCE(e.target_label, '') AS "targetLabel",
         COALESCE(s.device_type, '') AS "deviceType",
         COALESCE(s.os, '') AS os,
         COALESCE(s.browser, '') AS browser,
         COALESCE(s.ip, '') AS ip
       FROM public.analytics_events e
       LEFT JOIN public.users u ON u.id = e.user_id
       LEFT JOIN public.analytics_sessions s ON s.id = e.session_id
       WHERE ${where.join(" AND ")}
       ORDER BY e.occurred_at DESC
       LIMIT 5000`,
      params
    );

    const headers = [
      "occurred_at",
      "user_id",
      "user_name",
      "role",
      "batch_id",
      "event_name",
      "event_category",
      "route_path",
      "target_label",
      "device_type",
      "os",
      "browser",
      "ip",
    ];
    const lines = [
      headers.join(","),
      ...result.rows.map((r: any) =>
        [
          r.occurredAt,
          r.userId,
          r.userName,
          r.role,
          r.batchId,
          r.eventName,
          r.eventCategory,
          r.routePath,
          r.targetLabel,
          r.deviceType,
          r.os,
          r.browser,
          r.ip,
        ]
          .map(escapeCsvCell)
          .join(",")
      ),
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="unisole-analytics-${days}d.csv"`
    );
    res.send(lines.join("\n"));
  })
);
