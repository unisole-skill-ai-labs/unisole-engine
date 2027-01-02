import crypto from "crypto";
import { Router, Response } from "express";
import { pool } from "../../db";
import { ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, blockDuringImpersonation } from "../../middleware/auth";
import {
  DEFAULT_MEET_HOST_POOL,
  createClassMeetSpace,
  isGoogleWorkspaceConfigured,
} from "../../services/google-workspace.service";
import { assertBatchAccess, isAdminUser } from "./authz";

export const v2ScheduleRouter: Router = Router();

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const VALID_STATUSES = new Set(["confirmed", "tbd", "rescheduled", "cancelled"]);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function inferProgram(batchName: string): "BCA" | "B.Sc" | "BA" | "B.Com" {
  const n = batchName.toLowerCase();
  if (n.includes("b.com") || n.includes("bcom") || n.includes("bba")) return "B.Com";
  if (n.includes("b.sc") || n.includes("bsc")) return "B.Sc";
  if (n.includes("ba ") || n.startsWith("ba") || n.includes("arts")) return "BA";
  return "BCA";
}

function makeBatchCode(name: string, id: string): string {
  const clean = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return clean.slice(0, 12) || id.slice(0, 10).toUpperCase();
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((n) => parseInt(n, 10));
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

function formatTime12h(hhmm: string): string {
  const [hRaw, mRaw] = hhmm.split(":").map((n) => parseInt(n, 10));
  if (Number.isNaN(hRaw)) return hhmm;
  const suffix = hRaw >= 12 ? "PM" : "AM";
  const hour12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
  const mins = Number.isNaN(mRaw) || mRaw === 0 ? "" : `:${String(mRaw).padStart(2, "0")}`;
  return `${hour12}${mins} ${suffix}`;
}

function formatTimeRange(startTime: string, endTime: string): string {
  return `${formatTime12h(startTime)} – ${formatTime12h(endTime)}`;
}

function formatDaysLabel(days: number[]): string {
  if (days.length === 0) return "No days set";
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 5 && sorted[0] === 0 && sorted[4] === 4) return "Mon–Fri";
  if (sorted.length === 6 && sorted[0] === 0 && sorted[5] === 5) return "Mon–Sat";
  return sorted.map((d) => DAY_LABELS[d] || "").filter(Boolean).join(", ");
}

function parseDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [0, 1, 2, 3, 4];
  const valid = raw
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 5);
  return valid.length > 0 ? Array.from(new Set(valid)).sort((a, b) => a - b) : [];
}

function parseScheduleTextDefault(text?: string | null): {
  days: number[];
  startTime: string;
  endTime: string;
  status: "confirmed" | "tbd";
} {
  if (!text || !text.trim()) {
    return { days: [0, 1, 2, 3, 4], startTime: "18:00", endTime: "19:00", status: "tbd" };
  }
  const lower = text.toLowerCase();
  const days: number[] = [];
  if (lower.includes("mon–fri") || lower.includes("mon-fri")) {
    days.push(0, 1, 2, 3, 4);
  } else if (lower.includes("mon–sat") || lower.includes("mon-sat")) {
    days.push(0, 1, 2, 3, 4, 5);
  } else {
    if (lower.includes("mon")) days.push(0);
    if (lower.includes("tue")) days.push(1);
    if (lower.includes("wed")) days.push(2);
    if (lower.includes("thu")) days.push(3);
    if (lower.includes("fri")) days.push(4);
    if (lower.includes("sat")) days.push(5);
  }

  let startTime = "18:00";
  let endTime = "19:00";
  const m = text.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (m) {
    let h = parseInt(m[1], 10);
    const min = m[2] ? parseInt(m[2], 10) : 0;
    const ampm = m[3].toLowerCase();
    if (ampm === "pm" && h < 12) h += 12;
    if (ampm === "am" && h === 12) h = 0;
    startTime = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    const endH = Math.min(h + 1, 23);
    endTime = `${String(endH).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  }

  return {
    days: days.length > 0 ? days : [0, 1, 2, 3, 4],
    startTime,
    endTime,
    status: m ? "confirmed" : "tbd",
  };
}

/**
 * Ensures every non-archived internship_batch has a corresponding batch_schedule_series row.
 */
async function ensureSeriesRowsExist(): Promise<void> {
  const missing = await pool.query<{
    id: string;
    name: string;
    schedule_text: string | null;
    meeting_link: string | null;
  }>(`
    SELECT ib.id, ib.name, ib.schedule_text, ib.meeting_link
    FROM public.internship_batches ib
    LEFT JOIN public.batch_schedule_series bss ON bss.batch_id = ib.id
    WHERE ib.status != 'ARCHIVED' AND bss.id IS NULL
  `);

  for (const b of missing.rows) {
    const parsed = parseScheduleTextDefault(b.schedule_text);
    const seriesId = `sch_${crypto.randomBytes(6).toString("hex")}`;
    const meetingStatus = b.meeting_link ? "ready" : "not_linked";
    await pool.query(
      `INSERT INTO public.batch_schedule_series
         (id, batch_id, program, days, start_time, end_time, status, meeting_hook_status)
       VALUES ($1, $2, $3, $4::smallint[], $5, $6, $7, $8)
       ON CONFLICT (batch_id) DO NOTHING`,
      [seriesId, b.id, inferProgram(b.name), parsed.days, parsed.startTime, parsed.endTime, parsed.status, meetingStatus]
    );
  }
}

async function fetchFullSchedule(user: CustomRequest["user"]) {
  await ensureSeriesRowsExist();

  const isAdmin = isAdminUser(user);
  const uid = user?.id || "";

  let whereClause = `ib.status != 'ARCHIVED'`;
  const params: any[] = [];

  if (!isAdmin) {
    // Check if user is mentor/supervisor or student
    const role = String(user?.role || "").toUpperCase();
    const isMentor = ["MENTOR", "SUPERVISOR", "FACULTY_SUPERVISOR", "COLLEGE_COORDINATOR"].includes(role);
    if (isMentor) {
      params.push(uid);
      whereClause += ` AND (ib.mentor_id = $1 OR ib.supervisor_id = $1)`;
    } else {
      params.push(uid);
      whereClause += ` AND EXISTS (SELECT 1 FROM public.internship_batch_members ibm2 WHERE ibm2.batch_id = ib.id AND ibm2.user_id = $1)`;
    }
  }

  const seriesRes = await pool.query(
    `SELECT
       bss.id,
       ib.id AS "batchId",
       ib.name AS "batchName",
       bss.program,
       COALESCE(ib.mentor_id, '') AS "mentorId",
       COALESCE(u.name, 'Unassigned') AS "mentorName",
       COALESCE(cnt.student_count, 0)::int AS "studentCount",
       ib.capacity::int AS "capacity",
       ib.meeting_link AS "meetingLink",
       bss.days,
       bss.start_time AS "startTime",
       bss.end_time AS "endTime",
       bss.status,
       bss.previous_time_label AS "previousTimeLabel",
       bss.note,
       bss.meeting_hook_status AS "meetingHookStatus",
       bss.updated_at AS "updatedAt"
     FROM public.batch_schedule_series bss
     JOIN public.internship_batches ib ON ib.id = bss.batch_id
     LEFT JOIN public.users u ON u.id = ib.mentor_id
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS student_count
       FROM public.internship_batch_members ibm
       WHERE ibm.batch_id = ib.id
     ) cnt ON true
     WHERE ${whereClause}
     ORDER BY bss.start_time ASC, ib.name ASC`,
    params
  );

  const seriesIds = seriesRes.rows.map((r: any) => r.id);
  const exceptionsBySeries = new Map<string, any[]>();
  const historyBySeries = new Map<string, any[]>();

  if (seriesIds.length > 0) {
    const [exRes, histRes] = await Promise.all([
      pool.query(
        `SELECT
           id,
           series_id AS "seriesId",
           exception_date AS "date",
           day_index::int AS "dayIndex",
           status,
           new_start_time AS "newStartTime",
           new_end_time AS "newEndTime",
           reason
         FROM public.batch_schedule_exceptions
         WHERE series_id = ANY($1::text[])
         ORDER BY exception_date ASC`,
        [seriesIds]
      ),
      pool.query(
        `SELECT
           id,
           series_id AS "seriesId",
           created_at AS "timestamp",
           actor_name AS "actor",
           summary
         FROM public.batch_schedule_history
         WHERE series_id = ANY($1::text[])
         ORDER BY created_at DESC`,
        [seriesIds]
      ),
    ]);

    for (const ex of exRes.rows) {
      const list = exceptionsBySeries.get(ex.seriesId) || [];
      list.push({
        id: ex.id,
        date: ex.date,
        dayIndex: ex.dayIndex,
        status: ex.status,
        ...(ex.newStartTime ? { newStartTime: ex.newStartTime } : {}),
        ...(ex.newEndTime ? { newEndTime: ex.newEndTime } : {}),
        ...(ex.reason ? { reason: ex.reason } : {}),
      });
      exceptionsBySeries.set(ex.seriesId, list);
    }

    for (const h of histRes.rows) {
      const list = historyBySeries.get(h.seriesId) || [];
      list.push({
        id: h.id,
        timestamp: h.timestamp,
        actor: h.actor,
        summary: h.summary,
      });
      historyBySeries.set(h.seriesId, list);
    }
  }

  const series = seriesRes.rows.map((r: any) => ({
    id: r.id,
    batchId: r.batchId,
    batchCode: makeBatchCode(r.batchName, r.batchId),
    batchName: r.batchName,
    program: r.program,
    mentorId: r.mentorId,
    mentorName: r.mentorName,
    studentCount: r.studentCount,
    capacity: r.capacity,
    days: Array.isArray(r.days) ? r.days.map((d: any) => Number(d)) : [],
    startTime: r.startTime,
    endTime: r.endTime,
    status: r.status,
    previousTimeLabel: r.previousTimeLabel || undefined,
    note: r.note || undefined,
    meetingLink: r.meetingLink || undefined,
    meetingHookStatus: r.meetingLink ? (r.meetingHookStatus === "live" ? "live" : "ready") : "not_linked",
    exceptions: exceptionsBySeries.get(r.id) || [],
    history: historyBySeries.get(r.id) || [],
    updatedAt: r.updatedAt,
  }));

  // Compute same-mentor overlapping conflicts
  const conflicts: Record<
    string,
    { seriesId: string; conflictingWithIds: string[]; overlappingDays: number[]; mentorName: string }
  > = {};
  const active = series.filter((s: any) => s.status !== "cancelled" && s.mentorId);
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      if (a.mentorId !== b.mentorId) continue;
      const overlappingDays = a.days.filter((d: number) => b.days.includes(d));
      if (overlappingDays.length === 0) continue;
      if (toMinutes(a.startTime) < toMinutes(b.endTime) && toMinutes(b.startTime) < toMinutes(a.endTime)) {
        const add = (src: any, other: any) => {
          if (!conflicts[src.id]) {
            conflicts[src.id] = {
              seriesId: src.id,
              conflictingWithIds: [other.id],
              overlappingDays: [...overlappingDays],
              mentorName: src.mentorName,
            };
          } else {
            if (!conflicts[src.id].conflictingWithIds.includes(other.id)) {
              conflicts[src.id].conflictingWithIds.push(other.id);
            }
            for (const d of overlappingDays) {
              if (!conflicts[src.id].overlappingDays.includes(d)) {
                conflicts[src.id].overlappingDays.push(d);
              }
            }
          }
        };
        add(a, b);
        add(b, a);
      }
    }
  }

  return { series, conflicts, source: "db" as const };
}

async function getSeriesForBatch(batchId: string) {
  await ensureSeriesRowsExist();
  const res = await pool.query(
    `SELECT bss.*, ib.name AS batch_name, ib.meeting_link
     FROM public.batch_schedule_series bss
     JOIN public.internship_batches ib ON ib.id = bss.batch_id
     WHERE bss.batch_id = $1
     LIMIT 1`,
    [batchId]
  );
  const row = res.rows[0];
  if (!row) throw new NotFoundError("Schedule series not found for this batch.");
  return row;
}

async function addHistory(seriesId: string, user: CustomRequest["user"], summary: string) {
  const id = `hist_${crypto.randomBytes(6).toString("hex")}`;
  const actorName = (user as any)?.name || (isAdminUser(user) ? "Admin" : "Mentor");
  await pool.query(
    `INSERT INTO public.batch_schedule_history (id, series_id, actor_user_id, actor_name, summary)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, seriesId, user?.id || null, actorName, summary]
  );
}

// GET /api/v2/schedule
v2ScheduleRouter.get(
  "/",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const data = await fetchFullSchedule(req.user);
    res.json(data);
  })
);

// PATCH /api/v2/schedule/:batchId/series
v2ScheduleRouter.patch(
  "/:batchId/series",
  blockDuringImpersonation("Update batch schedule"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId } = req.params;
    await assertBatchAccess(req.user, batchId);
    const existing = await getSeriesForBatch(batchId);

    const nextStart =
      typeof req.body?.startTime === "string" && req.body.startTime.trim()
        ? req.body.startTime.trim()
        : existing.start_time;
    const nextEnd =
      typeof req.body?.endTime === "string" && req.body.endTime.trim()
        ? req.body.endTime.trim()
        : existing.end_time;

    if (!TIME_RE.test(nextStart) || !TIME_RE.test(nextEnd)) {
      throw new ValidationError("Start and end time must be in 24h HH:MM format.");
    }
    if (toMinutes(nextEnd) <= toMinutes(nextStart)) {
      throw new ValidationError("End time must be after start time.");
    }

    const nextDays = req.body?.days !== undefined ? parseDays(req.body.days) : existing.days;
    if (nextDays.length === 0) {
      throw new ValidationError("Select at least one day (Mon–Sat).");
    }

    const rawStatus =
      typeof req.body?.status === "string" ? req.body.status.trim().toLowerCase() : existing.status;
    if (!VALID_STATUSES.has(rawStatus)) {
      throw new ValidationError("Invalid schedule status.");
    }

    const nextNote =
      req.body?.note !== undefined
        ? String(req.body.note || "").trim() || null
        : existing.note;

    const oldRange = formatTimeRange(existing.start_time, existing.end_time);
    const newRange = formatTimeRange(nextStart, nextEnd);
    const timeChanged = nextStart !== existing.start_time || nextEnd !== existing.end_time;
    const nextPrevLabel =
      req.body?.previousTimeLabel !== undefined
        ? req.body.previousTimeLabel || null
        : timeChanged
        ? oldRange
        : existing.previous_time_label;

    await pool.query(
      `UPDATE public.batch_schedule_series
       SET days = $1::smallint[],
           start_time = $2,
           end_time = $3,
           status = $4,
           previous_time_label = $5,
           note = $6,
           updated_at = NOW()
       WHERE id = $7`,
      [nextDays, nextStart, nextEnd, rawStatus, nextPrevLabel, nextNote, existing.id]
    );

    // Keep legacy internship_batches.schedule_text in sync
    const scheduleLabel = `${formatDaysLabel(nextDays)} · ${newRange} IST`;
    await pool.query(
      `UPDATE public.internship_batches SET schedule_text = $1, updated_at = NOW() WHERE id = $2`,
      [scheduleLabel, batchId]
    );

    const summary =
      typeof req.body?.historySummary === "string" && req.body.historySummary.trim()
        ? req.body.historySummary.trim()
        : rawStatus === "cancelled"
        ? `Cancelled batch series${nextNote ? ` (${nextNote})` : ""}`
        : rawStatus === "confirmed" && existing.status === "tbd"
        ? `Confirmed timing at ${newRange} IST (${formatDaysLabel(nextDays)})`
        : timeChanged
        ? `Updated series ${oldRange} → ${newRange} IST (${formatDaysLabel(nextDays)})${nextNote ? ` (${nextNote})` : ""}`
        : `Updated series status to ${rawStatus}${nextNote ? ` (${nextNote})` : ""}`;

    await addHistory(existing.id, req.user, summary);

    const data = await fetchFullSchedule(req.user);
    res.json(data);
  })
);

// POST /api/v2/schedule/:batchId/exceptions
v2ScheduleRouter.post(
  "/:batchId/exceptions",
  blockDuringImpersonation("Add schedule exception"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId } = req.params;
    await assertBatchAccess(req.user, batchId);
    const existing = await getSeriesForBatch(batchId);

    const date = String(req.body?.date || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new ValidationError("Valid exception date (YYYY-MM-DD) is required.");
    }
    const dayIndex = Number(req.body?.dayIndex);
    if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex > 5) {
      throw new ValidationError("dayIndex must be between 0 (Mon) and 5 (Sat).");
    }
    const status = String(req.body?.status || "rescheduled").trim().toLowerCase();
    if (status !== "rescheduled" && status !== "cancelled") {
      throw new ValidationError("Exception status must be 'rescheduled' or 'cancelled'.");
    }

    const newStartTime = req.body?.newStartTime ? String(req.body.newStartTime).trim() : null;
    const newEndTime = req.body?.newEndTime ? String(req.body.newEndTime).trim() : null;
    if (status === "rescheduled") {
      if (!newStartTime || !newEndTime || !TIME_RE.test(newStartTime) || !TIME_RE.test(newEndTime)) {
        throw new ValidationError("newStartTime and newEndTime (HH:MM) are required for rescheduled exception.");
      }
      if (toMinutes(newEndTime) <= toMinutes(newStartTime)) {
        throw new ValidationError("End time must be after start time.");
      }
    }

    const reason = String(req.body?.reason || "").trim() || null;
    const exId = `ex_${crypto.randomBytes(6).toString("hex")}`;

    await pool.query(
      `INSERT INTO public.batch_schedule_exceptions
         (id, series_id, exception_date, day_index, status, new_start_time, new_end_time, reason, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (series_id, exception_date)
       DO UPDATE SET
         day_index = EXCLUDED.day_index,
         status = EXCLUDED.status,
         new_start_time = EXCLUDED.new_start_time,
         new_end_time = EXCLUDED.new_end_time,
         reason = EXCLUDED.reason,
         created_by = EXCLUDED.created_by,
         created_at = NOW()`,
      [exId, existing.id, date, dayIndex, status, newStartTime, newEndTime, reason, req.user?.id || null]
    );

    if (status === "rescheduled") {
      await pool.query(
        `UPDATE public.batch_schedule_series
         SET status = 'rescheduled', updated_at = NOW()
         WHERE id = $1 AND status != 'cancelled'`,
        [existing.id]
      );
    }

    const summary =
      status === "cancelled"
        ? `Cancelled single session on ${date}${reason ? ` (${reason})` : ""}`
        : `Moved ${date} session to ${formatTimeRange(newStartTime!, newEndTime!)} IST${reason ? ` (${reason})` : ""}`;
    await addHistory(existing.id, req.user, summary);

    const data = await fetchFullSchedule(req.user);
    res.json(data);
  })
);

// DELETE /api/v2/schedule/:batchId/exceptions/:exceptionId
v2ScheduleRouter.delete(
  "/:batchId/exceptions/:exceptionId",
  blockDuringImpersonation("Remove schedule exception"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId, exceptionId } = req.params;
    await assertBatchAccess(req.user, batchId);
    const existing = await getSeriesForBatch(batchId);

    const del = await pool.query(
      `DELETE FROM public.batch_schedule_exceptions
       WHERE id = $1 AND series_id = $2
       RETURNING exception_date`,
      [exceptionId, existing.id]
    );
    if (!del.rows[0]) {
      throw new NotFoundError("Schedule exception not found.");
    }
    await addHistory(existing.id, req.user, `Reverted exception on ${del.rows[0].exception_date}`);

    const data = await fetchFullSchedule(req.user);
    res.json(data);
  })
);

// POST /api/v2/schedule/:batchId/link-meet
v2ScheduleRouter.post(
  "/:batchId/link-meet",
  blockDuringImpersonation("Link Google Meet to batch schedule"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const { batchId } = req.params;
    await assertBatchAccess(req.user, batchId);
    if (!isGoogleWorkspaceConfigured()) {
      throw new ValidationError("Google Workspace is not configured on this server.");
    }
    if (!isAdminUser(req.user)) {
      const check = await pool.query(`SELECT mentor_id FROM public.internship_batches WHERE id = $1`, [batchId]);
      if (check.rows[0]?.mentor_id !== req.user?.id) {
        throw new ForbiddenError("Only Admin or the assigned mentor can link Google Meet.");
      }
    }

    const existing = await getSeriesForBatch(batchId);
    const chosenHost = process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL || DEFAULT_MEET_HOST_POOL[0];
    const meetMeta = await createClassMeetSpace({
      hostEmail: chosenHost,
      accessType: "OPEN",
      autoRecord: true,
      autoTranscribe: true,
    });

    await pool.query(
      `UPDATE public.internship_batches SET meeting_link = $1, updated_at = NOW() WHERE id = $2`,
      [meetMeta.meetingUri, batchId]
    );
    await pool.query(
      `UPDATE public.batch_schedule_series SET meeting_hook_status = 'ready', updated_at = NOW() WHERE id = $1`,
      [existing.id]
    );
    await addHistory(existing.id, req.user, `Linked Google Meet (${meetMeta.meetingUri})`);

    const data = await fetchFullSchedule(req.user);
    res.json({ ...data, meetMeta });
  })
);
