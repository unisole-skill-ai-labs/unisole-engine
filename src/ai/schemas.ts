import { z } from "zod";

export const AiGenerationTypeSchema = z.enum([
  "QUIZ",
  "ASSIGNMENT",
  "SHORT_NOTES",
  "STUDY_BOARD",
]);
export type AiGenerationType = z.infer<typeof AiGenerationTypeSchema>;

export const AiLanguageSchema = z.enum(["en", "hi", "hinglish"]);
export type AiLanguage = z.infer<typeof AiLanguageSchema>;

const DANGEROUS_MARKUP_RE = /<\s*\/?\s*(script|iframe|svg|object|embed)\b|on\w+\s*=|javascript:/i;

function safeText(minLen: number, maxLen: number) {
  return z
    .string()
    .trim()
    .min(minLen)
    .max(maxLen)
    .refine(
      (val) => !DANGEROUS_MARKUP_RE.test(val),
      "Unsafe HTML or script-like content is not allowed"
    );
}

// ─── QUIZ ─────────────────────────────────────────────────────────────────────
export const QuizDifficultySchema = z.enum(["easy", "medium", "hard"]);

export const QuizQuestionSchema = z
  .object({
    id: safeText(1, 64),
    question: safeText(5, 1000).refine(
      (q) =>
        !/\b(following|above|below|this)\s+(python\s+)?(code|snippet|program)\b/i.test(q) ||
        q.includes("`"),
      "Questions referencing a code snippet must embed the actual code block in backticks inside `question`"
    ),
    options: z
      .array(safeText(1, 500))
      .length(4)
      .refine(
        (opts) => new Set(opts.map((o) => o.toLowerCase())).size === 4,
        "All 4 options must be distinct"
      ),
    correctOptionIndex: z.number().int().min(0).max(3),
    explanation: safeText(3, 2000),
    optionExplanations: z.array(safeText(2, 500)).length(4).optional(),
    difficulty: QuizDifficultySchema.default("medium"),
    sourceTimestampSec: z.number().int().min(0).nullable().optional(),
    sourceQuote: safeText(0, 500).nullable().optional(),
  })
  .strict();

export const QuizGenerationOutputSchema = z
  .object({
    questions: z.array(QuizQuestionSchema).min(1).max(20),
  })
  .strict();

// ─── SHORT NOTES ──────────────────────────────────────────────────────────────
export const ShortNotesOutputSchema = z
  .object({
    title: safeText(3, 180),
    overview: safeText(20, 2000),
    key_concepts: z
      .array(
        z
          .object({
            term: safeText(2, 160),
            explanation: safeText(5, 1200),
          })
          .strict()
      )
      .min(1)
      .max(15),
    key_definitions: z
      .array(
        z
          .object({
            term: safeText(2, 160),
            definition: safeText(5, 800),
          })
          .strict()
      )
      .min(1)
      .max(15),
    takeaways: z.array(safeText(3, 500)).min(1).max(12),
    common_mistakes: z.array(safeText(3, 500)).min(1).max(10),
    quick_check: z
      .array(
        z
          .object({
            question: safeText(5, 500),
            answer: safeText(2, 800),
          })
          .strict()
      )
      .min(1)
      .max(8),
  })
  .strict();

// ─── ASSIGNMENT ───────────────────────────────────────────────────────────────
export const AssignmentRubricLevelSchema = z
  .object({
    score: z.number().int().min(0).max(100),
    description: safeText(3, 400),
  })
  .strict();

export const AssignmentRubricItemSchema = z
  .object({
    criterion: safeText(2, 160),
    weight: z.number().int().min(1).max(100),
    levels: z.array(AssignmentRubricLevelSchema).min(2).max(5),
  })
  .strict();

export const AssignmentQuestionSchema = z
  .object({
    id: safeText(1, 40).optional(),
    question: safeText(3, 1500),
    marks: z.coerce.number().int().min(1).max(100).default(10),
    hint: safeText(0, 600).nullable().optional(),
  })
  .strict();

export const AssignmentOutputSchema = z
  .object({
    title: safeText(3, 180),
    brief: safeText(10, 4000),
    questions: z.array(AssignmentQuestionSchema).min(0).max(12).optional().default([]),
    learning_objectives: z.array(safeText(3, 400)).min(1).max(10),
    deliverables: z.array(safeText(3, 400)).min(1).max(10),
    steps: z.array(safeText(3, 600)).min(1).max(12),
    constraints: z.array(safeText(3, 400)).min(1).max(10),
    estimated_time_minutes: z.coerce.number().int().min(5).max(1200).default(45),
    rubric: z
      .array(AssignmentRubricItemSchema)
      .min(1)
      .max(8)
      .refine(
        (items) => {
          const sum = items.reduce((s, item) => s + item.weight, 0);
          return sum >= 90 && sum <= 110;
        },
        "Rubric criterion weights must sum to ~100"
      ),
    resources_hint: z.array(safeText(0, 300)).max(8).default([]),
    submission_format: safeText(3, 300).default("PDF / Code Notebook"),
  })
  .strict();

// ─── STUDY BOARD (structured visual blocks only, zero raw HTML/SVG) ──────────
export const StudyBoardFlowVisualSchema = z
  .object({
    type: z.literal("flow"),
    nodes: z.array(safeText(1, 100)).min(2).max(10),
    edges: z
      .array(
        z
          .object({
            from: safeText(1, 100),
            to: safeText(1, 100),
            label: safeText(1, 60).optional(),
          })
          .strict()
      )
      .min(1)
      .max(15),
  })
  .strict();

export const StudyBoardTableVisualSchema = z
  .object({
    type: z.literal("table"),
    columns: z.array(safeText(1, 80)).min(2).max(6),
    rows: z.array(z.array(safeText(0, 200)).min(2).max(6)).min(1).max(12),
  })
  .strict();

export const StudyBoardTimelineVisualSchema = z
  .object({
    type: z.literal("timeline"),
    items: z
      .array(
        z
          .object({
            label: safeText(1, 80),
            detail: safeText(2, 240),
          })
          .strict()
      )
      .min(2)
      .max(10),
  })
  .strict();

export const StudyBoardVisualSchema = z.discriminatedUnion("type", [
  StudyBoardFlowVisualSchema,
  StudyBoardTableVisualSchema,
  StudyBoardTimelineVisualSchema,
]);

export const StudyBoardOutputSchema = z
  .object({
    hook: safeText(10, 600),
    prerequisites: z.array(safeText(3, 300)).min(1).max(8),
    big_idea: safeText(15, 1200),
    sections: z
      .array(
        z
          .object({
            heading: safeText(3, 140),
            bullets: z.array(safeText(3, 400)).min(1).max(8),
            visual: StudyBoardVisualSchema.nullable().optional(),
          })
          .strict()
      )
      .min(2)
      .max(16),
    analogy: safeText(10, 800),
    worked_example: z
      .object({
        problem: safeText(5, 800),
        steps: z.array(safeText(3, 400)).min(2).max(8),
        answer: safeText(2, 600),
      })
      .strict(),
    misconceptions: z
      .array(
        z
          .object({
            myth: safeText(5, 400),
            truth: safeText(5, 500),
          })
          .strict()
      )
      .min(1)
      .max(6),
    remember: z.array(safeText(3, 300)).min(2).max(8),
  })
  .strict();

export type QuizQuestion = z.infer<typeof QuizQuestionSchema>;
export type QuizGenerationOutput = z.infer<typeof QuizGenerationOutputSchema>;
export type ShortNotesOutput = z.infer<typeof ShortNotesOutputSchema>;
export type AssignmentOutput = z.infer<typeof AssignmentOutputSchema>;
export type StudyBoardOutput = z.infer<typeof StudyBoardOutputSchema>;
export type AnyAiGenerationOutput =
  | QuizGenerationOutput
  | ShortNotesOutput
  | AssignmentOutput
  | StudyBoardOutput;

export function getOutputSchemaForType(generationType: AiGenerationType): z.ZodType<any> {
  switch (generationType) {
    case "QUIZ":
      return QuizGenerationOutputSchema;
    case "SHORT_NOTES":
      return ShortNotesOutputSchema;
    case "ASSIGNMENT":
      return AssignmentOutputSchema;
    case "STUDY_BOARD":
      return StudyBoardOutputSchema;
  }
}
