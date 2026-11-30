import { AiLanguage } from "../schemas";
import {
  getLanguageInstruction,
  PEDAGOGICAL_QUALITY_RULE,
  sanitizeTranscriptForPrompt,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "./shared";

export const SHORT_NOTES_PROMPT_VERSION = "short-notes-v3";

export function buildShortNotesPrompt(params: {
  lessonTitle: string;
  normalizedTranscript: string;
  length: "brief" | "detailed";
  language: AiLanguage;
}) {
  const detailHint =
    params.length === "brief"
      ? "Format as crisp 1-2 page revision notes in clean bullet points (3-4 key concepts, 3-4 takeaways, 3 quick_check Q&A)."
      : "Format as clean, well-structured 2-page study notes in crisp points (5-8 key concepts, 4-6 definitions, 5-8 takeaways, 3-5 quick_check Q&A).";

  const systemPrompt = [
    "You are a senior AI engineering instructor authoring clean, 2-page point-by-point technical revision notes.",
    "Write concise, high-signal bullet points (never long paragraphs). Format math or complexity expressions in clean LaTeX ($...$).",
    UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
    PEDAGOGICAL_QUALITY_RULE,
    getLanguageInstruction(params.language),
    detailHint,
    "Output ONLY valid JSON matching this exact schema with NO extra fields:",
    "{",
    '  "title": string,',
    '  "overview": string (2-4 sentences),',
    '  "key_concepts": [{ "term": string, "explanation": string }],',
    '  "key_definitions": [{ "term": string, "definition": string }],',
    '  "takeaways": string[],',
    '  "common_mistakes": string[],',
    '  "quick_check": [{ "question": string, "answer": string }] (3 to 5 short recall questions without options)',
    "}",
  ].join("\n");

  const userPrompt = [
    `Lesson Title: ${params.lessonTitle}`,
    `Target Length: ${params.length}`,
    `Language: ${params.language}`,
    "",
    "<TRANSCRIPT_DATA>",
    sanitizeTranscriptForPrompt(params.normalizedTranscript),
    "</TRANSCRIPT_DATA>",
  ].join("\n");

  return { systemPrompt, userPrompt, promptVersion: SHORT_NOTES_PROMPT_VERSION };
}
