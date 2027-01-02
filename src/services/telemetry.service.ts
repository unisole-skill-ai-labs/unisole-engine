import crypto from "crypto";
import { pool } from "../db";
import {
  computeErrorFingerprint,
  redactPayload,
  redactQueryString,
} from "../utils/telemetry-redact";
import { ParsedUserAgent, sanitizeSafeString } from "../utils/user-agent";

export const TELEMETRY_RETENTION_DAYS = Math.max(
  7,
  Number(process.env.TELEMETRY_RETENTION_DAYS || 30)
);

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const ALLOWED_ERROR_SOURCES = new Set([
  "error_boundary",
  "chunk_load",
  "window_error",
  "unhandled_rejection",
  "api_error",
  "console_error",
]);
const ALLOWED_SEVERITIES = new Set(["fatal", "error", "warning"]);
const ALLOWED_ERROR_STATUSES = new Set(["unresolved", "resolved", "ignored"]);

export interface TelemetryIngestContext {
  userId: string | null;
  userRole: string;
  isImpersonation: boolean;
  actorUserId: string | null;
  userAgent: string | null;
  parsedUa: ParsedUserAgent;
}

export interface IncomingApiLog {
  id?: string;
  sessionId?: string | null;
  batchId?: string | null;
  method: string;
  endpoint: string;
  queryParams?: string | null;
  routePath?: string | null;
  statusCode: number;
  durationMs: number;
  errorMessage?: string | null;
  requestBody?: unknown;
  responseBody?: unknown;
  occurredAt?: string | null;
}

export interface IncomingErrorEvent {
  id?: string;
  sessionId?: string | null;
  batchId?: string | null;
  source?: string;
  severity?: string;
  errorName?: string;
  message: string;
  stack?: string | null;
  componentStack?: string | null;
  routePath?: string | null;
  screenSize?: string | null;
  metadata?: Record<string, unknown>;
  occurredAt?: string | null;
}

function clampOccurredAt(raw: string | null | undefined): string {
  const now = Date.now();
  if (!raw) return new Date(now).toISOString();
  const ts = new Date(raw).getTime();
  if (!Number.isFinite(ts)) return new Date(now).toISOString();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const tenMinsMs = 10 * 60 * 1000;
  if (ts < now - sevenDaysMs || ts > now + tenMinsMs) {
    return new Date(now).toISOString();
  }
  return new Date(ts).toISOString();
}

function normalizeEndpoint(raw: unknown): string {
  const s = String(raw || "").trim();
  if (!s) return "/unknown";
  // Strip query string if accidentally passed
  const noQuery = s.split("?")[0];
  return noQuery.slice(0, 255);
}

export async function ingestApiLogsBatch(
  ctx: TelemetryIngestContext,
  rawLogs: IncomingApiLog[]
): Promise<{ accepted: number }> {
  const logs = rawLogs
    .filter((l) => l && l.endpoint && !String(l.endpoint).includes("/api/v2/analytics/"))
    .slice(0, 40);

  if (logs.length === 0) {
    return { accepted: 0 };
  }

  const normalizedRole = String(ctx.userRole || "UNKNOWN")
    .trim()
    .toUpperCase()
    .slice(0, 32);

  const values: unknown[] = [];
  const placeholders: string[] = [];

  for (const log of logs) {
    const id =
      sanitizeSafeString(log.id, 64) || `api_${crypto.randomBytes(10).toString("hex")}`;
    const sessionId = sanitizeSafeString(log.sessionId, 64);
    const batchId = sanitizeSafeString(log.batchId, 64);
    const rawMethod = String(log.method || "GET").trim().toUpperCase();
    const method = ALLOWED_METHODS.has(rawMethod) ? rawMethod : "GET";
    const endpoint = normalizeEndpoint(log.endpoint);
    const queryParams = redactQueryString(log.queryParams);
    const routePath = sanitizeSafeString(log.routePath, 255);
    const statusCode = Math.max(0, Math.min(599, Math.round(Number(log.statusCode || 0))));
    const durationMs = Math.max(0, Math.min(600000, Math.round(Number(log.durationMs || 0))));
    const isError = statusCode === 0 || statusCode >= 400;
    const errorMessage = sanitizeSafeString(log.errorMessage, 500);

    const reqBodyRedacted =
      log.requestBody !== undefined && log.requestBody !== null
        ? JSON.stringify(redactPayload(log.requestBody, 8192))
        : null;
    const resBodyRedacted =
      log.responseBody !== undefined && log.responseBody !== null
        ? JSON.stringify(redactPayload(log.responseBody, 16384))
        : null;
    const occurredAt = clampOccurredAt(log.occurredAt);

    const base = values.length;
    values.push(
      id,
      sessionId,
      ctx.userId,
      ctx.actorUserId,
      ctx.isImpersonation,
      normalizedRole,
      batchId,
      method,
      endpoint,
      queryParams,
      routePath,
      statusCode,
      durationMs,
      isError,
      errorMessage,
      reqBodyRedacted,
      resBodyRedacted,
      occurredAt
    );
    placeholders.push(
      `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}, $${base + 15}, $${base + 16}::jsonb, $${base + 17}::jsonb, $${base + 18}::timestamptz)`
    );
  }

  await pool.query(
    `INSERT INTO public.telemetry_api_logs (
       id, session_id, user_id, actor_user_id, is_impersonation, user_role, batch_id,
       method, endpoint, query_params, route_path, status_code, duration_ms, is_error,
       error_message, request_body, response_body, occurred_at
     ) VALUES ${placeholders.join(", ")}
     ON CONFLICT (id) DO NOTHING`,
    values
  );

  return { accepted: logs.length };
}

export async function ingestErrorEventsBatch(
  ctx: TelemetryIngestContext,
  rawErrors: IncomingErrorEvent[]
): Promise<{ accepted: number; ids: string[] }> {
  const errors = rawErrors.filter((e) => e && e.message).slice(0, 25);
  if (errors.length === 0) {
    return { accepted: 0, ids: [] };
  }

  const normalizedRole = String(ctx.userRole || "UNKNOWN")
    .trim()
    .toUpperCase()
    .slice(0, 32);

  const values: unknown[] = [];
  const placeholders: string[] = [];
  const ids: string[] = [];

  for (const err of errors) {
    const id =
      sanitizeSafeString(err.id, 64) || `err_${crypto.randomBytes(10).toString("hex")}`;
    ids.push(id);
    const rawSource = String(err.source || "window_error").trim().toLowerCase();
    const source = ALLOWED_ERROR_SOURCES.has(rawSource) ? rawSource : "window_error";
    const rawSeverity = String(err.severity || "error").trim().toLowerCase();
    const severity = ALLOWED_SEVERITIES.has(rawSeverity) ? rawSeverity : "error";
    const errorName = sanitizeSafeString(err.errorName, 120) || "Error";
    const message = String(err.message || "Unknown error").slice(0, 2000);
    const stack = err.stack ? String(err.stack).slice(0, 8000) : null;
    const componentStack = err.componentStack
      ? String(err.componentStack).slice(0, 4000)
      : null;
    const fingerprint = computeErrorFingerprint({ source, errorName, message, stack });
    const sessionId = sanitizeSafeString(err.sessionId, 64);
    const batchId = sanitizeSafeString(err.batchId, 64);
    const routePath = sanitizeSafeString(err.routePath, 255);
    const screenSize = sanitizeSafeString(err.screenSize, 32);
    const metadata = JSON.stringify(redactPayload(err.metadata || {}, 4096));
    const occurredAt = clampOccurredAt(err.occurredAt);

    const base = values.length;
    values.push(
      id,
      fingerprint,
      sessionId,
      ctx.userId,
      ctx.actorUserId,
      ctx.isImpersonation,
      normalizedRole,
      batchId,
      source,
      severity,
      errorName,
      message,
      stack,
      componentStack,
      routePath,
      ctx.userAgent ? ctx.userAgent.slice(0, 500) : null,
      ctx.parsedUa.browser,
      ctx.parsedUa.os,
      ctx.parsedUa.deviceType,
      screenSize,
      metadata,
      occurredAt
    );
    placeholders.push(
      `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}, $${base + 15}, $${base + 16}, $${base + 17}, $${base + 18}, $${base + 19}, $${base + 20}, $${base + 21}::jsonb, $${base + 22}::timestamptz)`
    );
  }

  await pool.query(
    `INSERT INTO public.telemetry_errors (
       id, fingerprint, session_id, user_id, actor_user_id, is_impersonation, user_role,
       batch_id, source, severity, error_name, message, stack, component_stack, route_path,
       user_agent, browser, os, device_type, screen_size, metadata, occurred_at
     ) VALUES ${placeholders.join(", ")}
     ON CONFLICT (id) DO NOTHING`,
    values
  );

  return { accepted: errors.length, ids };
}

export async function pruneOldTelemetry(
  retentionDays = TELEMETRY_RETENTION_DAYS
): Promise<{ deletedApiLogs: number; deletedErrors: number }> {
  const cutoffIso = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const [apiRes, errRes] = await Promise.all([
    pool.query(`DELETE FROM public.telemetry_api_logs WHERE occurred_at < $1::timestamptz`, [
      cutoffIso,
    ]),
    pool.query(`DELETE FROM public.telemetry_errors WHERE occurred_at < $1::timestamptz`, [
      cutoffIso,
    ]),
  ]);
  return {
    deletedApiLogs: apiRes.rowCount || 0,
    deletedErrors: errRes.rowCount || 0,
  };
}

// ---------------------------------------------------------------------------
// Admin Observability Read Queries
// ---------------------------------------------------------------------------

export async function getTelemetryOverview(params: {
  days: number;
  userId?: string | null;
}) {
  const days = Math.min(90, Math.max(1, params.days || 7));
  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const userId = params.userId ? String(params.userId).trim() : null;

  const baseParams: any[] = [sinceIso];
  const userClause = userId ? `AND user_id = $${baseParams.push(userId)}` : "";

  const [apiKpiRes, statusDistRes, topFailingRes, errKpiRes, errBySourceRes, slowestRes] =
    await Promise.all([
      pool.query<any>(
        `SELECT
           COUNT(*)::int AS "totalCalls",
           COUNT(*) FILTER (WHERE is_error = true)::int AS "errorCalls",
           COALESCE(AVG(duration_ms), 0)::float AS "avgLatencyMs",
           COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms), 0)::float AS "p95LatencyMs",
           COUNT(DISTINCT user_id)::int AS "affectedUsers"
         FROM public.telemetry_api_logs
         WHERE occurred_at >= $1::timestamptz ${userClause}`,
        baseParams
      ),
      pool.query<any>(
        `SELECT
           CASE
             WHEN status_code = 0 THEN 'Network'
             WHEN status_code BETWEEN 200 AND 299 THEN '2xx'
             WHEN status_code BETWEEN 300 AND 399 THEN '3xx'
             WHEN status_code BETWEEN 400 AND 499 THEN '4xx'
             WHEN status_code >= 500 THEN '5xx'
             ELSE 'Other'
           END AS bucket,
           COUNT(*)::int AS count
         FROM public.telemetry_api_logs
         WHERE occurred_at >= $1::timestamptz ${userClause}
         GROUP BY bucket
         ORDER BY count DESC`,
        baseParams
      ),
      pool.query<any>(
        `SELECT
           method,
           endpoint,
           COUNT(*)::int AS "totalCalls",
           COUNT(*) FILTER (WHERE is_error = true)::int AS "errorCalls",
           COALESCE(ROUND(AVG(duration_ms))::int, 0) AS "avgLatencyMs",
           MAX(status_code)::int AS "lastStatusCode",
           MAX(occurred_at)::text AS "lastSeenAt"
         FROM public.telemetry_api_logs
         WHERE occurred_at >= $1::timestamptz ${userClause}
         GROUP BY method, endpoint
         HAVING COUNT(*) FILTER (WHERE is_error = true) > 0
         ORDER BY "errorCalls" DESC, "lastSeenAt" DESC
         LIMIT 10`,
        baseParams
      ),
      pool.query<any>(
        `SELECT
           COUNT(*)::int AS "totalErrors",
           COUNT(DISTINCT fingerprint)::int AS "uniqueGroups",
           COUNT(DISTINCT fingerprint) FILTER (WHERE status = 'unresolved')::int AS "unresolvedGroups",
           COUNT(*) FILTER (WHERE source IN ('error_boundary', 'chunk_load'))::int AS "errorScreens",
           COUNT(DISTINCT user_id)::int AS "affectedUsers"
         FROM public.telemetry_errors
         WHERE occurred_at >= $1::timestamptz ${userClause}`,
        baseParams
      ),
      pool.query<any>(
        `SELECT source, COUNT(*)::int AS count
         FROM public.telemetry_errors
         WHERE occurred_at >= $1::timestamptz ${userClause}
         GROUP BY source
         ORDER BY count DESC`,
        baseParams
      ),
      pool.query<any>(
        `SELECT
           method,
           endpoint,
           COUNT(*)::int AS "totalCalls",
           COALESCE(ROUND(AVG(duration_ms))::int, 0) AS "avgLatencyMs",
           COALESCE(ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms))::int, 0) AS "p95LatencyMs"
         FROM public.telemetry_api_logs
         WHERE occurred_at >= $1::timestamptz ${userClause}
         GROUP BY method, endpoint
         ORDER BY "p95LatencyMs" DESC
         LIMIT 8`,
        baseParams
      ),
    ]);

  const a = apiKpiRes.rows[0] || {};
  const e = errKpiRes.rows[0] || {};
  const totalCalls = Number(a.totalCalls || 0);
  const errorCalls = Number(a.errorCalls || 0);

  return {
    rangeDays: days,
    retentionDays: TELEMETRY_RETENTION_DAYS,
    kpis: {
      totalApiCalls: totalCalls,
      errorApiCalls: errorCalls,
      errorRatePct: totalCalls > 0 ? Math.round((errorCalls / totalCalls) * 1000) / 10 : 0,
      avgLatencyMs: Math.round(Number(a.avgLatencyMs || 0)),
      p95LatencyMs: Math.round(Number(a.p95LatencyMs || 0)),
      totalErrors: Number(e.totalErrors || 0),
      uniqueErrorGroups: Number(e.uniqueGroups || 0),
      unresolvedErrorGroups: Number(e.unresolvedGroups || 0),
      errorScreens: Number(e.errorScreens || 0),
      affectedUsers: Math.max(Number(a.affectedUsers || 0), Number(e.affectedUsers || 0)),
    },
    statusDistribution: statusDistRes.rows,
    topFailingEndpoints: topFailingRes.rows,
    slowestEndpoints: slowestRes.rows,
    errorsBySource: errBySourceRes.rows,
    fetchedAt: new Date().toISOString(),
  };
}

export async function getTelemetryApiLogs(params: {
  days: number;
  userId?: string | null;
  sessionId?: string | null;
  method?: string | null;
  statusGroup?: string | null;
  endpoint?: string | null;
  search?: string | null;
  limit: number;
  offset: number;
}) {
  const days = Math.min(90, Math.max(1, params.days || 7));
  const limit = Math.min(100, Math.max(1, params.limit || 50));
  const offset = Math.max(0, params.offset || 0);
  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const values: any[] = [sinceIso];
  const where: string[] = [`l.occurred_at >= $1::timestamptz`];

  if (params.userId) {
    where.push(`l.user_id = $${values.push(String(params.userId).trim())}`);
  }
  if (params.sessionId) {
    where.push(`l.session_id = $${values.push(String(params.sessionId).trim())}`);
  }
  if (params.method && ALLOWED_METHODS.has(params.method.toUpperCase())) {
    where.push(`l.method = $${values.push(params.method.toUpperCase())}`);
  }
  if (params.statusGroup) {
    const sg = params.statusGroup.toLowerCase();
    if (sg === "error") where.push(`l.is_error = true`);
    else if (sg === "2xx") where.push(`l.status_code BETWEEN 200 AND 299`);
    else if (sg === "4xx") where.push(`l.status_code BETWEEN 400 AND 499`);
    else if (sg === "5xx") where.push(`l.status_code >= 500`);
    else if (sg === "network") where.push(`l.status_code = 0`);
  }
  if (params.endpoint) {
    where.push(`LOWER(l.endpoint) LIKE $${values.push(`%${params.endpoint.toLowerCase()}%`)}`);
  }
  if (params.search) {
    const sp = values.push(`%${params.search.toLowerCase()}%`);
    where.push(
      `(LOWER(l.endpoint) LIKE $${sp} OR LOWER(COALESCE(l.error_message, '')) LIKE $${sp} OR LOWER(COALESCE(l.route_path, '')) LIKE $${sp} OR LOWER(COALESCE(u.name, '')) LIKE $${sp})`
    );
  }

  const limitParam = values.push(limit);
  const offsetParam = values.push(offset);

  const [rowsRes, countRes] = await Promise.all([
    pool.query<any>(
      `SELECT
         l.id,
         l.session_id AS "sessionId",
         l.user_id AS "userId",
         COALESCE(u.name, 'Anonymous') AS "userName",
         COALESCE(u.email, '') AS "userEmail",
         l.user_role AS "userRole",
         l.is_impersonation AS "isImpersonation",
         l.batch_id AS "batchId",
         l.method,
         l.endpoint,
         l.query_params AS "queryParams",
         l.route_path AS "routePath",
         l.status_code AS "statusCode",
         l.duration_ms AS "durationMs",
         l.is_error AS "isError",
         l.error_message AS "errorMessage",
         l.request_body AS "requestBody",
         l.response_body AS "responseBody",
         l.occurred_at AS "occurredAt"
       FROM public.telemetry_api_logs l
       LEFT JOIN public.users u ON u.id = l.user_id
       WHERE ${where.join(" AND ")}
       ORDER BY l.occurred_at DESC
       LIMIT $${limitParam} OFFSET $${offsetParam}`,
      values
    ),
    pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM public.telemetry_api_logs l
       LEFT JOIN public.users u ON u.id = l.user_id
       WHERE ${where.join(" AND ")}`,
      values.slice(0, -2)
    ),
  ]);

  return {
    logs: rowsRes.rows,
    total: Number(countRes.rows[0]?.total || 0),
    limit,
    offset,
  };
}

export async function getTelemetryErrors(params: {
  days: number;
  userId?: string | null;
  sessionId?: string | null;
  source?: string | null;
  status?: string | null;
  grouped: boolean;
  search?: string | null;
  limit: number;
  offset: number;
}) {
  const days = Math.min(90, Math.max(1, params.days || 7));
  const limit = Math.min(100, Math.max(1, params.limit || 50));
  const offset = Math.max(0, params.offset || 0);
  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const values: any[] = [sinceIso];
  const where: string[] = [`e.occurred_at >= $1::timestamptz`];

  if (params.userId) {
    where.push(`e.user_id = $${values.push(String(params.userId).trim())}`);
  }
  if (params.sessionId) {
    where.push(`e.session_id = $${values.push(String(params.sessionId).trim())}`);
  }
  if (params.source && ALLOWED_ERROR_SOURCES.has(params.source.toLowerCase())) {
    where.push(`e.source = $${values.push(params.source.toLowerCase())}`);
  }
  if (params.status && ALLOWED_ERROR_STATUSES.has(params.status.toLowerCase())) {
    where.push(`e.status = $${values.push(params.status.toLowerCase())}`);
  }
  if (params.search) {
    const sp = values.push(`%${params.search.toLowerCase()}%`);
    where.push(
      `(LOWER(e.message) LIKE $${sp} OR LOWER(e.error_name) LIKE $${sp} OR LOWER(COALESCE(e.route_path, '')) LIKE $${sp} OR LOWER(COALESCE(u.name, '')) LIKE $${sp})`
    );
  }

  const limitParam = values.push(limit);
  const offsetParam = values.push(offset);

  if (params.grouped) {
    const res = await pool.query<any>(
      `WITH ranked AS (
         SELECT
           e.*,
           COALESCE(u.name, 'Anonymous') AS user_name,
           COALESCE(u.email, '') AS user_email,
           ROW_NUMBER() OVER (PARTITION BY e.fingerprint ORDER BY e.occurred_at DESC) AS rn
         FROM public.telemetry_errors e
         LEFT JOIN public.users u ON u.id = e.user_id
         WHERE ${where.join(" AND ")}
       ),
       agg AS (
         SELECT
           fingerprint,
           COUNT(*)::int AS occurrence_count,
           COUNT(DISTINCT user_id)::int AS affected_users,
           MIN(occurred_at)::text AS first_seen_at,
           MAX(occurred_at)::text AS last_seen_at
         FROM ranked
         GROUP BY fingerprint
       )
       SELECT
         r.id,
         r.fingerprint,
         r.session_id AS "sessionId",
         r.user_id AS "userId",
         r.user_name AS "userName",
         r.user_email AS "userEmail",
         r.user_role AS "userRole",
         r.source,
         r.severity,
         r.error_name AS "errorName",
         r.message,
         r.stack,
         r.component_stack AS "componentStack",
         r.route_path AS "routePath",
         r.browser,
         r.os,
         r.device_type AS "deviceType",
         r.screen_size AS "screenSize",
         r.metadata,
         r.status,
         r.occurred_at AS "occurredAt",
         a.occurrence_count AS "occurrenceCount",
         a.affected_users AS "affectedUsers",
         a.first_seen_at AS "firstSeenAt",
         a.last_seen_at AS "lastSeenAt"
       FROM ranked r
       JOIN agg a ON a.fingerprint = r.fingerprint
       WHERE r.rn = 1
       ORDER BY a.last_seen_at DESC
       LIMIT $${limitParam} OFFSET $${offsetParam}`,
      values
    );

    return {
      grouped: true,
      errors: res.rows,
      limit,
      offset,
    };
  }

  const res = await pool.query<any>(
    `SELECT
       e.id,
       e.fingerprint,
       e.session_id AS "sessionId",
       e.user_id AS "userId",
       COALESCE(u.name, 'Anonymous') AS "userName",
       COALESCE(u.email, '') AS "userEmail",
       e.user_role AS "userRole",
       e.source,
       e.severity,
       e.error_name AS "errorName",
       e.message,
       e.stack,
       e.component_stack AS "componentStack",
       e.route_path AS "routePath",
       e.browser,
       e.os,
       e.device_type AS "deviceType",
       e.screen_size AS "screenSize",
       e.metadata,
       e.status,
       e.occurred_at AS "occurredAt",
       1::int AS "occurrenceCount",
       1::int AS "affectedUsers",
       e.occurred_at::text AS "firstSeenAt",
       e.occurred_at::text AS "lastSeenAt"
     FROM public.telemetry_errors e
     LEFT JOIN public.users u ON u.id = e.user_id
     WHERE ${where.join(" AND ")}
     ORDER BY e.occurred_at DESC
     LIMIT $${limitParam} OFFSET $${offsetParam}`,
    values
  );

  return {
    grouped: false,
    errors: res.rows,
    limit,
    offset,
  };
}

export async function updateTelemetryErrorStatus(params: {
  id?: string | null;
  fingerprint?: string | null;
  status: string;
}): Promise<{ updated: number }> {
  const status = String(params.status || "").trim().toLowerCase();
  if (!ALLOWED_ERROR_STATUSES.has(status)) {
    throw new Error("Invalid error status.");
  }
  if (params.fingerprint) {
    const res = await pool.query(
      `UPDATE public.telemetry_errors SET status = $1 WHERE fingerprint = $2`,
      [status, String(params.fingerprint).trim()]
    );
    return { updated: res.rowCount || 0 };
  }
  if (params.id) {
    const res = await pool.query(
      `UPDATE public.telemetry_errors SET status = $1 WHERE id = $2`,
      [status, String(params.id).trim()]
    );
    return { updated: res.rowCount || 0 };
  }
  return { updated: 0 };
}

export async function listTelemetryUsers(params: { days: number; q?: string | null }) {
  const days = Math.min(90, Math.max(1, params.days || 14));
  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const q = String(params.q || "").trim().toLowerCase();
  const values: any[] = [sinceIso];
  const userSearch = q
    ? `AND (LOWER(COALESCE(u.name, '')) LIKE $${values.push(`%${q}%`)} OR LOWER(COALESCE(u.email, '')) LIKE $${values.length} OR COALESCE(u.phone, '') LIKE $${values.length})`
    : "";

  const res = await pool.query<any>(
    `WITH active_ids AS (
       SELECT user_id, MAX(occurred_at) AS last_at FROM public.analytics_events WHERE occurred_at >= $1::timestamptz GROUP BY user_id
       UNION ALL
       SELECT user_id, MAX(occurred_at) AS last_at FROM public.telemetry_api_logs WHERE occurred_at >= $1::timestamptz AND user_id IS NOT NULL GROUP BY user_id
       UNION ALL
       SELECT user_id, MAX(occurred_at) AS last_at FROM public.telemetry_errors WHERE occurred_at >= $1::timestamptz AND user_id IS NOT NULL GROUP BY user_id
     ),
     merged AS (
       SELECT user_id, MAX(last_at) AS last_seen_at FROM active_ids WHERE user_id IS NOT NULL GROUP BY user_id
     )
     SELECT
       u.id AS "userId",
       COALESCE(u.name, 'User') AS name,
       COALESCE(u.email, '') AS email,
       COALESCE(u.phone, '') AS phone,
       UPPER(u.role::text) AS role,
       m.last_seen_at AS "lastSeenAt",
       (SELECT COUNT(*)::int FROM public.telemetry_api_logs a WHERE a.user_id = u.id AND a.occurred_at >= $1::timestamptz) AS "apiCallCount",
       (SELECT COUNT(*)::int FROM public.telemetry_errors e WHERE e.user_id = u.id AND e.occurred_at >= $1::timestamptz) AS "errorCount"
     FROM merged m
     JOIN public.users u ON u.id = m.user_id
     WHERE 1=1 ${userSearch}
     ORDER BY m.last_seen_at DESC
     LIMIT 60`,
    values
  );
  return { users: res.rows };
}

/**
 * Unified chronological Activity Timeline: interleaves page views, clicks,
 * learning/ops events, API calls (with response bodies), and errors (with stack traces).
 */
export async function getTelemetryActivityTimeline(params: {
  userId?: string | null;
  sessionId?: string | null;
  days: number;
  limit: number;
}) {
  const days = Math.min(90, Math.max(1, params.days || 7));
  const limit = Math.min(250, Math.max(10, params.limit || 120));
  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const userId = params.userId ? String(params.userId).trim() : null;
  const sessionId = params.sessionId ? String(params.sessionId).trim() : null;

  const evValues: any[] = [sinceIso];
  const evWhere: string[] = [`occurred_at >= $1::timestamptz`];
  if (userId) evWhere.push(`user_id = $${evValues.push(userId)}`);
  if (sessionId) evWhere.push(`session_id = $${evValues.push(sessionId)}`);
  evValues.push(limit);

  const [userRes, sessionsRes, eventsRes, apiRes, errRes] = await Promise.all([
    userId
      ? pool.query<any>(
          `SELECT id, COALESCE(name, 'User') AS name, COALESCE(email, '') AS email,
                  COALESCE(phone, '') AS phone, UPPER(role::text) AS role
           FROM public.users WHERE id = $1 LIMIT 1`,
          [userId]
        )
      : Promise.resolve({ rows: [] }),
    userId
      ? pool.query<any>(
          `SELECT id, device_type AS "deviceType", os, browser, screen_size AS "screenSize",
                  ip, entry_path AS "entryPath", exit_path AS "exitPath",
                  event_count AS "eventCount", started_at AS "startedAt", last_seen_at AS "lastSeenAt"
           FROM public.analytics_sessions
           WHERE user_id = $1 AND started_at >= $2::timestamptz
           ORDER BY last_seen_at DESC
           LIMIT 25`,
          [userId, sinceIso]
        )
      : Promise.resolve({ rows: [] }),
    pool.query<any>(
      `SELECT
         e.id,
         e.session_id AS "sessionId",
         e.user_id AS "userId",
         COALESCE(u.name, 'User') AS "userName",
         e.user_role AS "userRole",
         e.event_name AS "eventName",
         e.event_category AS "eventCategory",
         e.route_path AS "routePath",
         e.target_label AS "targetLabel",
         e.entity_type AS "entityType",
         e.entity_id AS "entityId",
         e.metadata,
         e.occurred_at AS "occurredAt"
       FROM public.analytics_events e
       LEFT JOIN public.users u ON u.id = e.user_id
       WHERE ${evWhere.join(" AND ")}
       ORDER BY e.occurred_at DESC
       LIMIT $${evValues.length}`,
      evValues
    ),
    pool.query<any>(
      `SELECT
         l.id,
         l.session_id AS "sessionId",
         l.user_id AS "userId",
         COALESCE(u.name, 'Anonymous') AS "userName",
         l.user_role AS "userRole",
         l.method,
         l.endpoint,
         l.query_params AS "queryParams",
         l.route_path AS "routePath",
         l.status_code AS "statusCode",
         l.duration_ms AS "durationMs",
         l.is_error AS "isError",
         l.error_message AS "errorMessage",
         l.request_body AS "requestBody",
         l.response_body AS "responseBody",
         l.occurred_at AS "occurredAt"
       FROM public.telemetry_api_logs l
       LEFT JOIN public.users u ON u.id = l.user_id
       WHERE ${evWhere.join(" AND ")}
       ORDER BY l.occurred_at DESC
       LIMIT $${evValues.length}`,
      evValues
    ),
    pool.query<any>(
      `SELECT
         er.id,
         er.fingerprint,
         er.session_id AS "sessionId",
         er.user_id AS "userId",
         COALESCE(u.name, 'Anonymous') AS "userName",
         er.user_role AS "userRole",
         er.source,
         er.severity,
         er.error_name AS "errorName",
         er.message,
         er.stack,
         er.component_stack AS "componentStack",
         er.route_path AS "routePath",
         er.browser,
         er.os,
         er.device_type AS "deviceType",
         er.screen_size AS "screenSize",
         er.metadata,
         er.status,
         er.occurred_at AS "occurredAt"
       FROM public.telemetry_errors er
       LEFT JOIN public.users u ON u.id = er.user_id
       WHERE ${evWhere.join(" AND ")}
       ORDER BY er.occurred_at DESC
       LIMIT $${evValues.length}`,
      evValues
    ),
  ]);

  const items: Array<{
    id: string;
    kind: "page_view" | "click" | "event" | "api_call" | "error";
    occurredAt: string;
    sessionId: string | null;
    userId: string | null;
    userName: string;
    userRole: string;
    routePath: string | null;
    summary: string;
    detail: Record<string, unknown>;
  }> = [];

  for (const ev of eventsRes.rows) {
    const kind =
      ev.eventName === "page_view"
        ? "page_view"
        : ev.eventCategory === "click" || ev.eventName === "ui_click"
        ? "click"
        : "event";
    const summary =
      kind === "page_view"
        ? `Opened ${ev.routePath || "/"}`
        : kind === "click"
        ? `Clicked "${ev.targetLabel || ev.eventName}"`
        : `${ev.eventName}${ev.targetLabel ? ` — ${ev.targetLabel}` : ""}`;
    items.push({
      id: ev.id,
      kind,
      occurredAt: ev.occurredAt,
      sessionId: ev.sessionId,
      userId: ev.userId,
      userName: ev.userName,
      userRole: ev.userRole,
      routePath: ev.routePath,
      summary,
      detail: {
        eventName: ev.eventName,
        eventCategory: ev.eventCategory,
        targetLabel: ev.targetLabel,
        entityType: ev.entityType,
        entityId: ev.entityId,
        metadata: ev.metadata,
      },
    });
  }

  for (const l of apiRes.rows) {
    items.push({
      id: l.id,
      kind: "api_call",
      occurredAt: l.occurredAt,
      sessionId: l.sessionId,
      userId: l.userId,
      userName: l.userName,
      userRole: l.userRole,
      routePath: l.routePath,
      summary: `${l.method} ${l.endpoint} → ${l.statusCode || "NET_ERR"} (${l.durationMs}ms)`,
      detail: {
        method: l.method,
        endpoint: l.endpoint,
        queryParams: l.queryParams,
        statusCode: l.statusCode,
        durationMs: l.durationMs,
        isError: l.isError,
        errorMessage: l.errorMessage,
        requestBody: l.requestBody,
        responseBody: l.responseBody,
      },
    });
  }

  for (const er of errRes.rows) {
    const isScreen = er.source === "error_boundary" || er.source === "chunk_load";
    items.push({
      id: er.id,
      kind: "error",
      occurredAt: er.occurredAt,
      sessionId: er.sessionId,
      userId: er.userId,
      userName: er.userName,
      userRole: er.userRole,
      routePath: er.routePath,
      summary: `${isScreen ? "[Error Screen] " : ""}${er.errorName}: ${er.message}`,
      detail: {
        fingerprint: er.fingerprint,
        source: er.source,
        severity: er.severity,
        errorName: er.errorName,
        message: er.message,
        stack: er.stack,
        componentStack: er.componentStack,
        browser: er.browser,
        os: er.os,
        deviceType: er.deviceType,
        screenSize: er.screenSize,
        status: er.status,
        metadata: er.metadata,
      },
    });
  }

  items.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());

  return {
    user: userRes.rows[0] || null,
    sessions: sessionsRes.rows,
    items: items.slice(0, limit),
    counts: {
      pageViews: eventsRes.rows.filter((e: any) => e.eventName === "page_view").length,
      clicks: eventsRes.rows.filter(
        (e: any) => e.eventCategory === "click" || e.eventName === "ui_click"
      ).length,
      apiCalls: apiRes.rows.length,
      errors: errRes.rows.length,
    },
  };
}
