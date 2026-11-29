import crypto from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { smartboardNotes } from "../db/schema";
import {
  createLlmProvider,
  generateStructuredWithFallback,
  getFallbackLlmProvider,
} from "./llm";

export type DiagramKind =
  | "coulomb"
  | "gauss"
  | "dipole"
  | "capacitor"
  | "rlc"
  | "optics"
  | "fbd"
  | "bohr"
  | "molecule"
  | "galvanic"
  | "titration"
  | "orbital"
  | "conic"
  | "vector3d"
  | "unit_circle"
  | "integral"
  | "concept_map";

const DANGEROUS_RE = /<\s*\/?\s*(script|iframe|svg|object|embed)\b|on\w+\s*=|javascript:/gi;

function sanitizeText(val: unknown, maxLen = 1000): string {
  return String(val ?? "")
    .replace(DANGEROUS_RE, "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLen);
}

export function classifyDiagramType(questionText: string, subject = ""): DiagramKind {
  const hay = `${subject} ${questionText}`.toLowerCase();
  if (/coulomb|point charge|electrostatic force|q_1.*q_2/.test(hay)) return "coulomb";
  if (/gauss|gaussian|flux|cylindrical|infinite line charge/.test(hay)) return "gauss";
  if (/electric dipole|dipole moment/.test(hay)) return "dipole";
  if (/capacitor|dielectric|parallel plate|capacitance/.test(hay)) return "capacitor";
  if (/lcr|rlc|alternating current|impedance|resonance|phasor/.test(hay)) return "rlc";
  if (/lens|mirror|focal|refraction|snell|ray diagram|optics/.test(hay)) return "optics";
  if (/projectile|inclined plane|free body|newton|friction|tension|pulley/.test(hay)) return "fbd";
  if (/bohr|hydrogen spectrum|energy level|rydberg|n=1/.test(hay)) return "bohr";
  if (/vsepr|hybridization|molecular geometry|tetrahedral|bond angle/.test(hay)) return "molecule";
  if (/galvanic|electrochemical|salt bridge|anode|cathode|nernst/.test(hay)) return "galvanic";
  if (/titration|burette|equivalence point|indicator|ph curve/.test(hay)) return "titration";
  if (/orbital|aufbau|hund|quantum number|electronic configuration/.test(hay)) return "orbital";
  if (/parabola|ellipse|hyperbola|tangent|normal|conic|circle equation/.test(hay)) return "conic";
  if (/3d vector|cross product|dot product|vector/.test(hay)) return "vector3d";
  if (/unit circle|trigonometr|sin|cos|tan|radian/.test(hay)) return "unit_circle";
  if (/integral|area under|definite integration|riemann/.test(hay)) return "integral";
  return "concept_map";
}

const SmartboardStepSchema = z.object({
  title: z.string().min(2).max(160),
  formula: z.string().max(400).optional().default(""),
  detail: z.string().min(3).max(1200),
  highlightLabel: z.string().max(80).optional().default(""),
});

const SmartboardPlanLlmSchema = z.object({
  title: z.string().min(2).max(200),
  whyItMatters: z.string().min(5).max(500),
  steps: z.array(SmartboardStepSchema).min(2).max(6),
  tip: z.string().min(3).max(500),
  summary: z.string().min(5).max(600),
  nodes: z.array(z.string().max(80)).min(2).max(8).optional(),
});

export interface SmartboardPlanResult {
  title: string;
  whyItMatters: string;
  diagram: {
    type: DiagramKind;
    title: string;
    labels: string[];
    nodes: string[];
  };
  steps: Array<{
    title: string;
    formula: string;
    detail: string;
    highlightLabel: string;
  }>;
  tip: string;
  summary: string;
}

function sanitizePlanResult(
  raw: z.infer<typeof SmartboardPlanLlmSchema>,
  diagramType: DiagramKind,
  fallbackTitle: string
): SmartboardPlanResult {
  const nodes = (raw.nodes && raw.nodes.length > 0 ? raw.nodes : raw.steps.map((s) => s.title))
    .map((n) => sanitizeText(n, 80))
    .filter(Boolean)
    .slice(0, 8);

  return {
    title: sanitizeText(raw.title || fallbackTitle, 200),
    whyItMatters: sanitizeText(raw.whyItMatters, 500),
    diagram: {
      type: diagramType,
      title: sanitizeText(raw.title || fallbackTitle, 120),
      labels: nodes.slice(0, 5),
      nodes,
    },
    steps: raw.steps.map((s) => ({
      title: sanitizeText(s.title, 160),
      formula: sanitizeText(s.formula || "", 400),
      detail: sanitizeText(s.detail, 1200),
      highlightLabel: sanitizeText(s.highlightLabel || s.title, 80),
    })),
    tip: sanitizeText(raw.tip, 500),
    summary: sanitizeText(raw.summary, 600),
  };
}

export const smartboardService = {
  async generatePlan(input: {
    questionId?: string;
    questionText: string;
    subject?: string;
    grade?: string;
  }): Promise<SmartboardPlanResult> {
    const questionText = sanitizeText(input.questionText, 2000);
    const subject = sanitizeText(input.subject || "General", 120);
    const grade = sanitizeText(input.grade || "", 60);
    const diagramType = classifyDiagramType(questionText, subject);

    const systemPrompt = [
      "You are an expert classroom teacher creating a step-by-step interactive Smartboard lesson.",
      "Output ONLY valid JSON matching this schema:",
      "{",
      '  "title": string (short topic or problem title),',
      '  "whyItMatters": string (1-2 sentence intuition),',
      '  "steps": [',
      '    { "title": string, "formula": string (LaTeX or equation if applicable, else ""), "detail": string, "highlightLabel": string }',
      "  ] (3 to 4 clear pedagogical steps: Governing Law/Concept -> Substitution/Mechanics -> Final Result & Verification),",
      '  "tip": string (common mistake to avoid or pro tip),',
      '  "summary": string (concise 1-sentence takeaway),',
      '  "nodes": string[] (3 to 6 short concept node labels for visual diagram)',
      "}",
    ].join("\n");

    const userPrompt = [
      `Subject: ${subject}${grade ? ` | Level: ${grade}` : ""}`,
      `Diagram Type: ${diagramType}`,
      `Question / Topic: ${questionText}`,
    ].join("\n");

    try {
      const primary = createLlmProvider();
      const fallback = getFallbackLlmProvider(primary.name);
      const result = await generateStructuredWithFallback(
        {
          systemPrompt,
          userPrompt,
          temperature: 0.2,
          maxOutputTokens: 2048,
        },
        SmartboardPlanLlmSchema,
        { primaryProvider: primary, fallbackProvider: fallback }
      );
      return sanitizePlanResult(result.data, diagramType, questionText.slice(0, 80));
    } catch {
      return {
        title: questionText.slice(0, 80) || "Smartboard Doubt Solution",
        whyItMatters: `Understanding the core principle behind ${subject} helps solve similar problems reliably.`,
        diagram: {
          type: diagramType,
          title: questionText.slice(0, 80) || "Visual Model",
          labels: ["Given", "Principle", "Result"],
          nodes: ["Identify Given", "Apply Law / Formula", "Compute & Verify"],
        },
        steps: [
          {
            title: "Step 1: Identify Given & Governing Principle",
            formula: "",
            detail: `Break down the problem statement: "${questionText}" and list all known quantities and constraints.`,
            highlightLabel: "Given",
          },
          {
            title: "Step 2: Apply Formula & Substitute Values",
            formula: "",
            detail: "Set up the governing equation or algorithm step by step, keeping units and signs consistent.",
            highlightLabel: "Principle",
          },
          {
            title: "Step 3: Evaluate & Verify Result",
            formula: "",
            detail: "Check limiting cases, units, and reasonableness of the final answer.",
            highlightLabel: "Result",
          },
        ],
        tip: "Always check units, boundary conditions, and sign conventions before finalizing your answer.",
        summary: "Structured 3-step breakdown from problem statement to verified solution.",
      };
    }
  },

  async saveNote(
    studentId: string,
    input: {
      topicId?: string | null;
      title: string;
      subject?: string | null;
      diagramSpec?: any;
      steps?: any[];
      tip?: string | null;
      summary?: string | null;
    }
  ) {
    const id = `sbnote_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
    const [row] = await db
      .insert(smartboardNotes)
      .values({
        id,
        studentId,
        topicId: input.topicId ? sanitizeText(input.topicId, 120) : null,
        title: sanitizeText(input.title || "Saved Smartboard Note", 255),
        subject: input.subject ? sanitizeText(input.subject, 120) : null,
        diagramSpec: input.diagramSpec && typeof input.diagramSpec === "object" ? input.diagramSpec : {},
        steps: Array.isArray(input.steps) ? input.steps : [],
        tip: input.tip ? sanitizeText(input.tip, 2000) : null,
        summary: input.summary ? sanitizeText(input.summary, 2000) : null,
      })
      .returning();
    return row;
  },

  async listNotes(studentId: string) {
    return db
      .select()
      .from(smartboardNotes)
      .where(eq(smartboardNotes.studentId, studentId))
      .orderBy(desc(smartboardNotes.createdAt));
  },

  async deleteNote(studentId: string, noteId: string) {
    const deleted = await db
      .delete(smartboardNotes)
      .where(and(eq(smartboardNotes.id, noteId), eq(smartboardNotes.studentId, studentId)))
      .returning({ id: smartboardNotes.id });
    return deleted.length > 0;
  },
};
