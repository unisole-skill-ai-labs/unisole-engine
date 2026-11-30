import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  PEDAGOGICAL_QUALITY_RULE,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "../ai/prompts/shared";
import { AiLanguage } from "../ai/schemas";
import { db } from "../db";
import { lessons, lessonTranscripts } from "../db/schema";
import {
  extractCommonContextWords,
  splitTranscriptWithOverlap,
} from "../utils/transcript-chunker";
import {
  createLlmProvider,
  generateStructuredWithFallback,
  LlmProvider,
} from "./llm";

export const TRANSCRIPT_PIPELINE_VERSION = "chunk-pipeline-v3";

export const SmartboardChunkStepSchema = z.object({
  title: z.string().min(2).max(160),
  formula: z.string().max(400).optional().default(""),
  detail: z.string().min(3).max(900),
  highlightLabel: z.string().max(80).optional().default(""),
});

export const ProcessedChunkLlmSchema = z.object({
  title: z.string().min(2).max(180),
  summary: z.string().min(10).max(900),
  detailedExplanation: z.string().min(20).max(2500),
  keyPoints: z.array(z.string().min(2).max(400)).min(2).max(6),
  keyTerms: z.array(z.string().min(1).max(80)).min(1).max(10),
  formulaOrCode: z.string().max(800).optional().default(""),
  workedExample: z.string().max(900).optional().default(""),
  smartboardSteps: z.array(SmartboardChunkStepSchema).min(2).max(4),
  diagramNodes: z.array(z.string().min(1).max(80)).min(2).max(6),
  contextCarryover: z.string().min(5).max(500),
});

export interface ProcessedTranscriptChunk extends z.infer<typeof ProcessedChunkLlmSchema> {
  index: number;
  totalChunks: number;
  wordCount: number;
}

export interface ProcessedTranscriptPayload {
  version: string;
  language: string;
  commonWords: string[];
  totalChunks: number;
  chunks: ProcessedTranscriptChunk[];
  processedAt: string;
}

const inFlightProcessing = new Map<string, Promise<ProcessedTranscriptPayload>>();

function sanitizeChunkField(val: unknown, maxLen: number): string {
  return String(val ?? "")
    .replace(/<\/?TRANSCRIPT_DATA>/gi, "[TRANSCRIPT_TAG]")
    .replace(/<\s*\/?\s*(script|iframe|svg|object|embed)\b|on\w+\s*=|javascript:/gi, "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLen);
}

function isReadyPayload(raw: unknown): raw is ProcessedTranscriptPayload {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as any;
  return (
    obj.version === TRANSCRIPT_PIPELINE_VERSION &&
    Array.isArray(obj.chunks) &&
    obj.chunks.length > 0
  );
}

export function buildProcessedTranscriptContext(
  payload: ProcessedTranscriptPayload,
  maxChars = 24000
): string {
  const header =
    payload.commonWords.length > 0
      ? `COMMON CONTEXT TERMS: ${payload.commonWords.join(", ")}\n\n`
      : "";

  const blocks = payload.chunks.map((chunk) => {
    const parts = [
      `[Chunk ${chunk.index}/${chunk.totalChunks}: ${chunk.title}]`,
      `Summary: ${chunk.summary}`,
      `Explanation: ${chunk.detailedExplanation}`,
      `Key Points: ${chunk.keyPoints.map((p) => `- ${p}`).join(" | ")}`,
    ];
    if (chunk.keyTerms.length > 0) {
      parts.push(`Terms: ${chunk.keyTerms.join(", ")}`);
    }
    if (chunk.formulaOrCode) {
      parts.push(`Formula/Code: ${chunk.formulaOrCode}`);
    }
    if (chunk.workedExample) {
      parts.push(`Example: ${chunk.workedExample}`);
    }
    return parts.join("\n");
  });

  const combined = `${header}${blocks.join("\n\n")}`;
  if (combined.length <= maxChars) return combined;

  // Proportionally trim each chunk block while keeping all chunks in sequence
  const perChunkBudget = Math.max(
    320,
    Math.floor((maxChars - header.length - 100) / Math.max(1, payload.chunks.length))
  );
  const compactBlocks = payload.chunks.map((chunk) => {
    const compact = [
      `[Chunk ${chunk.index}/${chunk.totalChunks}: ${chunk.title}]`,
      `Summary: ${chunk.summary}`,
      `Key Points: ${chunk.keyPoints.slice(0, 4).join("; ")}`,
      chunk.formulaOrCode ? `Code/Formula: ${chunk.formulaOrCode.slice(0, 220)}` : "",
      chunk.workedExample ? `Example: ${chunk.workedExample.slice(0, 240)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    return compact.slice(0, perChunkBudget);
  });

  return `${header}${compactBlocks.join("\n\n")}`.slice(0, maxChars);
}

export const transcriptPipelineService = {
  async ensureTranscriptProcessed(params: {
    transcriptId: string;
    lessonTitle?: string;
    force?: boolean;
    providerOverride?: LlmProvider;
    fallbackOverride?: LlmProvider | null;
  }): Promise<ProcessedTranscriptPayload> {
    if (!params.force) {
      const existingPromise = inFlightProcessing.get(params.transcriptId);
      if (existingPromise) {
        return existingPromise;
      }
    }

    const runPromise = (async (): Promise<ProcessedTranscriptPayload> => {
      const [transcript] = await db
        .select()
        .from(lessonTranscripts)
        .where(eq(lessonTranscripts.id, params.transcriptId))
        .limit(1);

      if (!transcript) {
        throw new Error(`Transcript ${params.transcriptId} not found`);
      }

      if (
        !params.force &&
        transcript.processingStatus === "READY" &&
        isReadyPayload(transcript.processedChunks)
      ) {
        return transcript.processedChunks;
      }

      let lessonTitle = params.lessonTitle || "";
      if (!lessonTitle) {
        const [lessonRow] = await db
          .select({ title: lessons.title })
          .from(lessons)
          .where(eq(lessons.id, transcript.lessonId))
          .limit(1);
        lessonTitle = lessonRow?.title || "Lecture";
      }

      await db
        .update(lessonTranscripts)
        .set({
          processingStatus: "PROCESSING",
          processingError: null,
        })
        .where(eq(lessonTranscripts.id, transcript.id));

      try {
        const language = (transcript.language || "en") as AiLanguage;
        const commonWords = extractCommonContextWords(
          transcript.normalizedText,
          lessonTitle
        );
        const rawChunks = splitTranscriptWithOverlap(transcript.normalizedText);
        const primaryProvider = params.providerOverride ?? createLlmProvider();

        const processedChunks: ProcessedTranscriptChunk[] = [];
        let previousContext = "Start of the lecture.";
        const rollingTerms = new Set<string>(commonWords);

        for (const rawChunk of rawChunks) {
          if (rawChunk.index > 1) {
            await new Promise((r) => setTimeout(r, 1200));
          }
          const commonWordsList = Array.from(rollingTerms).slice(0, 30);
          const systemPrompt = [
            "You are a senior AI engineering educator converting a raw lecture transcript chunk-by-chunk into clean, structured English study material.",
            UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
            PEDAGOGICAL_QUALITY_RULE,
            "LANGUAGE REQUIREMENT (CRITICAL): The raw transcript may be in Hindi (Devanagari), Hinglish (Romanized Hindi), or mixed English.",
            "You MUST translate and normalize ALL technical content into clear, natural, professional English.",
            "NEVER output Devanagari script or Romanized Hindi words (e.g., 'aur', 'mein', 'hota hai', 'samjhane ke liye', 'theek hai').",
            "Keep all technical terms, code identifiers, syntax, and formulas exact in English.",
            "Your job for this chunk:",
            "1. Use the COMMON CONTEXT TERMS and PREVIOUS CHUNK CONTEXT + OVERLAPPING WORDS to fix speech-to-text noise and preserve continuity.",
            "2. Produce a clean, well-structured English explanation of what the teacher taught in THIS chunk (do not repeat the overlap section verbatim; use it only for context).",
            "3. Build 3-4 concise English SmartBoard markerboard steps (1. Concept/Setup -> 2. Mechanics/Formula -> 3. Example/Result -> Tip) so students can learn this chunk sequentially on a white markerboard.",
            "Output ONLY valid JSON matching this exact schema:",
            "{",
            '  "title": string,',
            '  "summary": string,',
            '  "detailedExplanation": string,',
            '  "keyPoints": string[] (2-6 items),',
            '  "keyTerms": string[] (1-10 items),',
            '  "formulaOrCode": string (optional, empty string if none),',
            '  "workedExample": string (optional, empty string if none),',
            '  "smartboardSteps": [{ "title": string, "formula": string, "detail": string, "highlightLabel": string }] (2-4 items),',
            '  "diagramNodes": string[] (2-6 short node labels for visual diagram),',
            '  "contextCarryover": string (1-2 sentence bridge for the next chunk)',
            "}",
          ].join("\n");

          const userPrompt = [
            `Lesson Title: ${lessonTitle}`,
            `Chunk: ${rawChunk.index} of ${rawChunk.totalChunks}`,
            `Language: ${language}`,
            `Common Context Terms: ${commonWordsList.join(", ") || "None"}`,
            `Previous Chunk Context: ${previousContext}`,
            rawChunk.overlapText
              ? `\nOverlapping Common Words from Previous Chunk (context only):\n${rawChunk.overlapText}`
              : "",
            "",
            "<TRANSCRIPT_DATA>",
            rawChunk.chunkText.replace(/<\/?TRANSCRIPT_DATA>/gi, "[TRANSCRIPT_TAG]"),
            "</TRANSCRIPT_DATA>",
          ]
            .filter(Boolean)
            .join("\n");

          const result = await generateStructuredWithFallback(
            {
              systemPrompt,
              userPrompt,
              temperature: 0.15,
              maxOutputTokens: 2048,
            },
            ProcessedChunkLlmSchema,
            {
              primaryProvider,
              fallbackProvider: params.fallbackOverride,
            }
          );

          const data = result.data;
          for (const term of data.keyTerms) {
            if (term && term.length >= 2) rollingTerms.add(term.trim());
          }
          previousContext = `${data.title}: ${data.contextCarryover}`;

          processedChunks.push({
            index: rawChunk.index,
            totalChunks: rawChunk.totalChunks,
            wordCount: rawChunk.wordCount,
            title: sanitizeChunkField(data.title, 180),
            summary: sanitizeChunkField(data.summary, 900),
            detailedExplanation: sanitizeChunkField(data.detailedExplanation, 2500),
            keyPoints: data.keyPoints.map((p) => sanitizeChunkField(p, 400)).filter(Boolean),
            keyTerms: data.keyTerms.map((t) => sanitizeChunkField(t, 80)).filter(Boolean),
            formulaOrCode: sanitizeChunkField(data.formulaOrCode || "", 800),
            workedExample: sanitizeChunkField(data.workedExample || "", 900),
            smartboardSteps: data.smartboardSteps.map((s) => ({
              title: sanitizeChunkField(s.title, 160),
              formula: sanitizeChunkField(s.formula || "", 400),
              detail: sanitizeChunkField(s.detail, 900),
              highlightLabel: sanitizeChunkField(s.highlightLabel || s.title, 80),
            })),
            diagramNodes: data.diagramNodes.map((n) => sanitizeChunkField(n, 80)).filter(Boolean),
            contextCarryover: sanitizeChunkField(data.contextCarryover, 500),
          });
        }

        const now = new Date().toISOString();
        const payload: ProcessedTranscriptPayload = {
          version: TRANSCRIPT_PIPELINE_VERSION,
          language,
          commonWords: Array.from(rollingTerms).slice(0, 30),
          totalChunks: processedChunks.length,
          chunks: processedChunks,
          processedAt: now,
        };

        await db
          .update(lessonTranscripts)
          .set({
            processedChunks: payload,
            processingStatus: "READY",
            processingError: null,
            processedAt: now,
          })
          .where(eq(lessonTranscripts.id, transcript.id));

        return payload;
      } catch (err: any) {
        const message = String(err?.message || "Transcript chunk processing failed").slice(0, 400);
        await db
          .update(lessonTranscripts)
          .set({
            processingStatus: "FAILED",
            processingError: message,
          })
          .where(eq(lessonTranscripts.id, transcript.id));
        throw err;
      } finally {
        inFlightProcessing.delete(params.transcriptId);
      }
    })();

    inFlightProcessing.set(params.transcriptId, runPromise);
    return runPromise;
  },

  triggerBackgroundProcessing(transcriptId: string): void {
    this.ensureTranscriptProcessed({ transcriptId }).catch((err) => {
      console.warn("[transcript-pipeline] background processing failed", {
        transcriptId,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  },
};

