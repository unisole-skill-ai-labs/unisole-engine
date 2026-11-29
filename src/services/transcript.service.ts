import crypto from "crypto";
import fs from "fs";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { lessons, lessonTranscripts } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import {
  decodeUtf8BufferStrict,
  detectFormatFromFilename,
  parseTranscriptText,
  TranscriptSourceFormat,
} from "../utils/transcript-parser";
import {
  ProcessedTranscriptPayload,
  transcriptPipelineService,
} from "./transcript-pipeline.service";

export function isAiFeaturesEnabled(): boolean {
  return String(process.env.AI_FEATURES_ENABLED || "").toLowerCase().trim() === "true";
}

export function getQuizLimitsConfig() {
  return {
    minCount: 3,
    maxCount: 20,
    defaultCount: 5,
    maxTranscriptBytes: Number(process.env.AI_TRANSCRIPT_MAX_BYTES || 2 * 1024 * 1024),
  };
}

export interface TranscriptSummaryDto {
  id: string;
  lessonId: string;
  version: number;
  isActive: boolean;
  sourceFormat: string;
  language: string;
  wordCount: number;
  tokenEstimate: number;
  contentHash: string;
  segmentCount: number;
  processingStatus?: string;
  processingError?: string | null;
  processedChunkCount?: number;
  processedChunks?: ProcessedTranscriptPayload | null;
  preview: string;
  createdBy: string | null;
  createdAt: string;
  deduplicated?: boolean;
}

function toSummaryDto(row: any, deduplicated = false): TranscriptSummaryDto {
  const segs = Array.isArray(row.segments) ? row.segments : [];
  const norm = String(row.normalizedText || "");
  const processedPayload =
    row.processedChunks && typeof row.processedChunks === "object"
      ? (row.processedChunks as ProcessedTranscriptPayload)
      : null;
  return {
    id: row.id,
    lessonId: row.lessonId,
    version: row.version,
    isActive: row.isActive,
    sourceFormat: row.sourceFormat,
    language: row.language,
    wordCount: row.wordCount,
    tokenEstimate: row.tokenEstimate,
    contentHash: row.contentHash,
    segmentCount: segs.length,
    processingStatus: row.processingStatus || "PENDING",
    processingError: row.processingError || null,
    processedChunkCount: Array.isArray(processedPayload?.chunks)
      ? processedPayload.chunks.length
      : 0,
    processedChunks: processedPayload,
    preview: norm.slice(0, 500),
    createdBy: row.createdBy || null,
    createdAt: row.createdAt,
    ...(deduplicated ? { deduplicated: true } : {}),
  };
}

export const transcriptService = {
  async uploadFromBuffer(params: {
    lessonId: string;
    fileName: string;
    fileBuffer: Buffer;
    language?: string;
    userId?: string;
  }): Promise<TranscriptSummaryDto> {
    const sourceFormat = detectFormatFromFilename(params.fileName);
    const rawInput = decodeUtf8BufferStrict(params.fileBuffer);
    return this.saveParsed({
      lessonId: params.lessonId,
      rawInput,
      sourceFormat,
      language: params.language,
      userId: params.userId,
    });
  },

  async uploadFromFile(params: {
    lessonId: string;
    fileName: string;
    tempPath: string;
    language?: string;
    userId?: string;
  }): Promise<TranscriptSummaryDto> {
    const buf = fs.readFileSync(params.tempPath);
    return this.uploadFromBuffer({
      lessonId: params.lessonId,
      fileName: params.fileName,
      fileBuffer: buf,
      language: params.language,
      userId: params.userId,
    });
  },

  async uploadFromText(params: {
    lessonId: string;
    text: string;
    sourceFormat?: TranscriptSourceFormat;
    language?: string;
    userId?: string;
  }): Promise<TranscriptSummaryDto> {
    const fmt = params.sourceFormat || "PASTE";
    if (!["TXT", "SRT", "VTT", "MD", "PASTE"].includes(fmt)) {
      throw new ValidationError("sourceFormat must be TXT, SRT, VTT, MD, or PASTE");
    }
    return this.saveParsed({
      lessonId: params.lessonId,
      rawInput: params.text,
      sourceFormat: fmt,
      language: params.language,
      userId: params.userId,
    });
  },

  async saveParsed(params: {
    lessonId: string;
    rawInput: string;
    sourceFormat: TranscriptSourceFormat;
    language?: string;
    userId?: string;
  }): Promise<TranscriptSummaryDto> {
    const parsed = parseTranscriptText({
      rawInput: params.rawInput,
      sourceFormat: params.sourceFormat,
      language: params.language,
    });

    const summary = await db.transaction(async (tx) => {
      // Lock the lesson row to serialize concurrent transcript uploads for the same lesson
      const lessonLock = await tx.execute(
        sql`SELECT id FROM lessons WHERE id = ${params.lessonId} FOR UPDATE`
      );
      if (!lessonLock.rows || lessonLock.rows.length === 0) {
        throw new NotFoundError("Lesson not found");
      }

      const activeRows = await tx
        .select()
        .from(lessonTranscripts)
        .where(and(eq(lessonTranscripts.lessonId, params.lessonId), eq(lessonTranscripts.isActive, true)))
        .limit(1);

      const active = activeRows[0];
      if (active && active.contentHash === parsed.contentHash && active.language === parsed.language) {
        return toSummaryDto(active, true);
      }

      const maxVerRes = await tx.execute(
        sql`SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM lesson_transcripts WHERE lesson_id = ${params.lessonId}`
      );
      const nextVersion = Number((maxVerRes.rows?.[0] as any)?.max_ver || 0) + 1;

      if (active) {
        await tx
          .update(lessonTranscripts)
          .set({ isActive: false })
          .where(and(eq(lessonTranscripts.lessonId, params.lessonId), eq(lessonTranscripts.isActive, true)));
      }

      const id = `trn_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
      const [inserted] = await tx
        .insert(lessonTranscripts)
        .values({
          id,
          lessonId: params.lessonId,
          version: nextVersion,
          isActive: true,
          sourceFormat: parsed.sourceFormat,
          language: parsed.language,
          rawText: parsed.rawText,
          normalizedText: parsed.normalizedText,
          segments: parsed.segments,
          contentHash: parsed.contentHash,
          tokenEstimate: parsed.tokenEstimate,
          wordCount: parsed.wordCount,
          processingStatus: "PENDING",
          createdBy: params.userId || null,
        })
        .returning();

      return toSummaryDto(inserted, false);
    });

    if (!summary.deduplicated || summary.processingStatus === "PENDING" || summary.processingStatus === "FAILED") {
      transcriptPipelineService.triggerBackgroundProcessing(summary.id);
    }

    return summary;
  },

  async getActiveSummary(lessonId: string): Promise<TranscriptSummaryDto | null> {
    const lessonExists = await db
      .select({ id: lessons.id })
      .from(lessons)
      .where(eq(lessons.id, lessonId))
      .limit(1);
    if (lessonExists.length === 0) throw new NotFoundError("Lesson not found");

    const rows = await db
      .select()
      .from(lessonTranscripts)
      .where(and(eq(lessonTranscripts.lessonId, lessonId), eq(lessonTranscripts.isActive, true)))
      .limit(1);

    return rows[0] ? toSummaryDto(rows[0]) : null;
  },

  async listVersions(lessonId: string): Promise<Omit<TranscriptSummaryDto, "preview">[]> {
    const rows = await db
      .select({
        id: lessonTranscripts.id,
        lessonId: lessonTranscripts.lessonId,
        version: lessonTranscripts.version,
        isActive: lessonTranscripts.isActive,
        sourceFormat: lessonTranscripts.sourceFormat,
        language: lessonTranscripts.language,
        wordCount: lessonTranscripts.wordCount,
        tokenEstimate: lessonTranscripts.tokenEstimate,
        contentHash: lessonTranscripts.contentHash,
        createdBy: lessonTranscripts.createdBy,
        createdAt: lessonTranscripts.createdAt,
      })
      .from(lessonTranscripts)
      .where(eq(lessonTranscripts.lessonId, lessonId))
      .orderBy(desc(lessonTranscripts.version));

    return rows.map((r) => ({
      ...r,
      segmentCount: 0,
      createdBy: r.createdBy || null,
    }));
  },
};
