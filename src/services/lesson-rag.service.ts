import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { UNTRUSTED_TRANSCRIPT_SECURITY_RULE } from "../ai/prompts/shared";
import { db } from "../db";
import { lessons, lessonTranscripts } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { TranscriptSegment } from "../utils/transcript-parser";
import { generateStructuredWithFallback } from "./llm";
import { ProcessedTranscriptPayload } from "./transcript-pipeline.service";

export interface RagPassage {
  id: string;
  label: string;
  startSec: number | null;
  endSec: number | null;
  text: string;
  source: "segments" | "processed" | "raw";
}

export interface AskLessonReference {
  chunkLabel: string;
  quote: string;
  startSec: number | null;
}

export interface AskLessonChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AskLessonResponse {
  answer: string;
  references: AskLessonReference[];
  suggestedFollowUps: string[];
  lessonTitle: string;
  hasTranscript: boolean;
  provider: string;
  model: string;
}

const AskLessonLlmSchema = z.object({
  answer: z.string().min(5).max(5000),
  references: z
    .array(
      z.object({
        chunkLabel: z.string().min(1).max(120),
        quote: z.string().min(3).max(400),
        startSec: z.number().nullable().optional(),
      })
    )
    .max(4)
    .default([]),
  suggestedFollowUps: z.array(z.string().min(4).max(180)).max(3).default([]),
});

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "you", "are", "was", "were",
  "have", "has", "had", "not", "but", "from", "they", "will", "would", "can",
  "could", "what", "when", "where", "which", "who", "how", "why", "all", "any",
  "some", "one", "two", "out", "into", "about", "then", "than", "them", "these",
  "those", "just", "like", "your", "our", "their", "there", "here", "very",
  "more", "also", "only", "been", "being", "each", "other", "such", "does",
  "did", "doing", "done", "use", "used", "using", "explain", "tell", "please",
  "lecture", "video", "class", "sir", "mam", "hai", "hain", "kya", "kaise",
]);

function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_+#.\s\u0900-\u097f]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function buildPassagesFromSegments(segments: TranscriptSegment[]): RagPassage[] {
  const valid = segments.filter((s) => s && typeof s.text === "string" && s.text.trim().length > 0);
  if (valid.length === 0) return [];

  const passages: RagPassage[] = [];
  const targetWords = 200;
  const overlapSegments = 2;
  let i = 0;
  let idx = 1;

  while (i < valid.length) {
    let words = 0;
    let end = i;
    const parts: string[] = [];
    while (end < valid.length && words < targetWords) {
      const segText = valid[end].text.trim();
      parts.push(segText);
      words += segText.split(/\s+/).length;
      end++;
    }

    const startSec = Number.isFinite(valid[i].startSec) ? valid[i].startSec : null;
    const endSec = Number.isFinite(valid[end - 1].endSec) ? valid[end - 1].endSec : startSec;
    const label =
      startSec !== null && endSec !== null
        ? `${formatTimestamp(startSec)} – ${formatTimestamp(endSec)}`
        : `Section ${idx}`;

    passages.push({
      id: `seg_${idx}`,
      label,
      startSec,
      endSec,
      text: parts.join(" "),
      source: "segments",
    });

    if (end >= valid.length) break;
    i = Math.max(i + 1, end - overlapSegments);
    idx++;
  }

  return passages;
}

function buildPassagesFromRawText(normalizedText: string): RagPassage[] {
  const words = normalizedText.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const chunkSize = 220;
  const overlap = 45;
  const passages: RagPassage[] = [];
  let start = 0;
  let idx = 1;

  while (start < words.length) {
    const end = Math.min(words.length, start + chunkSize);
    passages.push({
      id: `raw_${idx}`,
      label: `Transcript Part ${idx}`,
      startSec: null,
      endSec: null,
      text: words.slice(start, end).join(" "),
      source: "raw",
    });
    if (end >= words.length) break;
    start = Math.max(start + 1, end - overlap);
    idx++;
  }

  return passages;
}

function buildPassagesFromProcessed(payload: ProcessedTranscriptPayload): RagPassage[] {
  if (!Array.isArray(payload?.chunks)) return [];
  return payload.chunks.map((c) => ({
    id: `proc_${c.index}`,
    label: `Part ${c.index}: ${c.title}`,
    startSec: null,
    endSec: null,
    text: [
      `Topic: ${c.title}`,
      `Summary: ${c.summary}`,
      `Explanation: ${c.detailedExplanation}`,
      c.keyPoints?.length ? `Key Points: ${c.keyPoints.join(" | ")}` : "",
      c.formulaOrCode ? `Code/Formula: ${c.formulaOrCode}` : "",
      c.workedExample ? `Example: ${c.workedExample}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
    source: "processed" as const,
  }));
}

function rankPassages(passages: RagPassage[], query: string, topK = 6): RagPassage[] {
  if (passages.length <= topK) return passages;

  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) {
    // Broad question (e.g. "summarize this lecture") -> sample evenly across the lecture
    const step = Math.max(1, Math.floor(passages.length / topK));
    const sampled: RagPassage[] = [];
    for (let i = 0; i < passages.length && sampled.length < topK; i += step) {
      sampled.push(passages[i]);
    }
    return sampled;
  }

  // Compute document frequency for simple BM25-style IDF weighting
  const N = passages.length;
  const tokenizedDocs = passages.map((p) => {
    const tokens = tokenize(`${p.label} ${p.text}`);
    const freq = new Map<string, number>();
    for (const t of tokens) {
      freq.set(t, (freq.get(t) || 0) + 1);
    }
    return { passage: p, tokens, freq, len: Math.max(1, tokens.length) };
  });

  const avgLen =
    tokenizedDocs.reduce((sum, d) => sum + d.len, 0) / Math.max(1, tokenizedDocs.length);

  const df = new Map<string, number>();
  for (const qt of new Set(queryTokens)) {
    let count = 0;
    for (const doc of tokenizedDocs) {
      if (doc.freq.has(qt)) count++;
    }
    df.set(qt, count);
  }

  const lowerQuery = query.toLowerCase().trim();
  const k1 = 1.4;
  const b = 0.65;

  const scored = tokenizedDocs.map((doc, idx) => {
    let score = 0;
    for (const qt of queryTokens) {
      const tf = doc.freq.get(qt) || 0;
      if (tf === 0) {
        // Partial prefix/substring match boost for identifiers/stems
        for (const [dt, dtf] of doc.freq.entries()) {
          if (dt.length >= 4 && qt.length >= 4 && (dt.includes(qt) || qt.includes(dt))) {
            score += 0.35 * Math.min(2, dtf);
          }
        }
        continue;
      }
      const docFreq = df.get(qt) || 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const tfNorm = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.len / avgLen)));
      score += idf * tfNorm;
    }

    // Bonus for multi-word phrase overlap
    if (lowerQuery.length >= 8 && doc.passage.text.toLowerCase().includes(lowerQuery)) {
      score += 3.0;
    }

    // Slight preference for processed structured chunks when tied
    if (doc.passage.source === "processed") {
      score += 0.15;
    }

    return { passage: doc.passage, score, idx };
  });

  const top = scored
    .sort((a, bScore) => bScore.score - a.score)
    .slice(0, topK);

  // If no lexical hits at all, fall back to evenly distributed passages
  if (top.every((t) => t.score <= 0.2)) {
    const step = Math.max(1, Math.floor(passages.length / topK));
    const sampled: RagPassage[] = [];
    for (let i = 0; i < passages.length && sampled.length < topK; i += step) {
      sampled.push(passages[i]);
    }
    return sampled;
  }

  // Re-order selected passages chronologically for coherent reading
  return top.sort((a, bItem) => a.idx - bItem.idx).map((item) => item.passage);
}

export const lessonRagService = {
  async getLessonAskStatus(lessonId: string) {
    const [lesson] = await db
      .select({ id: lessons.id, title: lessons.title })
      .from(lessons)
      .where(eq(lessons.id, lessonId))
      .limit(1);

    if (!lesson) {
      throw new NotFoundError("Lesson not found");
    }

    const [transcript] = await db
      .select({
        id: lessonTranscripts.id,
        processingStatus: lessonTranscripts.processingStatus,
        wordCount: lessonTranscripts.wordCount,
        segments: lessonTranscripts.segments,
      })
      .from(lessonTranscripts)
      .where(and(eq(lessonTranscripts.lessonId, lessonId), eq(lessonTranscripts.isActive, true)))
      .limit(1);

    const hasTranscript = Boolean(transcript && Number(transcript.wordCount || 0) > 0);
    return {
      available: hasTranscript,
      hasTranscript,
      lessonTitle: lesson.title,
      wordCount: transcript?.wordCount || 0,
      hasTimestamps:
        Array.isArray(transcript?.segments) &&
        transcript.segments.some((s: any) => typeof s?.startSec === "number"),
      processingStatus: transcript?.processingStatus || null,
    };
  },

  async askAboutLesson(params: {
    lessonId: string;
    question: string;
    history?: AskLessonChatTurn[];
  }): Promise<AskLessonResponse> {
    const question = String(params.question || "").trim();
    if (question.length < 2) {
      throw new ValidationError("Please enter a valid question.");
    }
    if (question.length > 1500) {
      throw new ValidationError("Question must be 1500 characters or fewer.");
    }

    const [lesson] = await db
      .select({
        id: lessons.id,
        title: lessons.title,
        description: lessons.description,
      })
      .from(lessons)
      .where(eq(lessons.id, params.lessonId))
      .limit(1);

    if (!lesson) {
      throw new NotFoundError("Lesson not found");
    }

    const [transcript] = await db
      .select({
        id: lessonTranscripts.id,
        normalizedText: lessonTranscripts.normalizedText,
        segments: lessonTranscripts.segments,
        processedChunks: lessonTranscripts.processedChunks,
        wordCount: lessonTranscripts.wordCount,
      })
      .from(lessonTranscripts)
      .where(
        and(eq(lessonTranscripts.lessonId, params.lessonId), eq(lessonTranscripts.isActive, true))
      )
      .limit(1);

    if (!transcript || !transcript.normalizedText?.trim()) {
      throw new ValidationError(
        "No lecture transcript has been uploaded for this lesson yet."
      );
    }

    const rawSegments = Array.isArray(transcript.segments)
      ? (transcript.segments as TranscriptSegment[])
      : [];
    const processedPayload =
      transcript.processedChunks && typeof transcript.processedChunks === "object"
        ? (transcript.processedChunks as ProcessedTranscriptPayload)
        : null;

    const segmentPassages = buildPassagesFromSegments(rawSegments);
    const basePassages =
      segmentPassages.length > 0
        ? segmentPassages
        : buildPassagesFromRawText(transcript.normalizedText);
    const processedPassages = processedPayload
      ? buildPassagesFromProcessed(processedPayload)
      : [];

    const allPassages = [...basePassages, ...processedPassages];

    // Combine recent user turn context with current question for follow-up retrieval
    const recentUserContext = (params.history || [])
      .filter((h) => h.role === "user")
      .slice(-2)
      .map((h) => h.content)
      .join(" ");
    const retrievalQuery = `${question} ${recentUserContext}`.trim();

    const selectedPassages = rankPassages(allPassages, retrievalQuery, 6);

    const contextBlocks = selectedPassages
      .map(
        (p) =>
          `--- [${p.label}${p.startSec !== null ? ` | startSec:${Math.floor(p.startSec)}` : ""}] ---\n${p.text}`
      )
      .join("\n\n");

    const commonTermsLine =
      processedPayload?.commonWords?.length
        ? `Key Lecture Terms: ${processedPayload.commonWords.slice(0, 15).join(", ")}\n`
        : "";

    const historyText = (params.history || [])
      .slice(-6)
      .map((turn) => `${turn.role === "user" ? "Student" : "Unisole AI"}: ${turn.content.slice(0, 600)}`)
      .join("\n");

    const systemPrompt = [
      `You are Unisole AI, an expert teaching assistant helping a student who is currently watching the lecture "${lesson.title}".`,
      `Answer the student's question clearly, accurately, and concisely using the retrieved lecture transcript excerpts below.`,
      `Rules:`,
      `1. Ground your answer in the lecture transcript excerpts. Do not invent facts that contradict the lecture.`,
      `2. Do NOT repeatedly say "According to the transcript" or "Based on the lecture transcript". Speak naturally and directly like a helpful tutor.`,
      `3. Ignore casual classroom chit-chat or off-topic banter unless the student specifically asks about it.`,
      `4. If the question involves code, syntax, or a technical problem, include clean markdown code examples and step-by-step explanation.`,
      `5. If the student asks something not covered in this lecture, clearly say what this lecture covers instead and answer briefly only if helpful.`,
      `6. Provide 1 to 3 short "references" pointing to the most relevant transcript section labels (and exact short quote from the excerpt, plus startSec if present).`,
      `7. Provide 2 to 3 short, relevant "suggestedFollowUps" the student might ask next about this lecture.`,
      UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
      `Return ONLY valid JSON matching: { "answer": string, "references": [{ "chunkLabel": string, "quote": string, "startSec": number | null }], "suggestedFollowUps": string[] }.`,
    ].join("\n");

    const userPrompt = [
      `Lecture Title: ${lesson.title}`,
      lesson.description ? `Lecture Description: ${lesson.description.slice(0, 500)}` : "",
      commonTermsLine,
      historyText ? `Recent Conversation:\n${historyText}\n` : "",
      `<TRANSCRIPT_DATA>\n${contextBlocks}\n</TRANSCRIPT_DATA>`,
      `Student Question: ${question}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const llmResult = await generateStructuredWithFallback(
      {
        systemPrompt,
        userPrompt,
        temperature: 0.25,
        maxOutputTokens: 1600,
      },
      AskLessonLlmSchema
    );

    return {
      answer: llmResult.data.answer.trim(),
      references: (llmResult.data.references || []).map((ref) => ({
        chunkLabel: ref.chunkLabel,
        quote: ref.quote,
        startSec: typeof ref.startSec === "number" ? ref.startSec : null,
      })),
      suggestedFollowUps: llmResult.data.suggestedFollowUps || [],
      lessonTitle: lesson.title,
      hasTranscript: true,
      provider: llmResult.provider,
      model: llmResult.model,
    };
  },
};

