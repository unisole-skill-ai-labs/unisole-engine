import crypto from "crypto";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  ASSIGNMENT_PROMPT_VERSION,
  buildAssignmentPrompt,
  buildQuizPrompt,
  buildShortNotesPrompt,
  buildStudyBoardPrompt,
  QUIZ_PROMPT_VERSION,
  SHORT_NOTES_PROMPT_VERSION,
  STUDY_BOARD_PROMPT_VERSION,
} from "../ai/prompts";
import {
  AiGenerationType,
  AiGenerationTypeSchema,
  AiLanguage,
  AiLanguageSchema,
  AssignmentOutput,
  getOutputSchemaForType,
  QuizGenerationOutput,
  ShortNotesOutput,
  StudyBoardOutput,
} from "../ai/schemas";
import { db } from "../db";
import {
  lessonAiAuditLogs,
  lessonAiGenerations,
  lessons,
  lessonTranscripts,
  moduleLessons,
} from "../db/schema";
import { HttpError, NotFoundError, ValidationError } from "../errors";
import {
  lessonsService,
} from "./lessons.service";
import {
  courses,
  courseModules,
  enrollments,
  modules,
  pathwayCourses,
} from "../db/schema";
import {
  createLlmProvider,
  generateStructuredWithFallback,
  LlmProvider,
  LlmProviderError,
} from "./llm";
import { modulesService } from "./modules.service";
import { getQuizLimitsConfig } from "./transcript.service";
import {
  buildProcessedTranscriptContext,
  ProcessedTranscriptChunk,
  TRANSCRIPT_PIPELINE_VERSION,
  transcriptPipelineService,
} from "./transcript-pipeline.service";

export { QUIZ_PROMPT_VERSION, SHORT_NOTES_PROMPT_VERSION, ASSIGNMENT_PROMPT_VERSION, STUDY_BOARD_PROMPT_VERSION };
export {
  QuizDifficultySchema,
  QuizQuestionSchema,
  QuizGenerationOutputSchema,
  ShortNotesOutputSchema,
  AssignmentOutputSchema,
  StudyBoardOutputSchema,
} from "../ai/schemas";

export const GenerateRequestSchema = z.object({
  generationType: AiGenerationTypeSchema.default("QUIZ"),
  count: z.number().int().min(3).max(20).default(5),
  difficulty: z.enum(["mixed", "easy", "medium", "hard"]).default("mixed"),
  length: z.enum(["brief", "detailed"]).default("detailed"),
  language: AiLanguageSchema.optional(),
});

export const PublishQuizSchema = z.object({
  questionIds: z.array(z.string().trim().min(1)).min(1).max(20),
  title: z.string().trim().min(2).max(200).optional(),
  passingScorePercent: z.number().int().min(1).max(100).default(70),
});

export const PublishAssignmentSchema = z.object({
  moduleId: z.string().trim().min(1).optional(),
  position: z.number().int().min(1).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  allowStudentDownload: z.boolean().default(false),
});

export interface AiGenerationDto {
  id: string;
  lessonId: string;
  transcriptId: string;
  contentHash: string;
  generationType: AiGenerationType;
  status: string;
  provider: string | null;
  model: string | null;
  promptVersion: string;
  params: Record<string, unknown>;
  outputJson: unknown;
  editedJson: unknown;
  tokenUsage: Record<string, unknown> | null;
  errorMessage: string | null;
  publishedLessonId: string | null;
  allowStudentDownload: boolean;
  publishedBy: string | null;
  publishedAt: string | null;
  deadlineAt: string | null;
  updatedBy: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

function toDto(row: any): AiGenerationDto {
  return {
    id: row.id,
    lessonId: row.lessonId,
    transcriptId: row.transcriptId,
    contentHash: row.contentHash,
    generationType: row.generationType as AiGenerationType,
    status: row.status,
    provider: row.provider || null,
    model: row.model || null,
    promptVersion: row.promptVersion,
    params: (row.params as Record<string, unknown>) || {},
    outputJson: row.outputJson ?? null,
    editedJson: row.editedJson ?? null,
    tokenUsage: (row.tokenUsage as Record<string, unknown> | null) || null,
    errorMessage: row.errorMessage || null,
    publishedLessonId: row.publishedLessonId || null,
    allowStudentDownload: Boolean(row.allowStudentDownload),
    publishedBy: row.publishedBy || null,
    publishedAt: row.publishedAt || null,
    deadlineAt: row.deadlineAt || null,
    updatedBy: row.updatedBy || null,
    createdBy: row.createdBy || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function getDailyRequestLimit(): number {
  const raw = Number(process.env.AI_DAILY_REQUEST_LIMIT ?? 200);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 200;
}

function getAdminHourlyLimit(): number {
  const raw = Number(process.env.AI_ADMIN_HOURLY_LIMIT ?? 30);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 30;
}

function getLessonDailyLimit(): number {
  const raw = Number(process.env.AI_LESSON_DAILY_LIMIT ?? 40);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 40;
}

function getQueueConcurrency(): number {
  const raw = Number(process.env.AI_QUEUE_CONCURRENCY ?? 2);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 2;
}

function computeParamsHash(params: Record<string, unknown>): string {
  const sorted = Object.keys(params)
    .sort()
    .reduce<Record<string, unknown>>((acc, k) => {
      acc[k] = params[k];
      return acc;
    }, {});
  return crypto.createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

function sanitizeErrorMessage(err: unknown): string {
  if (err instanceof LlmProviderError) {
    return `${err.provider} error (${err.status}): ${err.message}`.slice(0, 500);
  }
  if (err instanceof Error) {
    return err.message.slice(0, 500);
  }
  return "AI generation failed. Please retry.";
}

async function recordAiAuditLog(params: {
  lessonId: string;
  generationId?: string | null;
  generationType: string;
  action: "GENERATE" | "EDIT" | "PUBLISH" | "UNPUBLISH" | "DELETE";
  actorId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(lessonAiAuditLogs).values({
      id: `aiaud_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`,
      lessonId: params.lessonId,
      generationId: params.generationId ?? null,
      generationType: params.generationType,
      action: params.action,
      actorId: params.actorId ?? null,
      metadata: params.metadata ?? {},
    });
  } catch (err) {
    console.warn("[ai-audit] failed to write audit log:", err instanceof Error ? err.message : err);
  }
}

function buildLectureArtifactName(
  lessonTitle: string,
  kind: "quiz" | "assignment" | "short_notes"
): string {
  const base =
    String(lessonTitle || "Lecture")
      .trim()
      .replace(/[^\w\s-]/g, "")
      .replace(/[\s-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "Lecture";
  return `${base}_${kind}`;
}

function assignmentToMarkdown(data: AssignmentOutput): string {
  const questionsBlock: string[] =
    Array.isArray(data.questions) && data.questions.length > 0
      ? [
          "",
          "## Assignment Questions",
          "",
          ...data.questions.flatMap((q, idx) => [
            `### Question ${idx + 1} (${q.marks ?? 10} Marks)`,
            "",
            q.question.trim(),
            ...(q.hint ? ["", `- *Hint:* ${q.hint.trim()}`] : []),
            "",
          ]),
        ]
      : [];

  const lines: string[] = [
    `# ${data.title}`,
    "",
    data.brief,
    "",
    `**Estimated Time:** ${data.estimated_time_minutes} minutes`,
    `**Submission Format:** ${data.submission_format}`,
    ...questionsBlock,
  ];
  return lines.join("\n");
}

// In-process bounded async queue
type QueueTask = () => Promise<void>;
const pendingQueue: QueueTask[] = [];
let activeWorkers = 0;

function enqueueTask(task: QueueTask): void {
  pendingQueue.push(task);
  drainQueue();
}

function drainQueue(): void {
  const maxConcurrency = getQueueConcurrency();
  while (activeWorkers < maxConcurrency && pendingQueue.length > 0) {
    const next = pendingQueue.shift();
    if (!next) break;
    activeWorkers += 1;
    next()
      .catch((err) => {
        console.error("[ai-queue] unexpected worker error:", err instanceof Error ? err.message : err);
      })
      .finally(() => {
        activeWorkers -= 1;
        drainQueue();
      });
  }
}

export async function markStaleProcessingGenerationsFailed(): Promise<number> {
  const updated = await db
    .update(lessonAiGenerations)
    .set({
      status: "FAILED",
      errorMessage: "Generation interrupted by server restart. Please retry.",
      updatedAt: new Date().toISOString(),
    })
    .where(inArray(lessonAiGenerations.status, ["QUEUED", "PROCESSING"]))
    .returning({ id: lessonAiGenerations.id });

  return updated.length;
}

export function buildPromptForType(params: {
  generationType: AiGenerationType;
  lessonTitle: string;
  normalizedTranscript: string;
  count: number;
  difficulty: string;
  length: "brief" | "detailed";
  language: AiLanguage;
}) {
  switch (params.generationType) {
    case "QUIZ":
      return buildQuizPrompt(params);
    case "SHORT_NOTES":
      return buildShortNotesPrompt(params);
    case "ASSIGNMENT":
      return buildAssignmentPrompt(params);
    case "STUDY_BOARD":
      return buildStudyBoardPrompt(params);
  }
}

export const aiGenerationService = {
  async getUsageStats(userId?: string) {
    const dailyLimit = getDailyRequestLimit();
    const hourlyLimit = getAdminHourlyLimit();
    const dailyCountRes = await db.execute(sql`
      SELECT COUNT(*)::int AS cnt
      FROM lesson_ai_generations
      WHERE created_at >= date_trunc('day', now())
        AND (token_usage->>'cachedFromGenerationId') IS NULL
    `);
    const usedToday = Number((dailyCountRes.rows?.[0] as any)?.cnt ?? 0);

    let hourlyUsed = 0;
    if (userId) {
      const hourlyCountRes = await db.execute(sql`
        SELECT COUNT(*)::int AS cnt
        FROM lesson_ai_generations
        WHERE created_by = ${userId}
          AND created_at >= now() - interval '1 hour'
          AND (token_usage->>'cachedFromGenerationId') IS NULL
      `);
      hourlyUsed = Number((hourlyCountRes.rows?.[0] as any)?.cnt ?? 0);
    }
    return { usedToday, dailyLimit, hourlyUsed, hourlyLimit };
  },

  async requestGeneration(params: {
    lessonId: string;
    userId?: string;
    input: unknown;
    providerOverride?: LlmProvider;
    fallbackOverride?: LlmProvider | null;
  }): Promise<{ generation: AiGenerationDto; cached: boolean }> {
    const parsed = GenerateRequestSchema.safeParse(params.input ?? {});
    if (!parsed.success) {
      throw new ValidationError("Invalid AI generation parameters", parsed.error.flatten());
    }

    const generationType = parsed.data.generationType;
    if (generationType === "QUIZ") {
      const limits = getQuizLimitsConfig();
      if (parsed.data.count < limits.minCount || parsed.data.count > limits.maxCount) {
        throw new ValidationError(`Question count must be between ${limits.minCount} and ${limits.maxCount}`);
      }
    }

    const [lesson] = await db
      .select({ id: lessons.id, title: lessons.title, slug: lessons.slug })
      .from(lessons)
      .where(eq(lessons.id, params.lessonId))
      .limit(1);

    if (!lesson) {
      throw new NotFoundError("Lesson not found");
    }

    const [transcript] = await db
      .select()
      .from(lessonTranscripts)
      .where(
        and(eq(lessonTranscripts.lessonId, params.lessonId), eq(lessonTranscripts.isActive, true))
      )
      .limit(1);

    if (!transcript) {
      throw new ValidationError("Upload an active transcript for this lesson before generating study tools.");
    }

    const language = (parsed.data.language || transcript.language || "en") as AiLanguage;
    const normalizedParams: Record<string, unknown> =
      generationType === "QUIZ"
        ? { count: parsed.data.count, difficulty: parsed.data.difficulty, language }
        : generationType === "SHORT_NOTES"
          ? { length: parsed.data.length, language }
          : generationType === "ASSIGNMENT"
            ? { difficulty: parsed.data.difficulty, language }
            : { language };

    const promptBundle = buildPromptForType({
      generationType,
      lessonTitle: lesson.title,
      normalizedTranscript: transcript.normalizedText,
      count: parsed.data.count,
      difficulty: parsed.data.difficulty,
      length: parsed.data.length,
      language,
    });

    const paramsHash = computeParamsHash(normalizedParams);
    const primaryProvider = params.providerOverride ?? createLlmProvider();
    const targetModel = primaryProvider.model;

    // 1-time per lesson transcript & generationType lock: return existing active/draft/published row without re-calling LLM
    const [existingForTranscript] = await db
      .select()
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.lessonId, params.lessonId),
          eq(lessonAiGenerations.transcriptId, transcript.id),
          eq(lessonAiGenerations.generationType, generationType),
          inArray(lessonAiGenerations.status, ["QUEUED", "PROCESSING", "DRAFT", "PUBLISHED"]),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .orderBy(desc(lessonAiGenerations.createdAt))
      .limit(1);

    if (existingForTranscript) {
      return { generation: toDto(existingForTranscript), cached: true };
    }

    // Cross-lesson contentHash cache lookup
    const [cachedRow] = await db
      .select()
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.contentHash, transcript.contentHash),
          eq(lessonAiGenerations.generationType, generationType),
          eq(lessonAiGenerations.promptVersion, promptBundle.promptVersion),
          eq(lessonAiGenerations.model, targetModel),
          eq(lessonAiGenerations.paramsHash, paramsHash),
          inArray(lessonAiGenerations.status, ["DRAFT", "PUBLISHED"]),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .orderBy(desc(lessonAiGenerations.createdAt))
      .limit(1);

    if (cachedRow && cachedRow.outputJson) {
      if (cachedRow.lessonId === params.lessonId && cachedRow.transcriptId === transcript.id) {
        return { generation: toDto(cachedRow), cached: true };
      }

      const clonedId = `aigen_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
      const now = new Date().toISOString();
      const [insertedClone] = await db
        .insert(lessonAiGenerations)
        .values({
          id: clonedId,
          lessonId: params.lessonId,
          transcriptId: transcript.id,
          contentHash: transcript.contentHash,
          generationType,
          status: "DRAFT",
          provider: cachedRow.provider,
          model: cachedRow.model,
          promptVersion: promptBundle.promptVersion,
          params: normalizedParams,
          paramsHash,
          outputJson: cachedRow.outputJson,
          editedJson: null,
          tokenUsage: {
            cachedFromGenerationId: cachedRow.id,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
          },
          createdBy: params.userId || null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      return { generation: toDto(insertedClone), cached: true };
    }

    // Enforce global daily limit, per-lesson daily limit, and per-admin hourly limit
    const usage = await this.getUsageStats(params.userId);
    if (usage.usedToday >= usage.dailyLimit) {
      throw new HttpError(
        429,
        `Daily AI generation limit (${usage.dailyLimit}) reached. Please try again tomorrow.`,
        undefined,
        "AI_DAILY_LIMIT_EXCEEDED"
      );
    }
    if (params.userId && usage.hourlyUsed >= usage.hourlyLimit) {
      throw new HttpError(
        429,
        `Hourly AI generation limit (${usage.hourlyLimit}) exceeded for this admin.`,
        undefined,
        "AI_HOURLY_LIMIT_EXCEEDED"
      );
    }

    const lessonDailyLimit = getLessonDailyLimit();
    const lessonCountRes = await db.execute(sql`
      SELECT COUNT(*)::int AS cnt
      FROM lesson_ai_generations
      WHERE lesson_id = ${params.lessonId}
        AND created_at >= date_trunc('day', now())
        AND (token_usage->>'cachedFromGenerationId') IS NULL
    `);
    const lessonUsedToday = Number((lessonCountRes.rows?.[0] as any)?.cnt ?? 0);
    if (lessonUsedToday >= lessonDailyLimit) {
      throw new HttpError(
        429,
        `Daily AI limit for this lesson (${lessonDailyLimit}) reached.`,
        undefined,
        "AI_LESSON_DAILY_LIMIT_EXCEEDED"
      );
    }

    const generationId = `aigen_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
    const now = new Date().toISOString();

    const [queued] = await db
      .insert(lessonAiGenerations)
      .values({
        id: generationId,
        lessonId: params.lessonId,
        transcriptId: transcript.id,
        contentHash: transcript.contentHash,
        generationType,
        status: "QUEUED",
        provider: primaryProvider.name,
        model: targetModel,
        promptVersion: promptBundle.promptVersion,
        params: normalizedParams,
        paramsHash,
        createdBy: params.userId || null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await recordAiAuditLog({
      lessonId: params.lessonId,
      generationId,
      generationType,
      action: "GENERATE",
      actorId: params.userId || null,
      metadata: { language, model: targetModel },
    });

    enqueueTask(async () => {
      await this.processQueuedGeneration({
        generationId,
        generationType,
        prompts: promptBundle,
        primaryProvider,
        fallbackOverride: params.fallbackOverride,
        transcriptId: transcript.id,
        lessonTitle: lesson.title,
        count: parsed.data.count,
        difficulty: parsed.data.difficulty,
        length: parsed.data.length,
        language,
      });
    });

    return { generation: toDto(queued), cached: false };
  },

  // Backward-compatible alias for existing callers/tests
  async requestQuizGeneration(params: {
    lessonId: string;
    userId?: string;
    input: unknown;
    providerOverride?: LlmProvider;
    fallbackOverride?: LlmProvider | null;
  }) {
    const raw = (params.input && typeof params.input === "object" ? params.input : {}) as Record<string, unknown>;
    return this.requestGeneration({
      ...params,
      input: { ...raw, generationType: "QUIZ" },
    });
  },

  async processQueuedGeneration(params: {
    generationId: string;
    generationType: AiGenerationType;
    prompts: { systemPrompt: string; userPrompt: string };
    primaryProvider: LlmProvider;
    fallbackOverride?: LlmProvider | null;
    transcriptId?: string;
    lessonTitle?: string;
    count?: number;
    difficulty?: string;
    length?: "brief" | "detailed";
    language?: AiLanguage;
  }): Promise<void> {
    await db
      .update(lessonAiGenerations)
      .set({ status: "PROCESSING", updatedAt: new Date().toISOString() })
      .where(eq(lessonAiGenerations.id, params.generationId));

    try {
      let activePrompts = params.prompts;
      if (params.transcriptId) {
        try {
          const processed = await transcriptPipelineService.ensureTranscriptProcessed({
            transcriptId: params.transcriptId,
            lessonTitle: params.lessonTitle,
            providerOverride: params.primaryProvider,
            fallbackOverride: params.fallbackOverride,
          });
          const processedContext = buildProcessedTranscriptContext(processed);
          activePrompts = buildPromptForType({
            generationType: params.generationType,
            lessonTitle: params.lessonTitle || "Lecture",
            normalizedTranscript: processedContext,
            count: params.count ?? 5,
            difficulty: params.difficulty ?? "mixed",
            length: params.length ?? "detailed",
            language: params.language ?? "en",
          });
        } catch (pipelineErr) {
          console.warn("[ai-generation] chunk pipeline fallback to raw transcript", {
            generationId: params.generationId,
            error: pipelineErr instanceof Error ? pipelineErr.message : String(pipelineErr),
          });
        }
      }

      const schema = getOutputSchemaForType(params.generationType);
      const result = await generateStructuredWithFallback(
        {
          systemPrompt: activePrompts.systemPrompt,
          userPrompt: activePrompts.userPrompt,
          temperature: 0.2,
          maxOutputTokens: 4096,
          timeoutMs: 90000,
        },
        schema,
        {
          primaryProvider: params.primaryProvider,
          fallbackProvider: params.fallbackOverride,
        }
      );

      const outputPayload =
        params.lessonTitle &&
        (params.generationType === "ASSIGNMENT" || params.generationType === "SHORT_NOTES") &&
        result.data &&
        typeof result.data === "object"
          ? {
              ...(result.data as Record<string, unknown>),
              title: buildLectureArtifactName(
                params.lessonTitle,
                params.generationType === "ASSIGNMENT" ? "assignment" : "short_notes"
              ),
            }
          : result.data;

      await db
        .update(lessonAiGenerations)
        .set({
          status: "DRAFT",
          provider: result.provider,
          model: result.model,
          outputJson: outputPayload,
          tokenUsage: {
            ...result.tokenUsage,
            durationMs: result.durationMs,
          },
          errorMessage: null,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(lessonAiGenerations.id, params.generationId));
    } catch (err) {
      await db
        .update(lessonAiGenerations)
        .set({
          status: "FAILED",
          errorMessage: sanitizeErrorMessage(err),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(lessonAiGenerations.id, params.generationId));
    }
  },

  async listByLesson(lessonId: string, generationType?: AiGenerationType): Promise<AiGenerationDto[]> {
    const conditions = [
      eq(lessonAiGenerations.lessonId, lessonId),
      isNull(lessonAiGenerations.deletedAt),
    ];
    if (generationType) {
      conditions.push(eq(lessonAiGenerations.generationType, generationType));
    }
    const rows = await db
      .select()
      .from(lessonAiGenerations)
      .where(and(...conditions))
      .orderBy(desc(lessonAiGenerations.createdAt));

    // Self-heal stale PUBLISHED state if the published quiz/assignment was deleted or detached from its module
    const pubIds = rows
      .filter(
        (r) =>
          (r.generationType === "QUIZ" || r.generationType === "ASSIGNMENT") &&
          r.status === "PUBLISHED" &&
          Boolean(r.publishedLessonId)
      )
      .map((r) => String(r.publishedLessonId));

    if (pubIds.length > 0) {
      const attachedRows = await db
        .select({ lessonId: moduleLessons.lessonId })
        .from(moduleLessons)
        .innerJoin(lessons, eq(lessons.id, moduleLessons.lessonId))
        .where(inArray(moduleLessons.lessonId, pubIds));
      const aliveSet = new Set(attachedRows.map((a) => a.lessonId));
      const staleGenIds = rows
        .filter((r) => r.publishedLessonId && pubIds.includes(r.publishedLessonId) && !aliveSet.has(r.publishedLessonId))
        .map((r) => r.id);

      if (staleGenIds.length > 0) {
        const now = new Date().toISOString();
        await db
          .update(lessonAiGenerations)
          .set({
            status: "DRAFT",
            publishedLessonId: null,
            publishedBy: null,
            publishedAt: null,
            updatedAt: now,
          })
          .where(inArray(lessonAiGenerations.id, staleGenIds));
        for (const r of rows) {
          if (staleGenIds.includes(r.id)) {
            r.status = "DRAFT";
            r.publishedLessonId = null;
            r.publishedBy = null;
            r.publishedAt = null;
          }
        }
      }
    }

    return rows.map(toDto);
  },

  async getById(lessonId: string, generationId: string): Promise<AiGenerationDto> {
    const [row] = await db
      .select()
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.id, generationId),
          eq(lessonAiGenerations.lessonId, lessonId),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .limit(1);

    if (!row) {
      throw new NotFoundError("AI generation not found");
    }

    return toDto(row);
  },

  async patchDraft(
    lessonId: string,
    generationId: string,
    input: unknown,
    userId?: string
  ): Promise<AiGenerationDto> {
    const [existing] = await db
      .select()
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.id, generationId),
          eq(lessonAiGenerations.lessonId, lessonId),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundError("AI generation not found");
    }
    if (existing.status !== "DRAFT" && existing.status !== "PUBLISHED") {
      throw new ValidationError(`Cannot edit generation in status ${existing.status}`);
    }

    const genType = existing.generationType as AiGenerationType;
    const schema = getOutputSchemaForType(genType);
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ValidationError(`Invalid ${genType} draft update`, parsed.error.flatten());
    }

    const [updated] = await db
      .update(lessonAiGenerations)
      .set({
        editedJson: parsed.data,
        updatedBy: userId || null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(lessonAiGenerations.id, generationId))
      .returning();

    await recordAiAuditLog({
      lessonId,
      generationId,
      generationType: genType,
      action: "EDIT",
      actorId: userId || null,
    });

    return toDto(updated);
  },

  async refineDraftWithPrompt(
    lessonId: string,
    generationId: string,
    instruction: string,
    userId?: string,
    providerOverride?: LlmProvider,
    fallbackOverride?: LlmProvider | null
  ): Promise<AiGenerationDto> {
    const cleanInstruction = String(instruction || "").trim();
    if (cleanInstruction.length < 3 || cleanInstruction.length > 1000) {
      throw new ValidationError("Refinement prompt must be between 3 and 1000 characters.");
    }

    const [existing] = await db
      .select()
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.id, generationId),
          eq(lessonAiGenerations.lessonId, lessonId),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundError("AI generation not found");
    }
    if (existing.status !== "DRAFT" && existing.status !== "PUBLISHED") {
      throw new ValidationError(`Cannot refine generation in status ${existing.status}`);
    }

    const [transcript] = await db
      .select()
      .from(lessonTranscripts)
      .where(eq(lessonTranscripts.id, existing.transcriptId))
      .limit(1);

    const genType = existing.generationType as AiGenerationType;
    const schema = getOutputSchemaForType(genType);
    const currentJson = existing.editedJson || existing.outputJson;

    const systemPrompt = [
      "You are refining an existing educational AI draft based on an admin's update prompt.",
      "Keep all content grounded in the lecture transcript and preserve the exact required JSON schema with NO extra keys.",
      "Never output HTML tags, <script>, <svg>, or inline event handlers.",
      "Return ONLY valid JSON.",
    ].join("\n");

    const userPrompt = [
      `Generation Type: ${genType}`,
      `Admin Update Instruction: ${cleanInstruction}`,
      "",
      "Current Draft JSON:",
      JSON.stringify(currentJson),
      "",
      "<TRANSCRIPT_DATA>",
      String(transcript?.normalizedText || "").replace(/<\/?TRANSCRIPT_DATA>/gi, "[TRANSCRIPT_TAG]"),
      "</TRANSCRIPT_DATA>",
    ].join("\n");

    const primaryProvider = providerOverride ?? createLlmProvider();
    const result = await generateStructuredWithFallback(
      {
        systemPrompt,
        userPrompt,
        temperature: 0.2,
        maxOutputTokens: 4096,
      },
      schema,
      {
        primaryProvider,
        fallbackProvider: fallbackOverride,
      }
    );

    const [updated] = await db
      .update(lessonAiGenerations)
      .set({
        editedJson: result.data,
        updatedBy: userId || null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(lessonAiGenerations.id, generationId))
      .returning();

    await recordAiAuditLog({
      lessonId,
      generationId,
      generationType: genType,
      action: "EDIT",
      actorId: userId || null,
      metadata: { mode: "REFINE_WITH_PROMPT" },
    });

    return toDto(updated);
  },

  // Backward-compatible alias for quiz PATCH
  async patchQuizDraft(lessonId: string, generationId: string, input: unknown, userId?: string) {
    return this.patchDraft(lessonId, generationId, input, userId);
  },

  async publishGeneration(
    lessonId: string,
    generationId: string,
    input: unknown,
    userId?: string
  ): Promise<{ generation: AiGenerationDto; publishedLesson?: any }> {
    const [generation] = await db
      .select()
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.id, generationId),
          eq(lessonAiGenerations.lessonId, lessonId),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .limit(1);

    if (!generation) {
      throw new NotFoundError("AI generation not found");
    }
    if (generation.status !== "DRAFT" && generation.status !== "PUBLISHED") {
      throw new ValidationError(`Cannot publish generation in status ${generation.status}`);
    }

    const genType = generation.generationType as AiGenerationType;
    if (
      (genType === "QUIZ" || genType === "ASSIGNMENT") &&
      generation.status === "PUBLISHED" &&
      generation.publishedLessonId
    ) {
      const [stillAttached] = await db
        .select({ lessonId: moduleLessons.lessonId })
        .from(moduleLessons)
        .innerJoin(lessons, eq(lessons.id, moduleLessons.lessonId))
        .where(eq(moduleLessons.lessonId, generation.publishedLessonId))
        .limit(1);

      if (stillAttached) {
        throw new ValidationError(
          `This ${genType === "QUIZ" ? "quiz" : "assignment"} is already published.`
        );
      }

      // Published lesson was deleted/detached from the module — reset stale state and allow re-publish
      await db
        .update(lessonAiGenerations)
        .set({
          status: "DRAFT",
          publishedLessonId: null,
          publishedBy: null,
          publishedAt: null,
        })
        .where(eq(lessonAiGenerations.id, generation.id));
    }

    const effectiveData = generation.editedJson || generation.outputJson;
    if (!effectiveData) {
      throw new ValidationError("Generation has no content to publish");
    }

    if (genType === "QUIZ") {
      return this.publishQuizFromRow(generation, effectiveData as QuizGenerationOutput, input, userId);
    }

    if (genType === "ASSIGNMENT") {
      return this.publishAssignmentFromRow(generation, effectiveData as AssignmentOutput, input, userId);
    }

    // SHORT_NOTES or STUDY_BOARD: unpublish previous active published item of same type for this lesson
    const now = new Date().toISOString();
    await db
      .update(lessonAiGenerations)
      .set({
        status: "DRAFT",
        publishedBy: null,
        publishedAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(lessonAiGenerations.lessonId, lessonId),
          eq(lessonAiGenerations.generationType, genType),
          eq(lessonAiGenerations.status, "PUBLISHED"),
          ne(lessonAiGenerations.id, generationId)
        )
      );

    const [updatedGen] = await db
      .update(lessonAiGenerations)
      .set({
        status: "PUBLISHED",
        publishedBy: userId || null,
        publishedAt: now,
        updatedBy: userId || null,
        updatedAt: now,
      })
      .where(eq(lessonAiGenerations.id, generationId))
      .returning();

    await recordAiAuditLog({
      lessonId,
      generationId,
      generationType: genType,
      action: "PUBLISH",
      actorId: userId || null,
    });

    return { generation: toDto(updatedGen) };
  },

  async publishQuizGeneration(
    lessonId: string,
    generationId: string,
    input: unknown,
    userId?: string
  ) {
    return this.publishGeneration(lessonId, generationId, input, userId);
  },

  async publishQuizFromRow(
    generation: any,
    sourceOutput: QuizGenerationOutput,
    input: unknown,
    userId?: string
  ): Promise<{ generation: AiGenerationDto; publishedLesson: any }> {
    const parsed = PublishQuizSchema.safeParse(input);
    if (!parsed.success) {
      throw new ValidationError("Invalid publish payload", parsed.error.flatten());
    }
    const wantedIds = new Set(parsed.data.questionIds);
    const selectedQuestions = (sourceOutput.questions || []).filter((q) => wantedIds.has(q.id));
    if (selectedQuestions.length === 0) {
      throw new ValidationError("At least one valid questionId must be selected to publish");
    }

    const [lectureLesson] = await db
      .select({ id: lessons.id, title: lessons.title, slug: lessons.slug, content: lessons.content })
      .from(lessons)
      .where(eq(lessons.id, generation.lessonId))
      .limit(1);

    if (!lectureLesson) {
      throw new NotFoundError("Source lecture lesson not found");
    }

    let inheritedFolderId: string | undefined;
    try {
      const parsedLectureContent =
        typeof lectureLesson.content === "string"
          ? JSON.parse(lectureLesson.content)
          : lectureLesson.content;
      if (
        parsedLectureContent &&
        typeof parsedLectureContent.folderId === "string" &&
        parsedLectureContent.folderId.trim()
      ) {
        inheritedFolderId = parsedLectureContent.folderId.trim();
      }
    } catch {
      // ignore non-JSON content
    }

    const [moduleAttachment] = await db
      .select({ moduleId: moduleLessons.moduleId, position: moduleLessons.position })
      .from(moduleLessons)
      .where(eq(moduleLessons.lessonId, generation.lessonId))
      .limit(1);

    const quizTitle =
      parsed.data.title || buildLectureArtifactName(lectureLesson.title, "quiz");
    const uniqueSuffix = `${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`;
    const quizSlug = `ai-quiz-${lectureLesson.slug}-${uniqueSuffix}`.slice(0, 120);

    const lessonContentPayload = {
      type: "QUIZ",
      category: "PRACTICE",
      curriculumMode: "PRACTICE",
      practiceType: "MCQ",
      contentMarkdown: "",
      aiGenerated: true,
      sourceLessonId: generation.lessonId,
      sourceGenerationId: generation.id,
      ...(inheritedFolderId ? { folderId: inheritedFolderId } : {}),
      quiz: {
        passingScorePercent: parsed.data.passingScorePercent,
        questions: selectedQuestions.map((q) => ({
          id: q.id,
          question: q.question,
          options: q.options,
          correctOptionIndex: q.correctOptionIndex,
          explanation: q.explanation,
        })),
      },
    };

    const createdLesson = await lessonsService.create({
      title: quizTitle,
      slug: quizSlug,
      status: "PUBLISHED",
      content: JSON.stringify(lessonContentPayload),
    });

    if (moduleAttachment) {
      await modulesService.attachLesson(
        moduleAttachment.moduleId,
        createdLesson.id,
        moduleAttachment.position + 1
      );
    }

    const now = new Date().toISOString();
    const [updatedGen] = await db
      .update(lessonAiGenerations)
      .set({
        status: "PUBLISHED",
        publishedLessonId: createdLesson.id,
        publishedBy: userId || null,
        publishedAt: now,
        deadlineAt: createdLesson.deadlineAt || null,
        updatedBy: userId || null,
        updatedAt: now,
      })
      .where(eq(lessonAiGenerations.id, generation.id))
      .returning();

    await recordAiAuditLog({
      lessonId: generation.lessonId,
      generationId: generation.id,
      generationType: "QUIZ",
      action: "PUBLISH",
      actorId: userId || null,
      metadata: { publishedLessonId: createdLesson.id, questionCount: selectedQuestions.length },
    });

    return { generation: toDto(updatedGen), publishedLesson: createdLesson };
  },

  async publishAssignmentFromRow(
    generation: any,
    data: AssignmentOutput,
    input: unknown,
    userId?: string
  ): Promise<{ generation: AiGenerationDto; publishedLesson: any }> {
    const parsed = PublishAssignmentSchema.safeParse(input ?? {});
    if (!parsed.success) {
      throw new ValidationError("Invalid assignment publish payload", parsed.error.flatten());
    }

    const [lectureLesson] = await db
      .select({ id: lessons.id, title: lessons.title, slug: lessons.slug, content: lessons.content })
      .from(lessons)
      .where(eq(lessons.id, generation.lessonId))
      .limit(1);

    if (!lectureLesson) {
      throw new NotFoundError("Source lecture lesson not found");
    }

    let inheritedFolderId: string | undefined;
    try {
      const parsedLectureContent =
        typeof lectureLesson.content === "string"
          ? JSON.parse(lectureLesson.content)
          : lectureLesson.content;
      if (
        parsedLectureContent &&
        typeof parsedLectureContent.folderId === "string" &&
        parsedLectureContent.folderId.trim()
      ) {
        inheritedFolderId = parsedLectureContent.folderId.trim();
      }
    } catch {
      // ignore non-JSON content
    }

    const [lectureModule] = await db
      .select({ moduleId: moduleLessons.moduleId, position: moduleLessons.position })
      .from(moduleLessons)
      .where(eq(moduleLessons.lessonId, generation.lessonId))
      .limit(1);

    const targetModuleId = parsed.data.moduleId || lectureModule?.moduleId;
    const targetPosition =
      parsed.data.position || (lectureModule ? lectureModule.position + 1 : undefined);

    const title =
      parsed.data.title || buildLectureArtifactName(lectureLesson.title, "assignment");
    const uniqueSuffix = `${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`;
    const slug = `ai-assignment-${lectureLesson.slug}-${uniqueSuffix}`.slice(0, 120);

    const lessonContentPayload = {
      type: "ASSIGNMENT",
      category: "PRACTICE",
      curriculumMode: "PRACTICE",
      practiceType: "PROJECT",
      contentMarkdown: assignmentToMarkdown(data),
      aiGenerated: true,
      sourceLessonId: generation.lessonId,
      sourceGenerationId: generation.id,
      allowStudentDownload: parsed.data.allowStudentDownload,
      ...(inheritedFolderId && (!targetModuleId || targetModuleId === lectureModule?.moduleId)
        ? { folderId: inheritedFolderId }
        : {}),
      assignment: data,
    };

    const createdLesson = await lessonsService.create({
      title,
      slug,
      status: "PUBLISHED",
      durationMinutes: data.estimated_time_minutes,
      content: JSON.stringify(lessonContentPayload),
    });

    if (targetModuleId) {
      await modulesService.attachLesson(targetModuleId, createdLesson.id, targetPosition);
    }

    const now = new Date().toISOString();
    const [updatedGen] = await db
      .update(lessonAiGenerations)
      .set({
        status: "PUBLISHED",
        publishedLessonId: createdLesson.id,
        allowStudentDownload: parsed.data.allowStudentDownload,
        publishedBy: userId || null,
        publishedAt: now,
        deadlineAt: createdLesson.deadlineAt || null,
        updatedBy: userId || null,
        updatedAt: now,
      })
      .where(eq(lessonAiGenerations.id, generation.id))
      .returning();

    await recordAiAuditLog({
      lessonId: generation.lessonId,
      generationId: generation.id,
      generationType: "ASSIGNMENT",
      action: "PUBLISH",
      actorId: userId || null,
      metadata: {
        publishedLessonId: createdLesson.id,
        moduleId: targetModuleId || null,
        allowStudentDownload: parsed.data.allowStudentDownload,
      },
    });

    return { generation: toDto(updatedGen), publishedLesson: createdLesson };
  },

  async unpublishGeneration(
    lessonId: string,
    generationId: string,
    userId?: string
  ): Promise<AiGenerationDto> {
    const [existing] = await db
      .select()
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.id, generationId),
          eq(lessonAiGenerations.lessonId, lessonId),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundError("AI generation not found");
    }

    const now = new Date().toISOString();
    const [updated] = await db
      .update(lessonAiGenerations)
      .set({
        status: "DRAFT",
        publishedBy: null,
        publishedAt: null,
        updatedBy: userId || null,
        updatedAt: now,
      })
      .where(eq(lessonAiGenerations.id, generationId))
      .returning();

    await recordAiAuditLog({
      lessonId,
      generationId,
      generationType: existing.generationType,
      action: "UNPUBLISH",
      actorId: userId || null,
    });

    return toDto(updated);
  },

  async deleteGeneration(lessonId: string, generationId: string, userId?: string): Promise<void> {
    const [existing] = await db
      .select()
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.id, generationId),
          eq(lessonAiGenerations.lessonId, lessonId),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundError("AI generation not found");
    }

    const now = new Date().toISOString();
    await db
      .update(lessonAiGenerations)
      .set({
        status: existing.status === "PUBLISHED" ? "DRAFT" : existing.status,
        deletedAt: now,
        updatedBy: userId || null,
        updatedAt: now,
      })
      .where(eq(lessonAiGenerations.id, generationId));

    await recordAiAuditLog({
      lessonId,
      generationId,
      generationType: existing.generationType,
      action: "DELETE",
      actorId: userId || null,
    });
  },

  async getPublishedStudentStudyAids(lessonId: string): Promise<{
    shortNotes: ShortNotesOutput | null;
    studyBoard: StudyBoardOutput | null;
  }> {
    const rows = await db
      .select({
        generationType: lessonAiGenerations.generationType,
        outputJson: lessonAiGenerations.outputJson,
        editedJson: lessonAiGenerations.editedJson,
        publishedAt: lessonAiGenerations.publishedAt,
      })
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.lessonId, lessonId),
          eq(lessonAiGenerations.status, "PUBLISHED"),
          inArray(lessonAiGenerations.generationType, ["SHORT_NOTES", "STUDY_BOARD"]),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .orderBy(desc(lessonAiGenerations.publishedAt));

    let shortNotes: ShortNotesOutput | null = null;
    let studyBoard: StudyBoardOutput | null = null;

    for (const row of rows) {
      const payload = (row.editedJson || row.outputJson) as any;
      if (!payload) continue;
      if (row.generationType === "SHORT_NOTES" && !shortNotes) {
        shortNotes = payload as ShortNotesOutput;
      } else if (row.generationType === "STUDY_BOARD" && !studyBoard) {
        studyBoard = payload as StudyBoardOutput;
      }
    }

    return { shortNotes, studyBoard };
  },

  async listSmartBoardLecturesForStudent(userId: string, isStaffOrMentor = false) {
    let enrolledCourseIds: string[] = [];
    if (!isStaffOrMentor) {
      const enrRows = await db
        .select({
          itemType: enrollments.itemType,
          itemId: enrollments.itemId,
          pathwayId: enrollments.pathwayId,
        })
        .from(enrollments)
        .where(and(eq(enrollments.userId, userId), eq(enrollments.status, "ACTIVE")));

      const directCourses = enrRows
        .filter((e) => e.itemType === "COURSE")
        .map((e) => e.itemId)
        .filter((id): id is string => Boolean(id));
      const pathwayKeys = Array.from(
        new Set(
          enrRows
            .filter((e) => e.itemType === "PATHWAY" || Boolean(e.pathwayId))
            .flatMap((e) => [e.pathwayId, e.itemId])
            .filter((id): id is string => Boolean(id))
        )
      );

      let pathwayCourseIds: string[] = [];
      if (pathwayKeys.length > 0) {
        const pcRows = await db
          .select({ courseId: pathwayCourses.courseId })
          .from(pathwayCourses)
          .where(inArray(pathwayCourses.pathwayId, pathwayKeys));
        pathwayCourseIds = pcRows
          .map((r) => r.courseId)
          .filter((id): id is string => Boolean(id));
      }

      enrolledCourseIds = Array.from(new Set([...directCourses, ...pathwayCourseIds]));
      if (enrolledCourseIds.length === 0) {
        return [];
      }
    }

    const now = new Date().toISOString();
    const rows = await db
      .select({
        lessonId: lessons.id,
        lessonTitle: lessons.title,
        lessonStatus: lessons.status,
        lessonActive: lessons.isActive,
        lessonUnlockAt: lessons.unlockAt,
        lessonLockAt: lessons.lockAt,
        moduleId: modules.id,
        moduleTitle: modules.title,
        modulePosition: courseModules.position,
        lessonPosition: moduleLessons.position,
        courseId: courses.id,
        courseTitle: courses.title,
        transcriptId: lessonTranscripts.id,
        contentHash: lessonTranscripts.contentHash,
        language: lessonTranscripts.language,
        wordCount: lessonTranscripts.wordCount,
      })
      .from(lessonTranscripts)
      .innerJoin(lessons, eq(lessonTranscripts.lessonId, lessons.id))
      .innerJoin(moduleLessons, eq(lessons.id, moduleLessons.lessonId))
      .innerJoin(modules, eq(moduleLessons.moduleId, modules.id))
      .innerJoin(courseModules, eq(modules.id, courseModules.moduleId))
      .innerJoin(courses, eq(courseModules.courseId, courses.id))
      .where(
        and(
          eq(lessonTranscripts.isActive, true),
          ...(isStaffOrMentor ? [] : [inArray(courses.id, enrolledCourseIds)])
        )
      )
      .orderBy(courses.title, courseModules.position, moduleLessons.position);

    const visible = rows.filter((r) => {
      if (isStaffOrMentor) return true;
      if (!r.lessonActive || r.lessonStatus !== "PUBLISHED") return false;
      if (r.lessonUnlockAt && r.lessonUnlockAt > now) return false;
      if (r.lessonLockAt && r.lessonLockAt <= now) return false;
      return true;
    });

    if (visible.length === 0) return [];

    const hashes = Array.from(new Set(visible.map((v) => v.contentHash)));
    const cachedBoards = await db
      .select({ contentHash: lessonAiGenerations.contentHash })
      .from(lessonAiGenerations)
      .where(
        and(
          inArray(lessonAiGenerations.contentHash, hashes),
          eq(lessonAiGenerations.generationType, "STUDY_BOARD"),
          inArray(lessonAiGenerations.status, ["DRAFT", "PUBLISHED"]),
          isNull(lessonAiGenerations.deletedAt)
        )
      );
    const cachedSet = new Set(cachedBoards.map((c) => c.contentHash));

    return visible.map((v) => ({
      lessonId: v.lessonId,
      lessonTitle: v.lessonTitle,
      courseId: v.courseId,
      courseTitle: v.courseTitle,
      moduleId: v.moduleId,
      moduleTitle: v.moduleTitle,
      language: v.language,
      wordCount: v.wordCount,
      hasCachedBoard: cachedSet.has(v.contentHash),
    }));
  },

  async getOrGenerateStudentStudyBoard(
    lessonId: string,
    languageOverride?: AiLanguage,
    providerOverride?: LlmProvider,
    fallbackOverride?: LlmProvider | null
  ): Promise<{
    lessonId: string;
    lessonTitle: string;
    studyBoard: StudyBoardOutput;
    shortNotes?: any;
    processedChunks?: ProcessedTranscriptChunk[];
    cached: boolean;
  }> {
    const [lesson] = await db
      .select({ id: lessons.id, title: lessons.title })
      .from(lessons)
      .where(eq(lessons.id, lessonId))
      .limit(1);

    if (!lesson) {
      throw new NotFoundError("Lesson not found");
    }

    const [transcript] = await db
      .select()
      .from(lessonTranscripts)
      .where(
        and(eq(lessonTranscripts.lessonId, lessonId), eq(lessonTranscripts.isActive, true))
      )
      .limit(1);

    if (!transcript) {
      throw new NotFoundError("No transcript cache is available for this lecture yet.");
    }

    const language = (languageOverride || "en") as AiLanguage;
    const paramsHash = computeParamsHash({ language });
    const primaryProvider = providerOverride ?? createLlmProvider();

    const storedPayload =
      transcript.processingStatus === "READY" &&
        transcript.processedChunks &&
        typeof transcript.processedChunks === "object" &&
        (transcript.processedChunks as any).version === TRANSCRIPT_PIPELINE_VERSION &&
        Array.isArray((transcript.processedChunks as any).chunks)
        ? (transcript.processedChunks as any)
        : null;

    const processedChunks: ProcessedTranscriptChunk[] = storedPayload ? storedPayload.chunks : [];
    const transcriptContextForBoard = storedPayload
      ? buildProcessedTranscriptContext(storedPayload)
      : transcript.normalizedText;

    if (!storedPayload && transcript.processingStatus !== "PROCESSING") {
      transcriptPipelineService.triggerBackgroundProcessing(transcript.id);
    }

    const promptBundle = buildStudyBoardPrompt({
      lessonTitle: lesson.title,
      normalizedTranscript: transcriptContextForBoard,
      language,
    });

    const [cachedRow] = await db
      .select()
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.contentHash, transcript.contentHash),
          eq(lessonAiGenerations.generationType, "STUDY_BOARD"),
          eq(lessonAiGenerations.promptVersion, promptBundle.promptVersion),
          eq(lessonAiGenerations.model, primaryProvider.model),
          eq(lessonAiGenerations.paramsHash, paramsHash),
          inArray(lessonAiGenerations.status, ["DRAFT", "PUBLISHED"]),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .orderBy(desc(lessonAiGenerations.createdAt))
      .limit(1);

    const [shortNotesRow] = await db
      .select({
        editedJson: lessonAiGenerations.editedJson,
        outputJson: lessonAiGenerations.outputJson,
      })
      .from(lessonAiGenerations)
      .where(
        and(
          eq(lessonAiGenerations.lessonId, lesson.id),
          eq(lessonAiGenerations.generationType, "SHORT_NOTES"),
          eq(lessonAiGenerations.status, "PUBLISHED"),
          isNull(lessonAiGenerations.deletedAt)
        )
      )
      .orderBy(desc(lessonAiGenerations.publishedAt), desc(lessonAiGenerations.createdAt))
      .limit(1);

    const shortNotes = shortNotesRow
      ? ((shortNotesRow.editedJson || shortNotesRow.outputJson) as any)
      : null;

    if (cachedRow && (cachedRow.editedJson || cachedRow.outputJson)) {
      return {
        lessonId: lesson.id,
        lessonTitle: lesson.title,
        studyBoard: (cachedRow.editedJson || cachedRow.outputJson) as StudyBoardOutput,
        shortNotes,
        processedChunks,
        cached: true,
      };
    }

    let result;
    try {
      result = await generateStructuredWithFallback(
        {
          systemPrompt: promptBundle.systemPrompt,
          userPrompt: promptBundle.userPrompt,
          temperature: 0.2,
          maxOutputTokens: 4096,
          timeoutMs: 22000,
        },
        getOutputSchemaForType("STUDY_BOARD"),
        {
          primaryProvider,
          fallbackProvider: fallbackOverride,
        }
      );
    } catch (genErr) {
      const [fallbackRow] = await db
        .select()
        .from(lessonAiGenerations)
        .where(
          and(
            eq(lessonAiGenerations.lessonId, lesson.id),
            eq(lessonAiGenerations.generationType, "STUDY_BOARD"),
            inArray(lessonAiGenerations.status, ["DRAFT", "PUBLISHED"]),
            isNull(lessonAiGenerations.deletedAt)
          )
        )
        .orderBy(desc(lessonAiGenerations.createdAt))
        .limit(1);

      if (fallbackRow && (fallbackRow.editedJson || fallbackRow.outputJson)) {
        return {
          lessonId: lesson.id,
          lessonTitle: lesson.title,
          studyBoard: (fallbackRow.editedJson || fallbackRow.outputJson) as StudyBoardOutput,
          shortNotes,
          processedChunks,
          cached: true,
        };
      }

      if (processedChunks.length > 0) {
        const synthesizedBoard: StudyBoardOutput = {
          hook: processedChunks[0].summary,
          prerequisites: processedChunks[0].keyTerms.slice(0, 4),
          big_idea: processedChunks[0].detailedExplanation.slice(0, 500),
          sections: processedChunks.slice(0, 14).map((ch) => ({
            heading: ch.title,
            bullets: ch.keyPoints.slice(0, 4),
            visual:
              ch.diagramNodes.length >= 2
                ? {
                  type: "flow" as const,
                  nodes: ch.diagramNodes.slice(0, 6),
                  edges: ch.diagramNodes.slice(0, 5).map((n, idx) => ({
                    from: n,
                    to: ch.diagramNodes[idx + 1] || n,
                  })).slice(0, -1),
                }
                : null,
          })),
          analogy: processedChunks[0].contextCarryover || processedChunks[0].summary,
          worked_example: {
            problem: processedChunks.find((c) => c.workedExample)?.workedExample || lesson.title,
            steps: processedChunks[0].smartboardSteps.map((s) => s.detail).slice(0, 4),
            answer: processedChunks[0].summary,
          },
          misconceptions: [
            {
              myth: "Skipping foundational concepts in the lecture",
              truth: processedChunks[0].keyPoints[0] || processedChunks[0].summary,
            },
          ],
          remember: processedChunks.slice(0, 4).map((c) => `${c.title}: ${c.keyPoints[0] || c.summary}`),
        };
        return {
          lessonId: lesson.id,
          lessonTitle: lesson.title,
          studyBoard: synthesizedBoard,
          shortNotes,
          processedChunks,
          cached: false,
        };
      }

      throw new HttpError(
        502,
        sanitizeErrorMessage(genErr) || "SmartBoard generation failed. Please retry shortly.",
        undefined,
        "SMARTBOARD_GENERATION_FAILED"
      );
    }

    const now = new Date().toISOString();
    await db.insert(lessonAiGenerations).values({
      id: `aigen_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`,
      lessonId: lesson.id,
      transcriptId: transcript.id,
      contentHash: transcript.contentHash,
      generationType: "STUDY_BOARD",
      status: "PUBLISHED",
      provider: result.provider,
      model: result.model,
      promptVersion: promptBundle.promptVersion,
      params: { language },
      paramsHash,
      outputJson: result.data,
      tokenUsage: { ...result.tokenUsage, durationMs: result.durationMs },
      publishedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    return {
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      studyBoard: result.data as StudyBoardOutput,
      shortNotes,
      processedChunks,
      cached: false,
    };
  },
};
