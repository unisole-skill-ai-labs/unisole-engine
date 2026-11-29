import { z } from "zod";
import { parseAndValidateWithSchema } from "./json-utils";
import {
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmProvider,
  LlmProviderError,
} from "./types";

const DEFAULT_MOCK_QUIZ = {
  questions: [
    {
      id: "q-1",
      question: "What is the primary purpose of normalizing a relational database schema?",
      options: [
        "Eliminate redundant data and update anomalies",
        "Disable all foreign key constraints",
        "Store every table in a single text column",
        "Avoid using primary keys",
      ],
      correctOptionIndex: 0,
      explanation:
        "Normalization organizes tables and relationships to reduce data redundancy and prevent insert, update, and delete anomalies.",
      difficulty: "easy",
      sourceTimestampSec: 45,
      sourceQuote: "Normalization helps us remove duplicate data and avoid update anomalies.",
    },
    {
      id: "q-2",
      question: "Which SQL clause filters grouped rows after aggregation?",
      options: ["WHERE", "HAVING", "ORDER BY", "DISTINCT"],
      correctOptionIndex: 1,
      explanation:
        "HAVING filters groups created by GROUP BY, whereas WHERE filters individual rows before grouping.",
      difficulty: "medium",
      sourceTimestampSec: 120,
      sourceQuote: "Use HAVING when filtering on aggregate values after GROUP BY.",
    },
    {
      id: "q-3",
      question: "Why should a database index be used selectively on write-heavy tables?",
      options: [
        "Indexes prevent SELECT queries from running",
        "Each index adds write overhead on INSERT, UPDATE, and DELETE",
        "Indexes delete historical rows automatically",
        "Indexes require disabling transactions",
      ],
      correctOptionIndex: 1,
      explanation:
        "While indexes speed up reads, the database must update every index whenever indexed columns are modified.",
      difficulty: "hard",
      sourceTimestampSec: 210,
      sourceQuote: "Every extra index slows down writes because the B-tree must stay in sync.",
    },
  ],
};

export class MockLlmProvider implements LlmProvider {
  readonly name = "mock" as const;
  readonly model: string;
  private readonly rawResponseFactory?: (req: LlmGenerateRequest) => string;

  constructor(opts?: { model?: string; rawResponseFactory?: (req: LlmGenerateRequest) => string }) {
    if (process.env.NODE_ENV === "production") {
      throw new LlmProviderError("MockLlmProvider cannot be used in production.", {
        status: 500,
        retryable: false,
        provider: "mock",
      });
    }
    this.model = opts?.model ?? "mock-deterministic-v1";
    this.rawResponseFactory = opts?.rawResponseFactory;
  }

  async generateStructured<T>(
    req: LlmGenerateRequest,
    schema: z.ZodType<T>
  ): Promise<LlmGenerateResult<T>> {
    if (process.env.NODE_ENV === "production") {
      throw new LlmProviderError("MockLlmProvider cannot be used in production.", {
        status: 500,
        retryable: false,
        provider: "mock",
      });
    }

    const start = Date.now();
    const rawJson = this.rawResponseFactory
      ? this.rawResponseFactory(req)
      : JSON.stringify(DEFAULT_MOCK_QUIZ);

    const data = parseAndValidateWithSchema(rawJson, schema, this.name);

    return {
      data,
      provider: this.name,
      model: this.model,
      tokenUsage: {
        promptTokens: Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 4),
        completionTokens: Math.ceil(rawJson.length / 4),
        totalTokens:
          Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 4) +
          Math.ceil(rawJson.length / 4),
      },
      durationMs: Math.max(1, Date.now() - start),
    };
  }
}
