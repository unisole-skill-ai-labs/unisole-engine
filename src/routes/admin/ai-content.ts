import { NextFunction, Response, Router } from "express";
import rateLimit from "express-rate-limit";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest, requireRole } from "../../middleware/auth";
import { NotFoundError, ValidationError } from "../../errors";
import { cleanupTempFiles, parseMultipartToTempFiles } from "../../utils/multipart-upload";
import { getTranscriptMaxBytes } from "../../utils/transcript-parser";
import {
  getQuizLimitsConfig,
  isAiFeaturesEnabled,
  transcriptService,
} from "../../services/transcript.service";
import { transcriptPipelineService } from "../../services/transcript-pipeline.service";
import { aiGenerationService } from "../../services/ai-generation.service";

export const adminAiStatusRouter: Router = Router();
export const adminLessonTranscriptRouter: Router = Router({ mergeParams: true });
export const adminLessonAiRouter: Router = Router({ mergeParams: true });

const canManageLessons = requireRole([
  "SUPER_ADMIN",
  "ADMIN",
  "COURSE_MANAGER",
  "PROGRAM_MANAGER",
]);

function requireAiFeatureEnabled(_req: CustomRequest, _res: Response, next: NextFunction): void {
  if (!isAiFeaturesEnabled()) {
    next(new NotFoundError("Not found"));
    return;
  }
  next();
}

const transcriptUploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  keyGenerator: (req: any) => req.user?.id || req.ip || "anon",
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many transcript upload requests, please try again shortly." },
});

adminAiStatusRouter.get(
  "/status",
  canManageLessons,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const enabled = isAiFeaturesEnabled();
    const usage = enabled ? await aiGenerationService.getUsageStats(req.user?.id) : null;
    res.json({
      enabled,
      provider: enabled ? (process.env.LLM_PROVIDER || "gemini").toLowerCase() : null,
      quizLimits: getQuizLimitsConfig(),
      usage,
    });
  })
);

adminLessonTranscriptRouter.use(canManageLessons, requireAiFeatureEnabled);

adminLessonTranscriptRouter.post(
  "/",
  transcriptUploadLimiter,
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const contentType = String(req.headers["content-type"] || "").toLowerCase();
    const lessonId = req.params.id;
    const userId = req.user?.id;

    if (contentType.includes("multipart/form-data")) {
      const maxBytes = getTranscriptMaxBytes();
      const parsed = await parseMultipartToTempFiles(req, {
        maxFiles: 1,
        maxTotalBytes: maxBytes,
        validateFile: (originalName) => {
          const lower = (originalName || "").toLowerCase();
          if (
            lower.endsWith(".txt") ||
            lower.endsWith(".srt") ||
            lower.endsWith(".vtt") ||
            lower.endsWith(".md")
          ) {
            return { ok: true, maxFileBytes: maxBytes };
          }
          return {
            ok: false,
            error: "Unsupported transcript file type. Allowed: .txt, .srt, .vtt, .md",
          };
        },
      });
      try {
        if (parsed.files.length !== 1) {
          throw new ValidationError(
            "Exactly one transcript file (.txt, .srt, .vtt, or .md) is required."
          );
        }
        const f = parsed.files[0];
        const result = await transcriptService.uploadFromFile({
          lessonId,
          fileName: f.originalName,
          tempPath: f.tempPath,
          language: parsed.fields.language,
          userId,
        });
        res.status(result.deduplicated ? 200 : 201).json({ transcript: result });
      } finally {
        cleanupTempFiles(parsed.files);
      }
      return;
    }

    const { text, language, sourceFormat } = req.body || {};
    if (typeof text !== "string" || !text.trim()) {
      throw new ValidationError("Transcript text is required.");
    }
    const result = await transcriptService.uploadFromText({
      lessonId,
      text,
      sourceFormat,
      language,
      userId,
    });
    res.status(result.deduplicated ? 200 : 201).json({ transcript: result });
  })
);

adminLessonTranscriptRouter.get(
  "/",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const transcript = await transcriptService.getActiveSummary(req.params.id);
    res.json({ transcript });
  })
);

adminLessonTranscriptRouter.get(
  "/versions",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const versions = await transcriptService.listVersions(req.params.id);
    res.json({ versions });
  })
);

adminLessonTranscriptRouter.post(
  "/process",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const active = await transcriptService.getActiveSummary(req.params.id);
    if (!active) {
      throw new NotFoundError("No active transcript found for this lesson");
    }
    const force = Boolean(req.body?.force);
    const processed = await transcriptPipelineService.ensureTranscriptProcessed({
      transcriptId: active.id,
      force,
    });
    const updated = await transcriptService.getActiveSummary(req.params.id);
    res.json({ transcript: updated, processed });
  })
);

adminLessonAiRouter.use(canManageLessons, requireAiFeatureEnabled);

adminLessonAiRouter.post(
  "/generate",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await aiGenerationService.requestGeneration({
      lessonId: req.params.id,
      userId: req.user?.id,
      input: req.body,
    });
    res.status(202).json({
      generationId: result.generation.id,
      status: result.generation.status,
      cached: result.cached,
      generation: result.generation,
    });
  })
);

adminLessonAiRouter.get(
  "/generations",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const typeFilter = typeof req.query.type === "string" ? (req.query.type.toUpperCase() as any) : undefined;
    const generations = await aiGenerationService.listByLesson(req.params.id, typeFilter);
    res.json({ generations });
  })
);

adminLessonAiRouter.get(
  "/generations/:genId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const generation = await aiGenerationService.getById(req.params.id, req.params.genId);
    res.json({ generation });
  })
);

adminLessonAiRouter.patch(
  "/generations/:genId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const generation = await aiGenerationService.patchDraft(
      req.params.id,
      req.params.genId,
      req.body,
      req.user?.id
    );
    res.json({ generation });
  })
);

adminLessonAiRouter.post(
  "/generations/:genId/refine",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const generation = await aiGenerationService.refineDraftWithPrompt(
      req.params.id,
      req.params.genId,
      req.body?.instruction,
      req.user?.id
    );
    res.json({ generation });
  })
);

adminLessonAiRouter.post(
  "/generations/:genId/publish",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await aiGenerationService.publishGeneration(
      req.params.id,
      req.params.genId,
      req.body,
      req.user?.id
    );
    res.status(201).json(result);
  })
);

adminLessonAiRouter.post(
  "/generations/:genId/unpublish",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const generation = await aiGenerationService.unpublishGeneration(
      req.params.id,
      req.params.genId,
      req.user?.id
    );
    res.json({ generation });
  })
);

adminLessonAiRouter.delete(
  "/generations/:genId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    await aiGenerationService.deleteGeneration(req.params.id, req.params.genId, req.user?.id);
    res.json({ ok: true });
  })
);
