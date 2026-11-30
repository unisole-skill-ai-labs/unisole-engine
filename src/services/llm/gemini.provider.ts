import { z } from "zod";
import { parseAndValidateWithSchema } from "./json-utils";
import {
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmProvider,
  LlmProviderError,
} from "./types";

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini" as const;
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(opts?: { apiKey?: string; model?: string; baseUrl?: string }) {
    const rawModel = (opts?.model ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash").trim();
    const isJunkModel = !rawModel || /[<>]|\s/.test(rawModel);
    if (isJunkModel) {
      console.warn("[llm] Ignoring invalid GEMINI_MODEL value; disabling gemini provider.");
    }
    this.apiKey = isJunkModel ? "" : (opts?.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
    this.model = isJunkModel ? "disabled" : rawModel;
    this.baseUrl = (opts?.baseUrl ?? process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com")
      .trim()
      .replace(/\/+$/, "");
  }

  async generateStructured<T>(
    req: LlmGenerateRequest,
    schema: z.ZodType<T>
  ): Promise<LlmGenerateResult<T>> {
    if (!this.apiKey) {
      throw new LlmProviderError("Gemini provider is not configured.", {
        status: 503,
        retryable: false,
        provider: this.name,
      });
    }

    const t0 = Date.now();
    const timeoutMs = req.timeoutMs ?? 60000;
    const url = `${this.baseUrl}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const bodyPayload: Record<string, unknown> = {
      systemInstruction: {
        parts: [{ text: req.systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: req.userPrompt }],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: req.temperature ?? 0.2,
        maxOutputTokens: req.maxOutputTokens ?? 4096,
        ...(this.model.includes("2.5") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };

    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey,
          },
          body: JSON.stringify(bodyPayload),
          signal: controller.signal,
        });

        const rawBody = await res.text();
        if (res.status === 429) {
          throw new LlmProviderError("AI provider rate limit reached. Please retry shortly.", {
            status: 429,
            retryable: true,
            provider: this.name,
          });
        }
        if (!res.ok) {
          throw new LlmProviderError(`AI provider request failed (HTTP ${res.status}).`, {
            status: res.status >= 500 ? 502 : res.status,
            retryable: res.status >= 500,
            provider: this.name,
          });
        }

        let envelope: any;
        try {
          envelope = JSON.parse(rawBody);
        } catch {
          throw new LlmProviderError("AI provider returned an unreadable response.", {
            status: 502,
            retryable: true,
            provider: this.name,
          });
        }

        const candidateText =
          envelope?.candidates?.[0]?.content?.parts
            ?.map((p: any) => p?.text || "")
            .join("") || "";

        const data = parseAndValidateWithSchema(candidateText, schema, this.name);
        const usage = envelope?.usageMetadata || {};
        return {
          data,
          provider: this.name,
          model: this.model,
          tokenUsage: {
            promptTokens: Number(usage.promptTokenCount || 0),
            completionTokens: Number(usage.candidatesTokenCount || 0),
            totalTokens: Number(usage.totalTokenCount || 0),
          },
          durationMs: Date.now() - t0,
        };
      } catch (err: any) {
        if (err instanceof LlmProviderError) {
          lastErr = err;
        } else if (err?.name === "AbortError") {
          lastErr = new LlmProviderError("AI generation timed out. Please try again.", {
            status: 504,
            retryable: true,
            provider: this.name,
          });
        } else {
          lastErr = new LlmProviderError("AI provider connection failed.", {
            status: 502,
            retryable: true,
            provider: this.name,
          });
        }

        if (
          attempt === 0 &&
          lastErr instanceof LlmProviderError &&
          lastErr.retryable
        ) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        throw lastErr;
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastErr;
  }
}
