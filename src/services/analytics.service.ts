import crypto from "crypto";
import { pool } from "../db";
import {
  ParsedUserAgent,
  sanitizeCategory,
  sanitizeEventName,
  sanitizeMetadata,
  sanitizeSafeString,
} from "../utils/user-agent";
import { pruneOldTelemetry } from "./telemetry.service";

export const ANALYTICS_ALL_BATCH = "__ALL__";
export const ANALYTICS_RETENTION_DAYS = Math.max(
  30,
  Number(process.env.ANALYTICS_RETENTION_DAYS || 90)
);

export interface IncomingAnalyticsSession {
  id?: string;
  screenSize?: string | null;
  language?: string | null;
  timezone?: string | null;
  entryPath?: string | null;
  batchId?: string | null;
}

export interface IncomingAnalyticsEvent {
  id?: string;
  eventName: string;
  eventCategory?: string;
  routePath?: string | null;
  targetLabel?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  batchId?: string | null;
  metadata?: Record<string, unknown>;
  occurredAt?: string | null;
}

export interface IngestContext {
  userId: string;
  userRole: string;
  isImpersonation: boolean;
  actorUserId: string | null;
  ip: string | null;
  userAgent: string | null;
  parsedUa: ParsedUserAgent;
}

function monthRange(year: number, month0: number): {
  name: string;
  fromIso: string;
  toIso: string;
} {
  const from = new Date(Date.UTC(year, month0, 1, 0, 0, 0));
  const to = new Date(Date.UTC(year, month0 + 1, 1, 0, 0, 0));
  const yyyy = from.getUTCFullYear();
  const mm = String(from.getUTCMonth() + 1).padStart(2, "0");
  return {
    name: `analytics_events_${yyyy}_${mm}`,
    fromIso: from.toISOString(),
    toIso: to.toISOString(),
  };
}

function formatUtcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function clampOccurredAt(raw: string | null | undefined): string {
  const now = Date.now();
  if (!raw) return new Date(now).toISOString();
  const ts = new Date(raw).getTime();
  if (!Number.isFinite(ts)) return new Date(now).toISOString();
  // Reject wildly skewed timestamps (> 7 days old or > 10 mins in future)
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const tenMinsMs = 10 * 60 * 1000;
  if (ts < now - sevenDaysMs || ts > now + tenMinsMs) {
    return new Date(now).toISOString();
  }
  return new Date(ts).toISOString();
}

export async function ensureAnalyticsPartitions(now = new Date()): Promise<string[]> {
  const created: string[] = [];
  // Create partitions for [prev month, current month, next month, +2 months]
  for (let offset = -1; offset <= 2; offset++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    const range = monthRange(d.getUTCFullYear(), d.getUTCMonth());
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "public"."${range.name}"
      PARTITION OF "public"."analytics_events"
      FOR VALUES FROM ('${range.fromIso}') TO ('${range.toIso}');
    `);
    created.push(range.name);
  }
  // Default partition prevents any unexpected timestamp from failing inserts
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "public"."analytics_events_default"
    PARTITION OF "public"."analytics_events" DEFAULT;
  `);
  return created;
}

export async function pruneOldAnalyticsPartitions(
  retentionDays = ANALYTICS_RETENTION_DAYS,
  now = new Date()
): Promise<string[]> {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const res = await pool.query<{ relname: string }>(`
    SELECT c.relname
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = 'public'
      AND p.relname = 'analytics_events'
      AND c.relname ~ '^analytics_events_[0-9]{4}_[0-9]{2}$'
  `);
  const dropped: string[] = [];
  for (const row of res.rows) {
    const m = row.relname.match(/^analytics_events_(\d{4})_(\d{2})$/);
    if (!m) continue;
    const year = Number(m[1]);
    const month0 = Number(m[2]) - 1;
    const upperBound = new Date(Date.UTC(year, month0 + 1, 1, 0, 0, 0));
    if (upperBound < cutoff) {
      await pool.query(`DROP TABLE IF EXISTS "public"."${row.relname}"`);
      dropped.push(row.relname);
    }
  }
  return dropped;
}

export async function ingestAnalyticsBatch(
  ctx: IngestContext,
  sessionInput: IncomingAnalyticsSession | undefined,
  rawEvents: IncomingAnalyticsEvent[]
): Promise<{ accepted: number; sessionId: string }> {
  const rawSid = sanitizeSafeString(sessionInput?.id, 64);
  const sessionId = rawSid || `sess_${crypto.randomBytes(12).toString("hex")}`;
  const events = rawEvents.slice(0, 50);

  const normalizedRole = String(ctx.userRole || "STUDENT").trim().toUpperCase().slice(0, 32);
  const sessionBatchId =
    sanitizeSafeString(sessionInput?.batchId, 64) ||
    events.map((e) => sanitizeSafeString(e.batchId, 64)).find(Boolean) ||
    null;
  const entryPath =
    sanitizeSafeString(sessionInput?.entryPath, 255) ||
    sanitizeSafeString(events[0]?.routePath, 255) ||
    null;
  const exitPath =
    sanitizeSafeString(events[events.length - 1]?.routePath, 255) ||
    entryPath ||
    null;
  const screenSize = sanitizeSafeString(sessionInput?.screenSize, 32);
  const language = sanitizeSafeString(sessionInput?.language, 24);
  const timezone = sanitizeSafeString(sessionInput?.timezone, 64);

  // Upsert session first (lightweight, keeps device specs fresh)
  await pool.query(
    `INSERT INTO public.analytics_sessions (
       id, user_id, actor_user_id, is_impersonation, user_role, batch_id,
       device_type, os, os_family, browser, browser_family,
       screen_size, language, timezone, ip, user_agent,
       entry_path, exit_path, event_count, started_at, last_seen_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10, $11,
       $12, $13, $14, $15, $16,
       $17, $18, $19, NOW(), NOW()
     )
     ON CONFLICT (id) DO UPDATE SET
       batch_id = COALESCE(EXCLUDED.batch_id, analytics_sessions.batch_id),
       screen_size = COALESCE(EXCLUDED.screen_size, analytics_sessions.screen_size),
       exit_path = COALESCE(EXCLUDED.exit_path, analytics_sessions.exit_path),
       ip = COALESCE(EXCLUDED.ip, analytics_sessions.ip),
       event_count = analytics_sessions.event_count + EXCLUDED.event_count,
       last_seen_at = NOW()`,
    [
      sessionId,
      ctx.userId,
      ctx.actorUserId,
      ctx.isImpersonation,
      normalizedRole,
      sessionBatchId,
      ctx.parsedUa.deviceType,
      ctx.parsedUa.os,
      ctx.parsedUa.osFamily,
      ctx.parsedUa.browser,
      ctx.parsedUa.browserFamily,
      screenSize,
      language,
      timezone,
      ctx.ip,
      ctx.userAgent ? ctx.userAgent.slice(0, 500) : null,
      entryPath,
      exitPath,
      events.length,
    ]
  );

  if (events.length === 0) {
    return { accepted: 0, sessionId };
  }

  // Single multi-row INSERT for the whole batch
  const values: unknown[] = [];
  const placeholders: string[] = [];
  for (const ev of events) {
    const id =
      sanitizeSafeString(ev.id, 64) || `evt_${crypto.randomBytes(10).toString("hex")}`;
    const eventName = sanitizeEventName(ev.eventName);
    const eventCategory = sanitizeCategory(ev.eventCategory);
    const routePath = sanitizeSafeString(ev.routePath, 255);
    const targetLabel = sanitizeSafeString(ev.targetLabel, 120);
    const entityType = sanitizeSafeString(ev.entityType, 40);
    const entityId = sanitizeSafeString(ev.entityId, 80);
    const batchId = sanitizeSafeString(ev.batchId, 64) || sessionBatchId;
    const metadata = JSON.stringify(sanitizeMetadata(ev.metadata));
    const occurredAt = clampOccurredAt(ev.occurredAt);

    const base = values.length;
    values.push(
      id,
      sessionId,
      ctx.userId,
      ctx.actorUserId,
      ctx.isImpersonation,
      normalizedRole,
      batchId,
      eventName,
      eventCategory,
      routePath,
      targetLabel,
      entityType,
      entityId,
      metadata,
      occurredAt
    );
    placeholders.push(
      `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}::jsonb, $${base + 15}::timestamptz)`
    );
  }

  await pool.query(
    `INSERT INTO public.analytics_events (
       id, session_id, user_id, actor_user_id, is_impersonation, user_role,
       batch_id, event_name, event_category, route_path, target_label,
       entity_type, entity_id, metadata, occurred_at
     ) VALUES ${placeholders.join(", ")}
     ON CONFLICT (id, occurred_at) DO NOTHING`,
    values
  );

  return { accepted: events.length, sessionId };
}

export async function runAnalyticsRollupForDate(dateStr?: string): Promise<{
  metricDate: string;
  metricsRows: number;
  deviceRows: number;
  userRows: number;
}> {
  const metricDate =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? dateStr
      : formatUtcDate(new Date());
  const startIso = `${metricDate}T00:00:00.000Z`;
  const endDate = new Date(`${metricDate}T00:00:00.000Z`);
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  const endIso = endDate.toISOString();

  // 1. Daily metrics (role + batch + event) — strictly excludes impersonation
  const metricsRes = await pool.query(
    `WITH scoped AS (
       SELECT user_id, user_role, COALESCE(batch_id, '${ANALYTICS_ALL_BATCH}') AS batch_key,
              event_name, event_category
       FROM public.analytics_events
       WHERE occurred_at >= $1::timestamptz
         AND occurred_at < $2::timestamptz
         AND is_impersonation = false
     ),
     rolled AS (
       SELECT user_role, batch_key AS batch_id, event_name,
              MIN(event_category) AS event_category,
              COUNT(*)::int AS total_count,
              COUNT(DISTINCT user_id)::int AS unique_users
       FROM scoped
       GROUP BY user_role, batch_key, event_name
       UNION ALL
       SELECT user_role, '${ANALYTICS_ALL_BATCH}' AS batch_id, event_name,
              MIN(event_category) AS event_category,
              COUNT(*)::int AS total_count,
              COUNT(DISTINCT user_id)::int AS unique_users
       FROM scoped
       WHERE batch_key <> '${ANALYTICS_ALL_BATCH}'
       GROUP BY user_role, event_name
     ),
     merged AS (
       SELECT user_role, batch_id, event_name,
              MIN(event_category) AS event_category,
              SUM(total_count)::int AS total_count,
              MAX(unique_users)::int AS unique_users
       FROM rolled
       GROUP BY user_role, batch_id, event_name
     )
     INSERT INTO public.analytics_daily_metrics (
       metric_date, user_role, batch_id, event_name, event_category,
       total_count, unique_users, updated_at
     )
     SELECT $3::date, user_role, batch_id, event_name, event_category,
            total_count, unique_users, NOW()
     FROM merged
     ON CONFLICT (metric_date, user_role, batch_id, event_name) DO UPDATE SET
       event_category = EXCLUDED.event_category,
       total_count = EXCLUDED.total_count,
       unique_users = EXCLUDED.unique_users,
       updated_at = NOW()`,
    [startIso, endIso, metricDate]
  );

  // 2. Daily device/OS/browser breakdown
  const deviceRes = await pool.query(
    `INSERT INTO public.analytics_daily_devices (
       metric_date, user_role, device_type, os_family, browser_family,
       session_count, unique_users, updated_at
     )
     SELECT
       $3::date,
       user_role,
       COALESCE(device_type, 'unknown'),
       COALESCE(os_family, 'Unknown'),
       COALESCE(browser_family, 'Unknown'),
       COUNT(*)::int AS session_count,
       COUNT(DISTINCT user_id)::int AS unique_users,
       NOW()
     FROM public.analytics_sessions
     WHERE started_at >= $1::timestamptz
       AND started_at < $2::timestamptz
       AND is_impersonation = false
     GROUP BY user_role, device_type, os_family, browser_family
     ON CONFLICT (metric_date, user_role, device_type, os_family, browser_family) DO UPDATE SET
       session_count = EXCLUDED.session_count,
       unique_users = EXCLUDED.unique_users,
       updated_at = NOW()`,
    [startIso, endIso, metricDate]
  );

  // 3. Daily per-user summary (for Student/Mentor leaderboard & inactive alerts)
  const userRes = await pool.query(
    `WITH ev AS (
       SELECT
         user_id,
         MAX(user_role) AS user_role,
         COALESCE(batch_id, '${ANALYTICS_ALL_BATCH}') AS batch_id,
         COUNT(DISTINCT session_id)::int AS session_count,
         COUNT(*) FILTER (WHERE event_name IN ('login_success', 'sso_login_success'))::int AS login_count,
         COUNT(*) FILTER (WHERE event_name = 'page_view')::int AS page_view_count,
         COUNT(*) FILTER (WHERE event_category = 'click' OR event_name = 'ui_click')::int AS click_count,
         COUNT(*) FILTER (WHERE event_category NOT IN ('navigation', 'click'))::int AS activity_count,
         MAX(occurred_at) AS last_seen_at
       FROM public.analytics_events
       WHERE occurred_at >= $1::timestamptz
         AND occurred_at < $2::timestamptz
         AND is_impersonation = false
       GROUP BY user_id, COALESCE(batch_id, '${ANALYTICS_ALL_BATCH}')
     )
     INSERT INTO public.analytics_daily_user_summary (
       metric_date, user_id, user_role, batch_id,
       session_count, login_count, page_view_count, click_count, activity_count, last_seen_at
     )
     SELECT $3::date, user_id, user_role, batch_id,
            session_count, login_count, page_view_count, click_count, activity_count, last_seen_at
     FROM ev
     ON CONFLICT (metric_date, user_id, batch_id) DO UPDATE SET
       user_role = EXCLUDED.user_role,
       session_count = EXCLUDED.session_count,
       login_count = EXCLUDED.login_count,
       page_view_count = EXCLUDED.page_view_count,
       click_count = EXCLUDED.click_count,
       activity_count = EXCLUDED.activity_count,
       last_seen_at = EXCLUDED.last_seen_at`,
    [startIso, endIso, metricDate]
  );

  return {
    metricDate,
    metricsRows: metricsRes.rowCount || 0,
    deviceRows: deviceRes.rowCount || 0,
    userRows: userRes.rowCount || 0,
  };
}

export async function runAnalyticsMaintenance(): Promise<void> {
  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  await ensureAnalyticsPartitions(now);
  await runAnalyticsRollupForDate(formatUtcDate(yesterday));
  await runAnalyticsRollupForDate(formatUtcDate(now));
  const dropped = await pruneOldAnalyticsPartitions(ANALYTICS_RETENTION_DAYS, now);
  if (dropped.length > 0) {
    console.log(`[Analytics] Pruned expired partitions: ${dropped.join(", ")}`);
  }
  try {
    const pruned = await pruneOldTelemetry();
    if (pruned.deletedApiLogs > 0 || pruned.deletedErrors > 0) {
      console.log(
        `[Telemetry] Pruned ${pruned.deletedApiLogs} API logs, ${pruned.deletedErrors} error events`
      );
    }
  } catch (err: any) {
    console.warn("[Telemetry] Retention prune warning:", err?.message || err);
  }
}

export function startAnalyticsScheduler(): () => void {
  const initialTimer = setTimeout(() => {
    void runAnalyticsMaintenance().catch((err) => {
      console.warn("[Analytics] Initial maintenance error:", err?.message || err);
    });
  }, 45 * 1000);

  // Refresh today's rollup every 5 minutes so admin analytics stays fresh automatically
  const rollupTimer = setInterval(() => {
    void runAnalyticsRollupForDate().catch((err) => {
      console.warn("[Analytics] Periodic rollup error:", err?.message || err);
    });
  }, 5 * 60 * 1000);

  // Partition ensure + yesterday rollup + retention prune every 6 hours
  const maintenanceTimer = setInterval(() => {
    void runAnalyticsMaintenance().catch((err) => {
      console.warn("[Analytics] Periodic maintenance error:", err?.message || err);
    });
  }, 6 * 60 * 60 * 1000);

  return () => {
    clearTimeout(initialTimer);
    clearInterval(rollupTimer);
    clearInterval(maintenanceTimer);
  };
}

// ---------------------------------------------------------------------------
// Admin Read Queries (powered by daily rollups + bounded raw slices)
// ---------------------------------------------------------------------------

export async function getAdminAnalyticsOverview(params: {
  days: number;
  role: string;
  batchId?: string | null;
}) {
  const days = Math.min(90, Math.max(1, params.days || 14));
  const roleFilter = ["STUDENT", "MENTOR", "ADMIN"].includes(params.role)
    ? params.role
    : null;
  const batchKey = params.batchId ? String(params.batchId).trim() : ANALYTICS_ALL_BATCH;
  const startDate = new Date();
  startDate.setUTCDate(startDate.getUTCDate() - (days - 1));
  const startStr = formatUtcDate(startDate);

  const roleClause = roleFilter ? `AND user_role = $3` : "";
  const baseParams: any[] = [startStr, batchKey];
  if (roleFilter) baseParams.push(roleFilter);

  const deviceParams: any[] = [startStr];
  const deviceRoleClause = roleFilter ? `AND user_role = $2` : "";
  if (roleFilter) deviceParams.push(roleFilter);

  const [
    kpiRes,
    seriesRes,
    topEventsRes,
    deviceRes,
    osRes,
    browserRes,
    batchListRes,
    lastRollupRes,
    durationRes,
    stickinessRes,
    funnelRes,
    hourlyRes,
    topPagesRes,
  ] =
    await Promise.all([
      pool.query<any>(
        `SELECT
           COALESCE(COUNT(DISTINCT user_id), 0)::int AS "activeUsers",
           COALESCE(COUNT(DISTINCT user_id) FILTER (WHERE user_role = 'STUDENT'), 0)::int AS "activeStudents",
           COALESCE(COUNT(DISTINCT user_id) FILTER (WHERE user_role = 'MENTOR'), 0)::int AS "activeMentors",
           COALESCE(SUM(login_count), 0)::int AS "totalLogins",
           COALESCE(SUM(session_count), 0)::int AS "totalSessions",
           COALESCE(SUM(page_view_count), 0)::int AS "totalPageViews",
           COALESCE(SUM(click_count), 0)::int AS "totalClicks",
           COALESCE(SUM(activity_count), 0)::int AS "totalActivities"
         FROM public.analytics_daily_user_summary
         WHERE metric_date >= $1::date
           AND ($2 = '${ANALYTICS_ALL_BATCH}' OR batch_id = $2)
           ${roleClause}`,
        baseParams
      ),
      pool.query<any>(
        `SELECT
           metric_date::text AS date,
           COALESCE(COUNT(DISTINCT user_id), 0)::int AS "activeUsers",
           COALESCE(SUM(login_count), 0)::int AS logins,
           COALESCE(SUM(page_view_count), 0)::int AS "pageViews",
           COALESCE(SUM(click_count), 0)::int AS clicks,
           COALESCE(SUM(activity_count), 0)::int AS activities
         FROM public.analytics_daily_user_summary
         WHERE metric_date >= $1::date
           AND ($2 = '${ANALYTICS_ALL_BATCH}' OR batch_id = $2)
           ${roleClause}
         GROUP BY metric_date
         ORDER BY metric_date ASC`,
        baseParams
      ),
      pool.query<any>(
        `SELECT
           event_name AS "eventName",
           MIN(event_category) AS "eventCategory",
           SUM(total_count)::int AS "totalCount",
           MAX(unique_users)::int AS "uniqueUsers"
         FROM public.analytics_daily_metrics
         WHERE metric_date >= $1::date
           AND batch_id = $2
           ${roleClause}
         GROUP BY event_name
         ORDER BY "totalCount" DESC
         LIMIT 15`,
        baseParams
      ),
      pool.query<any>(
        `SELECT
           device_type AS name,
           SUM(session_count)::int AS sessions,
           SUM(unique_users)::int AS users
         FROM public.analytics_daily_devices
         WHERE metric_date >= $1::date ${deviceRoleClause}
         GROUP BY device_type
         ORDER BY sessions DESC`,
        deviceParams
      ),
      pool.query<any>(
        `SELECT
           os_family AS name,
           SUM(session_count)::int AS sessions
         FROM public.analytics_daily_devices
         WHERE metric_date >= $1::date ${deviceRoleClause}
         GROUP BY os_family
         ORDER BY sessions DESC
         LIMIT 6`,
        deviceParams
      ),
      pool.query<any>(
        `SELECT
           browser_family AS name,
           SUM(session_count)::int AS sessions
         FROM public.analytics_daily_devices
         WHERE metric_date >= $1::date ${deviceRoleClause}
         GROUP BY browser_family
         ORDER BY sessions DESC
         LIMIT 6`,
        deviceParams
      ),
      pool.query<{ id: string; name: string }>(
        `SELECT id, name FROM public.internship_batches WHERE status != 'ARCHIVED' ORDER BY name ASC LIMIT 100`
      ),
      pool.query<{ lastRollupAt: string | null }>(
        `SELECT MAX(updated_at)::text AS "lastRollupAt" FROM public.analytics_daily_metrics`
      ),
      // Session duration / Time spent on website (capped at 4h to avoid idle tab skew)
      pool.query<any>(
        `WITH scoped AS (
           SELECT
             LEAST(14400, GREATEST(0, EXTRACT(EPOCH FROM (last_seen_at - started_at))))::float AS dur_sec
           FROM public.analytics_sessions
           WHERE started_at >= $1::date::timestamptz
             AND is_impersonation = false
             ${roleFilter ? `AND user_role = $2` : ""}
         )
         SELECT
           COALESCE(AVG(dur_sec), 0)::float AS "avgDurationSec",
           COALESCE(SUM(dur_sec), 0)::float AS "totalDurationSec",
           COUNT(*) FILTER (WHERE dur_sec < 60)::int AS "bUnder1m",
           COUNT(*) FILTER (WHERE dur_sec >= 60 AND dur_sec < 300)::int AS "b1to5m",
           COUNT(*) FILTER (WHERE dur_sec >= 300 AND dur_sec < 900)::int AS "b5to15m",
           COUNT(*) FILTER (WHERE dur_sec >= 900 AND dur_sec < 1800)::int AS "b15to30m",
           COUNT(*) FILTER (WHERE dur_sec >= 1800)::int AS "bOver30m"
         FROM scoped`,
        deviceParams
      ),
      // Stickiness: DAU / WAU / MAU from daily user summary
      pool.query<any>(
        `SELECT
           COALESCE(COUNT(DISTINCT user_id) FILTER (WHERE metric_date >= (CURRENT_DATE - INTERVAL '1 day')::date), 0)::int AS dau,
           COALESCE(COUNT(DISTINCT user_id) FILTER (WHERE metric_date >= (CURRENT_DATE - INTERVAL '6 days')::date), 0)::int AS wau,
           COALESCE(COUNT(DISTINCT user_id) FILTER (WHERE metric_date >= (CURRENT_DATE - INTERVAL '29 days')::date), 0)::int AS mau
         FROM public.analytics_daily_user_summary
         WHERE ($1 = '${ANALYTICS_ALL_BATCH}' OR batch_id = $1)
           ${roleFilter ? `AND user_role = $2` : ""}`,
        roleFilter ? [batchKey, roleFilter] : [batchKey]
      ),
      // Mixpanel-style conversion funnel across users in window
      pool.query<any>(
        `WITH user_flags AS (
           SELECT
             user_id,
             COUNT(DISTINCT metric_date)::int AS active_days,
             SUM(login_count)::int AS logins,
             SUM(page_view_count)::int AS views,
             SUM(activity_count)::int AS actions
           FROM public.analytics_daily_user_summary
           WHERE metric_date >= $1::date
             AND ($2 = '${ANALYTICS_ALL_BATCH}' OR batch_id = $2)
             ${roleClause}
           GROUP BY user_id
         )
         SELECT
           COUNT(*)::int AS "stepActive",
           COUNT(*) FILTER (WHERE logins > 0 OR views >= 2)::int AS "stepExplored",
           COUNT(*) FILTER (WHERE actions > 0)::int AS "stepEngaged",
           COUNT(*) FILTER (WHERE active_days >= 2)::int AS "stepRetained"
         FROM user_flags`,
        baseParams
      ),
      // Peak usage hours (IST)
      pool.query<any>(
        `SELECT
           EXTRACT(HOUR FROM (occurred_at AT TIME ZONE 'Asia/Kolkata'))::int AS hour,
           COUNT(*)::int AS events,
           COUNT(DISTINCT user_id)::int AS users
         FROM public.analytics_events
         WHERE occurred_at >= $1::date::timestamptz
           AND is_impersonation = false
           ${roleFilter ? `AND user_role = $2` : ""}
         GROUP BY hour
         ORDER BY hour ASC`,
        deviceParams
      ),
      // Top routes / pages
      pool.query<any>(
        `SELECT
           COALESCE(NULLIF(SPLIT_PART(route_path, '?', 1), ''), '/') AS path,
           COUNT(*)::int AS views,
           COUNT(DISTINCT user_id)::int AS users
         FROM public.analytics_events
         WHERE occurred_at >= $1::date::timestamptz
           AND is_impersonation = false
           AND event_name = 'page_view'
           ${roleFilter ? `AND user_role = $2` : ""}
         GROUP BY path
         ORDER BY views DESC
         LIMIT 8`,
        deviceParams
      ),
    ]);

  const k = kpiRes.rows[0] || {};
  const dur = durationRes.rows[0] || {};
  const stick = stickinessRes.rows[0] || {};
  const fun = funnelRes.rows[0] || {};
  const dau = Number(stick.dau || 0);
  const wau = Number(stick.wau || 0);
  const mau = Number(stick.mau || 0);
  const avgSessionDurationSec = Math.round(Number(dur.avgDurationSec || 0));
  const totalEngagementMinutes = Math.round(Number(dur.totalDurationSec || 0) / 60);
  const totalEvents =
    (k.totalPageViews || 0) + (k.totalClicks || 0) + (k.totalActivities || 0);
  const avgEventsPerActiveUser =
    k.activeUsers > 0 ? Math.round((totalEvents / k.activeUsers) * 10) / 10 : 0;

  return {
    rangeDays: days,
    role: roleFilter || "ALL",
    batchId: batchKey === ANALYTICS_ALL_BATCH ? null : batchKey,
    retentionDays: ANALYTICS_RETENTION_DAYS,
    kpis: {
      activeUsers: k.activeUsers || 0,
      activeStudents: k.activeStudents || 0,
      activeMentors: k.activeMentors || 0,
      totalLogins: k.totalLogins || 0,
      totalSessions: k.totalSessions || 0,
      totalPageViews: k.totalPageViews || 0,
      totalClicks: k.totalClicks || 0,
      totalActivities: k.totalActivities || 0,
      totalEvents,
      avgEventsPerActiveUser,
      avgSessionDurationSec,
      totalEngagementMinutes,
      dau,
      wau,
      mau,
      stickinessPct: mau > 0 ? Math.round((dau / mau) * 100) : 0,
    },
    funnel: [
      { key: "active", label: "Active Users", users: Number(fun.stepActive || 0) },
      { key: "explored", label: "Explored LMS (2+ views / Login)", users: Number(fun.stepExplored || 0) },
      { key: "engaged", label: "Completed Learning / Ops Action", users: Number(fun.stepEngaged || 0) },
      { key: "retained", label: "Returned (2+ Active Days)", users: Number(fun.stepRetained || 0) },
    ],
    durationBuckets: [
      { label: "< 1m", sessions: Number(dur.bUnder1m || 0) },
      { label: "1–5m", sessions: Number(dur.b1to5m || 0) },
      { label: "5–15m", sessions: Number(dur.b5to15m || 0) },
      { label: "15–30m", sessions: Number(dur.b15to30m || 0) },
      { label: "30m+", sessions: Number(dur.bOver30m || 0) },
    ],
    hourlyActivity: hourlyRes.rows,
    topPages: topPagesRes.rows,
    dailySeries: seriesRes.rows,
    topEvents: topEventsRes.rows,
    devices: {
      byType: deviceRes.rows,
      byOs: osRes.rows,
      byBrowser: browserRes.rows,
    },
    batches: batchListRes.rows,
    lastRollupAt: lastRollupRes.rows[0]?.lastRollupAt || null,
    fetchedAt: new Date().toISOString(),
  };
}

export async function getAdminAnalyticsUsers(params: {
  days: number;
  role: string;
  batchId?: string | null;
  q?: string;
  limit: number;
  offset: number;
}) {
  const days = Math.min(90, Math.max(1, params.days || 30));
  const limit = Math.min(100, Math.max(1, params.limit || 50));
  const offset = Math.max(0, params.offset || 0);
  const roleFilter = ["STUDENT", "MENTOR", "ADMIN"].includes(params.role)
    ? params.role
    : null;
  const startDate = new Date();
  startDate.setUTCDate(startDate.getUTCDate() - (days - 1));
  const startStr = formatUtcDate(startDate);
  const q = String(params.q || "").trim().toLowerCase();

  const values: any[] = [startStr];
  const conditions: string[] = [`u.role::text IN ('STUDENT', 'MENTOR', 'ADMIN')`];
  if (roleFilter) {
    conditions.push(`u.role::text = $${values.push(roleFilter)}`);
  }
  if (params.batchId) {
    const bp = values.push(String(params.batchId).trim());
    conditions.push(
      `(EXISTS (SELECT 1 FROM public.internship_batch_members ibm WHERE ibm.user_id = u.id AND ibm.batch_id = $${bp})
        OR EXISTS (SELECT 1 FROM public.internship_batches ib WHERE ib.mentor_id = u.id AND ib.id = $${bp}))`
    );
  }
  if (q) {
    const qp = values.push(`%${q}%`);
    conditions.push(
      `(LOWER(COALESCE(u.name, '')) LIKE $${qp} OR LOWER(COALESCE(u.email, '')) LIKE $${qp} OR COALESCE(u.phone, '') LIKE $${qp})`
    );
  }

  const limitParam = values.push(limit);
  const offsetParam = values.push(offset);

  const res = await pool.query<any>(
    `WITH agg AS (
       SELECT
         user_id,
         SUM(session_count)::int AS "sessionCount",
         SUM(login_count)::int AS "loginCount",
         SUM(page_view_count)::int AS "pageViewCount",
         SUM(click_count)::int AS "clickCount",
         SUM(activity_count)::int AS "activityCount",
         MAX(last_seen_at) AS "lastSeenAt"
       FROM public.analytics_daily_user_summary
       WHERE metric_date >= $1::date
       GROUP BY user_id
     ),
     api_agg AS (
       SELECT
         user_id,
         COUNT(*)::int AS "apiCallCount",
         COUNT(*) FILTER (WHERE is_error = true)::int AS "apiErrorCount",
         MAX(occurred_at) AS "lastApiAt"
       FROM public.telemetry_api_logs
       WHERE occurred_at >= $1::date::timestamptz AND user_id IS NOT NULL
       GROUP BY user_id
     ),
     err_agg AS (
       SELECT
         user_id,
         COUNT(*)::int AS "errorCount",
         MAX(occurred_at) AS "lastErrAt"
       FROM public.telemetry_errors
       WHERE occurred_at >= $1::date::timestamptz AND user_id IS NOT NULL
       GROUP BY user_id
     )
     SELECT
       u.id AS "userId",
       COALESCE(u.name, 'User') AS name,
       COALESCE(u.email, '') AS email,
       COALESCE(u.phone, '') AS phone,
       UPPER(u.role::text) AS role,
       COALESCE(agg."sessionCount", 0) AS "sessionCount",
       COALESCE(agg."loginCount", 0) AS "loginCount",
       COALESCE(agg."pageViewCount", 0) AS "pageViewCount",
       COALESCE(agg."clickCount", 0) AS "clickCount",
       COALESCE(agg."activityCount", 0) AS "activityCount",
       COALESCE(api_agg."apiCallCount", 0) AS "apiCallCount",
       COALESCE(api_agg."apiErrorCount", 0) AS "apiErrorCount",
       COALESCE(err_agg."errorCount", 0) AS "errorCount",
       GREATEST(agg."lastSeenAt", sess.last_seen_at, api_agg."lastApiAt", err_agg."lastErrAt") AS "lastSeenAt",
       sess.device_type AS "lastDeviceType",
       sess.os AS "lastOs",
       sess.browser AS "lastBrowser",
       sess.screen_size AS "lastScreenSize",
       sess.ip AS "lastIp"
     FROM public.users u
     LEFT JOIN agg ON agg.user_id = u.id
     LEFT JOIN api_agg ON api_agg.user_id = u.id
     LEFT JOIN err_agg ON err_agg.user_id = u.id
     LEFT JOIN LATERAL (
       SELECT device_type, os, browser, screen_size, ip, last_seen_at
       FROM public.analytics_sessions s
       WHERE s.user_id = u.id AND s.is_impersonation = false
       ORDER BY s.last_seen_at DESC
       LIMIT 1
     ) sess ON true
     WHERE ${conditions.join(" AND ")}
     ORDER BY GREATEST(agg."lastSeenAt", sess.last_seen_at, api_agg."lastApiAt", err_agg."lastErrAt") DESC NULLS LAST,
              COALESCE(err_agg."errorCount", 0) DESC,
              COALESCE(agg."activityCount", 0) DESC,
              u.name ASC
     LIMIT $${limitParam} OFFSET $${offsetParam}`,
    values
  );

  return {
    users: res.rows,
    limit,
    offset,
  };
}

export async function getAdminUserTimeline(params: {
  userId: string;
  days: number;
  limit: number;
}) {
  const days = Math.min(90, Math.max(1, params.days || 30));
  const limit = Math.min(200, Math.max(1, params.limit || 100));
  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const [userRes, sessionsRes, eventsRes] = await Promise.all([
    pool.query<any>(
      `SELECT id, COALESCE(name, 'User') AS name, COALESCE(email, '') AS email,
              COALESCE(phone, '') AS phone, UPPER(role::text) AS role
       FROM public.users WHERE id = $1 LIMIT 1`,
      [params.userId]
    ),
    pool.query<any>(
      `SELECT
         id, device_type AS "deviceType", os, browser,
         screen_size AS "screenSize", language, timezone, ip,
         entry_path AS "entryPath", exit_path AS "exitPath",
         event_count AS "eventCount", is_impersonation AS "isImpersonation",
         actor_user_id AS "actorUserId",
         started_at AS "startedAt", last_seen_at AS "lastSeenAt"
       FROM public.analytics_sessions
       WHERE user_id = $1 AND started_at >= $2::timestamptz
       ORDER BY last_seen_at DESC
       LIMIT 25`,
      [params.userId, sinceIso]
    ),
    pool.query<any>(
      `SELECT
         id, session_id AS "sessionId", batch_id AS "batchId",
         event_name AS "eventName", event_category AS "eventCategory",
         route_path AS "routePath", target_label AS "targetLabel",
         entity_type AS "entityType", entity_id AS "entityId",
         metadata, is_impersonation AS "isImpersonation",
         actor_user_id AS "actorUserId",
         occurred_at AS "occurredAt"
       FROM public.analytics_events
       WHERE user_id = $1 AND occurred_at >= $2::timestamptz
       ORDER BY occurred_at DESC
       LIMIT $3`,
      [params.userId, sinceIso, limit]
    ),
  ]);

  return {
    user: userRes.rows[0] || null,
    sessions: sessionsRes.rows,
    events: eventsRes.rows,
  };
}
