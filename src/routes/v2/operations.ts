import crypto from "crypto";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { Router, Response } from "express";
import { pool } from "../../db";
import { NotFoundError, ValidationError } from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, blockDuringImpersonation, requireRole } from "../../middleware/auth";
import {
  buildStoredFileName,
  getFileStorageProvider,
  getStorageProviderForRecord,
  isStorageStrict,
} from "../../services/file-storage.service";
import { logbookService } from "../../services/logbook.service";
import {
  DEFAULT_MEET_HOST_POOL,
  MeetSpaceMeta,
  createClassMeetSpace,
  extractDriveFileId,
  extractMeetCodeFromUrl,
  isGoogleWorkspaceConfigured,
  syncMeetSpaceArtifacts,
  trashDriveFile,
} from "../../services/google-workspace.service";
import { cleanupTempFiles, parseMultipartToTempFiles } from "../../utils/multipart-upload";
import { STAFF_ROLES, assertBatchAccess, isAdminUser } from "./authz";

function getMeetMetaFromResources(resources: unknown): MeetSpaceMeta | null {
  if (!Array.isArray(resources)) return null;
  const hit = resources.find(
    (r: any) => r && typeof r === "object" && r.type === "GOOGLE_MEET_META"
  );
  return (hit as MeetSpaceMeta) || null;
}

function upsertMeetMetaInResources(resources: unknown, meta: MeetSpaceMeta): unknown[] {
  const arr = Array.isArray(resources) ? resources : [];
  const filtered = arr.filter(
    (r: any) => !(r && typeof r === "object" && r.type === "GOOGLE_MEET_META")
  );
  return [...filtered, meta];
}

export const v2OperationsRouter: Router = Router({ mergeParams: true });

v2OperationsRouter.use(requireRole([...STAFF_ROLES]));

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "item"}-${crypto.randomBytes(4).toString("hex")}`;
}

function safeHttpUrl(raw: unknown): string | null {
  const str = String(raw || "").trim();
  if (!str) return null;
  if (/^https?:\/\//i.test(str)) return str;
  if (/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(str)) return `https://${str}`;
  throw new ValidationError("URL must start with http:// or https://");
}

async function ensurePathwayModule(pathwayId: string, batchName: string): Promise<string> {
  const existing = await pool.query<{ module_id: string }>(
    `SELECT cm.module_id
     FROM public.pathway_courses pc
     JOIN public.course_modules cm ON cm.course_id = pc.course_id
     WHERE pc.pathway_id = $1
     ORDER BY pc.position ASC, cm.position ASC
     LIMIT 1`,
    [pathwayId]
  );
  if (existing.rows[0]?.module_id) return existing.rows[0].module_id;

  const courseRes = await pool.query<{ course_id: string }>(
    `SELECT course_id FROM public.pathway_courses WHERE pathway_id = $1 ORDER BY position ASC LIMIT 1`,
    [pathwayId]
  );
  let courseId = courseRes.rows[0]?.course_id;
  if (!courseId) {
    courseId = `crs_${crypto.randomBytes(6).toString("hex")}`;
    await pool.query(
      `INSERT INTO public.courses (id, title, slug, description, status, is_active)
       VALUES ($1, $2, $3, $4, 'PUBLISHED', true)`,
      [courseId, `${batchName} Course`, slugify(`${batchName}-course`), `Cohort curriculum for ${batchName}`]
    );
    await pool.query(
      `INSERT INTO public.pathway_courses (pathway_id, course_id, position) VALUES ($1, $2, 1) ON CONFLICT DO NOTHING`,
      [pathwayId, courseId]
    );
  }

  const moduleId = `mod_${crypto.randomBytes(6).toString("hex")}`;
  await pool.query(
    `INSERT INTO public.modules (id, title, slug, description, status, is_active)
     VALUES ($1, $2, $3, $4, 'PUBLISHED', true)`,
    [moduleId, "Cohort Resources & Sessions", slugify(`${batchName}-module`), `Content module for ${batchName}`]
  );
  await pool.query(
    `INSERT INTO public.course_modules (course_id, module_id, position) VALUES ($1, $2, 1) ON CONFLICT DO NOTHING`,
    [courseId, moduleId]
  );
  return moduleId;
}

async function ensureBatchPathwayId(batchId: string): Promise<{ pathwayId: string; name: string }> {
  const res = await pool.query<{ id: string; name: string; pathway_id: string | null }>(
    `SELECT id, name, pathway_id FROM public.internship_batches WHERE id = $1 LIMIT 1`,
    [batchId]
  );
  const row = res.rows[0];
  if (!row) throw new NotFoundError("Batch not found.");
  if (row.pathway_id) return { pathwayId: row.pathway_id, name: row.name };

  const pathwayId = `pwy_${crypto.randomBytes(6).toString("hex")}`;
  await pool.query(
    `INSERT INTO public.pathways (id, title, slug, description, status, is_active)
     VALUES ($1, $2, $3, $4, 'PUBLISHED', true)`,
    [pathwayId, `${row.name} Track`, slugify(`${row.name}-track`), `Default track for ${row.name}`]
  );
  await pool.query(
    `UPDATE public.internship_batches SET pathway_id = $1, updated_at = NOW() WHERE id = $2`,
    [pathwayId, batchId]
  );
  return { pathwayId, name: row.name };
}

async function attachLessonToModule(moduleId: string, lessonId: string): Promise<void> {
  const posRes = await pool.query<{ next_pos: number }>(
    `SELECT COALESCE(MAX(position), 0)::int + 1 AS next_pos FROM public.module_lessons WHERE module_id = $1`,
    [moduleId]
  );
  await pool.query(
    `INSERT INTO public.module_lessons (module_id, lesson_id, position) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [moduleId, lessonId, posRes.rows[0]?.next_pos || 1]
  );
}

// GET /api/v2/batches/:batchId/lectures
v2OperationsRouter.get(
  "/lectures",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      return res.json({ lectures: [] });
    }

    const result = await pool.query(
      `SELECT
         l.id,
         l.title,
         'LECTURE' AS type,
         l.description,
         COALESCE(l.duration_minutes, 0) * 60 AS "durationSeconds",
         l.duration_minutes AS "durationMinutes",
         l.meeting_link AS "classLink",
         l.video_url AS "videoUrl",
         l.video_status AS "videoStatus",
         l.scheduled_at AS "scheduledAt",
         l.status,
         l.created_at AS "createdAt",
         l.lesson_resources AS "lessonResources",
         (lt.id IS NOT NULL) AS "hasTranscript",
         LEFT(lt.normalized_text, 220) AS "transcriptSummary"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       LEFT JOIN LATERAL (
         SELECT t.id, t.normalized_text
         FROM public.lesson_transcripts t
         WHERE t.lesson_id = l.id AND t.is_active = true
         ORDER BY t.version DESC
         LIMIT 1
       ) lt ON true
       WHERE pc.pathway_id = $1
         AND l.is_active = true
         AND l.assignment_attachment IS NULL
         AND (
           (l.video_url IS NOT NULL AND BTRIM(l.video_url) <> '')
           OR (l.meeting_link IS NOT NULL AND BTRIM(l.meeting_link) <> '')
           OR l.video_status = 'PENDING'
           OR l.video_provider = 'PENDING'
         )
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId]
    );
    const lectures = result.rows.map((row: any) => {
      const { lessonResources, ...rest } = row;
      return {
        ...rest,
        meetMeta: getMeetMetaFromResources(lessonResources),
      };
    });
    res.json({ lectures });
  })
);

// POST /api/v2/batches/:batchId/lectures/generate-meet — Pre-generate a Google Meet link for the Schedule form
v2OperationsRouter.post(
  "/lectures/generate-meet",
  blockDuringImpersonation("Generate Google Meet link"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    if (!isGoogleWorkspaceConfigured()) {
      throw new ValidationError("Google Workspace is not configured on this server.");
    }
    const chosenHost =
      (typeof req.body?.hostEmail === "string" && req.body.hostEmail.trim()) ||
      process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL ||
      DEFAULT_MEET_HOST_POOL[0];
    const meetMeta = await createClassMeetSpace({
      hostEmail: chosenHost,
      accessType: "OPEN",
      autoRecord: true,
      autoTranscribe: true,
    });
    res.json({ meetMeta });
  })
);

// POST /api/v2/batches/:batchId/lectures
v2OperationsRouter.post(
  "/lectures",
  blockDuringImpersonation("Schedule lecture"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const title = String(req.body?.title || "").trim();
    if (!title) throw new ValidationError("Lecture title is required.");

    let rawClassLink = safeHttpUrl(req.body?.classLink || req.body?.meetingLink) || null;
    const rawUrl = safeHttpUrl(req.body?.videoUrl) || null;
    const description = String(req.body?.description || "").trim() || null;
    const durationMinutes = Math.min(Math.max(Math.round(Number(req.body?.durationMinutes) || 60), 5), 480);
    let scheduledAt: string | null = null;
    if (req.body?.scheduledAt) {
      const d = new Date(String(req.body.scheduledAt));
      if (!Number.isNaN(d.getTime())) scheduledAt = d.toISOString();
    } else if (req.body?.date) {
      const rawDate = String(req.body.date).trim();
      const rawTime = String(req.body?.time || "").trim();
      let hh = 18;
      let mm = 0;
      const m12 = rawTime.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
      const m24 = rawTime.match(/^(\d{1,2}):(\d{2})$/);
      if (m12) {
        let h = parseInt(m12[1], 10);
        const min = parseInt(m12[2] || "0", 10);
        const mer = m12[3].toLowerCase();
        if (mer === "pm" && h < 12) h += 12;
        if (mer === "am" && h === 12) h = 0;
        if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
          hh = h;
          mm = min;
        }
      } else if (m24) {
        const h = parseInt(m24[1], 10);
        const min = parseInt(m24[2], 10);
        if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
          hh = h;
          mm = min;
        }
      }
      const d = new Date(`${rawDate}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+05:30`);
      if (!Number.isNaN(d.getTime())) scheduledAt = d.toISOString();
    }
    const status = String(req.body?.status || "PUBLISHED").toUpperCase() === "DRAFT" ? "DRAFT" : "PUBLISHED";

    const autoCreateMeet = req.body?.autoCreateMeet !== false;
    const requestedHost = typeof req.body?.hostEmail === "string" ? req.body.hostEmail.trim() : "";
    const incomingMeetMeta =
      req.body?.meetMeta &&
      typeof req.body.meetMeta === "object" &&
      req.body.meetMeta.type === "GOOGLE_MEET_META" &&
      req.body.meetMeta.spaceName
        ? (req.body.meetMeta as MeetSpaceMeta)
        : null;

    let meetMeta: MeetSpaceMeta | null = null;
    if (incomingMeetMeta && (!rawClassLink || rawClassLink === incomingMeetMeta.meetingUri)) {
      meetMeta = incomingMeetMeta;
      rawClassLink = incomingMeetMeta.meetingUri;
    } else if (!rawClassLink && autoCreateMeet) {
      if (!isGoogleWorkspaceConfigured()) {
        throw new ValidationError("Google Workspace is not configured on this server.");
      }
      const chosenHost = requestedHost || process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL || DEFAULT_MEET_HOST_POOL[0];
      meetMeta = await createClassMeetSpace({
        hostEmail: chosenHost,
        accessType: "OPEN",
        autoRecord: true,
        autoTranscribe: true,
      });
      rawClassLink = meetMeta.meetingUri;
    }

    const resourcesPayload = meetMeta ? [meetMeta] : [];
    const { pathwayId, name } = await ensureBatchPathwayId(req.params.batchId);
    const moduleId = await ensurePathwayModule(pathwayId, name);
    const lessonId = `les_${crypto.randomBytes(6).toString("hex")}`;

    await pool.query(
      `INSERT INTO public.lessons
         (id, title, slug, description, meeting_link, video_url, video_provider, video_status, duration_minutes, scheduled_at, status, is_active, lesson_resources)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, $12::jsonb)`,
      [
        lessonId,
        title,
        slugify(title),
        description,
        rawClassLink,
        rawUrl,
        rawUrl ? "YOUTUBE" : "PENDING",
        rawUrl ? "READY" : "PENDING",
        durationMinutes,
        scheduledAt,
        status,
        JSON.stringify(resourcesPayload),
      ]
    );
    await attachLessonToModule(moduleId, lessonId);

    res.status(201).json({
      lecture: {
        id: lessonId,
        title,
        type: "LECTURE",
        description,
        durationSeconds: durationMinutes * 60,
        durationMinutes,
        classLink: rawClassLink,
        videoUrl: rawUrl,
        videoStatus: rawUrl ? "READY" : "PENDING",
        scheduledAt,
        status,
        hasTranscript: false,
        transcriptSummary: null,
        meetMeta,
        createdAt: new Date().toISOString(),
      },
    });
  })
);

// POST /api/v2/batches/:batchId/lectures/:lectureId/sync-meet — Pull recording, transcript & attendance from Meet API v2
v2OperationsRouter.post(
  "/lectures/:lectureId/sync-meet",
  blockDuringImpersonation("Sync Google Meet artifacts"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      throw new NotFoundError("Lecture not found in this batch.");
    }
    const { lectureId } = req.params;
    const ownsRes = await pool.query(
      `SELECT l.id, l.title, l.description, l.duration_minutes, l.meeting_link, l.video_url, l.video_provider, l.video_status, l.scheduled_at, l.status, l.lesson_resources, l.created_at
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       WHERE pc.pathway_id = $1 AND l.id = $2 AND l.is_active = true
       LIMIT 1`,
      [batch.pathwayId, lectureId]
    );
    const existing = ownsRes.rows[0];
    if (!existing) {
      throw new NotFoundError("Lecture not found in this batch.");
    }

    const prevMeta = getMeetMetaFromResources(existing.lesson_resources);
    const meetingUri = prevMeta?.meetingUri || existing.meeting_link || null;
    const meetingCode = prevMeta?.meetingCode || extractMeetCodeFromUrl(meetingUri);
    const hostEmail =
      (typeof req.body?.hostEmail === "string" && req.body.hostEmail.trim()) ||
      prevMeta?.hostEmail ||
      process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL ||
      DEFAULT_MEET_HOST_POOL[0];

    if (!prevMeta?.spaceName && !meetingCode) {
      throw new ValidationError("No Google Meet link or space is attached to this lecture.");
    }

    const sync = await syncMeetSpaceArtifacts({
      spaceName: prevMeta?.spaceName || null,
      meetingCode,
      meetingUri,
      hostEmail,
    });

    const nextMeta: MeetSpaceMeta = {
      type: "GOOGLE_MEET_META",
      spaceName: sync.spaceName,
      meetingUri: meetingUri || (meetingCode ? `https://meet.google.com/${meetingCode}` : ""),
      meetingCode,
      hostEmail: sync.hostEmail,
      accessType: prevMeta?.accessType || "OPEN",
      autoRecord: prevMeta?.autoRecord ?? true,
      autoTranscribe: prevMeta?.autoTranscribe ?? true,
      conferenceRecordId: sync.conferenceRecordId,
      conferenceCount: sync.conferenceCount,
      recordingState: sync.recordingState,
      recordingUrl: sync.recordingUrl,
      transcriptState: sync.transcriptState,
      transcriptUrl: sync.transcriptUrl,
      participants: sync.participants,
      lastSyncedAt: sync.lastSyncedAt,
    };

    const nextResources = upsertMeetMetaInResources(existing.lesson_resources, nextMeta);
    const nextVideoUrl = sync.recordingUrl || existing.video_url || null;
    const nextVideoProvider = sync.recordingUrl ? "GOOGLE_DRIVE" : existing.video_provider || "PENDING";
    const nextVideoStatus = sync.recordingUrl ? "READY" : existing.video_status || "PENDING";

    const upd = await pool.query(
      `UPDATE public.lessons
       SET video_url = $1,
           video_provider = $2,
           video_status = $3,
           lesson_resources = $4::jsonb,
           video_updated_at = CASE WHEN $5::text IS NOT NULL THEN NOW() ELSE video_updated_at END,
           updated_at = NOW()
       WHERE id = $6
       RETURNING
         id,
         title,
         'LECTURE' AS type,
         description,
         COALESCE(duration_minutes, 0) * 60 AS "durationSeconds",
         duration_minutes AS "durationMinutes",
         meeting_link AS "classLink",
         video_url AS "videoUrl",
         video_status AS "videoStatus",
         scheduled_at AS "scheduledAt",
         status,
         created_at AS "createdAt"`,
      [
        nextVideoUrl,
        nextVideoProvider,
        nextVideoStatus,
        JSON.stringify(nextResources),
        sync.recordingUrl,
        lectureId,
      ]
    );

    res.json({
      synced: true,
      lecture: { ...upd.rows[0], meetMeta: nextMeta },
      meetSync: sync,
    });
  })
);

// Cooldown guard so repeated Join clicks don't spawn duplicate bot browsers for the same lecture
const recentBotTriggers = new Map<string, number>();
const BOT_TRIGGER_COOLDOWN_MS = 3 * 60 * 1000;

// POST /api/v2/batches/:batchId/lectures/:lectureId/trigger-bot — Spawn Host-Trigger Bot (Join -> Trigger -> Leave)
v2OperationsRouter.post(
  "/lectures/:lectureId/trigger-bot",
  blockDuringImpersonation("Trigger Google Meet host bot"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      throw new NotFoundError("Lecture not found in this batch.");
    }
    const { lectureId } = req.params;
    const ownsRes = await pool.query(
      `SELECT l.id, l.meeting_link, l.lesson_resources
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       WHERE pc.pathway_id = $1 AND l.id = $2 AND l.is_active = true
       LIMIT 1`,
      [batch.pathwayId, lectureId]
    );
    const existing = ownsRes.rows[0];
    if (!existing) {
      throw new NotFoundError("Lecture not found in this batch.");
    }

    const prevMeta = getMeetMetaFromResources(existing.lesson_resources);
    const meetUrl = prevMeta?.meetingUri || existing.meeting_link || "";
    if (!/^https:\/\/meet\.google\.com\//i.test(meetUrl)) {
      throw new ValidationError("No valid Google Meet URL found for this lecture.");
    }

    const force = req.body?.force === true;
    const lastTriggeredAt = recentBotTriggers.get(lectureId) || 0;
    if (!force && Date.now() - lastTriggeredAt < BOT_TRIGGER_COOLDOWN_MS) {
      return res.json({
        triggered: false,
        skipped: true,
        meetUrl,
        message: "Host bot was already triggered recently for this lecture.",
      });
    }

    const staySec = Math.min(Math.max(Math.round(Number(req.body?.staySec) || 15), 5), 120);
    const botUrl = (process.env.MEET_BOT_SERVICE_URL || "").trim().replace(/\/+$/, "");
    if (botUrl) {
      recentBotTriggers.set(lectureId, Date.now());
      try {
        const r = await fetch(`${botUrl}/trigger`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-bot-secret": (process.env.MEET_BOT_SECRET || "").trim(),
          },
          body: JSON.stringify({ meetUrl, staySec }),
        });
        const data = await r.json();
        return res.status(r.status).json(data);
      } catch (err: any) {
        return res.status(502).json({
          triggered: false,
          error: `Cannot reach EC2 bot service: ${err?.message || "network error"}`,
        });
      }
    }

    const headless = req.body?.headless === false ? "false" : "true";
    const profileDir =
      process.env.MEET_BOT_PROFILE_DIR ||
      (process.platform === "win32"
        ? "C:/secrets/gws-bot-profile"
        : path.resolve(process.cwd(), ".secrets/gws-bot-profile"));

    if (!fs.existsSync(profileDir)) {
      throw new ValidationError(
        `Bot Chrome profile not found at ${profileDir}. Run "npm run meet:bot:login" once to sign in to ajay.mokta@unisole.org.`
      );
    }

    recentBotTriggers.set(lectureId, Date.now());

    const scriptPath = path.resolve(process.cwd(), "src/scripts/meet-host-bot.ts");
    const npxBin = process.platform === "win32" ? "npx.cmd" : "npx";
    const child = spawn(
      npxBin,
      ["tsx", scriptPath, `--url=${meetUrl}`, `--stay=${staySec}`, `--headless=${headless}`],
      {
        cwd: process.cwd(),
        detached: true,
        stdio: "ignore",
        shell: process.platform === "win32",
      }
    );
    child.unref();

    res.json({
      triggered: true,
      pid: child.pid || null,
      meetUrl,
      staySec,
      headless: headless === "true",
      message: "Host bot auto-joining in background (Join -> Trigger Recording -> Leave).",
    });
  })
);

// PATCH /api/v2/batches/:batchId/lectures/:lectureId — Update lecture details, live classLink, or post-class videoUrl
v2OperationsRouter.patch(
  "/lectures/:lectureId",
  blockDuringImpersonation("Update lecture"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      throw new NotFoundError("Lecture not found in this batch.");
    }
    const { lectureId } = req.params;
    const ownsRes = await pool.query(
      `SELECT l.id, l.title, l.description, l.duration_minutes, l.meeting_link, l.video_url, l.video_provider, l.video_status, l.scheduled_at, l.status
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       WHERE pc.pathway_id = $1 AND l.id = $2 AND l.is_active = true
       LIMIT 1`,
      [batch.pathwayId, lectureId]
    );
    const existing = ownsRes.rows[0];
    if (!existing) {
      throw new NotFoundError("Lecture not found in this batch.");
    }

    const nextTitle =
      req.body?.title !== undefined
        ? String(req.body.title || "").trim() || existing.title
        : existing.title;
    const nextDesc =
      req.body?.description !== undefined
        ? String(req.body.description || "").trim() || null
        : existing.description;
    const nextDuration =
      req.body?.durationMinutes !== undefined
        ? Math.min(Math.max(Math.round(Number(req.body.durationMinutes) || 60), 5), 480)
        : existing.duration_minutes;

    let nextClassLink: string | null = existing.meeting_link;
    if (req.body?.classLink !== undefined || req.body?.meetingLink !== undefined) {
      const rawCl = req.body?.classLink !== undefined ? req.body.classLink : req.body.meetingLink;
      const trimmedCl = typeof rawCl === "string" ? rawCl.trim() : "";
      if (trimmedCl) {
        const parsedCl = safeHttpUrl(trimmedCl);
        if (!parsedCl) throw new ValidationError("Enter a valid http:// or https:// class link.");
        nextClassLink = parsedCl;
      } else {
        nextClassLink = null;
      }
    }

    let nextUrl: string | null = existing.video_url;
    let nextProvider: string = existing.video_provider || "PENDING";
    let nextVideoStatus: string = existing.video_status || "PENDING";
    if (req.body?.videoUrl !== undefined) {
      const rawInput = req.body.videoUrl;
      const trimmed = typeof rawInput === "string" ? rawInput.trim() : "";
      if (trimmed) {
        const parsedUrl = safeHttpUrl(trimmed);
        if (!parsedUrl) throw new ValidationError("Enter a valid http:// or https:// video link.");
        nextUrl = parsedUrl;
        nextProvider = "YOUTUBE";
        nextVideoStatus = "READY";
      } else {
        nextUrl = null;
        nextProvider = "PENDING";
        nextVideoStatus = "PENDING";
      }
    }

    let nextScheduledAt: string | null = existing.scheduled_at;
    if (req.body?.scheduledAt !== undefined) {
      if (!req.body.scheduledAt) {
        nextScheduledAt = null;
      } else {
        const d = new Date(String(req.body.scheduledAt));
        if (!Number.isNaN(d.getTime())) nextScheduledAt = d.toISOString();
      }
    }

    const upd = await pool.query(
      `UPDATE public.lessons
       SET title = $1,
           description = $2,
           duration_minutes = $3,
           meeting_link = $4,
           video_url = $5,
           video_provider = $6,
           video_status = $7,
           scheduled_at = $8,
           video_updated_at = NOW(),
           updated_at = NOW()
       WHERE id = $9
       RETURNING
         id,
         title,
         'LECTURE' AS type,
         description,
         COALESCE(duration_minutes, 0) * 60 AS "durationSeconds",
         duration_minutes AS "durationMinutes",
         meeting_link AS "classLink",
         video_url AS "videoUrl",
         video_status AS "videoStatus",
         scheduled_at AS "scheduledAt",
         status,
         created_at AS "createdAt"`,
      [
        nextTitle,
        nextDesc,
        nextDuration,
        nextClassLink,
        nextUrl,
        nextProvider,
        nextVideoStatus,
        nextScheduledAt,
        lectureId,
      ]
    );

    res.json({ lecture: upd.rows[0] });
  })
);

// DELETE /api/v2/batches/:batchId/lectures/:lectureId — Soft-delete lecture
v2OperationsRouter.delete(
  "/lectures/:lectureId",
  blockDuringImpersonation("Delete lecture"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) throw new NotFoundError("Lecture not found in this batch.");
    const upd = await pool.query(
      `UPDATE public.lessons l
       SET is_active = false, updated_at = NOW()
       WHERE l.id = $1
         AND EXISTS (
           SELECT 1
           FROM public.module_lessons ml
           JOIN public.course_modules cm ON cm.module_id = ml.module_id
           JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
           WHERE ml.lesson_id = l.id AND pc.pathway_id = $2
         )
       RETURNING l.id, l.video_url, l.lesson_resources`,
      [req.params.lectureId, batch.pathwayId]
    );
    const deleted = upd.rows[0];
    if (!deleted) throw new NotFoundError("Lecture not found in this batch.");

    // Safely move linked Drive recording/transcript to Drive Trash (30-day recovery window)
    const meta = getMeetMetaFromResources(deleted.lesson_resources);
    const recId = extractDriveFileId(meta?.recordingUrl || deleted.video_url);
    const trId = extractDriveFileId(meta?.transcriptUrl);
    if (recId) {
      void trashDriveFile(recId, meta?.hostEmail).catch(() => {});
    }
    if (trId) {
      void trashDriveFile(trId, meta?.hostEmail).catch(() => {});
    }

    res.json({ success: true });
  })
);

// GET /api/v2/batches/:batchId/lectures/:lectureId/transcript
v2OperationsRouter.get(
  "/lectures/:lectureId/transcript",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      throw new NotFoundError("Transcript not found for this batch.");
    }
    const { lectureId } = req.params;
    const result = await pool.query(
      `SELECT lt.id, lt.lesson_id AS "lessonId", lt.version, lt.language,
              lt.normalized_text AS "normalizedText", lt.segments,
              lt.word_count AS "wordCount", lt.processing_status AS "processingStatus",
              lt.created_at AS "createdAt"
       FROM public.lesson_transcripts lt
       JOIN public.module_lessons ml ON ml.lesson_id = lt.lesson_id
       JOIN public.course_modules cm ON cm.module_id = ml.module_id
       JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
       WHERE lt.lesson_id = $1 AND pc.pathway_id = $2 AND lt.is_active = true
       ORDER BY lt.version DESC
       LIMIT 1`,
      [lectureId, batch.pathwayId]
    );
    if (!result.rows[0]) {
      throw new NotFoundError("Transcript not found for this lecture.");
    }
    res.json({ transcript: result.rows[0] });
  })
);

const TRANSCRIPT_ALLOWED_EXTS = new Set([".txt", ".md", ".vtt", ".srt"]);
const TRANSCRIPT_MAX_BYTES = 5 * 1024 * 1024;
const MATERIAL_MAX_BYTES = 25 * 1024 * 1024;
const MATERIAL_EXECUTABLE_EXTS = new Set([
  ".exe", ".sh", ".bat", ".cmd", ".msi", ".dll", ".ps1", ".vbs", ".app", ".bin", ".com", ".scr", ".jar",
]);
const MATERIAL_ALLOWED_EXTS = new Set([
  ".pdf", ".ppt", ".pptx", ".doc", ".docx", ".txt", ".md", ".csv",
  ".xls", ".xlsx", ".json", ".zip", ".png", ".jpg", ".jpeg", ".webp",
  ".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".c", ".cpp", ".sql", ".html", ".css", ".mp4",
]);

function parseUploadedTranscriptText(raw: string, ext: string): string {
  const cleaned = raw.replace(/^\uFEFF/, "");
  if (ext === ".vtt" || ext === ".srt") {
    return cleaned
      .split(/\r?\n/)
      .map((ln) => ln.trim())
      .filter((ln) => {
        if (!ln) return false;
        if (ln.toUpperCase() === "WEBVTT") return false;
        if (/^\d+$/.test(ln)) return false;
        if (/^\d{1,2}:\d{2}(:\d{2})?[.,]\d{3}\s*-->\s*/.test(ln)) return false;
        if (/^(NOTE|STYLE|REGION)\b/i.test(ln)) return false;
        return true;
      })
      .join("\n");
  }
  return cleaned;
}

function inferMaterialFormat(ext: string, explicit?: string): string {
  if (explicit && ["PDF", "SLIDES", "CODE", "VIDEO", "DOCUMENT"].includes(explicit.toUpperCase())) {
    return explicit.toUpperCase();
  }
  if (ext === ".pdf") return "PDF";
  if ([".ppt", ".pptx"].includes(ext)) return "SLIDES";
  if ([".mp4"].includes(ext)) return "VIDEO";
  if ([".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".c", ".cpp", ".sql", ".html", ".css", ".json", ".zip"].includes(ext)) {
    return "CODE";
  }
  return "DOCUMENT";
}

async function saveTranscriptVersion(
  lectureId: string,
  userId: string,
  rawText: string,
  language: string
) {
  const lines = rawText.split(/\r?\n/).map((ln) => ln.trim()).filter(Boolean);
  if (lines.length === 0) throw new ValidationError("Transcript text is required.");
  const normalizedText = lines.join("\n");
  const wordCount = normalizedText.split(/\s+/).filter(Boolean).length;
  const tokenEstimate = Math.max(1, Math.round(wordCount * 1.35));
  const contentHash = crypto.createHash("sha256").update(normalizedText).digest("hex");
  const segments = lines.map((text, idx) => ({ start: idx * 15, end: (idx + 1) * 15, text }));

  const verRes = await pool.query<{ next_ver: number }>(
    `SELECT COALESCE(MAX(version), 0)::int + 1 AS next_ver FROM public.lesson_transcripts WHERE lesson_id = $1`,
    [lectureId]
  );
  const version = verRes.rows[0]?.next_ver || 1;
  const id = `tr_${crypto.randomBytes(8).toString("hex")}`;

  await pool.query("BEGIN");
  try {
    await pool.query(
      `UPDATE public.lesson_transcripts SET is_active = false WHERE lesson_id = $1 AND is_active = true`,
      [lectureId]
    );
    await pool.query(
      `INSERT INTO public.lesson_transcripts
         (id, lesson_id, version, is_active, source_format, language, raw_text, normalized_text, segments, content_hash, token_estimate, word_count, processing_status, created_by)
       VALUES ($1, $2, $3, true, 'TXT', $4, $5, $6, $7::jsonb, $8, $9, $10, 'COMPLETED', $11)`,
      [
        id,
        lectureId,
        version,
        language,
        rawText,
        normalizedText,
        JSON.stringify(segments),
        contentHash,
        tokenEstimate,
        wordCount,
        userId,
      ]
    );
    await pool.query("COMMIT");
  } catch (err) {
    await pool.query("ROLLBACK");
    throw err;
  }

  return {
    id,
    lessonId: lectureId,
    version,
    language,
    normalizedText,
    segments,
    wordCount,
    processingStatus: "COMPLETED",
    createdAt: new Date().toISOString(),
  };
}

// POST /api/v2/batches/:batchId/lectures/:lectureId/transcript — Upload / replace active transcript
v2OperationsRouter.post(
  "/lectures/:lectureId/transcript",
  blockDuringImpersonation("Upload transcript"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      throw new NotFoundError("Lecture not found for this batch.");
    }
    const { lectureId } = req.params;
    const lecCheck = await pool.query(
      `SELECT l.id
       FROM public.lessons l
       JOIN public.module_lessons ml ON ml.lesson_id = l.id
       JOIN public.course_modules cm ON cm.module_id = ml.module_id
       JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
       WHERE l.id = $1 AND pc.pathway_id = $2
       LIMIT 1`,
      [lectureId, batch.pathwayId]
    );
    if (!lecCheck.rows[0]) {
      throw new NotFoundError("Lecture not found in this batch.");
    }

    const rawText = String(req.body?.text || req.body?.rawText || "").trim();
    if (!rawText) throw new ValidationError("Transcript text is required.");
    const language = String(req.body?.language || "en").trim().slice(0, 16) || "en";
    const transcript = await saveTranscriptVersion(lectureId, req.user!.id, rawText, language);
    res.status(201).json({ transcript });
  })
);

// DELETE /api/v2/batches/:batchId/lectures/:lectureId/transcript — Remove active transcript
v2OperationsRouter.delete(
  "/lectures/:lectureId/transcript",
  blockDuringImpersonation("Remove transcript"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      throw new NotFoundError("Lecture not found for this batch.");
    }
    const { lectureId } = req.params;
    const lecCheck = await pool.query(
      `SELECT l.id
       FROM public.lessons l
       JOIN public.module_lessons ml ON ml.lesson_id = l.id
       JOIN public.course_modules cm ON cm.module_id = ml.module_id
       JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
       WHERE l.id = $1 AND pc.pathway_id = $2
       LIMIT 1`,
      [lectureId, batch.pathwayId]
    );
    if (!lecCheck.rows[0]) {
      throw new NotFoundError("Lecture not found in this batch.");
    }

    await pool.query(
      `UPDATE public.lesson_transcripts SET is_active = false WHERE lesson_id = $1 AND is_active = true`,
      [lectureId]
    );
    res.json({ success: true });
  })
);

// POST /api/v2/batches/:batchId/lectures/:lectureId/transcript/upload — Multipart local file upload (.txt, .md, .vtt, .srt)
v2OperationsRouter.post(
  "/lectures/:lectureId/transcript/upload",
  blockDuringImpersonation("Upload transcript file"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      throw new NotFoundError("Lecture not found for this batch.");
    }
    const { lectureId } = req.params;
    const lecCheck = await pool.query(
      `SELECT l.id
       FROM public.lessons l
       JOIN public.module_lessons ml ON ml.lesson_id = l.id
       JOIN public.course_modules cm ON cm.module_id = ml.module_id
       JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
       WHERE l.id = $1 AND pc.pathway_id = $2
       LIMIT 1`,
      [lectureId, batch.pathwayId]
    );
    if (!lecCheck.rows[0]) {
      throw new NotFoundError("Lecture not found in this batch.");
    }

    const parsed = await parseMultipartToTempFiles(req, {
      maxFiles: 1,
      maxTotalBytes: TRANSCRIPT_MAX_BYTES,
      validateFile: (originalName) => {
        const ext = path.extname(originalName || "").toLowerCase();
        if (!TRANSCRIPT_ALLOWED_EXTS.has(ext)) {
          return { ok: false, error: `Unsupported transcript file (${ext || "unknown"}). Allowed: .txt, .md, .vtt, .srt.` };
        }
        return { ok: true, maxFileBytes: TRANSCRIPT_MAX_BYTES };
      },
    });
    try {
      const file = parsed.files[0];
      if (!file) throw new ValidationError("Transcript file is required.");
      const ext = path.extname(file.originalName || "").toLowerCase();
      const raw = fs.readFileSync(file.tempPath, "utf8");
      const text = parseUploadedTranscriptText(raw, ext).trim();
      if (!text) throw new ValidationError("Uploaded transcript file is empty.");
      const language = String(parsed.fields.language || "en").trim().slice(0, 16) || "en";
      const transcript = await saveTranscriptVersion(lectureId, req.user!.id, text, language);
      res.status(201).json({ transcript });
    } finally {
      cleanupTempFiles(parsed.files);
    }
  })
);

// GET /api/v2/batches/:batchId/materials
v2OperationsRouter.get(
  "/materials",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      return res.json({ materials: [] });
    }

    const result = await pool.query(
      `SELECT
         l.id,
         l.title,
         COALESCE(NULLIF(UPPER(mr.items->0->>'type'), ''), 'DOCUMENT') AS type,
         l.description,
         l.content,
         mr.items AS resources,
         l.created_at AS "createdAt"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       CROSS JOIN LATERAL (
         SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb) AS items
         FROM jsonb_array_elements(COALESCE(l.lesson_resources, '[]'::jsonb)) elem
         WHERE COALESCE(UPPER(elem->>'type'), '') <> 'GOOGLE_MEET_META'
       ) mr
       WHERE pc.pathway_id = $1
         AND l.is_active = true
         AND l.assignment_attachment IS NULL
         AND l.deadline_at IS NULL
         AND (
           jsonb_array_length(mr.items) > 0
           OR (
             l.content IS NOT NULL AND BTRIM(l.content) <> ''
             AND (l.video_url IS NULL OR BTRIM(l.video_url) = '')
             AND (l.meeting_link IS NULL OR BTRIM(l.meeting_link) = '')
           )
         )
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId]
    );
    res.json({ materials: result.rows });
  })
);

// POST /api/v2/batches/:batchId/materials
v2OperationsRouter.post(
  "/materials",
  blockDuringImpersonation("Upload study material"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const title = String(req.body?.title || "").trim();
    if (!title) throw new ValidationError("Material title is required.");

    const format = String(req.body?.type || "PDF").trim().toUpperCase();
    const resourceUrl = safeHttpUrl(req.body?.url);
    const content = String(req.body?.content || req.body?.description || "").trim() || null;

    if (!resourceUrl && !content) {
      throw new ValidationError("Provide either a resource URL or notes content.");
    }

    const resources = resourceUrl
      ? [{ title, url: resourceUrl, type: format }]
      : [];

    const { pathwayId, name } = await ensureBatchPathwayId(req.params.batchId);
    const moduleId = await ensurePathwayModule(pathwayId, name);
    const lessonId = `les_${crypto.randomBytes(6).toString("hex")}`;

    await pool.query(
      `INSERT INTO public.lessons
         (id, title, slug, description, content, video_url, video_provider, video_status, status, is_active, lesson_resources)
       VALUES ($1, $2, $3, $4, $5, NULL, 'YOUTUBE', 'NONE', 'PUBLISHED', true, $6::jsonb)`,
      [lessonId, title, slugify(title), content, content || title, JSON.stringify(resources)]
    );
    await attachLessonToModule(moduleId, lessonId);

    res.status(201).json({
      material: {
        id: lessonId,
        title,
        type: format,
        description: content,
        content: content || title,
        resources,
        createdAt: new Date().toISOString(),
      },
    });
  })
);

// POST /api/v2/batches/:batchId/materials/upload — Multipart local file upload (stored via Drive/local provider)
v2OperationsRouter.post(
  "/materials/upload",
  blockDuringImpersonation("Upload study material file"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const parsed = await parseMultipartToTempFiles(req, {
      maxFiles: 1,
      maxTotalBytes: MATERIAL_MAX_BYTES,
      validateFile: (originalName) => {
        const ext = path.extname(originalName || "").toLowerCase();
        if (MATERIAL_EXECUTABLE_EXTS.has(ext) || !MATERIAL_ALLOWED_EXTS.has(ext)) {
          return {
            ok: false,
            error: `Unsupported file type (${ext || "unknown"}). Allowed: PDF, Slides, Docs, TXT, MD, CSV, Excel, Images, Code, ZIP, MP4.`,
          };
        }
        return { ok: true, maxFileBytes: MATERIAL_MAX_BYTES };
      },
    });

    try {
      const file = parsed.files[0];
      if (!file) throw new ValidationError("Please choose a file to upload.");
      const ext = path.extname(file.originalName || "").toLowerCase();
      const title = String(parsed.fields.title || "").trim() || path.basename(file.originalName, ext) || "Study Material";
      const format = inferMaterialFormat(ext, parsed.fields.type);
      const content = String(parsed.fields.content || parsed.fields.description || "").trim() || null;

      const { pathwayId, name } = await ensureBatchPathwayId(req.params.batchId);
      const moduleId = await ensurePathwayModule(pathwayId, name);
      const lessonId = `les_${crypto.randomBytes(6).toString("hex")}`;

      let storage = getFileStorageProvider();
      const storedBase = buildStoredFileName(title, file.originalName);
      let folderId: string;
      let uploaded: Awaited<ReturnType<typeof storage.uploadFile>>;
      try {
        folderId = await storage.ensureFolder(["study-materials", req.params.batchId]);
        uploaded = await storage.uploadFile({
          folderId,
          fileName: storedBase,
          mimeType: file.mimeType || "application/octet-stream",
          sizeBytes: file.sizeBytes,
          stream: fs.createReadStream(file.tempPath),
        });
      } catch (err: any) {
        if (storage.mode === "gdrive" && !isStorageStrict() && /OAuth|401|Drive|token/i.test(String(err?.message || ""))) {
          storage = getStorageProviderForRecord("local");
          folderId = await storage.ensureFolder(["study-materials", req.params.batchId]);
          uploaded = await storage.uploadFile({
            folderId,
            fileName: storedBase,
            mimeType: file.mimeType || "application/octet-stream",
            sizeBytes: file.sizeBytes,
            stream: fs.createReadStream(file.tempPath),
          });
        } else {
          throw err;
        }
      }

      const resources = [
        {
          title,
          url: `/api/v2/materials/${lessonId}/file`,
          type: format,
          provider: storage.mode,
          fileId: uploaded.fileId,
          storedName: uploaded.storedName,
          originalName: file.originalName,
          mime: file.mimeType || "application/octet-stream",
          size: uploaded.sizeBytes || file.sizeBytes,
        },
      ];

      await pool.query(
        `INSERT INTO public.lessons
           (id, title, slug, description, content, video_url, video_provider, video_status, status, is_active, lesson_resources)
         VALUES ($1, $2, $3, $4, $5, NULL, 'YOUTUBE', 'NONE', 'PUBLISHED', true, $6::jsonb)`,
        [lessonId, title, slugify(title), content, content || title, JSON.stringify(resources)]
      );
      await attachLessonToModule(moduleId, lessonId);

      res.status(201).json({
        material: {
          id: lessonId,
          title,
          type: format,
          description: content,
          content: content || title,
          resources: resources.map(({ fileId: _f, provider: _p, ...pub }) => pub),
          createdAt: new Date().toISOString(),
        },
      });
    } finally {
      cleanupTempFiles(parsed.files);
    }
  })
);

// DELETE /api/v2/batches/:batchId/materials/:materialId — Soft-delete study material
v2OperationsRouter.delete(
  "/materials/:materialId",
  blockDuringImpersonation("Delete study material"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) throw new NotFoundError("Material not found in this batch.");
    const upd = await pool.query(
      `UPDATE public.lessons l
       SET is_active = false, updated_at = NOW()
       WHERE l.id = $1
         AND EXISTS (
           SELECT 1
           FROM public.module_lessons ml
           JOIN public.course_modules cm ON cm.module_id = ml.module_id
           JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
           WHERE ml.lesson_id = l.id AND pc.pathway_id = $2
         )
       RETURNING l.id`,
      [req.params.materialId, batch.pathwayId]
    );
    if (!upd.rows[0]) throw new NotFoundError("Material not found in this batch.");
    res.json({ success: true });
  })
);

// GET /api/v2/batches/:batchId/assignments
v2OperationsRouter.get(
  "/assignments",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      return res.json({ assignments: [] });
    }

    const result = await pool.query(
      `SELECT
         l.id,
         l.title,
         'ASSIGNMENT' AS type,
         l.description,
         l.deadline_at AS "deadlineAt",
         l.assignment_attachment AS "assignmentAttachment",
         COALESCE(NULLIF(l.assignment_attachment->>'maxMarks', '')::int, 100) AS "maxMarks",
         l.assignment_attachment->>'url' AS "attachmentUrl",
         l.created_at AS "createdAt",
         COUNT(las.id)::int AS "submissionCount"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       LEFT JOIN public.lesson_assignment_submissions las
         ON las.assignment_id = l.id
         AND las.student_id IN (
           SELECT user_id FROM public.internship_batch_members WHERE batch_id = $2
         )
       WHERE pc.pathway_id = $1
         AND l.is_active = true
         AND (
           l.assignment_attachment IS NOT NULL
           OR l.deadline_at IS NOT NULL
           OR EXISTS (
             SELECT 1 FROM public.lesson_assignment_submissions s2
             WHERE s2.assignment_id = l.id
           )
         )
       GROUP BY l.id, cm.position, ml.position
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId, batch.id]
    );
    res.json({ assignments: result.rows });
  })
);

// POST /api/v2/batches/:batchId/assignments
v2OperationsRouter.post(
  "/assignments",
  blockDuringImpersonation("Create assignment"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const title = String(req.body?.title || "").trim();
    if (!title) throw new ValidationError("Assignment title is required.");

    const description = String(req.body?.description || "").trim() || "Complete and submit your work link.";
    const dueDateStr = String(req.body?.dueDate || "").trim();
    const deadlineAt = dueDateStr ? new Date(`${dueDateStr}T23:59:00.000Z`).toISOString() : null;
    const attachmentUrl = safeHttpUrl(req.body?.attachmentUrl);
    const attachment = {
      title: `${title} Brief`,
      url: attachmentUrl || null,
      maxMarks: Math.max(10, Number(req.body?.maxMarks) || 100),
    };

    const { pathwayId, name } = await ensureBatchPathwayId(req.params.batchId);
    const moduleId = await ensurePathwayModule(pathwayId, name);
    const lessonId = `les_${crypto.randomBytes(6).toString("hex")}`;

    await pool.query(
      `INSERT INTO public.lessons
         (id, title, slug, description, content, video_url, video_provider, video_status, status, is_active, assignment_attachment, deadline_at, lesson_resources)
       VALUES ($1, $2, $3, $4, $4, NULL, 'YOUTUBE', 'NONE', 'PUBLISHED', true, $5::jsonb, $6, '[]'::jsonb)`,
      [lessonId, title, slugify(title), description, JSON.stringify(attachment), deadlineAt]
    );
    await attachLessonToModule(moduleId, lessonId);

    res.status(201).json({
      assignment: {
        id: lessonId,
        title,
        type: "ASSIGNMENT",
        description,
        deadlineAt,
        maxMarks: attachment.maxMarks,
        attachmentUrl: attachment.url,
        submissionCount: 0,
        createdAt: new Date().toISOString(),
      },
    });
  })
);

// GET /api/v2/batches/:batchId/submissions — All submissions for students in batch (scoped to batch pathway)
v2OperationsRouter.get(
  "/submissions",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) {
      return res.json({ submissions: [] });
    }
    const result = await pool.query(
      `SELECT
         las.id,
         las.assignment_id AS "assignmentId",
         las.student_id AS "studentId",
         COALESCE(u.name, 'Student') AS "studentName",
         u.university_roll_number AS "rollNumber",
         las.text,
         las.links,
         las.files,
         las.marks::float AS marks,
         las.review_status AS "reviewStatus",
         las.admin_comment AS "adminComment",
         las.created_at AS "submittedAt"
       FROM public.lesson_assignment_submissions las
       JOIN public.internship_batch_members ibm
         ON ibm.user_id = las.student_id AND ibm.batch_id = $1
       JOIN public.users u ON u.id = las.student_id
       WHERE EXISTS (
         SELECT 1
         FROM public.pathway_courses pc
         JOIN public.course_modules cm ON cm.course_id = pc.course_id
         JOIN public.module_lessons ml ON ml.module_id = cm.module_id
         WHERE pc.pathway_id = $2
           AND ml.lesson_id = las.assignment_id
       )
       ORDER BY las.updated_at DESC`,
      [req.params.batchId, batch.pathwayId]
    );
    res.json({ submissions: result.rows });
  })
);

// DELETE /api/v2/batches/:batchId/materials/:materialId — Soft-delete study material
v2OperationsRouter.delete(
  "/materials/:materialId",
  blockDuringImpersonation("Delete study material"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const batch = await assertBatchAccess(req.user, req.params.batchId);
    if (!batch.pathwayId) throw new NotFoundError("Material not found in this batch.");
    const upd = await pool.query(
      `UPDATE public.lessons l
       SET is_active = false, updated_at = NOW()
       WHERE l.id = $1
         AND EXISTS (
           SELECT 1
           FROM public.module_lessons ml
           JOIN public.course_modules cm ON cm.module_id = ml.module_id
           JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
           WHERE ml.lesson_id = l.id AND pc.pathway_id = $2
         )
       RETURNING l.id`,
      [req.params.materialId, batch.pathwayId]
    );
    if (!upd.rows[0]) throw new NotFoundError("Material not found in this batch.");
    res.json({ success: true });
  })
);

// GET /api/v2/batches/:batchId/assignments/:assignmentId/submissions
v2OperationsRouter.get(
  "/assignments/:assignmentId/submissions",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const { batchId, assignmentId } = req.params;
    const result = await pool.query(
      `SELECT
         las.id,
         las.assignment_id AS "assignmentId",
         las.student_id AS "studentId",
         COALESCE(u.name, 'Student') AS "studentName",
         u.university_roll_number AS "rollNumber",
         las.text,
         las.links,
         las.files,
         las.marks::float AS marks,
         las.review_status AS "reviewStatus",
         las.admin_comment AS "adminComment",
         las.created_at AS "submittedAt"
       FROM public.lesson_assignment_submissions las
       JOIN public.internship_batch_members ibm
         ON ibm.user_id = las.student_id AND ibm.batch_id = $1
       JOIN public.users u ON u.id = las.student_id
       WHERE las.assignment_id = $2
       ORDER BY las.updated_at DESC`,
      [batchId, assignmentId]
    );
    res.json({ submissions: result.rows });
  })
);

// PATCH /api/v2/batches/:batchId/submissions/:submissionId/review
v2OperationsRouter.patch(
  "/submissions/:submissionId/review",
  blockDuringImpersonation("Submission review"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const { batchId, submissionId } = req.params;
    const reviewStatus = String(req.body?.reviewStatus || "").trim().toUpperCase();
    const adminComment =
      typeof req.body?.adminComment === "string" ? req.body.adminComment.trim() : null;

    if (!["APPROVED", "REVISION_REQUESTED", "REJECTED", "NOT_REVIEWED"].includes(reviewStatus)) {
      throw new ValidationError("Invalid reviewStatus.");
    }

    let marks: number | null | undefined = undefined;
    if (req.body?.marks !== undefined) {
      if (req.body.marks === null || req.body.marks === "") {
        marks = null;
      } else {
        const parsedMarks = Number(req.body.marks);
        if (!Number.isFinite(parsedMarks) || parsedMarks < 0 || parsedMarks > 500) {
          throw new ValidationError("marks must be a number between 0 and 500.");
        }
        marks = parsedMarks;
      }
    }

    const upd =
      marks !== undefined
        ? await pool.query(
            `UPDATE public.lesson_assignment_submissions las
             SET review_status = $1,
                 admin_comment = $2,
                 marks = $3,
                 reviewed_by = $4,
                 reviewed_at = NOW(),
                 updated_at = NOW()
             WHERE las.id = $5
               AND EXISTS (
                 SELECT 1 FROM public.internship_batch_members ibm
                 WHERE ibm.batch_id = $6 AND ibm.user_id = las.student_id
               )
             RETURNING las.id, las.review_status AS "reviewStatus", las.admin_comment AS "adminComment", las.marks::float AS marks`,
            [reviewStatus, adminComment, marks, req.user!.id, submissionId, batchId]
          )
        : await pool.query(
            `UPDATE public.lesson_assignment_submissions las
             SET review_status = $1,
                 admin_comment = $2,
                 reviewed_by = $3,
                 reviewed_at = NOW(),
                 updated_at = NOW()
             WHERE las.id = $4
               AND EXISTS (
                 SELECT 1 FROM public.internship_batch_members ibm
                 WHERE ibm.batch_id = $5 AND ibm.user_id = las.student_id
               )
             RETURNING las.id, las.review_status AS "reviewStatus", las.admin_comment AS "adminComment", las.marks::float AS marks`,
            [reviewStatus, adminComment, req.user!.id, submissionId, batchId]
          );
    if (!upd.rows[0]) {
      throw new NotFoundError("Submission not found in this batch.");
    }
    res.json({ submission: upd.rows[0] });
  })
);

// GET /api/v2/batches/:batchId/logbooks — Reuse logbookService (redact studentPhone for non-admin mentors)
v2OperationsRouter.get(
  "/logbooks",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const admin = isAdminUser(req.user);
    const data = await logbookService.listReviewEntries({
      batchId: req.params.batchId,
      status: typeof req.query.status === "string" ? (req.query.status as any) : undefined,
      userId: typeof req.query.studentId === "string" ? req.query.studentId : undefined,
    });
    res.json({
      entries: admin
        ? data.entries
        : data.entries.map((e) => ({ ...e, studentPhone: null })),
    });
  })
);

// PATCH /api/v2/batches/:batchId/logbooks/:entryId/verify
v2OperationsRouter.patch(
  "/logbooks/:entryId/verify",
  blockDuringImpersonation("Logbook verification"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    if (!isAdminUser(req.user)) {
      await logbookService.assertMentorOwnsEntry(req.user!.id, req.params.entryId);
    }
    const result = await logbookService.verifyEntry(req.user!.id, req.params.entryId, req.body);
    res.json(result);
  })
);
