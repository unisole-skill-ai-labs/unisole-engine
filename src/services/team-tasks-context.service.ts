import { z } from "zod";
import { pool } from "../db";
import { generateStructuredWithFallback } from "./llm";

const CACHE_TTL_MS = 2 * 60 * 1000;
let cachedContext: { text: string; builtAt: number } | null = null;

const BASE_UNISOLE_CONTEXT = [
  "Unisole is an EdTech & AI internship platform operated by a lean team.",
  "Core products & modules: LMS v2 (Student, Mentor, Admin portals), Internship Batches, Live Google Meet Lectures & Transcripts, Assignments & Submissions, Daily Logbooks, Quizzes, Study Materials, Central Messaging / Telegram Bot & Inbox, Forms Builder, Team Tasks, and In-House Analytics / Rollbar Observability.",
  "Common shorthand: 'TG' = Telegram, 'prod' = production, 'stg' = staging, 'UI' = frontend (unisole-lms-v2), 'BE/engine' = backend (unisole-engine).",
  "Language style: audio notes are often spoken in Hinglish (Hindi + English mix). Always rewrite output cleanly in crisp, actionable English while preserving exact proper nouns, batch names, college names, feature names, and people names.",
].join(" ");

/**
 * Central business context provider for Team Tasks AI pipelines.
 * Dynamically pulls recent tasks, subtasks, and team member names so the LLM
 * understands ongoing work, naming conventions, and team ownership.
 */
export async function getTeamTasksBusinessContext(forceRefresh = false): Promise<string> {
  const now = Date.now();
  if (!forceRefresh && cachedContext && now - cachedContext.builtAt < CACHE_TTL_MS) {
    return cachedContext.text;
  }

  try {
    const [membersRes, recentTasksRes] = await Promise.all([
      pool.query<{ name: string }>(
        `SELECT name FROM public.team_task_v2_members ORDER BY name ASC LIMIT 30`
      ),
      pool.query<{ title: string; subtasks: string[] | null }>(
        `SELECT
           t.title,
           ARRAY_AGG(s.title ORDER BY s.sort_order ASC) FILTER (WHERE s.title IS NOT NULL) AS subtasks
         FROM (
           SELECT id, title, created_at
           FROM public.team_task_v2_tasks
           ORDER BY created_at DESC
           LIMIT 20
         ) t
         LEFT JOIN public.team_task_v2_subtasks s ON s.task_id = t.id
         GROUP BY t.id, t.title, t.created_at
         ORDER BY t.created_at DESC`
      ),
    ]);

    const members = membersRes.rows.map((r) => r.name).filter(Boolean);
    const taskLines = recentTasksRes.rows.map((r) => {
      const subs = (r.subtasks || []).slice(0, 3);
      return subs.length > 0 ? `- ${r.title} (subtasks: ${subs.join("; ")})` : `- ${r.title}`;
    });

    const sections = [
      `Business Context: ${BASE_UNISOLE_CONTEXT}`,
      members.length > 0 ? `Team Members: ${members.join(", ")}` : "",
      taskLines.length > 0
        ? `Recent Team Tasks (for domain & style context only):\n${taskLines.join("\n")}`
        : "",
    ].filter(Boolean);

    const text = sections.join("\n\n");
    cachedContext = { text, builtAt: now };
    return text;
  } catch (err) {
    console.warn("[team-tasks-context] Failed to load recent tasks context:", err);
    return `Business Context: ${BASE_UNISOLE_CONTEXT}`;
  }
}

export function invalidateTeamTasksBusinessContextCache(): void {
  cachedContext = null;
}

/**
 * Fallback audio transcription using Gemini multimodal API when GROQ_API_KEY
 * is not configured or Groq Whisper fails.
 */
export async function transcribeAudioWithGeminiFallback(
  buffer: Buffer,
  mimeType: string
): Promise<{ text: string | null; status: "ready" | "none" | "failed"; error?: string | null }> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return { text: null, status: "none", error: "GEMINI_API_KEY not configured" };
  }

  const baseUrl = (
    process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com"
  )
    .trim()
    .replace(/\/+$/, "");

  const cleanMime = String(mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
  const envModel = (process.env.GEMINI_MODEL || "").trim();
  const candidateModels = Array.from(
    new Set(
      [
        envModel,
        "gemini-3-flash-preview",
        "gemini-flash-latest",
        "gemini-2.5-flash",
        "gemini-2.0-flash",
      ].filter(Boolean)
    )
  );

  const errors: string[] = [];

  for (const model of candidateModels) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const resp = await fetch(
        `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: "Transcribe this voice note accurately. It may be in Hindi, English, or Hinglish. Preserve names, technical terms, and numbers accurately. Return only the plain transcript text, nothing else.",
                  },
                  {
                    inlineData: {
                      mimeType: cleanMime,
                      data: buffer.toString("base64"),
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              ...(model.includes("2.5") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            },
          }),
        }
      );

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "");
        let detail = errBody.slice(0, 140);
        try {
          const parsed = JSON.parse(errBody);
          if (parsed?.error?.message) detail = String(parsed.error.message).slice(0, 140);
        } catch {
          // keep slice
        }
        const summary = `${model}:${resp.status} ${detail}`;
        errors.push(summary);
        console.warn("[team-tasks] Gemini audio fallback failed:", {
          model,
          status: resp.status,
          mimeType: cleanMime,
          message: detail,
        });
        // Always try next candidate model (rate limits/overloads are per-model in Gemini!)
        if ([400, 404, 429, 500, 502, 503, 504].includes(resp.status)) {
          continue;
        }
        return { text: null, status: "failed", error: errors.join(" | ").slice(0, 450) };
      }

      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();

      if (text) {
        return { text, status: "ready", error: null };
      }
      errors.push(`${model}:empty_transcript`);
      continue;
    } catch (err: any) {
      const msg = err?.name === "AbortError" ? "timeout" : String(err?.message || err).slice(0, 100);
      errors.push(`${model}:${msg}`);
      console.warn("[team-tasks] Gemini audio fallback error:", { model, msg });
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    text: null,
    status: "failed",
    error: errors.join(" | ").slice(0, 450) || "All Gemini models failed",
  };
}

const AudioTaskDraftSchema = z.object({
  title: z.string().min(3).max(120),
  note: z.string().min(1).max(2000),
});

/**
 * Turns a raw voice transcript (plus optional user-entered title/note and the
 * central business context) into a clean, concise task title and structured note.
 */
export async function generateTitleAndNoteFromTranscript(params: {
  transcript: string;
  existingTitle?: string | null;
  existingNote?: string | null;
}): Promise<{ title: string; note: string; provider: string } | null> {
  const transcript = String(params.transcript || "").trim();
  if (!transcript) return null;

  try {
    const context = await getTeamTasksBusinessContext();
    const result = await generateStructuredWithFallback(
      {
        systemPrompt: [
          "You are an operations & engineering assistant for Unisole.",
          context,
          "Convert the spoken voice note transcript into:",
          "1. `title`: One short, clear, action-oriented English task title (4–10 words, no quotes, no trailing period).",
          "2. `note`: A crisp, well-structured English note capturing every important detail, context, college/batch/person name, deadline, or constraint mentioned in the transcript (use short bullet lines if multiple points).",
          "Do NOT invent facts not present in the transcript. Return valid JSON only.",
        ].join("\n\n"),
        userPrompt: JSON.stringify({
          voiceTranscript: transcript,
          userProvidedTitle: params.existingTitle || "",
          userProvidedNote: params.existingNote || "",
          requiredJsonShape: {
            title: "string",
            note: "string",
          },
        }),
        temperature: 0.2,
      },
      AudioTaskDraftSchema
    );

    return {
      title: result.data.title.trim(),
      note: result.data.note.trim(),
      provider: result.provider,
    };
  } catch (err) {
    console.warn("[team-tasks] AI title/note generation failed:", err);
    return null;
  }
}

const UpdateSummarySchema = z.object({
  summary: z.string().min(3).max(800),
});

/**
 * Summarizes a voice update transcript into a crisp, readable update message
 * (1–3 sentences) so team members don't have to replay long voice notes.
 */
export async function summarizeUpdateTranscript(params: {
  transcript: string;
  taskTitle?: string | null;
}): Promise<{ summary: string; provider: string } | null> {
  const transcript = String(params.transcript || "").trim();
  if (!transcript) return null;

  try {
    const context = await getTeamTasksBusinessContext();
    const result = await generateStructuredWithFallback(
      {
        systemPrompt: [
          "You are a concise operations assistant for Unisole.",
          context,
          "Summarize this spoken task progress update into 1 to 3 crisp English sentences. Highlight what was done, any blocker, and the next step/decision if mentioned. Preserve names, numbers, and links. Return valid JSON only.",
        ].join("\n\n"),
        userPrompt: JSON.stringify({
          taskTitle: params.taskTitle || "",
          voiceUpdateTranscript: transcript,
          requiredJsonShape: { summary: "string" },
        }),
        temperature: 0.2,
      },
      UpdateSummarySchema
    );

    return {
      summary: result.data.summary.trim(),
      provider: result.provider,
    };
  } catch (err) {
    console.warn("[team-tasks] Update summary generation failed:", err);
    return null;
  }
}
