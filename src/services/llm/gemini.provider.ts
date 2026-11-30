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
    this.apiKey = (opts?.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
    this.model = (opts?.model ?? process.env.GEMINI_MODEL ?? "gemini-3-flash-preview").trim();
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
    const candidateModels = Array.from(
      new Set([this.model, "gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-flash-latest"])
    );

    let lastErr: unknown;
    let activeModelIdx = 0;

    for (let attempt = 0; attempt < 3; attempt++) {
      const currentModel = candidateModels[Math.min(activeModelIdx, candidateModels.length - 1)];
      const url = `${this.baseUrl}/v1beta/models/${encodeURIComponent(currentModel)}:generateContent`;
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
          ...(currentModel.includes("2.5") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      };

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
        if (!res.ok) {
          let apiMsg = "";
          try {
            apiMsg = String(JSON.parse(rawBody)?.error?.message || "");
          } catch {
            apiMsg = rawBody.slice(0, 300);
          }
          console.error("[llm][gemini] request failed", {
            model: currentModel,
            status: res.status,
            attempt: attempt + 1,
            message: apiMsg.slice(0, 300),
          });

          if (res.status === 404 && activeModelIdx < candidateModels.length - 1) {
            activeModelIdx++;
            continue;
          }
          if (res.status === 429) {
            throw new LlmProviderError(
              `Gemini rate limit / quota exceeded (${currentModel}): ${apiMsg.slice(0, 140) || "Please retry shortly."}`,
              { status: 429, retryable: true, provider: this.name }
            );
          }
          throw new LlmProviderError(
            `Gemini request failed (HTTP ${res.status}, ${currentModel}): ${apiMsg.slice(0, 140)}`,
            {
              status: res.status >= 500 ? 502 : res.status,
              retryable: res.status >= 500,
              provider: this.name,
            }
          );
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
          model: currentModel,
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
          console.error("[llm][gemini] request timed out", {
            model: currentModel,
            timeoutMs,
            attempt: attempt + 1,
          });
          lastErr = new LlmProviderError("AI generation timed out. Please try again.", {
            status: 504,
            retryable: true,
            provider: this.name,
          });
        } else {
          console.error("[llm][gemini] connection error", {
            model: currentModel,
            error: err?.message || String(err),
          });
          lastErr = new LlmProviderError("AI provider connection failed.", {
            status: 502,
            retryable: true,
            provider: this.name,
          });
        }

        if (
          attempt < 2 &&
          lastErr instanceof LlmProviderError &&
          lastErr.retryable
        ) {
          if (lastErr.status === 429 && activeModelIdx < candidateModels.length - 1) {
            activeModelIdx++;
          }
          const backoffMs = lastErr.status === 429 ? (attempt + 1) * 3500 : 1500;
          await new Promise((r) => setTimeout(r, backoffMs));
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
