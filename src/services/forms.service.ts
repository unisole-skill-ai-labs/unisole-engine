import crypto from "crypto";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { leads, enrollments } from "../db/schema";
import { formsRepository, FormResponseFilters } from "../repositories/forms.repository";
import { usersRepository } from "../repositories/users.repository";
import { authService } from "./auth.service";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { normalizePhone, toTitleCase } from "../helpers/formatters";

export interface SubmitFormDto {
  name?: string;
  phone?: string;
  email?: string;
  collegeName?: string;
  stream?: string;
  yearOfStudy?: string;
  answers: Record<string, any>;
  metadata?: Record<string, any>;
}

export interface CreateFormDto {
  title: string;
  slug?: string;
  description?: string;
  schema?: {
    version?: number;
    questions?: any[];
  };
  isActive?: boolean;
  metadata?: Record<string, any>;
}

function slugifyTitle(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export const formsService = {
  /**
   * Public: Get active form configuration by slug
   */
  async getPublicForm(slug: string) {
    const form = await formsRepository.getBySlug(slug);
    if (!form || !form.isActive) {
      throw new NotFoundError(`Form '${slug}' not found or is no longer accepting responses`);
    }
    return {
      success: true,
      data: form,
    };
  },

  /**
   * Public: Submit response to any form
   */
  async submitForm(slug: string, dto: SubmitFormDto) {
    const form = await formsRepository.getBySlug(slug);
    if (!form || !form.isActive) {
      throw new NotFoundError(`Form '${slug}' not found or is no longer accepting responses`);
    }

    const answers = dto.answers && typeof dto.answers === "object" ? dto.answers : {};
    const formSchema = (form.schema || {}) as { questions?: any[] };
    const questions = Array.isArray(formSchema.questions) ? formSchema.questions : [];
    const formMeta = (form.metadata || {}) as Record<string, any>;
    const isLegacySurvey = formMeta.formType === "LEGACY_SURVEY" || slug === "student-skills-survey";

    if (isLegacySurvey) {
      if (!dto.name?.trim()) throw new ValidationError("Student name is required");
      if (!dto.phone?.trim()) throw new ValidationError("Phone number is required");
      if (!dto.collegeName?.trim()) throw new ValidationError("Institution/College name is required");
    } else {
      for (const q of questions) {
        if (q?.type === "section") continue;
        const val = answers[q.id];
        const isEmpty =
          val === undefined ||
          val === null ||
          (typeof val === "string" && !val.trim()) ||
          (Array.isArray(val) && val.length === 0);
        if (q?.required && isEmpty) {
          throw new ValidationError(`"${q.label || q.id}" is required`);
        }
        if (q?.type === "phone" && !isEmpty) {
          const digits = String(val).replace(/\D/g, "");
          if (!/^\d{10}$/.test(digits)) {
            throw new ValidationError(`Please enter a valid 10-digit number for "${q.title || q.label || q.id}"`);
          }
        }
      }
    }

    // Extract common identity fields from dto or matching answers
    const rawName = dto.name || answers.full_name || answers.name || "";
    const rawPhone = dto.phone || answers.phone || answers.whatsapp || answers.mobile || "";
    const rawEmail = dto.email || answers.email || "";
    const rawCollege = dto.collegeName || answers.college || answers.collegeName || "";
    const rawStream = dto.stream || answers.stream || answers.branch || "";
    const rawYear = dto.yearOfStudy || answers.year || answers.yearOfStudy || "";

    let cleanPhone: string | null = null;
    if (String(rawPhone).trim()) {
      const rawDigits = String(rawPhone).replace(/\D/g, "");
      if (rawDigits.length > 10 && !(rawDigits.length === 12 && rawDigits.startsWith("91"))) {
        throw new ValidationError("Please provide a valid 10-digit mobile number");
      }
      cleanPhone = normalizePhone(String(rawPhone).trim());
      if (!cleanPhone) {
        throw new ValidationError("Please provide a valid 10-digit mobile number");
      }
    }

    const formattedName = String(rawName).trim() ? toTitleCase(String(rawName).trim()) : null;
    const formattedCollege = String(rawCollege).trim() || null;
    const formattedStream = String(rawStream).trim() || (isLegacySurvey ? "GENERAL" : null);
    const formattedYear = String(rawYear).trim() || null;
    const email = String(rawEmail).trim().toLowerCase() || null;

    let userId: string | null = null;
    let collegeId: string | null = null;
    let leadId: string | null = null;
    let authResult: any = null;

    const shouldSyncLead = Boolean(cleanPhone && formMeta.syncToLeads !== false);
    if (shouldSyncLead && cleanPhone) {
      try {
        authResult = await authService.login({
          phone: cleanPhone,
          name: formattedName || undefined,
          collegeName: formattedCollege || undefined,
          branch: formattedStream || undefined,
          signupSource: "SURVEY",
          source: "SURVEY",
          metadata: {
            formSubmission: true,
            formSlug: slug,
            yearOfStudy: formattedYear,
            email,
            submittedAt: new Date().toISOString(),
          },
        });
      } catch (authErr) {
        console.warn("[FormsService] Auth user initialization note:", authErr);
      }

      const user = authResult?.user || null;
      userId = user?.id || null;
      collegeId = user?.collegeId || null;

      if (user && user.signupSource !== "SURVEY") {
        try {
          await usersRepository.update(user.id, { signupSource: "SURVEY" });
          user.signupSource = "SURVEY";
        } catch {
          // Non-fatal
        }
      }

      try {
        const leadNotes = `Form: ${form.title} (${slug})`;
        const leadTags = ["FORM", slug, formattedStream, formattedYear].filter(Boolean) as string[];
        const existingLeads = await db
          .select()
          .from(leads)
          .where(eq(leads.phone, cleanPhone))
          .limit(1);

        if (existingLeads.length > 0) {
          const [existing] = existingLeads;
          leadId = existing.id;
          const currentTags = Array.isArray(existing.tags) ? (existing.tags as string[]) : [];
          const mergedTags = Array.from(new Set([...currentTags, ...leadTags]));
          await db
            .update(leads)
            .set({
              userId: userId || existing.userId,
              name: formattedName || existing.name,
              collegeName: formattedCollege || existing.collegeName,
              collegeId: collegeId || existing.collegeId,
              branch: formattedStream || existing.branch,
              yearOfStudy: formattedYear || existing.yearOfStudy,
              tags: mergedTags,
              notes: existing.notes ? `${existing.notes}\n\n${leadNotes}` : leadNotes,
              updatedAt: new Date().toISOString(),
            })
            .where(eq(leads.id, existing.id));
        } else if (formattedName) {
          const leadSeqId = `lead_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
          const [newLead] = await db
            .insert(leads)
            .values({
              id: leadSeqId,
              userId,
              name: formattedName,
              phone: cleanPhone,
              email,
              collegeName: formattedCollege,
              collegeId,
              branch: formattedStream,
              yearOfStudy: formattedYear,
              quality: "WARM",
              status: "INTERESTED",
              source: "SURVEY" as any,
              tags: leadTags,
              notes: leadNotes,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            })
            .returning();
          if (newLead) leadId = newLead.id;
        }
      } catch (leadErr) {
        console.warn("[FormsService] Lead sync note:", leadErr);
      }

      if (isLegacySurvey && userId) {
        try {
          const enrollmentId = `enr_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
          await db.insert(enrollments).values({
            id: enrollmentId,
            userId,
            itemType: "PATHWAY",
            itemId: `survey-${(formattedStream || "general").toLowerCase()}`,
            status: "ACTIVE",
            source: "SURVEY" as any,
            enrolledAt: new Date().toISOString(),
            metadata: {
              formSlug: slug,
              stream: formattedStream,
              collegeName: formattedCollege,
              yearOfStudy: formattedYear,
              enrolledVia: "FORM_SUBMISSION",
            },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        } catch {
          // Non-fatal
        }
      }
    }

    const responseId = `fr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    const savedResponse = await formsRepository.saveResponse({
      id: responseId,
      formId: form.id,
      userId,
      leadId,
      name: formattedName,
      phone: cleanPhone,
      email,
      collegeName: formattedCollege,
      collegeId,
      stream: formattedStream,
      yearOfStudy: formattedYear,
      answers,
      metadata: {
        ...(dto.metadata || {}),
        submittedAt: new Date().toISOString(),
      },
    });

    return {
      success: true,
      message: formMeta.successMessage || "Thank you! Your response has been recorded.",
      redirectUrl: formMeta.redirectUrl || null,
      responseId: savedResponse.id,
      token: authResult?.token || null,
      user: authResult?.user || null,
    };
  },

  /**
   * Admin: List all forms
   */
  async listForms() {
    const list = await formsRepository.list();
    return {
      success: true,
      data: list,
    };
  },

  /**
   * Admin: Create a new form
   */
  async createForm(dto: CreateFormDto) {
    const title = dto.title?.trim();
    if (!title || title.length < 2) {
      throw new ValidationError("Form title must be at least 2 characters");
    }

    let slug = dto.slug ? slugifyTitle(dto.slug) : slugifyTitle(title);
    if (!slug) {
      slug = `form-${crypto.randomBytes(3).toString("hex")}`;
    }

    const existing = await formsRepository.getBySlug(slug);
    if (existing) {
      if (dto.slug) {
        throw new ConflictError(`A form with slug '${slug}' already exists`);
      }
      slug = `${slug}-${crypto.randomBytes(2).toString("hex")}`;
    }

    const id = `frm_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    const created = await formsRepository.create({
      id,
      slug,
      title,
      description: dto.description?.trim() || null,
      schema: dto.schema && typeof dto.schema === "object" ? dto.schema : { version: 1, questions: [] },
      isActive: dto.isActive !== undefined ? Boolean(dto.isActive) : true,
      metadata: dto.metadata && typeof dto.metadata === "object" ? dto.metadata : { syncToLeads: true },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    return {
      success: true,
      message: "Form created successfully",
      data: created,
    };
  },

  /**
   * Admin: Get form details including full schema & stats
   */
  async getFormDetail(slug: string) {
    const form = await formsRepository.getBySlug(slug);
    if (!form) {
      throw new NotFoundError(`Form '${slug}' not found`);
    }
    const stats = await formsRepository.getResponseStats(form.id);
    return {
      success: true,
      data: {
        ...form,
        stats,
      },
    };
  },

  /**
   * Admin: Update form configuration / schema / metadata
   */
  async updateForm(
    slug: string,
    updates: { title?: string; description?: string; schema?: any; isActive?: boolean; metadata?: any }
  ) {
    const form = await formsRepository.getBySlug(slug);
    if (!form) {
      throw new NotFoundError(`Form '${slug}' not found`);
    }

    const mergedUpdates = { ...updates };
    if (updates.metadata && typeof updates.metadata === "object") {
      const existingMeta =
        form.metadata && typeof form.metadata === "object"
          ? (form.metadata as Record<string, unknown>)
          : {};
      mergedUpdates.metadata = {
        ...existingMeta,
        ...updates.metadata,
      };
    }

    const updated = await formsRepository.update(slug, mergedUpdates);
    return {
      success: true,
      message: "Form updated successfully",
      data: updated,
    };
  },

  /**
   * Admin: Delete a form
   */
  async deleteForm(slug: string) {
    const deleted = await formsRepository.deleteBySlug(slug);
    if (!deleted) {
      throw new NotFoundError(`Form '${slug}' not found`);
    }
    return {
      success: true,
      message: "Form deleted successfully",
    };
  },

  /**
   * Admin: List responses with filters and search
   */
  async listResponses(slug: string, filters: FormResponseFilters) {
    const form = await formsRepository.getBySlug(slug);
    if (!form) {
      throw new NotFoundError(`Form '${slug}' not found`);
    }

    const result = await formsRepository.listResponses(form.id, filters);
    return {
      success: true,
      data: result.items,
      pagination: {
        total: result.total,
        limit: result.limit,
        offset: result.offset,
      },
    };
  },

  /**
   * Admin: Get aggregate statistics
   */
  async getStats(slug: string) {
    const form = await formsRepository.getBySlug(slug);
    if (!form) {
      throw new NotFoundError(`Form '${slug}' not found`);
    }

    const stats = await formsRepository.getResponseStats(form.id);
    return {
      success: true,
      data: stats,
    };
  },

  /**
   * Admin: Export all responses to CSV format
   */
  async exportCsv(slug: string): Promise<string> {
    const form = await formsRepository.getBySlug(slug);
    if (!form) {
      throw new NotFoundError(`Form '${slug}' not found`);
    }

    const result = await formsRepository.listResponses(form.id, { limit: 10000 });
    const items = result.items;

    const schemaQuestions = Array.isArray((form.schema as any)?.questions)
      ? ((form.schema as any).questions as Array<{ id: string; title?: string; label?: string; type?: string }>)
      : [];

    const questionLabelMap = new Map<string, string>();
    const orderedKeys: string[] = [];
    for (const q of schemaQuestions) {
      if (q?.id && q?.type !== "section") {
        questionLabelMap.set(q.id, q.title || q.label || q.id);
        orderedKeys.push(q.id);
      }
    }

    items.forEach((item) => {
      if (item.answers && typeof item.answers === "object") {
        Object.keys(item.answers).forEach((k) => {
          if (!questionLabelMap.has(k)) {
            questionLabelMap.set(k, k);
            orderedKeys.push(k);
          }
        });
      }
    });

    const headers = [
      "Response ID",
      "Submitted At",
      "Name",
      "Phone",
      "Email",
      "Institution",
      "Stream",
      "Year",
      ...orderedKeys.map((k) => questionLabelMap.get(k) || k),
    ];

    if (items.length === 0) {
      return `${headers.join(",")}\n`;
    }

    const escapeCsv = (val: any) => {
      if (val === null || val === undefined) return '""';
      const str = Array.isArray(val) ? val.join("; ") : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };

    const rows = items.map((item) => {
      const ans = (item.answers || {}) as Record<string, any>;
      const dynamicCols = orderedKeys.map((k) => escapeCsv(ans[k]));

      return [
        escapeCsv(item.id),
        escapeCsv(item.createdAt),
        escapeCsv(item.name),
        escapeCsv(item.phone),
        escapeCsv(item.email),
        escapeCsv(item.collegeName),
        escapeCsv(item.stream),
        escapeCsv(item.yearOfStudy),
        ...dynamicCols,
      ].join(",");
    });

    return [headers.join(","), ...rows].join("\n");
  },
};
