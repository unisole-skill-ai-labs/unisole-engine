import assert from "node:assert/strict";
import { z } from "zod";
import { GeminiProvider } from "../services/llm/gemini.provider";
import { GroqProvider } from "../services/llm/groq.provider";
import { LlmProviderError } from "../services/llm/types";

async function run() {
  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };

  try {
    for (const bad of ["<bad>", "model with space", ""]) {
      const gemini = new GeminiProvider({ apiKey: "dummy-key", model: bad });
      assert.equal(gemini.model, "disabled");
      await assert.rejects(
        () => gemini.generateStructured({ systemPrompt: "s", userPrompt: "u" }, z.object({ ok: z.boolean() })),
        (err: unknown) => err instanceof LlmProviderError && err.status === 503
      );

      const groq = new GroqProvider({ apiKey: "dummy-key", model: bad });
      assert.equal(groq.model, "disabled");
      await assert.rejects(
        () => groq.generateStructured({ systemPrompt: "s", userPrompt: "u" }, z.object({ ok: z.boolean() })),
        (err: unknown) => err instanceof LlmProviderError && err.status === 503
      );
    }

    assert.ok(warnings.some((w) => w.includes("Ignoring invalid GEMINI_MODEL value")));
    assert.ok(warnings.some((w) => w.includes("Ignoring invalid GROQ_MODEL value")));
    assert.ok(!warnings.some((w) => w.includes("<bad>") || w.includes("model with space")));
    console.log("PASS: llm-junk-model.test.ts");
  } finally {
    console.warn = origWarn;
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
