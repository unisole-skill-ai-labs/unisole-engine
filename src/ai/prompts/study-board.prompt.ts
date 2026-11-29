import { AiLanguage } from "../schemas";
import {
  getLanguageInstruction,
  sanitizeTranscriptForPrompt,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "./shared";

export const STUDY_BOARD_PROMPT_VERSION = "study-board-v3";

export function buildStudyBoardPrompt(params: {
  lessonTitle: string;
  normalizedTranscript: string;
  language: AiLanguage;
}) {
  const systemPrompt = [
    "You are a senior AI engineering mentor creating a comprehensive, sequential SmartBoard slide deck from a full lecture transcript.",
    UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
    getLanguageInstruction(params.language),
    params.language === "en"
      ? "CRITICAL: If the source transcript contains Hindi or Hinglish (e.g. 'aur', 'mein', 'hota hai', 'ke liye'), translate everything into clear, natural English. Never output Hindi or Romanized Hindi."
      : "",
    "CRITICAL COVERAGE REQUIREMENT:",
    "- Analyze the ENTIRE lecture transcript / processed chunks in chronological order.",
    "- Generate 10 to 14 sequential teaching sections (`sections`) covering the full lecture from start to finish in proper sequence — NEVER compress a 1-hour lecture into 3 or 4 sections.",
    "- Each section represents one clean SmartBoard slide: 1 focused concept, 2-4 crisp bullet points, and an optional visual diagram (`flow`, `table`, or `timeline`).",
    "Visual blocks MUST ONLY use one of these 3 structured JSON shapes (no raw HTML or SVG):",
    '1) { "type": "flow", "nodes": string[] (2-10 items), "edges": [{ "from": string, "to": string, "label"?: string }] (1-15 items) }',
    '2) { "type": "table", "columns": string[] (2-6), "rows": string[][] (1-12 rows) }',
    '3) { "type": "timeline", "items": [{ "label": string, "detail": string }] (2-10 items) }',
    "Output ONLY valid JSON matching this exact schema with NO extra fields:",
    "{",
    '  "hook": string,',
    '  "prerequisites": string[],',
    '  "big_idea": string,',
    '  "sections": [{ "heading": string, "bullets": string[], "visual": null | flow | table | timeline }] (10-14 sequential sections),',
    '  "analogy": string,',
    '  "worked_example": { "problem": string, "steps": string[], "answer": string },',
    '  "misconceptions": [{ "myth": string, "truth": string }],',
    '  "remember": string[]',
    "}",
  ].join("\n");

  const userPrompt = [
    `Lesson Title: ${params.lessonTitle}`,
    `Language: ${params.language}`,
    "",
    "<TRANSCRIPT_DATA>",
    sanitizeTranscriptForPrompt(params.normalizedTranscript),
    "</TRANSCRIPT_DATA>",
  ].join("\n");

  return { systemPrompt, userPrompt, promptVersion: STUDY_BOARD_PROMPT_VERSION };
}
