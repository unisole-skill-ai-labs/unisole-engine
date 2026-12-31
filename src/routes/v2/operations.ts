import crypto from "crypto";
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
import { cleanupTempFiles, parseMultipartToTempFiles } from "../../utils/multipart-upload";
import { STAFF_ROLES, assertBatchAccess, isAdminUser } from "./authz";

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
         l.video_url AS "videoUrl",
         l.status,
         l.created_at AS "createdAt",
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
         AND l.video_url IS NOT NULL
         AND BTRIM(l.video_url) <> ''
       ORDER BY cm.position ASC, ml.position ASC
       LIMIT 100`,
      [batch.pathwayId]
    );
    res.json({ lectures: result.rows });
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

    const rawUrl = safeHttpUrl(req.body?.videoUrl || req.body?.meetingUrl) || "https://meet.google.com";
    const description = String(req.body?.description || "").trim() || null;
    const durationMinutes = Math.min(Math.max(Math.round(Number(req.body?.durationMinutes) || 60), 5), 480);
    const status = String(req.body?.status || "PUBLISHED").toUpperCase() === "DRAFT" ? "DRAFT" : "PUBLISHED";

    const { pathwayId, name } = await ensureBatchPathwayId(req.params.batchId);
    const moduleId = await ensurePathwayModule(pathwayId, name);
    const lessonId = `les_${crypto.randomBytes(6).toString("hex")}`;

    await pool.query(
      `INSERT INTO public.lessons
         (id, title, slug, description, video_url, video_provider, video_status, duration_minutes, status, is_active, lesson_resources)
       VALUES ($1, $2, $3, $4, $5, 'YOUTUBE', 'READY', $6, $7, true, '[]'::jsonb)`,
      [lessonId, title, slugify(title), description, rawUrl, durationMinutes, status]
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
        videoUrl: rawUrl,
        status,
        hasTranscript: false,
        transcriptSummary: null,
        createdAt: new Date().toISOString(),
      },
    });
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
         COALESCE(NULLIF(UPPER(l.lesson_resources->0->>'type'), ''), 'DOCUMENT') AS type,
         l.description,
         l.content,
         l.lesson_resources AS resources,
         l.created_at AS "createdAt"
       FROM public.pathway_courses pc
       JOIN public.course_modules cm ON cm.course_id = pc.course_id
       JOIN public.module_lessons ml ON ml.module_id = cm.module_id
       JOIN public.lessons l ON l.id = ml.lesson_id
       WHERE pc.pathway_id = $1
         AND l.is_active = true
         AND l.assignment_attachment IS NULL
         AND l.deadline_at IS NULL
         AND (
           jsonb_array_length(COALESCE(l.lesson_resources, '[]'::jsonb)) > 0
           OR (
             l.content IS NOT NULL AND BTRIM(l.content) <> ''
             AND (l.video_url IS NULL OR BTRIM(l.video_url) = '')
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
        submissionCount: 0,
        createdAt: new Date().toISOString(),
      },
    });
  })
);

// GET /api/v2/batches/:batchId/submissions — All submissions for students in batch
v2OperationsRouter.get(
  "/submissions",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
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
         las.review_status AS "reviewStatus",
         las.admin_comment AS "adminComment",
         las.created_at AS "submittedAt"
       FROM public.lesson_assignment_submissions las
       JOIN public.internship_batch_members ibm
         ON ibm.user_id = las.student_id AND ibm.batch_id = $1
       JOIN public.users u ON u.id = las.student_id
       ORDER BY las.updated_at DESC`,
      [req.params.batchId]
    );
    res.json({ submissions: result.rows });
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

    const upd = await pool.query(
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
       RETURNING las.id, las.review_status AS "reviewStatus", las.admin_comment AS "adminComment"`,
      [reviewStatus, adminComment, req.user!.id, submissionId, batchId]
    );
    if (!upd.rows[0]) {
      throw new NotFoundError("Submission not found in this batch.");
    }
    res.json({ submission: upd.rows[0] });
  })
);

// GET /api/v2/batches/:batchId/logbooks — Reuse logbookService
v2OperationsRouter.get(
  "/logbooks",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await assertBatchAccess(req.user, req.params.batchId);
    const data = await logbookService.listReviewEntries({
      batchId: req.params.batchId,
      status: typeof req.query.status === "string" ? (req.query.status as any) : undefined,
      userId: typeof req.query.studentId === "string" ? req.query.studentId : undefined,
    });
    res.json({ entries: data.entries });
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
    const updated = await logbookService.verifyEntry(req.user!.id, req.params.entryId, req.body);
    res.json({ entry: updated });
  })
);
