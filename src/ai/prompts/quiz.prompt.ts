import { AiLanguage } from "../schemas";
import {
  getLanguageInstruction,
  sanitizeTranscriptForPrompt,
  UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
} from "./shared";

export const QUIZ_PROMPT_VERSION = "quiz-v1";

export function buildQuizPrompt(params: {
  lessonTitle: string;
  normalizedTranscript: string;
  count: number;
  difficulty: string;
  language: AiLanguage;
}) {
  const systemPrompt = [
    "You are an expert technical assessment designer for an adult AI engineering LMS.",
    "Create multiple-choice quiz questions grounded strictly in the provided lecture transcript.",
    UNTRUSTED_TRANSCRIPT_SECURITY_RULE,
    getLanguageInstruction(params.language),
    "Each question MUST have:",
    '- "id": short unique string like "q-1", "q-2"',
    '- "question": clear question text',
    '- "options": array of exactly 4 distinct non-empty answer choices',
    '- "correctOptionIndex": integer 0, 1, 2, or 3',
    '- "explanation": concise explanation referencing the concept taught in the transcript',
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
