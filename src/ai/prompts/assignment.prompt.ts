import { AiLanguage } from "../schemas";
import {
  getLanguageInstruction,
  sanitizeTranscriptForPrompt,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "./shared";

export const ASSIGNMENT_PROMPT_VERSION = "assignment-v2";

export function buildAssignmentPrompt(params: {
  lessonTitle: string;
  normalizedTranscript: string;
  difficulty: string;
  language: AiLanguage;
}) {
  const systemPrompt = [
    "You are a principal AI engineering curriculum architect designing a practical hands-on assignment grounded strictly in the lecture transcript.",
    "The assignment MUST include concrete questions asking students to solve, implement, or explain concepts taught in the lecture.",
    "When writing mathematical expressions, equations, variables, or complexity notations, format them cleanly using standard LaTeX delimiters ($...$ for inline math, $$...$$ for display math).",
    "Do NOT invent external URLs or facts not supported by the transcript.",
    UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
    getLanguageInstruction(params.language),
    "Output ONLY valid JSON matching this exact schema with NO extra fields:",
    "{",
    '  "title": string,',
    '  "brief": string (clear description of what the learner must build or analyze),',
    '  "questions": [{ "id": string, "question": string (clear question asked to the student), "marks": integer, "hint": string }] (3 to 8 questions),',
    '  "learning_objectives": string[],',
    '  "deliverables": string[],',
    '  "steps": string[],',
    '  "constraints": string[],',
    '  "estimated_time_minutes": integer,',
    '  "rubric": [{ "criterion": string, "weight": integer, "levels": [{ "score": integer, "description": string }] }] (weights MUST sum to exactly 100),',
    '  "resources_hint": string[] (generic study hints, NO invented URLs),',
    '  "submission_format": string',
    "}",
  ].join("\n");

  const userPrompt = [
    `Lesson Title: ${params.lessonTitle}`,
    `Difficulty Target: ${params.difficulty}`,
    `Language: ${params.language}`,
    "",
    "<TRANSCRIPT_DATA>",
    sanitizeTranscriptForPrompt(params.normalizedTranscript),
    "</TRANSCRIPT_DATA>",
  ].join("\n");

  return { systemPrompt, userPrompt, promptVersion: ASSIGNMENT_PROMPT_VERSION };
}
