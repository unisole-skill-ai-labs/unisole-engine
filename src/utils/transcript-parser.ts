import crypto from "crypto";
import { HttpError, ValidationError } from "../errors";

export type TranscriptSourceFormat = "TXT" | "SRT" | "VTT" | "MD" | "PASTE";
export type TranscriptLanguage = "en" | "hi" | "hinglish";

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface ParsedTranscript {
  sourceFormat: TranscriptSourceFormat;
  language: TranscriptLanguage;
  rawText: string;
  normalizedText: string;
  segments: TranscriptSegment[];
  contentHash: string;
  tokenEstimate: number;
  wordCount: number;
}

export function getTranscriptMaxBytes(): number {
  const parsed = Number(process.env.AI_TRANSCRIPT_MAX_BYTES || 2 * 1024 * 1024);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 2 * 1024 * 1024;
}

export const TRANSCRIPT_MAX_CHARS = 300_000;

/**
 * Estimates LLM token count from normalized text.
 * - Devanagari characters (\u0900-\u097F) tokenize more densely (~2 chars/token).
 * - Latin/ASCII characters average ~4 chars/token.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let devanagariChars = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x0900 && code <= 0x097f) devanagariChars++;
  }
  const otherChars = text.length - devanagariChars;
  return Math.max(1, Math.ceil(devanagariChars / 2 + otherChars / 4));
}

function stripControlChars(input: string): string {
  return input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

function stripTagsAndSpeakers(line: string): string {
  return line
    .replace(/<\/?[^>]+(>|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseTimestampToSec(raw: string): number {
  const clean = raw.trim().replace(",", ".");
  const parts = clean.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 100) / 100;
  if (parts.length === 2) return Math.round((parts[0] * 60 + parts[1]) * 100) / 100;
  return 0;
}

const TIMECODE_RE =
  /^\s*((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3})(?:\s+.*)?$/;

function parseCueBlocks(
  lines: string[],
  isVtt: boolean
): { segments: TranscriptSegment[]; plainLines: string[] } {
  const segments: TranscriptSegment[] = [];
  const plainLines: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }
    if (isVtt && (line.startsWith("WEBVTT") || line.startsWith("NOTE") || line.startsWith("STYLE") || line.startsWith("REGION"))) {
      while (i < lines.length && lines[i].trim() !== "") i++;
      continue;
    }

    let timeMatch = TIMECODE_RE.exec(line);
    if (!timeMatch && /^\d+$/.test(line) && i + 1 < lines.length) {
      const nextMatch = TIMECODE_RE.exec(lines[i + 1].trim());
      if (nextMatch) {
        i++;
        timeMatch = nextMatch;
      }
    }

    if (timeMatch) {
      const startSec = parseTimestampToSec(timeMatch[1]);
      const endSec = parseTimestampToSec(timeMatch[2]);
      i++;
      const cueTexts: string[] = [];
      while (i < lines.length && lines[i].trim() !== "") {
        const cleaned = stripTagsAndSpeakers(lines[i]);
        if (cleaned) cueTexts.push(cleaned);
        i++;
      }
      const merged = cueTexts.join(" ").replace(/\s+/g, " ").trim();
      if (merged) {
        segments.push({ startSec, endSec, text: merged });
        plainLines.push(merged);
      }
      continue;
    }

    const cleaned = stripTagsAndSpeakers(line);
    if (cleaned) plainLines.push(cleaned);
    i++;
  }

  return { segments, plainLines };
}

export function decodeUtf8BufferStrict(buf: Buffer): string {
  const maxBytes = getTranscriptMaxBytes();
  if (buf.length === 0) {
    throw new ValidationError("Transcript file is empty.");
  }
  if (buf.length > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new HttpError(413, `Transcript is too large. Maximum size is ${maxMb} MB.`);
  }
  if (buf.includes(0x00)) {
    throw new ValidationError("Binary files are not supported. Please upload a UTF-8 .txt, .srt, or .vtt transcript.");
  }
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    return decoder.decode(buf);
  } catch {
    throw new ValidationError("Transcript file must be valid UTF-8 text.");
  }
}

export function detectFormatFromFilename(fileName: string): TranscriptSourceFormat {
  const lower = (fileName || "").toLowerCase();
  if (lower.endsWith(".srt")) return "SRT";
  if (lower.endsWith(".vtt")) return "VTT";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "MD";
  if (lower.endsWith(".txt")) return "TXT";
  throw new ValidationError("Unsupported transcript file type. Allowed: .txt, .srt, .vtt, .md");
}

export function parseMarkdownTranscript(rawText: string): string {
  // 1. Strip YAML front matter at start of file
  let text = rawText.replace(/^---\n[\s\S]*?\n---\n?/, "");
  // 2. Remove <script> / <style> blocks completely, then strip remaining HTML tags
  text = text
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, "");
  // 3. Drop Markdown images ![alt](url) and convert links [label](url) -> label
  text = text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");

  const outLines: string[] = [];
  for (const rawLine of text.split("\n")) {
    const trimmed = rawLine.trim();
    // 4. Keep code fence inner text, drop fence delimiter lines
    if (/^(```|~~~)/.test(trimmed)) {
      continue;
    }
    // 5. Drop horizontal rules and Markdown table separator rows
    if (/^([-*_])\1{2,}$/.test(trimmed) || /^\|?[\s:-]+\|[\s|:-]*$/.test(trimmed)) {
      continue;
    }
    let line = rawLine;
    // 6. Headings become clean section separators
    const headingMatch = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*$/);
    if (headingMatch) {
      if (outLines.length > 0 && outLines[outLines.length - 1] !== "") {
        outLines.push("");
      }
      line = headingMatch[1];
    } else {
      // 7. Flatten blockquotes, list markers, and table pipes
      line = line
        .replace(/^\s*>\s?/, "")
        .replace(/^\s*[-*+]\s+/, "")
        .replace(/^\s*\d+\.\s+/, "");
      if (line.includes("|")) {
        line = line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").replace(/\|/g, " ");
      }
    }
    // 8. Strip inline code, bold, italic, strikethrough markers
    line = line
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/\s+/g, " ")
      .trim();

    if (line) {
      outLines.push(line);
      if (headingMatch) outLines.push("");
    } else if (outLines.length > 0 && outLines[outLines.length - 1] !== "") {
      outLines.push("");
    }
  }

  return outLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function parseTranscriptText(params: {
  rawInput: string;
  sourceFormat: TranscriptSourceFormat;
  language?: string;
}): ParsedTranscript {
  const maxBytes = getTranscriptMaxBytes();
  const langRaw = String(params.language || "en").toLowerCase().trim();
  if (langRaw !== "en" && langRaw !== "hi" && langRaw !== "hinglish") {
    throw new ValidationError("language must be one of: en, hi, hinglish");
  }
  const language = langRaw as TranscriptLanguage;

  const byteLen = Buffer.byteLength(params.rawInput || "", "utf8");
  if (byteLen === 0) {
    throw new ValidationError("Transcript text cannot be empty.");
  }
  if (byteLen > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new HttpError(413, `Transcript is too large. Maximum size is ${maxMb} MB.`);
  }

  // Strip BOM, normalize CRLF, strip control chars
  const rawText = stripControlChars(
    params.rawInput.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")
  );

  let segments: TranscriptSegment[] = [];
  let normalizedText = "";

  if (params.sourceFormat === "SRT" || params.sourceFormat === "VTT") {
    const lines = rawText.split("\n");
    const parsed = parseCueBlocks(lines, params.sourceFormat === "VTT");
    segments = parsed.segments;
    normalizedText = parsed.plainLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  } else if (params.sourceFormat === "MD") {
    normalizedText = parseMarkdownTranscript(rawText);
  } else {
    normalizedText = rawText
      .split("\n")
      .map((l) => stripTagsAndSpeakers(l))
      .filter(Boolean)
      .join("\n")
      .trim();
  }

  if (!normalizedText) {
    throw new ValidationError("Transcript contains no readable text after parsing.");
  }
  if (normalizedText.length > TRANSCRIPT_MAX_CHARS) {
    throw new HttpError(413, `Transcript exceeds maximum length of ${TRANSCRIPT_MAX_CHARS} characters.`);
  }

  const contentHash = crypto.createHash("sha256").update(normalizedText, "utf8").digest("hex");
  const wordCount = normalizedText.split(/\s+/).filter(Boolean).length;
  const tokenEstimate = estimateTokens(normalizedText);

  return {
    sourceFormat: params.sourceFormat,
    language,
    rawText,
    normalizedText,
    segments,
    contentHash,
    tokenEstimate,
    wordCount,
  };
}
