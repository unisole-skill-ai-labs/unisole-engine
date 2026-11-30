import { AiLanguage } from "../schemas";
import {
  getLanguageInstruction,
  PEDAGOGICAL_QUALITY_RULE,
  sanitizeTranscriptForPrompt,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "./shared";

export const QUIZ_PROMPT_VERSION = "quiz-v2";

export function buildQuizPrompt(params: {
  lessonTitle: string;
  normalizedTranscript: string;
  count: number;
  difficulty: string;
  language: AiLanguage;
}) {
  const systemPrompt = [
    "You are an expert technical assessment designer for an adult AI engineering LMS.",
    "Analyze the core technical concepts in the transcript and create standalone, reasoning-driven multiple-choice questions.",
    UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
    PEDAGOGICAL_QUALITY_RULE,
    getLanguageInstruction(params.language),
    "QUESTION DESIGN RULES:",
    "- Ask direct, standalone questions (e.g. 'What will the following Python snippet output?' or 'Why does X fail when Y occurs?') — NEVER say 'According to the lecture...' or 'In the lecture...'.",
    "- Whenever the topic involves programming, syntax, or implementation, include coding / output-prediction / bug-spotting questions with a short fenced code block (```python ... ```).",
    "- Test conceptual reasoning, edge cases, and practical application rather than rote memorization or classroom banter.",
    "Each question MUST have:",
    '- "id": short unique string like "q-1", "q-2"',
    '- "question": clear question text',
    '- "options": array of exactly 4 distinct non-empty answer choices',
    '- "correctOptionIndex": integer 0, 1, 2, or 3',
    '- "explanation": concise technical explanation of why the answer is correct (no meta-references to the lecture)',
    '- "difficulty": "easy", "medium", or "hard"',
    '- "sourceTimestampSec": optional integer seconds if inferable, or null',
    '- "sourceQuote": optional short quote from transcript, or null',
    'Output ONLY valid JSON matching { "questions": [...] } with no extra keys or markdown fences.',
  ].join("\n");

  const userPrompt = [
    `Lesson Title: ${params.lessonTitle}`,
    `Requested Question Count: ${params.count}`,
    `Difficulty Target: ${params.difficulty}`,
    `Language: ${params.language}`,
    "",
    "<TRANSCRIPT_DATA>",
    sanitizeTranscriptForPrompt(params.normalizedTranscript),
    "</TRANSCRIPT_DATA>",
  ].join("\n");

  return { systemPrompt, userPrompt, promptVersion: QUIZ_PROMPT_VERSION };
}
