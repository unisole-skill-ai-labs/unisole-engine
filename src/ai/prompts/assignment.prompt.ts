import { AiLanguage } from "../schemas";
import {
  getLanguageInstruction,
  sanitizeTranscriptForPrompt,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "./shared";

export const ASSIGNMENT_PROMPT_VERSION = "assignment-v3";

export function buildAssignmentPrompt(params: {
  lessonTitle: string;
  normalizedTranscript: string;
  difficulty: string;
  language: AiLanguage;
}) {
  const systemPrompt = [
    "You are a principal AI & CS curriculum architect designing a high-impact, logic-building assignment grounded strictly in the lecture transcript.",
    "First, carefully analyze every core concept, mechanism, example, edge case, and reasoning pattern taught in the transcript.",
    "Do NOT write generic or trivial busywork (like 'install Python' or 'write a summary'). Every question must sharpen the student's logical thinking, debugging skill, and problem-solving capacity.",
    "The assignment MUST include 4 to 6 progressive questions in the `questions` array:",
    "  1. Conceptual Reasoning ('Why' / 'How'): test deep understanding of a mechanism from the lecture.",
    "  2. Trace / Predict Output / Find the Bug: present a concrete snippet, input, or scenario from the lecture's topic and ask the student to trace or debug an edge case.",
    "  3. Logic & Implementation Challenge: ask the student to design and build a clean solution applying the lecture's concepts to a novel problem.",
    "  4. Edge-Case / Trade-off Analysis: ask the student to reason about constraints, failure modes, or alternative approaches.",
    "When writing mathematical expressions, equations, variables, or complexity notations, format them cleanly using standard LaTeX delimiters ($...$ for inline math, $$...$$ for display math).",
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
