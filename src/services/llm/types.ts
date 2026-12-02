import { z } from "zod";

export type LlmProviderName = "gemini" | "groq" | "mock";

export interface LlmTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LlmGenerateRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface LlmGenerateResult<T> {
  data: T;
  provider: LlmProviderName;
  model: string;
  tokenUsage: LlmTokenUsage;
  durationMs: number;
}

export interface LlmProvider {
  readonly name: LlmProviderName;
  readonly model: string;
  generateStructured<T>(
    req: LlmGenerateRequest,
    schema: z.ZodType<T>
  ): Promise<LlmGenerateResult<T>>;
}

export class LlmProviderError extends Error {
  readonly status: number;
  readonly retryable: boolean;
  readonly isSchemaError: boolean;
  readonly provider: string;

  constructor(
    message: string,
    opts: { status?: number; retryable?: boolean; isSchemaError?: boolean; provider: string }
  ) {
    super(message);
    this.name = "LlmProviderError";
    this.status = opts.status ?? 502;
    this.retryable = Boolean(opts.retryable);
    this.isSchemaError = Boolean(opts.isSchemaError);
    this.provider = opts.provider;
  }
}
