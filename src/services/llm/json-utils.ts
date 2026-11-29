import { z } from "zod";
import { LlmProviderError } from "./types";

export function stripJsonFences(raw: string): string {
  const text = String(raw || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  const firstObj = text.indexOf("{");
  const firstArr = text.indexOf("[");
  let start = -1;
  if (firstObj !== -1 && firstArr !== -1) start = Math.min(firstObj, firstArr);
  else start = Math.max(firstObj, firstArr);

  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start !== -1 && end > start) {
    return text.slice(start, end + 1);
  }
  return text;
}

export function parseAndValidateWithSchema<T>(
  rawText: string,
  schema: z.ZodType<T>,
  provider: string
): T {
  const cleaned = stripJsonFences(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new LlmProviderError("Model returned malformed JSON.", {
      status: 502,
      retryable: true,
      isSchemaError: true,
      provider,
    });
  }

  const res = schema.safeParse(parsed);
  if (!res.success) {
    const summary = res.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
      .join("; ");
    throw new LlmProviderError(`Model JSON failed schema validation: ${summary}`, {
      status: 502,
      retryable: true,
      isSchemaError: true,
      provider,
    });
  }

  return res.data;
}
