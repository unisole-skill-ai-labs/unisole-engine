import { AiLanguage } from "../schemas";
import {
  getLanguageInstruction,
  sanitizeTranscriptForPrompt,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "./shared";

export const STUDY_BOARD_PROMPT_VERSION = "study-board-v1";

export function buildStudyBoardPrompt(params: {
  lessonTitle: string;
  normalizedTranscript: string;
  language: AiLanguage;
}) {
  const systemPrompt = [
    "You are a senior AI engineering mentor creating a structured visual study board from a lecture transcript for adult learners.",
    UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
    getLanguageInstruction(params.language),
    "Visual blocks MUST ONLY use one of these 3 structured JSON shapes (no raw HTML or SVG):",
    '1) { "type": "flow", "nodes": string[] (2-10 items), "edges": [{ "from": string, "to": string, "label"?: string }] (1-15 items) }',
    '2) { "type": "table", "columns": string[] (2-6), "rows": string[][] (1-12 rows) }',
    '3) { "type": "timeline", "items": [{ "label": string, "detail": string }] (2-10 items) }',
    "Output ONLY valid JSON matching this exact schema with NO extra fields:",
    "{",
    '  "hook": string,',
    '  "prerequisites": string[],',
    '  "big_idea": string,',
    '  "sections": [{ "heading": string, "bullets": string[], "visual": null | flow | table | timeline }],',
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
