import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { Router } from "express";
import { z } from "zod";
import { pool } from "../../db";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest } from "../../middleware/auth";
import {
  getFileStorageProvider,
  getStorageProviderForRecord,
} from "../../services/file-storage.service";
import { generateStructuredWithFallback } from "../../services/llm";
import {
  generateTitleAndNoteFromTranscript,
  getTeamTasksBusinessContext,
  invalidateTeamTasksBusinessContextCache,
  summarizeUpdateTranscript,
  transcribeAudioWithGeminiFallback,
} from "../../services/team-tasks-context.service";
import { isAdminUser } from "./authz";

export const v2TeamTasksRouter: Router = Router();

const LOCAL_AUDIO_DIR = path.resolve(process.cwd(), "uploads", "team-tasks-audio");

const AiBreakdownSchema = z.object({
  polishedTitle: z.string().min(1).max(240),
  subtasks: z.array(z.string().min(1).max(200)).min(1).max(6),
});

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

function assertAdmin(req: CustomRequest): void {
  if (!isAdminUser(req.user)) {
    throw new ForbiddenError("Admin access required.");
  }
}

function normalizeDueDate(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const s = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new ValidationError("dueDate must be in YYYY-MM-DD format.");
  }
  const parsed = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError("Invalid dueDate value.");
  }
  return s;
}

function inferBucket(isDone: boolean, assigneeId: string | null): "active" | "inbox" | "done" {
  if (isDone) return "done";
  return assigneeId ? "active" : "inbox";
}

function mimeToExt(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes("mp4") || m.includes("m4a")) return "m4a";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("wav")) return "wav";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  return "webm";
}

function decodeBase64Audio(base64Input: string): Buffer {
  const cleaned = base64Input.includes(",")
    ? base64Input.slice(base64Input.indexOf(",") + 1)
    : base64Input;
  const buf = Buffer.from(cleaned, "base64");
  if (buf.length === 0) {
    throw new ValidationError("Empty audio payload.");
  }
  // 10 MB safety cap
  if (buf.length > 10 * 1024 * 1024) {
    throw new ValidationError("Audio file too large (max 10 MB).");
  }
  return buf;
}

async function transcribeWithGroqIfConfigured(
  buffer: Buffer,
  mimeType: string,
  filename: string
): Promise<{ text: string | null; status: "ready" | "none" | "failed"; error?: string | null }> {
  const apiKey = (process.env.GROQ_API_KEY || "").trim();
  if (!apiKey) {
    return { text: null, status: "none", error: null };
  }

  try {
    const rawBaseUrl = (process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1")
      .trim()
      .replace(/\/+$/, "");
    // Normalize if env var is set to bare "https://api.groq.com" without "/openai/v1"
    const baseUrl =
      rawBaseUrl.endsWith("/openai/v1")
        ? rawBaseUrl
        : rawBaseUrl.includes("api.groq.com") && !rawBaseUrl.includes("/openai")
        ? `${rawBaseUrl}/openai/v1`
        : rawBaseUrl;
    const cleanMime = String(mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
    const form = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], { type: cleanMime });
    form.append("file", blob, filename);
    form.append("model", process.env.GROQ_WHISPER_MODEL || "whisper-large-v3-turbo");
    form.append("response_format", "json");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let resp: Response;
    try {
      resp = await fetch(`${baseUrl}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => "");
      const detail = `groq:${resp.status} ${errBody.slice(0, 140)}`;
      console.warn("[team-tasks] Groq Whisper transcription failed:", {
        status: resp.status,
        mimeType: cleanMime,
        filename,
        message: errBody.slice(0, 260),
      });
      return { text: null, status: "failed", error: detail };
    }
    const data = (await resp.json()) as { text?: string };
    const text = (data.text || "").trim();
    return text
      ? { text, status: "ready", error: null }
      : { text: null, status: "none", error: "groq:empty_transcript" };
  } catch (err: any) {
    const msg = err?.name === "AbortError" ? "groq:timeout" : `groq:${String(err?.message || err).slice(0, 120)}`;
    console.warn("[team-tasks] Groq Whisper error:", err);
    return { text: null, status: "failed", error: msg };
  }
}

async function storeAudioAndInsertRow(params: {
  audioBase64: string;
  mimeType?: string;
  durationSec?: number;
  skipSyncTranscription?: boolean;
}): Promise<{ id: string; record: any; buffer: Buffer; mimeType: string; filename: string }> {
  const mimeType = String(params.mimeType || "audio/webm").trim().slice(0, 100);
  const durationSec = Math.max(0, Math.round(Number(params.durationSec) || 0));
  const buffer = decodeBase64Audio(params.audioBase64);
  const audioId = makeId("aud");
  const ext = mimeToExt(mimeType);
  const filename = `${audioId}.${ext}`;

  let storageProvider = "local";
  let storageKey = filename;

  // Prefer configured cloud storage provider; gracefully fall back to local disk for dev
  try {
    const provider = getFileStorageProvider();
    if (provider && provider.mode !== "local") {
      const folderId = await provider.ensureFolder(["team-tasks-audio"]);
      const uploaded = await provider.uploadFile({
        folderId,
        fileName: filename,
        mimeType,
        sizeBytes: buffer.length,
        stream: Readable.from(buffer),
      });
      storageProvider = provider.mode;
      storageKey = uploaded.fileId;
    } else {
      fs.mkdirSync(LOCAL_AUDIO_DIR, { recursive: true });
      fs.writeFileSync(path.join(LOCAL_AUDIO_DIR, filename), buffer);
    }
  } catch (storageErr) {
    console.warn("[team-tasks] Cloud audio upload failed, falling back to local disk:", storageErr);
    fs.mkdirSync(LOCAL_AUDIO_DIR, { recursive: true });
    fs.writeFileSync(path.join(LOCAL_AUDIO_DIR, filename), buffer);
    storageProvider = "local";
    storageKey = filename;
  }

  let tx: { text: string | null; status: "ready" | "none" | "failed" | "processing"; error?: string | null } = {
    text: null,
    status: "processing",
    error: null,
  };
  let transcribedAt: string | null = null;
  if (!params.skipSyncTranscription) {
    tx = await transcribeWithGroqIfConfigured(buffer, mimeType, filename);
    if (tx.status !== "ready") {
      const fallbackTx = await transcribeAudioWithGeminiFallback(buffer, mimeType);
      if (fallbackTx.status === "ready") {
        tx = fallbackTx;
      } else {
        tx = {
          text: null,
          status: tx.status === "none" ? fallbackTx.status : "failed",
          error: [tx.error, fallbackTx.error].filter(Boolean).join(" || ").slice(0, 480) || null,
        };
      }
    }
    transcribedAt = tx.status === "ready" ? new Date().toISOString() : null;
  }

  const insertRes = await pool.query(
    `INSERT INTO public.team_task_v2_audio (
       id, storage_provider, storage_key, mime_type, duration_sec, size_bytes,
       transcript, transcript_status, transcribed_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING
       id,
       storage_key AS "storageKey",
       storage_provider AS "storageProvider",
       mime_type AS "mimeType",
       duration_sec AS "durationSec",
       size_bytes AS "sizeBytes",
       transcript,
       transcript_status AS "transcriptStatus",
       transcript_error AS "transcriptError",
       transcribed_at AS "transcribedAt",
       created_at AS "createdAt"`,
    [
      audioId,
      storageProvider,
      storageKey,
      mimeType,
      durationSec,
      buffer.length,
      tx.text,
      tx.status,
      transcribedAt,
    ]
  );

  return { id: audioId, record: insertRes.rows[0], buffer, mimeType, filename };
}

/**
 * Background fire-and-forget voice pipeline so POST /tasks responds in <500ms
 * and never triggers 504 Gateway Timeouts.
 */
async function processVoiceTaskInBackground(params: {
  taskId: string;
  audioId: string;
  buffer: Buffer;
  mimeType: string;
  filename: string;
  rawTitle: string;
  rawNote: string | null;
}): Promise<void> {
  try {
    let tx = await transcribeWithGroqIfConfigured(
      params.buffer,
      params.mimeType,
      params.filename
    );
    if (tx.status !== "ready") {
      const fallbackTx = await transcribeAudioWithGeminiFallback(
        params.buffer,
        params.mimeType
      );
      if (fallbackTx.status === "ready") {
        tx = fallbackTx;
      } else {
        tx = {
          text: null,
          status: tx.status === "none" ? fallbackTx.status : "failed",
          error: [tx.error, fallbackTx.error].filter(Boolean).join(" || ").slice(0, 480) || null,
        };
      }
    }

    const txError = tx.status === "ready" ? null : tx.error || null;
    const transcribedAt = tx.status === "ready" ? new Date().toISOString() : null;
    await pool.query(
      `UPDATE public.team_task_v2_audio
       SET transcript = $2, transcript_status = $3, transcript_error = $4, transcribed_at = $5
       WHERE id = $1`,
      [params.audioId, tx.text, tx.status, txError, transcribedAt]
    );

    if (tx.status === "ready" && tx.text) {
      const draft = await generateTitleAndNoteFromTranscript({
        transcript: tx.text,
        existingTitle: params.rawTitle || null,
        existingNote: params.rawNote || null,
      });

      let nextTitle: string | null = null;
      let nextNote: string | null = null;

      if (draft) {
        if (!params.rawTitle && draft.title) {
          nextTitle = draft.title;
        }
        if (!params.rawNote && draft.note) {
          nextNote = draft.note;
        } else if (params.rawNote && draft.note && !params.rawNote.includes(draft.note)) {
          nextNote = `${params.rawNote}\n\n${draft.note}`;
        }
      } else if (!params.rawNote) {
        nextNote = tx.text;
      }

      if (nextTitle || nextNote) {
        await pool.query(
          `UPDATE public.team_task_v2_tasks
           SET title = COALESCE($2, title),
               note = COALESCE($3, note),
               updated_at = now()
           WHERE id = $1`,
          [params.taskId, nextTitle, nextNote]
        );
        invalidateTeamTasksBusinessContextCache();
      }
    }
  } catch (err) {
    console.warn("[team-tasks] Background voice processing failed:", err);
    await pool
      .query(
        `UPDATE public.team_task_v2_audio SET transcript_status = 'failed' WHERE id = $1`,
        [params.audioId]
      )
      .catch(() => { });
  }
}

async function loadStoredAudioBuffer(
  storageProvider: string,
  storageKey: string
): Promise<Buffer> {
  if (storageProvider === "local") {
    const safeName = path.basename(String(storageKey));
    const filePath = path.join(LOCAL_AUDIO_DIR, safeName);
    if (!fs.existsSync(filePath)) {
      throw new NotFoundError("Audio file missing on disk.");
    }
    return fs.readFileSync(filePath);
  }
  const storage = getStorageProviderForRecord(storageProvider, storageKey);
  const streamed = await storage.streamFile(storageKey);
  const chunks: Buffer[] = [];
  for await (const chunk of streamed.stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function processVoiceUpdateInBackground(params: {
  updateId: string;
  taskId: string;
  audioId: string;
  buffer: Buffer;
  mimeType: string;
  filename: string;
  rawText: string | null;
}): Promise<void> {
  try {
    let tx = await transcribeWithGroqIfConfigured(
      params.buffer,
      params.mimeType,
      params.filename
    );
    if (tx.status !== "ready") {
      const fallbackTx = await transcribeAudioWithGeminiFallback(
        params.buffer,
        params.mimeType
      );
      if (fallbackTx.status === "ready") {
        tx = fallbackTx;
      } else {
        tx = {
          text: null,
          status: tx.status === "none" ? fallbackTx.status : "failed",
          error: [tx.error, fallbackTx.error].filter(Boolean).join(" || ").slice(0, 480) || null,
        };
      }
    }

    const txError = tx.status === "ready" ? null : tx.error || null;
    const transcribedAt = tx.status === "ready" ? new Date().toISOString() : null;
    await pool.query(
      `UPDATE public.team_task_v2_audio
       SET transcript = $2, transcript_status = $3, transcript_error = $4, transcribed_at = $5
       WHERE id = $1`,
      [params.audioId, tx.text, tx.status, txError, transcribedAt]
    );

    if (tx.status === "ready" && tx.text) {
      const taskRes = await pool.query<{ title: string }>(
        `SELECT title FROM public.team_task_v2_tasks WHERE id = $1 LIMIT 1`,
        [params.taskId]
      );
      const summarized = await summarizeUpdateTranscript({
        transcript: tx.text,
        taskTitle: taskRes.rows[0]?.title || null,
      });
      const aiText = summarized?.summary || tx.text;
      const nextText = params.rawText
        ? params.rawText.includes(aiText)
          ? params.rawText
          : `${params.rawText}\n\n${aiText}`
        : aiText;

      await pool.query(
        `UPDATE public.team_task_v2_updates
         SET text = $2, updated_at = now()
         WHERE id = $1`,
        [params.updateId, nextText]
      );
      await pool.query(
        `UPDATE public.team_task_v2_tasks SET updated_at = now() WHERE id = $1`,
        [params.taskId]
      );
    }
  } catch (err) {
    console.warn("[team-tasks] Background voice update processing failed:", err);
    await pool
      .query(
        `UPDATE public.team_task_v2_audio SET transcript_status = 'failed' WHERE id = $1`,
        [params.audioId]
      )
      .catch(() => { });
  }
}

function serializeAudioRow(row: any) {
  if (!row || !row.id) return undefined;
  return {
    id: row.id,
    storageKey: row.storageKey,
    mimeType: row.mimeType,
    durationSec: Number(row.durationSec) || 0,
    sizeBytes: Number(row.sizeBytes) || 0,
    transcript: row.transcript || undefined,
    transcriptStatus: row.transcriptStatus || "none",
    transcriptError: row.transcriptError || undefined,
    transcribedAt: row.transcribedAt ? new Date(row.transcribedAt).toISOString() : undefined,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

function serializeTaskRows(
  taskRows: any[],
  subtaskRows: any[],
  updateRows: any[],
  audioMap: Map<string, any>
) {
  const subsByTask = new Map<string, any[]>();
  for (const s of subtaskRows) {
    const list = subsByTask.get(s.taskId) || [];
    list.push({
      id: s.id,
      taskId: s.taskId,
      title: s.title,
      isDone: Boolean(s.isDone),
      sortOrder: Number(s.sortOrder) || 0,
      createdAt: new Date(s.createdAt).toISOString(),
      updatedAt: new Date(s.updatedAt).toISOString(),
      completedAt: s.completedAt ? new Date(s.completedAt).toISOString() : undefined,
    });
    subsByTask.set(s.taskId, list);
  }

  const updByTask = new Map<string, any[]>();
  for (const u of updateRows) {
    const list = updByTask.get(u.taskId) || [];
    list.push({
      id: u.id,
      taskId: u.taskId,
      authorId: u.authorId,
      text: u.text || undefined,
      audio: u.audioId ? serializeAudioRow(audioMap.get(u.audioId)) : undefined,
      createdAt: new Date(u.createdAt).toISOString(),
      updatedAt: new Date(u.updatedAt).toISOString(),
    });
    updByTask.set(u.taskId, list);
  }

  return taskRows.map((t) => ({
    id: t.id,
    title: t.title,
    note: t.note || undefined,
    assigneeId: t.assigneeId || null,
    createdById: t.createdById,
    bucket: t.bucket,
    isDone: Boolean(t.isDone),
    sortOrder: Number(t.sortOrder) || 0,
    dueDate: t.dueDate ? String(t.dueDate).slice(0, 10) : undefined,
    audio: t.audioId ? serializeAudioRow(audioMap.get(t.audioId)) : undefined,
    subtasks: subsByTask.get(t.id) || [],
    updates: updByTask.get(t.id) || [],
    createdAt: new Date(t.createdAt).toISOString(),
    updatedAt: new Date(t.updatedAt).toISOString(),
    completedAt: t.completedAt ? new Date(t.completedAt).toISOString() : undefined,
  }));
}

async function fetchFullBoardState() {
  const [membersRes, tasksRes, subtasksRes, updatesRes, audioRes] = await Promise.all([
    pool.query(`
      SELECT
        id,
        name,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM public.team_task_v2_members
      ORDER BY created_at ASC
    `),
    pool.query(`
      SELECT
        id,
        title,
        note,
        assignee_id AS "assigneeId",
        created_by_id AS "createdById",
        bucket,
        is_done AS "isDone",
        sort_order AS "sortOrder",
        due_date::text AS "dueDate",
        audio_id AS "audioId",
        created_at AS "createdAt",
        updated_at AS "updatedAt",
        completed_at AS "completedAt"
      FROM public.team_task_v2_tasks
      ORDER BY sort_order ASC, created_at ASC
    `),
    pool.query(`
      SELECT
        id,
        task_id AS "taskId",
        title,
        is_done AS "isDone",
        sort_order AS "sortOrder",
        created_at AS "createdAt",
        updated_at AS "updatedAt",
        completed_at AS "completedAt"
      FROM public.team_task_v2_subtasks
      ORDER BY sort_order ASC, created_at ASC
    `),
    pool.query(`
      SELECT
        id,
        task_id AS "taskId",
        author_id AS "authorId",
        text,
        audio_id AS "audioId",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM public.team_task_v2_updates
      ORDER BY created_at ASC
    `),
    pool.query(`
      SELECT
        id,
        storage_provider AS "storageProvider",
        storage_key AS "storageKey",
        mime_type AS "mimeType",
        duration_sec AS "durationSec",
        size_bytes AS "sizeBytes",
        transcript,
        transcript_status AS "transcriptStatus",
        transcript_error AS "transcriptError",
        transcribed_at AS "transcribedAt",
        created_at AS "createdAt"
      FROM public.team_task_v2_audio
    `),
  ]);

  const audioMap = new Map<string, any>();
  for (const a of audioRes.rows) audioMap.set(a.id, a);

  return {
    schemaVersion: 1,
    serverTime: new Date().toISOString(),
    members: membersRes.rows.map((m) => ({
      id: m.id,
      name: m.name,
      createdAt: new Date(m.createdAt).toISOString(),
      updatedAt: new Date(m.updatedAt).toISOString(),
    })),
    tasks: serializeTaskRows(tasksRes.rows, subtasksRes.rows, updatesRes.rows, audioMap),
  };
}

// ==================== ROUTES ====================

// GET /api/v2/admin/team-tasks
v2TeamTasksRouter.get(
  "/",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const data = await fetchFullBoardState();
    res.json(data);
  })
);

// POST /api/v2/admin/team-tasks/members
v2TeamTasksRouter.post(
  "/members",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const name = String(req.body?.name || "").trim();
    if (!name || name.length > 120) {
      throw new ValidationError("Member name is required (max 120 chars).");
    }

    const existing = await pool.query(
      `SELECT id FROM public.team_task_v2_members WHERE LOWER(name) = LOWER($1) LIMIT 1`,
      [name]
    );
    if (existing.rows[0]) {
      throw new ConflictError("A team member with this name already exists.");
    }

    const id = makeId("m");
    const result = await pool.query(
      `INSERT INTO public.team_task_v2_members (id, name)
       VALUES ($1, $2)
       RETURNING id, name, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [id, name]
    );
    const m = result.rows[0];
    res.status(201).json({
      id: m.id,
      name: m.name,
      createdAt: new Date(m.createdAt).toISOString(),
      updatedAt: new Date(m.updatedAt).toISOString(),
    });
  })
);

// POST /api/v2/admin/team-tasks/tasks
v2TeamTasksRouter.post(
  "/tasks",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const rawTitle = String(req.body?.title || "").trim();
    const note = req.body?.note ? String(req.body.note).trim() || null : null;
    const assigneeId = req.body?.assigneeId ? String(req.body.assigneeId).trim() || null : null;
    const createdById = String(req.body?.createdById || "").trim();
    const dueDate = normalizeDueDate(req.body?.dueDate);
    const audioBase64 = typeof req.body?.audioBase64 === "string" ? req.body.audioBase64 : "";

    if (!createdById) {
      throw new ValidationError("createdById is required.");
    }
    if (!rawTitle && !audioBase64) {
      throw new ValidationError("Either title or voice recording is required.");
    }

    const creatorCheck = await pool.query(
      `SELECT id FROM public.team_task_v2_members WHERE id = $1 LIMIT 1`,
      [createdById]
    );
    if (!creatorCheck.rows[0]) {
      throw new ValidationError("Invalid createdById.");
    }

    if (assigneeId) {
      const assigneeCheck = await pool.query(
        `SELECT id FROM public.team_task_v2_members WHERE id = $1 LIMIT 1`,
        [assigneeId]
      );
      if (!assigneeCheck.rows[0]) {
        throw new ValidationError("Invalid assigneeId.");
      }
    }

    let audioId: string | null = null;
    let audioRecord: any = undefined;
    let storedAudioMeta: { buffer: Buffer; mimeType: string; filename: string } | null = null;
    if (audioBase64) {
      const stored = await storeAudioAndInsertRow({
        audioBase64,
        mimeType: req.body?.audioMimeType,
        durationSec: req.body?.audioDurationSec,
        skipSyncTranscription: true,
      });
      audioId = stored.id;
      audioRecord = serializeAudioRow(stored.record);
      storedAudioMeta = {
        buffer: stored.buffer,
        mimeType: stored.mimeType,
        filename: stored.filename,
      };
    }

    const bucket = inferBucket(false, assigneeId);
    const durationSec = Math.max(0, Math.round(Number(req.body?.audioDurationSec) || 0));
    const title =
      rawTitle ||
      `Voice task (${Math.floor(durationSec / 60)}:${(durationSec % 60)
        .toString()
        .padStart(2, "0")})`;
    const finalNote = note;

    const orderRes = await pool.query<{ nextOrder: number }>(
      `SELECT COALESCE(MAX(sort_order), -1)::int + 1 AS "nextOrder"
       FROM public.team_task_v2_tasks
       WHERE is_done = false
         AND bucket = $1
         AND ($1 = 'inbox' OR assignee_id = $2)`,
      [bucket, assigneeId]
    );
    const sortOrder = orderRes.rows[0]?.nextOrder ?? 0;

    const id = makeId("t");
    const insertRes = await pool.query(
      `INSERT INTO public.team_task_v2_tasks (
         id, title, note, assignee_id, created_by_id, bucket, is_done, sort_order, due_date, audio_id
       ) VALUES ($1, $2, $3, $4, $5, $6, false, $7, $8, $9)
       RETURNING
         id, title, note,
         assignee_id AS "assigneeId",
         created_by_id AS "createdById",
         bucket, is_done AS "isDone",
         sort_order AS "sortOrder",
         due_date::text AS "dueDate",
         audio_id AS "audioId",
         created_at AS "createdAt",
         updated_at AS "updatedAt",
         completed_at AS "completedAt"`,
      [id, title, finalNote, assigneeId, createdById, bucket, sortOrder, dueDate, audioId]
    );
    invalidateTeamTasksBusinessContextCache();

    const t = insertRes.rows[0];
    // Fire-and-forget AI transcription + Title/Note enrichment (never blocks HTTP response!)
    if (audioId && storedAudioMeta) {
      setImmediate(() => {
        void processVoiceTaskInBackground({
          taskId: t.id,
          audioId: audioId!,
          buffer: storedAudioMeta!.buffer,
          mimeType: storedAudioMeta!.mimeType,
          filename: storedAudioMeta!.filename,
          rawTitle,
          rawNote: note,
        });
      });
    }

    res.status(201).json({
      id: t.id,
      title: t.title,
      note: t.note || undefined,
      assigneeId: t.assigneeId || null,
      createdById: t.createdById,
      bucket: t.bucket,
      isDone: Boolean(t.isDone),
      sortOrder: Number(t.sortOrder) || 0,
      dueDate: t.dueDate ? String(t.dueDate).slice(0, 10) : undefined,
      audio: audioRecord,
      subtasks: [],
      updates: [],
      createdAt: new Date(t.createdAt).toISOString(),
      updatedAt: new Date(t.updatedAt).toISOString(),
      completedAt: undefined,
    });
  })
);

// PATCH /api/v2/admin/team-tasks/tasks/:taskId
v2TeamTasksRouter.patch(
  "/tasks/:taskId",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { taskId } = req.params;
    const existingRes = await pool.query(
      `SELECT id, title, note, assignee_id AS "assigneeId", is_done AS "isDone", due_date::text AS "dueDate", completed_at AS "completedAt"
       FROM public.team_task_v2_tasks WHERE id = $1 LIMIT 1`,
      [taskId]
    );
    const existing = existingRes.rows[0];
    if (!existing) throw new NotFoundError("Task not found.");

    const title =
      req.body?.title !== undefined ? String(req.body.title).trim() : existing.title;
    if (!title) throw new ValidationError("Task title cannot be empty.");

    const note =
      req.body?.note !== undefined
        ? String(req.body.note || "").trim() || null
        : existing.note;

    const assigneeId =
      req.body?.assigneeId !== undefined
        ? req.body.assigneeId
          ? String(req.body.assigneeId).trim()
          : null
        : existing.assigneeId;

    const dueDate =
      req.body?.dueDate !== undefined ? normalizeDueDate(req.body.dueDate) : existing.dueDate;

    const isDone =
      req.body?.isDone !== undefined ? Boolean(req.body.isDone) : Boolean(existing.isDone);

    const bucket = inferBucket(isDone, assigneeId);
    const completedAt =
      isDone && !existing.isDone
        ? new Date().toISOString()
        : !isDone
          ? null
          : existing.completedAt;

    const updatedRes = await pool.query(
      `UPDATE public.team_task_v2_tasks
       SET title = $2,
           note = $3,
           assignee_id = $4,
           due_date = $5,
           is_done = $6,
           bucket = $7,
           completed_at = $8,
           updated_at = now()
       WHERE id = $1
       RETURNING
         id, title, note,
         assignee_id AS "assigneeId",
         created_by_id AS "createdById",
         bucket, is_done AS "isDone",
         sort_order AS "sortOrder",
         due_date::text AS "dueDate",
         audio_id AS "audioId",
         created_at AS "createdAt",
         updated_at AS "updatedAt",
         completed_at AS "completedAt"`,
      [taskId, title, note, assigneeId, dueDate, isDone, bucket, completedAt]
    );

    const t = updatedRes.rows[0];
    res.json({
      id: t.id,
      title: t.title,
      note: t.note || undefined,
      assigneeId: t.assigneeId || null,
      createdById: t.createdById,
      bucket: t.bucket,
      isDone: Boolean(t.isDone),
      sortOrder: Number(t.sortOrder) || 0,
      dueDate: t.dueDate ? String(t.dueDate).slice(0, 10) : undefined,
      createdAt: new Date(t.createdAt).toISOString(),
      updatedAt: new Date(t.updatedAt).toISOString(),
      completedAt: t.completedAt ? new Date(t.completedAt).toISOString() : undefined,
    });
  })
);

// DELETE /api/v2/admin/team-tasks/tasks/:taskId
v2TeamTasksRouter.delete(
  "/tasks/:taskId",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { taskId } = req.params;
    const del = await pool.query(
      `DELETE FROM public.team_task_v2_tasks WHERE id = $1 RETURNING id`,
      [taskId]
    );
    if (!del.rows[0]) throw new NotFoundError("Task not found.");
    res.json({ ok: true, id: taskId });
  })
);

// POST /api/v2/admin/team-tasks/tasks/reorder
v2TeamTasksRouter.post(
  "/tasks/reorder",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const orderedIds = Array.isArray(req.body?.orderedIds)
      ? req.body.orderedIds.map((x: unknown) => String(x)).filter(Boolean)
      : [];
    if (orderedIds.length === 0) {
      throw new ValidationError("orderedIds array is required.");
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (let i = 0; i < orderedIds.length; i++) {
        await client.query(
          `UPDATE public.team_task_v2_tasks SET sort_order = $2, updated_at = now() WHERE id = $1`,
          [orderedIds[i], i]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    res.json({ ok: true, count: orderedIds.length });
  })
);

// POST /api/v2/admin/team-tasks/tasks/:taskId/subtasks
v2TeamTasksRouter.post(
  "/tasks/:taskId/subtasks",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { taskId } = req.params;
    const title = String(req.body?.title || "").trim();
    if (!title) throw new ValidationError("Subtask title is required.");

    const orderRes = await pool.query<{ nextOrder: number }>(
      `SELECT COALESCE(MAX(sort_order), -1)::int + 1 AS "nextOrder"
       FROM public.team_task_v2_subtasks WHERE task_id = $1`,
      [taskId]
    );
    const id = makeId("st");
    const insertRes = await pool.query(
      `INSERT INTO public.team_task_v2_subtasks (id, task_id, title, is_done, sort_order)
       VALUES ($1, $2, $3, false, $4)
       RETURNING id, task_id AS "taskId", title, is_done AS "isDone", sort_order AS "sortOrder",
                 created_at AS "createdAt", updated_at AS "updatedAt", completed_at AS "completedAt"`,
      [id, taskId, title, orderRes.rows[0]?.nextOrder ?? 0]
    );
    await pool.query(`UPDATE public.team_task_v2_tasks SET updated_at = now() WHERE id = $1`, [
      taskId,
    ]);

    const s = insertRes.rows[0];
    res.status(201).json({
      id: s.id,
      taskId: s.taskId,
      title: s.title,
      isDone: Boolean(s.isDone),
      sortOrder: Number(s.sortOrder) || 0,
      createdAt: new Date(s.createdAt).toISOString(),
      updatedAt: new Date(s.updatedAt).toISOString(),
      completedAt: undefined,
    });
  })
);

// PATCH /api/v2/admin/team-tasks/subtasks/:subtaskId
v2TeamTasksRouter.patch(
  "/subtasks/:subtaskId",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { subtaskId } = req.params;
    const existingRes = await pool.query(
      `SELECT id, task_id AS "taskId", title, is_done AS "isDone", completed_at AS "completedAt"
       FROM public.team_task_v2_subtasks WHERE id = $1 LIMIT 1`,
      [subtaskId]
    );
    const existing = existingRes.rows[0];
    if (!existing) throw new NotFoundError("Subtask not found.");

    const title = req.body?.title !== undefined ? String(req.body.title).trim() : existing.title;
    if (!title) throw new ValidationError("Subtask title cannot be empty.");
    const isDone = req.body?.isDone !== undefined ? Boolean(req.body.isDone) : Boolean(existing.isDone);
    const completedAt =
      isDone && !existing.isDone
        ? new Date().toISOString()
        : !isDone
          ? null
          : existing.completedAt;

    const updated = await pool.query(
      `UPDATE public.team_task_v2_subtasks
       SET title = $2, is_done = $3, completed_at = $4, updated_at = now()
       WHERE id = $1
       RETURNING id, task_id AS "taskId", title, is_done AS "isDone", sort_order AS "sortOrder",
                 created_at AS "createdAt", updated_at AS "updatedAt", completed_at AS "completedAt"`,
      [subtaskId, title, isDone, completedAt]
    );
    await pool.query(`UPDATE public.team_task_v2_tasks SET updated_at = now() WHERE id = $1`, [
      existing.taskId,
    ]);

    const s = updated.rows[0];
    res.json({
      id: s.id,
      taskId: s.taskId,
      title: s.title,
      isDone: Boolean(s.isDone),
      sortOrder: Number(s.sortOrder) || 0,
      createdAt: new Date(s.createdAt).toISOString(),
      updatedAt: new Date(s.updatedAt).toISOString(),
      completedAt: s.completedAt ? new Date(s.completedAt).toISOString() : undefined,
    });
  })
);

// DELETE /api/v2/admin/team-tasks/subtasks/:subtaskId
v2TeamTasksRouter.delete(
  "/subtasks/:subtaskId",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { subtaskId } = req.params;
    const del = await pool.query(
      `DELETE FROM public.team_task_v2_subtasks WHERE id = $1 RETURNING task_id AS "taskId"`,
      [subtaskId]
    );
    if (!del.rows[0]) throw new NotFoundError("Subtask not found.");
    await pool.query(`UPDATE public.team_task_v2_tasks SET updated_at = now() WHERE id = $1`, [
      del.rows[0].taskId,
    ]);
    res.json({ ok: true, id: subtaskId });
  })
);

// POST /api/v2/admin/team-tasks/tasks/:taskId/updates
v2TeamTasksRouter.post(
  "/tasks/:taskId/updates",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { taskId } = req.params;
    const authorId = String(req.body?.authorId || "").trim();
    const text = req.body?.text ? String(req.body.text).trim() || null : null;
    const audioBase64 = typeof req.body?.audioBase64 === "string" ? req.body.audioBase64 : "";

    if (!authorId) throw new ValidationError("authorId is required.");
    if (!text && !audioBase64) throw new ValidationError("Text or voice update is required.");

    let audioId: string | null = null;
    let audioRecord: any = undefined;
    let storedAudioMeta: { buffer: Buffer; mimeType: string; filename: string } | null = null;
    if (audioBase64) {
      const stored = await storeAudioAndInsertRow({
        audioBase64,
        mimeType: req.body?.audioMimeType,
        durationSec: req.body?.audioDurationSec,
        skipSyncTranscription: true,
      });
      audioId = stored.id;
      audioRecord = serializeAudioRow(stored.record);
      storedAudioMeta = {
        buffer: stored.buffer,
        mimeType: stored.mimeType,
        filename: stored.filename,
      };
    }

    const id = makeId("u");
    const insertRes = await pool.query(
      `INSERT INTO public.team_task_v2_updates (id, task_id, author_id, text, audio_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, task_id AS "taskId", author_id AS "authorId", text, audio_id AS "audioId",
                 created_at AS "createdAt", updated_at AS "updatedAt"`,
      [id, taskId, authorId, text, audioId]
    );
    await pool.query(`UPDATE public.team_task_v2_tasks SET updated_at = now() WHERE id = $1`, [
      taskId,
    ]);

    if (audioId && storedAudioMeta) {
      setImmediate(() => {
        void processVoiceUpdateInBackground({
          updateId: id,
          taskId,
          audioId: audioId!,
          buffer: storedAudioMeta!.buffer,
          mimeType: storedAudioMeta!.mimeType,
          filename: storedAudioMeta!.filename,
          rawText: text,
        });
      });
    }

    const u = insertRes.rows[0];
    res.status(201).json({
      id: u.id,
      taskId: u.taskId,
      authorId: u.authorId,
      text: u.text || undefined,
      audio: audioRecord,
      createdAt: new Date(u.createdAt).toISOString(),
      updatedAt: new Date(u.updatedAt).toISOString(),
    });
  })
);

// POST /api/v2/admin/team-tasks/tasks/:taskId/retranscribe
v2TeamTasksRouter.post(
  "/tasks/:taskId/retranscribe",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { taskId } = req.params;
    const applyDraft = req.body?.applyDraft !== false;

    const taskRes = await pool.query(
      `SELECT t.id, t.title, t.note, t.audio_id AS "audioId",
              a.storage_provider AS "storageProvider",
              a.storage_key AS "storageKey",
              a.mime_type AS "mimeType"
       FROM public.team_task_v2_tasks t
       JOIN public.team_task_v2_audio a ON a.id = t.audio_id
       WHERE t.id = $1 LIMIT 1`,
      [taskId]
    );
    const rec = taskRes.rows[0];
    if (!rec) throw new NotFoundError("Task voice note not found.");

    await pool.query(
      `UPDATE public.team_task_v2_audio SET transcript_status = 'processing', transcript_error = NULL WHERE id = $1`,
      [rec.audioId]
    );

    const ext = mimeToExt(rec.mimeType || "audio/webm");
    const filename = `${rec.audioId}.${ext}`;
    const isPlaceholderTitle = /^Voice task\s*\(\d+:\d+\)$/i.test(String(rec.title || "").trim());

    setImmediate(() => {
      void (async () => {
        try {
          const buffer = await loadStoredAudioBuffer(rec.storageProvider, rec.storageKey);
          await processVoiceTaskInBackground({
            taskId: rec.id,
            audioId: rec.audioId,
            buffer,
            mimeType: rec.mimeType || "audio/webm",
            filename,
            rawTitle: applyDraft && isPlaceholderTitle ? "" : rec.title,
            rawNote: applyDraft ? null : rec.note || null,
          });
        } catch (err) {
          console.warn("[team-tasks] Task retranscribe failed:", err);
          await pool
            .query(
              `UPDATE public.team_task_v2_audio SET transcript_status = 'failed' WHERE id = $1`,
              [rec.audioId]
            )
            .catch(() => { });
        }
      })();
    });

    res.status(202).json({ ok: true, transcriptStatus: "processing" });
  })
);

// POST /api/v2/admin/team-tasks/tasks/:taskId/ai-draft — generate clean Title & Note from existing transcript
v2TeamTasksRouter.post(
  "/tasks/:taskId/ai-draft",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { taskId } = req.params;
    const taskRes = await pool.query(
      `SELECT t.title, t.note, a.transcript
       FROM public.team_task_v2_tasks t
       LEFT JOIN public.team_task_v2_audio a ON a.id = t.audio_id
       WHERE t.id = $1 LIMIT 1`,
      [taskId]
    );
    const task = taskRes.rows[0];
    if (!task) throw new NotFoundError("Task not found.");
    if (!task.transcript) {
      throw new ValidationError("No voice transcript available yet. Re-transcribe the audio first.");
    }

    const draft = await generateTitleAndNoteFromTranscript({
      transcript: task.transcript,
      existingTitle: task.title || null,
      existingNote: task.note || null,
    });
    if (!draft) {
      throw new Error("Could not generate title & note from transcript. Please try again.");
    }
    res.json(draft);
  })
);

// POST /api/v2/admin/team-tasks/updates/:updateId/retranscribe
v2TeamTasksRouter.post(
  "/updates/:updateId/retranscribe",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { updateId } = req.params;

    const upRes = await pool.query(
      `SELECT u.id, u.task_id AS "taskId", u.text, u.audio_id AS "audioId",
              a.storage_provider AS "storageProvider",
              a.storage_key AS "storageKey",
              a.mime_type AS "mimeType"
       FROM public.team_task_v2_updates u
       JOIN public.team_task_v2_audio a ON a.id = u.audio_id
       WHERE u.id = $1 LIMIT 1`,
      [updateId]
    );
    const rec = upRes.rows[0];
    if (!rec) throw new NotFoundError("Update voice note not found.");

    await pool.query(
      `UPDATE public.team_task_v2_audio SET transcript_status = 'processing', transcript_error = NULL WHERE id = $1`,
      [rec.audioId]
    );

    const ext = mimeToExt(rec.mimeType || "audio/webm");
    const filename = `${rec.audioId}.${ext}`;

    setImmediate(() => {
      void (async () => {
        try {
          const buffer = await loadStoredAudioBuffer(rec.storageProvider, rec.storageKey);
          await processVoiceUpdateInBackground({
            updateId: rec.id,
            taskId: rec.taskId,
            audioId: rec.audioId,
            buffer,
            mimeType: rec.mimeType || "audio/webm",
            filename,
            rawText: rec.text || null,
          });
        } catch (err) {
          console.warn("[team-tasks] Update retranscribe failed:", err);
          await pool
            .query(
              `UPDATE public.team_task_v2_audio SET transcript_status = 'failed' WHERE id = $1`,
              [rec.audioId]
            )
            .catch(() => { });
        }
      })();
    });

    res.status(202).json({ ok: true, transcriptStatus: "processing" });
  })
);

// POST /api/v2/admin/team-tasks/tasks/:taskId/ai-breakdown
v2TeamTasksRouter.post(
  "/tasks/:taskId/ai-breakdown",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { taskId } = req.params;
    const [taskRes, updatesRes] = await Promise.all([
      pool.query(
        `SELECT t.title, t.note, a.transcript
         FROM public.team_task_v2_tasks t
         LEFT JOIN public.team_task_v2_audio a ON a.id = t.audio_id
         WHERE t.id = $1 LIMIT 1`,
        [taskId]
      ),
      pool.query(
        `SELECT u.text, a.transcript
         FROM public.team_task_v2_updates u
         LEFT JOIN public.team_task_v2_audio a ON a.id = u.audio_id
         WHERE u.task_id = $1
         ORDER BY u.created_at DESC
         LIMIT 5`,
        [taskId]
      ),
    ]);
    const task = taskRes.rows[0];
    if (!task) throw new NotFoundError("Task not found.");
    const updateNotes = updatesRes.rows
      .map((u: any) => u.text || u.transcript || "")
      .filter(Boolean)
      .slice(0, 5);

    const businessContext = await getTeamTasksBusinessContext();
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      generateStructuredWithFallback(
        {
          systemPrompt: [
            "You are a concise engineering & ops assistant for Unisole.",
            businessContext,
            "Break down the given task (using its title, structured note, voice transcript, and recent progress updates) into one clean English title and 3 to 5 small, concrete subtasks suitable for part-time junior team members. Return valid JSON only.",
          ].join("\n\n"),
          userPrompt: JSON.stringify({
            title: task.title,
            note: task.note || "",
            voiceTranscript: task.transcript || "",
            recentUpdates: updateNotes,
            requiredJsonShape: {
              polishedTitle: "string",
              subtasks: ["string", "string", "string"],
            },
          }),
          temperature: 0.2,
        },
        AiBreakdownSchema
      ),
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(
          () => reject(new Error("AI breakdown timed out. Please try again.")),
          20000
        );
      }),
    ]).finally(() => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    });

    res.json({
      polishedTitle: result.data.polishedTitle,
      subtasks: result.data.subtasks,
      source: result.provider,
    });
  })
);

// GET /api/v2/admin/team-tasks/audio/:audioId
v2TeamTasksRouter.get(
  "/audio/:audioId",
  asyncHandler(async (req: CustomRequest, res) => {
    assertAdmin(req);
    const { audioId } = req.params;
    const audioRes = await pool.query(
      `SELECT storage_provider AS "storageProvider", storage_key AS "storageKey", mime_type AS "mimeType"
       FROM public.team_task_v2_audio WHERE id = $1 LIMIT 1`,
      [audioId]
    );
    const rec = audioRes.rows[0];
    if (!rec) throw new NotFoundError("Audio not found.");

    if (rec.storageProvider === "local") {
      const safeName = path.basename(String(rec.storageKey));
      const filePath = path.join(LOCAL_AUDIO_DIR, safeName);
      if (!fs.existsSync(filePath)) throw new NotFoundError("Audio file missing on disk.");
      res.setHeader("Content-Type", rec.mimeType || "audio/webm");
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    const storage = getStorageProviderForRecord(rec.storageProvider, rec.storageKey);
    const streamed = await storage.streamFile(rec.storageKey, req.headers.range);
    res.status(streamed.statusCode || 200);
    for (const [k, v] of Object.entries(streamed.headers || {})) {
      if (v) res.setHeader(k, v);
    }
    res.setHeader("Content-Type", rec.mimeType || "audio/webm");
    streamed.stream.pipe(res);
  })
);
