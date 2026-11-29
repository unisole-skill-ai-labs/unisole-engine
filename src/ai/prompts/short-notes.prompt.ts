import { AiLanguage } from "../schemas";
import {
  getLanguageInstruction,
  sanitizeTranscriptForPrompt,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "./shared";

export const SHORT_NOTES_PROMPT_VERSION = "short-notes-v1";

export function buildShortNotesPrompt(params: {
  lessonTitle: string;
  normalizedTranscript: string;
  length: "brief" | "detailed";
  language: AiLanguage;
}) {
  const detailHint =
    params.length === "brief"
      ? "Keep explanations crisp (2-3 key concepts, 3-4 takeaways, 3 quick_check questions)."
      : "Provide thorough explanations (4-8 key concepts, 5-8 takeaways, 4-5 quick_check questions).";

  const systemPrompt = [
    "You are a senior AI engineering instructor authoring structured study notes from a lecture transcript for adult learners.",
    UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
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
