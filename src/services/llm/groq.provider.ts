import { z } from "zod";
import { parseAndValidateWithSchema } from "./json-utils";
import {
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmProvider,
  LlmProviderError,
} from "./types";

export class GroqProvider implements LlmProvider {
  readonly name = "groq" as const;
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(opts?: { apiKey?: string; model?: string; baseUrl?: string }) {
    this.apiKey = (opts?.apiKey ?? process.env.GROQ_API_KEY ?? "").trim();
    this.model = (opts?.model ?? process.env.GROQ_MODEL ?? "openai/gpt-oss-120b").trim();
    this.baseUrl = (opts?.baseUrl ?? process.env.GROQ_BASE_URL ?? "https://api.groq.com")
      .trim()
      .replace(/\/+$/, "");
  }

  async generateStructured<T>(
    req: LlmGenerateRequest,
    schema: z.ZodType<T>
  ): Promise<LlmGenerateResult<T>> {
    if (!this.apiKey) {
      throw new LlmProviderError("Groq provider is not configured.", {
        status: 503,
        retryable: false,
        provider: this.name,
      });
    }

    const t0 = Date.now();
    const timeoutMs = req.timeoutMs ?? 25000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      // Devanagari/non-ASCII scripts tokenize at ~2x density; cap conservatively for Groq TPM limits
      const hasNonAscii = /[^\x00-\x7F]/.test(req.userPrompt);
      const maxGroqPromptChars = hasNonAscii ? 6500 : 12000;
      const safeUserPrompt =
        req.userPrompt.length > maxGroqPromptChars
          ? `${req.userPrompt.slice(0, maxGroqPromptChars)}\n</TRANSCRIPT_DATA>`
          : req.userPrompt;

      const url = `${this.baseUrl}/openai/v1/chat/completions`;
      const callGroq = (promptText: string, modelOverride?: string) =>
        fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            model: modelOverride || this.model,
            messages: [
              { role: "system", content: req.systemPrompt },
              { role: "user", content: promptText },
            ],
            response_format: { type: "json_object" },
            temperature: req.temperature ?? 0.2,
            max_tokens: Math.min(req.maxOutputTokens ?? 4096, 4096),
          }),
          signal: controller.signal,
        });

      let res = await callGroq(safeUserPrompt);
      if (res.status === 404 && this.model !== "openai/gpt-oss-120b") {
        console.warn("[llm][groq] model 404, retrying with openai/gpt-oss-120b", {
          configuredModel: this.model,
        });
        res = await callGroq(safeUserPrompt, "openai/gpt-oss-120b");
      }
      if (res.status === 413 && safeUserPrompt.length > 3500) {
        const shorterPrompt = `${safeUserPrompt.slice(0, 3500)}\n</TRANSCRIPT_DATA>`;
        res = await callGroq(shorterPrompt);
      }

      const rawBody = await res.text();
      if (!res.ok) {
        console.error("[llm][groq] request failed", {
          model: this.model,
          status: res.status,
          body: rawBody.slice(0, 300),
        });
      }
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

      const contentText = envelope?.choices?.[0]?.message?.content || "";
      const data = parseAndValidateWithSchema(contentText, schema, this.name);
      const usage = envelope?.usage || {};
      return {
        data,
        provider: this.name,
        model: this.model,
        tokenUsage: {
          promptTokens: Number(usage.prompt_tokens || 0),
          completionTokens: Number(usage.completion_tokens || 0),
          totalTokens: Number(usage.total_tokens || 0),
        },
        durationMs: Date.now() - t0,
      };
    } catch (err: any) {
      if (err instanceof LlmProviderError) throw err;
      if (err?.name === "AbortError") {
        throw new LlmProviderError("AI generation timed out. Please try again.", {
          status: 504,
          retryable: true,
          provider: this.name,
        });
      }
      throw new LlmProviderError("AI provider connection failed.", {
        status: 502,
        retryable: true,
        provider: this.name,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
