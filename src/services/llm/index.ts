import { z } from "zod";
import { GeminiProvider } from "./gemini.provider";
import { GroqProvider } from "./groq.provider";
import { MockLlmProvider } from "./mock.provider";
import {
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmProvider,
  LlmProviderError,
  LlmProviderName,
} from "./types";

export * from "./types";
export { GeminiProvider } from "./gemini.provider";
export { GroqProvider } from "./groq.provider";
export { MockLlmProvider } from "./mock.provider";
export { stripJsonFences, parseAndValidateWithSchema } from "./json-utils";

export function normalizeProviderName(raw?: string): LlmProviderName {
  const val = (raw ?? process.env.LLM_PROVIDER ?? "gemini").trim().toLowerCase();
  if (val === "gemini" || val === "groq" || val === "mock") {
    return val;
  }
  throw new LlmProviderError(`Unsupported LLM provider "${val}".`, {
    status: 500,
    retryable: false,
    provider: val || "unknown",
  });
}

export function createLlmProvider(name?: LlmProviderName | string): LlmProvider {
  const resolved = normalizeProviderName(name);
  switch (resolved) {
    case "gemini":
      return new GeminiProvider();
    case "groq":
      return new GroqProvider();
    case "mock":
      return new MockLlmProvider();
  }
}

export function getFallbackLlmProvider(primaryName?: LlmProviderName): LlmProvider | null {
  const rawFallback = (process.env.LLM_FALLBACK_PROVIDER ?? "").trim().toLowerCase();
  if (!rawFallback || rawFallback === "none" || rawFallback === "off") {
    return null;
  }
  const fallbackName = normalizeProviderName(rawFallback);
  if (primaryName && fallbackName === primaryName) {
    return null;
  }
  return createLlmProvider(fallbackName);
}

function logSafeLlmUsage<T>(result: LlmGenerateResult<T>, repaired: boolean): void {
  console.info("[llm] structured generation succeeded", {
    provider: result.provider,
    model: result.model,
    promptTokens: result.tokenUsage.promptTokens,
    completionTokens: result.tokenUsage.completionTokens,
    durationMs: result.durationMs,
    repaired,
  });
}

async function runWithSchemaRepair<T>(
  provider: LlmProvider,
  req: LlmGenerateRequest,
  schema: z.ZodType<T>
): Promise<LlmGenerateResult<T>> {
  try {
    const result = await provider.generateStructured(req, schema);
    logSafeLlmUsage(result, false);
    return result;
  } catch (err) {
    if (err instanceof LlmProviderError && err.isSchemaError) {
      const repairRequest: LlmGenerateRequest = {
        ...req,
        userPrompt:
          `${req.userPrompt}\n\n` +
          `REPAIR INSTRUCTION: Your previous JSON response failed schema validation (${err.message}). ` +
          `Return ONLY valid JSON matching the exact required schema with no markdown or commentary.`,
      };
      const repaired = await provider.generateStructured(repairRequest, schema);
      logSafeLlmUsage(repaired, true);
      return repaired;
    }
    throw err;
  }
}

export async function generateStructuredWithFallback<T>(
  req: LlmGenerateRequest,
  schema: z.ZodType<T>,
  opts?: {
    primaryProvider?: LlmProvider;
    fallbackProvider?: LlmProvider | null;
  }
): Promise<LlmGenerateResult<T>> {
  const primary = opts?.primaryProvider ?? createLlmProvider();
  const fallback =
    opts?.fallbackProvider !== undefined
      ? opts.fallbackProvider
      : getFallbackLlmProvider(primary.name);

  try {
    return await runWithSchemaRepair(primary, req, schema);
  } catch (primaryErr) {
    if (!fallback) {
      throw primaryErr;
    }
    console.warn("[llm] primary provider failed, attempting fallback", {
      primaryProvider: primary.name,
      fallbackProvider: fallback.name,
      status: primaryErr instanceof LlmProviderError ? primaryErr.status : 500,
    });
    try {
      return await runWithSchemaRepair(fallback, req, schema);
    } catch (fallbackErr) {
      const pMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      const fMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      const status = fallbackErr instanceof LlmProviderError ? fallbackErr.status : 502;
      throw new LlmProviderError(
        `${primary.name} failed (${pMsg}); fallback ${fallback.name} failed (${fMsg})`,
        { status, retryable: false, provider: fallback.name }
      );
    }
  }
}
