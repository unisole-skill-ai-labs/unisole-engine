import { AiLanguage } from "../schemas";
import {
  getLanguageInstruction,
  PEDAGOGICAL_QUALITY_RULE,
  sanitizeTranscriptForPrompt,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "./shared";

export const ASSIGNMENT_PROMPT_VERSION = "assignment-v5";

export function buildAssignmentPrompt(params: {
  lessonTitle: string;
  normalizedTranscript: string;
  difficulty: string;
  language: AiLanguage;
}) {
  const systemPrompt = [
    "You are a principal AI & CS curriculum architect designing a clean, logic-building assignment from the technical concepts in the transcript.",
    "First, carefully analyze the core concepts, mechanisms, code examples, and reasoning patterns taught.",
    PEDAGOGICAL_QUALITY_RULE,
    "Do NOT write generic busywork or long walls of text. Every question must be SHORT, CRISP, and sharpen the student's logical thinking or debugging skill.",
    "QUESTION BREVITY & CLARITY RULES (CRITICAL):",
    "- Keep EVERY question short and direct: 1 to 3 crisp sentences maximum (under 45 words of prose; if a code snippet is needed for tracing/debugging, keep it to 3-6 short lines in a fenced code block).",
    "- Ask ONE focused question per item — NEVER pack numbered sub-parts (1, 2, 3, 4) into a single question.",
    "- Keep `brief` to 1-2 short sentences, `learning_objectives` to 3 concise bullets, `deliverables` to 2-3 concise bullets, `steps` to 3-4 short steps, and `constraints` to 2-3 short bullets.",
    "The assignment MUST include 4 to 5 short, progressive questions in the `questions` array:",
    "  1. Conceptual Why/How: 1-2 short sentences testing core understanding.",
    "  2. Trace / Find the Bug: short 3-5 line snippet + 1-sentence question.",
    "  3. Logic Challenge: 1-2 short sentences asking for a clean focused solution.",
    "  4. Edge-Case / Trade-off: 1-2 short sentences on constraints or failure modes.",
    "When writing mathematical expressions, equations, or variables, format them cleanly using standard LaTeX delimiters ($...$ for inline math, $$...$$ for display math).",
    "Do NOT invent external URLs or facts not supported by the transcript.",
    UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
    getLanguageInstruction(params.language),
    "Output ONLY valid JSON matching this exact schema with NO extra fields:",
    "{",
    '  "title": string (concise, focused assignment title),',
    '  "brief": string (2-3 crisp sentences framing the goal and thinking challenge),',
    '  "questions": [{ "id": string, "question": string (clear, self-contained question asked to the student), "marks": integer, "hint": string (1-line thinking nudge without giving away the answer) }] (4 to 6 questions),',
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
