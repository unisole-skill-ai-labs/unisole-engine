import crypto from "crypto";
import { Router, Response } from "express";
import { pool } from "../../db";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors";
import { normalizePhone, toTitleCase } from "../../helpers/formatters";
import { asyncHandler } from "../../middleware/async-handler";
import { CustomRequest } from "../../middleware/auth";
import { isAdminUser } from "./authz";

export const v2FormsPublicRouter: Router = Router();
export const v2FormsAdminRouter: Router = Router();

// ---------------------------------------------------------------------------
// Shared Server-Side Logic Helpers (mirrors frontend formLogic.ts 1:1)
// ---------------------------------------------------------------------------

function slugify(input: string): string {
  return String(input || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

function isValueEmpty(val: any): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === "string") return val.trim().length === 0;
  if (Array.isArray(val)) return val.length === 0;
  return false;
}

function evaluateRule(rule: any, answers: Record<string, any>): boolean {
  if (!rule?.fieldId) return true;
  const raw = answers[rule.fieldId];
  const target = String(rule.value ?? "").trim().toLowerCase();
  switch (rule.operator) {
    case "is_empty":
      return isValueEmpty(raw);
    case "is_not_empty":
      return !isValueEmpty(raw);
    case "equals":
      if (Array.isArray(raw)) {
        return raw.some((x) => String(x).trim().toLowerCase() === target);
      }
      return String(raw ?? "").trim().toLowerCase() === target;
    case "not_equals":
      if (Array.isArray(raw)) {
        return !raw.some((x) => String(x).trim().toLowerCase() === target);
      }
      return String(raw ?? "").trim().toLowerCase() !== target;
    case "contains":
      if (Array.isArray(raw)) {
        return raw.some((x) => String(x).toLowerCase().includes(target));
      }
      return String(raw ?? "").toLowerCase().includes(target);
    default:
      return true;
  }
}

function isFieldVisible(field: any, answers: Record<string, any>): boolean {
  const rules = Array.isArray(field?.visibility?.rules)
    ? field.visibility.rules
    : [];
  if (rules.length === 0) return true;
  if (field.visibility?.match === "any") {
    return rules.some((r: any) => evaluateRule(r, answers));
  }
  return rules.every((r: any) => evaluateRule(r, answers));
}

function calculateQuizScore(questions: any[], answers: Record<string, any>) {
  const results: any[] = [];
  let score = 0;
  let maxScore = 0;

  for (const q of questions) {
    if (q?.type === "section") continue;
    const pts = Number(q?.points || 0);
    const correct = Array.isArray(q?.correctAnswers)
      ? q.correctAnswers.map((c: any) => String(c).trim().toLowerCase()).filter(Boolean)
      : [];
    if (pts <= 0 || correct.length === 0) continue;

    maxScore += pts;
    const raw = answers[q.id];
    let isCorrect = false;
    if (q.type === "checkbox" && Array.isArray(raw)) {
      const subNorm = raw.map((x: any) => String(x).trim().toLowerCase()).sort();
      const corNorm = [...correct].sort();
      isCorrect =
        subNorm.length === corNorm.length &&
        subNorm.every((v: string, i: number) => v === corNorm[i]);
    } else if (!isValueEmpty(raw)) {
      isCorrect = correct.includes(String(raw).trim().toLowerCase());
    }

    const earned = isCorrect ? pts : 0;
    score += earned;
    results.push({
      fieldId: q.id,
      label: q.label || q.id,
      earned,
      possible: pts,
      isCorrect,
      submitted: raw,
      correctAnswers: q.correctAnswers || [],
      explanation: q.explanation || undefined,
    });
  }

  return {
    score,
    maxScore,
    percentage: maxScore > 0 ? Math.round((score / maxScore) * 100) : 0,
    questions: results,
  };
}

function extractByFieldHint(
  questions: any[],
  answers: Record<string, any>,
  patterns: RegExp[],
  types?: string[]
): string {
  // Exact key lookup first
  for (const [k, v] of Object.entries(answers)) {
    if (!isValueEmpty(v) && patterns.some((rx) => rx.test(k))) {
      return String(v).trim();
    }
  }
  // Then match question metadata
  for (const q of questions) {
    const val = answers[q?.id];
    if (isValueEmpty(val)) continue;
    if (types && types.includes(q?.type)) return String(val).trim();
    if (patterns.some((rx) => rx.test(String(q?.label || "")))) {
      return String(val).trim();
    }
  }
  return "";
}

function mapFormRow(row: any) {
  const metadata = (row?.metadata || {}) as Record<string, any>;
  const status =
    metadata.status || (row.isActive === false ? "closed" : "published");
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description || "",
    status,
    isActive: Boolean(row.isActive),
    schema: row.schema || { version: 2, questions: [], settings: {} },
    metadata,
    responseCount: Number(row.responseCount || 0),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function fireWebhookNonBlocking(url: string, payload: Record<string, any>) {
  if (!url || !/^https?:\/\//i.test(url)) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  void fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: controller.signal,
  })
    .catch((err) => {
      console.warn("[FormsV2] Webhook dispatch warning:", err?.message || err);
    })
    .finally(() => clearTimeout(timeout));
}

// ---------------------------------------------------------------------------
// Public Routes (/api/v2/forms/public/*)
// ---------------------------------------------------------------------------

// GET /api/v2/forms/public/:slug
v2FormsPublicRouter.get(
  "/:slug",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = String(req.params.slug || "").trim();
    const result = await pool.query<any>(
      `SELECT f.id, f.slug, f.title, f.description, f.schema,
              f.is_active AS "isActive", f.metadata,
              f.created_at::text AS "createdAt", f.updated_at::text AS "updatedAt",
              COUNT(r.id)::int AS "responseCount"
       FROM public.forms f
       LEFT JOIN public.form_responses r ON r.form_id = f.id
       WHERE f.slug = $1
       GROUP BY f.id
       LIMIT 1`,
      [slug]
    );
    if (!result.rows[0]) {
      throw new NotFoundError(`Form '${slug}' not found.`);
    }
    const mapped = mapFormRow(result.rows[0]);
    if (mapped.status === "draft") {
      throw new NotFoundError(`Form '${slug}' is not published yet.`);
    }
    // Strip quiz answer keys from public response so users can't inspect answers in DevTools!
    const publicQuestions = Array.isArray(mapped.schema?.questions)
      ? mapped.schema.questions.map((q: any) => {
          const { correctAnswers: _ca, explanation: _ex, ...safe } = q || {};
          return safe;
        })
      : [];
    const safeSettings = { ...(mapped.schema?.settings || {}) };
    delete safeSettings.webhookUrl;

    res.json({
      form: {
        ...mapped,
        schema: {
          ...mapped.schema,
          questions: publicQuestions,
          settings: safeSettings,
        },
      },
    });
  })
);

// POST /api/v2/forms/public/:slug/responses
v2FormsPublicRouter.post(
  "/:slug/responses",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = String(req.params.slug || "").trim();
    const formRes = await pool.query<any>(
      `SELECT f.id, f.slug, f.title, f.description, f.schema,
              f.is_active AS "isActive", f.metadata,
              COUNT(r.id)::int AS "responseCount"
       FROM public.forms f
       LEFT JOIN public.form_responses r ON r.form_id = f.id
       WHERE f.slug = $1
       GROUP BY f.id
       LIMIT 1`,
      [slug]
    );
    if (!formRes.rows[0]) {
      throw new NotFoundError(`Form '${slug}' not found.`);
    }

    const form = mapFormRow(formRes.rows[0]);
    const schema = form.schema || {};
    const questions: any[] = Array.isArray(schema.questions) ? schema.questions : [];
    const settings: Record<string, any> = schema.settings || {};

    if (form.status !== "published" || !form.isActive) {
      throw new ValidationError(
        settings.closedMessage || "This form is no longer accepting responses."
      );
    }
    if (
      settings.responseCap &&
      Number(settings.responseCap) > 0 &&
      form.responseCount >= Number(settings.responseCap)
    ) {
      throw new ValidationError(
        settings.closedMessage || "This form has reached its maximum number of responses."
      );
    }
    if (settings.closeAt && new Date(settings.closeAt).getTime() <= Date.now()) {
      throw new ValidationError(
        settings.closedMessage || "This form deadline has passed."
      );
    }

    const rawAnswers =
      req.body?.answers && typeof req.body.answers === "object"
        ? req.body.answers
        : {};

    // Server-side double evaluation of conditional visibility + validation
    const cleanedAnswers: Record<string, any> = {};
    for (const q of questions) {
      if (!q?.id || q.type === "section") continue;
      if (!isFieldVisible(q, rawAnswers)) continue;

      const val = rawAnswers[q.id];
      const empty = isValueEmpty(val);
      if (q.required && empty) {
        throw new ValidationError(`"${q.label || q.id}" is required.`);
      }
      if (!empty) {
        if (q.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(val).trim())) {
          throw new ValidationError(`Invalid email for "${q.label || q.id}".`);
        }
        if (q.type === "phone") {
          const digits = String(val).replace(/\D/g, "");
          if (!/^\d{10}$/.test(digits) && !(digits.length === 12 && digits.startsWith("91"))) {
            throw new ValidationError(`Enter a valid 10-digit phone number for "${q.label || q.id}".`);
          }
        }
        cleanedAnswers[q.id] = val;
      }
    }

    // Extract common identity fields
    const rawName = extractByFieldHint(questions, cleanedAnswers, [/^(full_?)?name$/i, /your name/i, /student name/i]);
    const rawPhone = extractByFieldHint(questions, cleanedAnswers, [/phone|mobile|whatsapp/i], ["phone"]);
    const rawEmail = extractByFieldHint(questions, cleanedAnswers, [/email/i], ["email"]);
    const rawCollege = extractByFieldHint(questions, cleanedAnswers, [/college|institution|university/i]);
    const rawStream = extractByFieldHint(questions, cleanedAnswers, [/stream|branch|degree/i]);
    const rawYear = extractByFieldHint(questions, cleanedAnswers, [/year/i]);

    const cleanPhone = rawPhone ? normalizePhone(rawPhone) || rawPhone.replace(/\D/g, "").slice(-10) : null;
    const cleanEmail = rawEmail ? rawEmail.toLowerCase() : null;
    const formattedName = rawName ? toTitleCase(rawName) : null;

    // Duplicate guard (1 response per phone/email)
    if (settings.limitOnePerContact && (cleanPhone || cleanEmail)) {
      const dupParams: any[] = [form.id];
      const dupConds: string[] = [];
      if (cleanPhone) dupConds.push(`phone = $${dupParams.push(cleanPhone)}`);
      if (cleanEmail) dupConds.push(`LOWER(email) = $${dupParams.push(cleanEmail)}`);
      const dup = await pool.query(
        `SELECT id FROM public.form_responses
         WHERE form_id = $1 AND (${dupConds.join(" OR ")})
         LIMIT 1`,
        dupParams
      );
      if (dup.rows[0]) {
        throw new ConflictError("You have already submitted a response to this form.");
      }
    }

    // Quiz auto-scoring
    const quizResult = settings.quizMode
      ? calculateQuizScore(questions, cleanedAnswers)
      : null;

    // Optional CRM lead upsert (non-fatal)
    let leadId: string | null = null;
    if (settings.syncToLeads !== false && cleanPhone && formattedName) {
      try {
        const existing = await pool.query<{ id: string }>(
          `SELECT id FROM public.leads WHERE phone = $1 LIMIT 1`,
          [cleanPhone]
        );
        if (existing.rows[0]) {
          leadId = existing.rows[0].id;
        } else {
          const newLeadId = `lead_${crypto.randomBytes(6).toString("hex")}`;
          await pool.query(
            `INSERT INTO public.leads (id, name, phone, email, college_name, branch, year_of_study, source, notes, tags)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'SURVEY', $8, $9::jsonb)
             ON CONFLICT DO NOTHING`,
            [
              newLeadId,
              formattedName,
              cleanPhone,
              cleanEmail,
              rawCollege || null,
              rawStream || null,
              rawYear || null,
              `Form: ${form.title} (${form.slug})`,
              JSON.stringify(["FORM", form.slug]),
            ]
          );
          leadId = newLeadId;
        }
      } catch (err: any) {
        console.warn("[FormsV2] Optional lead sync note:", err?.message || err);
      }
    }

    const responseId = `resp_${crypto.randomBytes(8).toString("hex")}`;
    const metadata = {
      reviewStatus: "new",
      durationMs: Number(req.body?.durationMs) || null,
      utm: req.body?.utm && typeof req.body.utm === "object" ? req.body.utm : {},
      device: String(req.body?.device || "unknown").slice(0, 32),
      userAgent: String(req.headers["user-agent"] || "").slice(0, 240),
      score: quizResult?.maxScore ? quizResult.score : null,
      maxScore: quizResult?.maxScore ? quizResult.maxScore : null,
      source: "unisole-forms-v2",
    };

    await pool.query(
      `INSERT INTO public.form_responses (
         id, form_id, lead_id, name, phone, email,
         college_name, stream, year_of_study, answers, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb)`,
      [
        responseId,
        form.id,
        leadId,
        formattedName,
        cleanPhone,
        cleanEmail,
        rawCollege || null,
        rawStream || null,
        rawYear || null,
        JSON.stringify(cleanedAnswers),
        JSON.stringify(metadata),
      ]
    );

    if (settings.webhookUrl) {
      fireWebhookNonBlocking(String(settings.webhookUrl), {
        event: "form.response.created",
        formSlug: form.slug,
        formTitle: form.title,
        responseId,
        submittedAt: new Date().toISOString(),
        contact: { name: formattedName, phone: cleanPhone, email: cleanEmail },
        answers: cleanedAnswers,
        score: quizResult?.maxScore ? { score: quizResult.score, maxScore: quizResult.maxScore } : null,
        utm: metadata.utm,
      });
    }

    res.status(201).json({
      ok: true,
      responseId,
      quizResult:
        settings.quizMode && settings.showQuizResults !== false
          ? quizResult
          : null,
    });
  })
);

// ---------------------------------------------------------------------------
// Admin Routes (/api/v2/forms/* — strictly Admin only)
// ---------------------------------------------------------------------------

const requireAdmin = (
  req: CustomRequest,
  _res: Response,
  next: (err?: any) => void
) => {
  if (!isAdminUser(req.user)) {
    return next(new ForbiddenError("Admin access required."));
  }
  next();
};

v2FormsAdminRouter.use(requireAdmin);

// GET /api/v2/forms
v2FormsAdminRouter.get(
  "/",
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    const result = await pool.query<any>(
      `SELECT f.id, f.slug, f.title, f.description, f.schema,
              f.is_active AS "isActive", f.metadata,
              f.created_at::text AS "createdAt", f.updated_at::text AS "updatedAt",
              COUNT(r.id)::int AS "responseCount"
       FROM public.forms f
       LEFT JOIN public.form_responses r ON r.form_id = f.id
       GROUP BY f.id
       ORDER BY f.updated_at DESC`
    );
    res.json({ forms: result.rows.map(mapFormRow) });
  })
);

// POST /api/v2/forms
v2FormsAdminRouter.post(
  "/",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const title = String(req.body?.title || "").trim();
    if (!title) throw new ValidationError("Form title is required.");

    const baseSlug = slugify(req.body?.slug || title) || `form-${Date.now().toString(36)}`;
    let slug = baseSlug;
    for (let i = 1; i <= 20; i++) {
      const check = await pool.query(`SELECT id FROM public.forms WHERE slug = $1 LIMIT 1`, [slug]);
      if (!check.rows[0]) break;
      slug = `${baseSlug}-${i}`;
    }

    const status = ["draft", "published", "closed"].includes(req.body?.status)
      ? req.body.status
      : "draft";
    const isActive = status === "published";
    const id = `form_${crypto.randomBytes(6).toString("hex")}`;
    const schema = req.body?.schema || { version: 2, questions: [], settings: {} };
    const metadata = {
      status,
      theme: schema?.settings?.theme || "indigo",
      createdBy: req.user?.id || null,
    };

    const result = await pool.query<any>(
      `INSERT INTO public.forms (id, slug, title, description, schema, is_active, metadata)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb)
       RETURNING id, slug, title, description, schema,
                 is_active AS "isActive", metadata,
                 created_at::text AS "createdAt", updated_at::text AS "updatedAt"`,
      [id, slug, title, req.body?.description || "", JSON.stringify(schema), isActive, JSON.stringify(metadata)]
    );

    res.status(201).json({ form: mapFormRow({ ...result.rows[0], responseCount: 0 }) });
  })
);

// GET /api/v2/forms/:slug
v2FormsAdminRouter.get(
  "/:slug",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = String(req.params.slug || "").trim();
    const result = await pool.query<any>(
      `SELECT f.id, f.slug, f.title, f.description, f.schema,
              f.is_active AS "isActive", f.metadata,
              f.created_at::text AS "createdAt", f.updated_at::text AS "updatedAt",
              COUNT(r.id)::int AS "responseCount"
       FROM public.forms f
       LEFT JOIN public.form_responses r ON r.form_id = f.id
       WHERE f.slug = $1
       GROUP BY f.id
       LIMIT 1`,
      [slug]
    );
    if (!result.rows[0]) throw new NotFoundError(`Form '${slug}' not found.`);
    res.json({ form: mapFormRow(result.rows[0]) });
  })
);

// PUT /api/v2/forms/:slug
v2FormsAdminRouter.put(
  "/:slug",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = String(req.params.slug || "").trim();
    const existingRes = await pool.query<any>(
      `SELECT id, title, description, schema, is_active AS "isActive", metadata
       FROM public.forms WHERE slug = $1 LIMIT 1`,
      [slug]
    );
    if (!existingRes.rows[0]) throw new NotFoundError(`Form '${slug}' not found.`);
    const existing = existingRes.rows[0];
    const prevMeta = (existing.metadata || {}) as Record<string, any>;

    const nextStatus = ["draft", "published", "closed"].includes(req.body?.status)
      ? req.body.status
      : prevMeta.status || (existing.isActive ? "published" : "closed");
    const nextIsActive =
      req.body?.isActive !== undefined
        ? Boolean(req.body.isActive)
        : nextStatus === "published";
    const nextSchema = req.body?.schema ?? existing.schema;
    const nextMeta = {
      ...prevMeta,
      status: nextStatus,
      theme: nextSchema?.settings?.theme || prevMeta.theme || "indigo",
    };

    const updated = await pool.query<any>(
      `UPDATE public.forms
       SET title = $2,
           description = $3,
           schema = $4::jsonb,
           is_active = $5,
           metadata = $6::jsonb,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, slug, title, description, schema,
                 is_active AS "isActive", metadata,
                 created_at::text AS "createdAt", updated_at::text AS "updatedAt"`,
      [
        existing.id,
        req.body?.title !== undefined ? String(req.body.title).trim() : existing.title,
        req.body?.description !== undefined ? String(req.body.description) : existing.description,
        JSON.stringify(nextSchema),
        nextIsActive,
        JSON.stringify(nextMeta),
      ]
    );

    const cntRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM public.form_responses WHERE form_id = $1`,
      [existing.id]
    );

    res.json({
      form: mapFormRow({ ...updated.rows[0], responseCount: cntRes.rows[0]?.cnt || 0 }),
    });
  })
);

// DELETE /api/v2/forms/:slug
v2FormsAdminRouter.delete(
  "/:slug",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = String(req.params.slug || "").trim();
    const del = await pool.query(
      `DELETE FROM public.forms WHERE slug = $1 RETURNING id`,
      [slug]
    );
    if (!del.rows[0]) throw new NotFoundError(`Form '${slug}' not found.`);
    res.json({ ok: true });
  })
);

// GET /api/v2/forms/:slug/responses
v2FormsAdminRouter.get(
  "/:slug/responses",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = String(req.params.slug || "").trim();
    const formRes = await pool.query<{ id: string }>(
      `SELECT id FROM public.forms WHERE slug = $1 LIMIT 1`,
      [slug]
    );
    if (!formRes.rows[0]) throw new NotFoundError(`Form '${slug}' not found.`);
    const formId = formRes.rows[0].id;

    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 200)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const q = String(req.query.q || "").trim().toLowerCase();
    const reviewStatus = String(req.query.reviewStatus || "").trim().toLowerCase();

    const params: any[] = [formId];
    const where: string[] = [`form_id = $1`];
    if (["new", "reviewed", "shortlisted", "flagged"].includes(reviewStatus)) {
      where.push(`COALESCE(metadata->>'reviewStatus', 'new') = $${params.push(reviewStatus)}`);
    }
    if (q) {
      const qp = params.push(`%${q}%`);
      where.push(
        `(LOWER(COALESCE(name, '')) LIKE $${qp}
          OR LOWER(COALESCE(phone, '')) LIKE $${qp}
          OR LOWER(COALESCE(email, '')) LIKE $${qp}
          OR LOWER(answers::text) LIKE $${qp})`
      );
    }

    const totalRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM public.form_responses WHERE ${where.join(" AND ")}`,
      params
    );

    const listParams = [...params, limit, offset];
    const rowsRes = await pool.query<any>(
      `SELECT id, form_id AS "formId", user_id AS "userId", lead_id AS "leadId",
              name, phone, email, college_name AS "collegeName",
              stream, year_of_study AS "yearOfStudy",
              answers, COALESCE(metadata, '{}'::jsonb) AS metadata,
              created_at::text AS "createdAt", updated_at::text AS "updatedAt"
       FROM public.form_responses
       WHERE ${where.join(" AND ")}
       ORDER BY created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      listParams
    );

    res.json({ responses: rowsRes.rows, total: totalRes.rows[0]?.cnt || 0 });
  })
);

// PATCH /api/v2/forms/:slug/responses/:responseId (inline sheet cell edit + status triage)
v2FormsAdminRouter.patch(
  "/:slug/responses/:responseId",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = String(req.params.slug || "").trim();
    const responseId = String(req.params.responseId || "").trim();
    const formRes = await pool.query<{ id: string }>(
      `SELECT id FROM public.forms WHERE slug = $1 LIMIT 1`,
      [slug]
    );
    if (!formRes.rows[0]) throw new NotFoundError(`Form '${slug}' not found.`);

    const existingRes = await pool.query<any>(
      `SELECT id, answers, COALESCE(metadata, '{}'::jsonb) AS metadata
       FROM public.form_responses WHERE id = $1 AND form_id = $2 LIMIT 1`,
      [responseId, formRes.rows[0].id]
    );
    if (!existingRes.rows[0]) throw new NotFoundError("Response not found.");

    const existing = existingRes.rows[0];
    const nextAnswers =
      req.body?.answers && typeof req.body.answers === "object"
        ? { ...(existing.answers || {}), ...req.body.answers }
        : existing.answers || {};
    const nextMeta = { ...(existing.metadata || {}) };
    if (["new", "reviewed", "shortlisted", "flagged"].includes(req.body?.reviewStatus)) {
      nextMeta.reviewStatus = req.body.reviewStatus;
    }
    if (req.body?.reviewNote !== undefined) {
      nextMeta.reviewNote = String(req.body.reviewNote);
    }

    const updated = await pool.query<any>(
      `UPDATE public.form_responses
       SET answers = $2::jsonb, metadata = $3::jsonb, updated_at = NOW()
       WHERE id = $1
       RETURNING id, form_id AS "formId", user_id AS "userId", lead_id AS "leadId",
                 name, phone, email, college_name AS "collegeName",
                 stream, year_of_study AS "yearOfStudy",
                 answers, COALESCE(metadata, '{}'::jsonb) AS metadata,
                 created_at::text AS "createdAt", updated_at::text AS "updatedAt"`,
      [responseId, JSON.stringify(nextAnswers), JSON.stringify(nextMeta)]
    );

    res.json({ response: updated.rows[0] });
  })
);

// DELETE /api/v2/forms/:slug/responses (bulk delete)
v2FormsAdminRouter.delete(
  "/:slug/responses",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const slug = String(req.params.slug || "").trim();
    const ids: string[] = Array.isArray(req.body?.responseIds)
      ? req.body.responseIds.map((x: any) => String(x)).filter(Boolean)
      : [];
    if (ids.length === 0) throw new ValidationError("Provide at least one responseId.");

    const formRes = await pool.query<{ id: string }>(
      `SELECT id FROM public.forms WHERE slug = $1 LIMIT 1`,
      [slug]
    );
    if (!formRes.rows[0]) throw new NotFoundError(`Form '${slug}' not found.`);

    const del = await pool.query(
      `DELETE FROM public.form_responses
       WHERE form_id = $1 AND id = ANY($2::text[])`,
      [formRes.rows[0].id, ids]
    );
    res.json({ ok: true, deletedCount: del.rowCount || 0 });
  })
);
