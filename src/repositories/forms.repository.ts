import { eq, desc, and, ilike, sql, or } from "drizzle-orm";
import { db } from "../db";
import { forms, formResponses, Form, NewForm, FormResponse, NewFormResponse } from "../db/schema";
import { studentSurveySchema } from "../constants/defaultSurvey";

export interface FormResponseFilters {
  collegeName?: string;
  stream?: string;
  yearOfStudy?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export const formsRepository = {
  async list(): Promise<any[]> {
    const rows = await db
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        description: forms.description,
        schema: forms.schema,
        metadata: forms.metadata,
        isActive: forms.isActive,
        createdAt: forms.createdAt,
        updatedAt: forms.updatedAt,
        totalResponses: sql<number>`count(${formResponses.id})::int`,
      })
      .from(forms)
      .leftJoin(formResponses, eq(forms.id, formResponses.formId))
      .groupBy(forms.id)
      .orderBy(desc(forms.createdAt));

    return rows;
  },

  async getBySlug(slug: string): Promise<Form | null> {
    let [row] = await db
      .select()
      .from(forms)
      .where(eq(forms.slug, slug))
      .limit(1);

    if (!row && slug === "student-skills-survey") {
      try {
        const [inserted] = await db
          .insert(forms)
          .values({
            id: "srv_student_skills_2026",
            slug: studentSurveySchema.slug,
            title: studentSurveySchema.title,
            description: studentSurveySchema.description,
            schema: studentSurveySchema,
            isActive: true,
            metadata: {
              category: "CAREER_ASPIRATIONS",
              origin: "GOOGLE_FORM_MIGRATION",
              formType: "LEGACY_SURVEY",
            },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })
          .onConflictDoNothing()
          .returning();
        if (inserted) row = inserted;
      } catch (err) {
        console.error(`[FormsRepository] Error auto-provisioning default form '${slug}':`, err);
      }
    }

    return row ?? null;
  },

  async getById(id: string): Promise<Form | null> {
    const [row] = await db
      .select()
      .from(forms)
      .where(eq(forms.id, id))
      .limit(1);

    if (!row && id === "srv_student_skills_2026") {
      return this.getBySlug("student-skills-survey");
    }

    return row ?? null;
  },

  async create(data: NewForm): Promise<Form> {
    const [row] = await db.insert(forms).values(data).returning();
    return row;
  },

  async update(slug: string, data: Partial<Omit<NewForm, "id" | "slug">>): Promise<Form | null> {
    const [row] = await db
      .update(forms)
      .set({
        ...data,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(forms.slug, slug))
      .returning();
    return row ?? null;
  },

  async deleteBySlug(slug: string): Promise<boolean> {
    const deleted = await db
      .delete(forms)
      .where(eq(forms.slug, slug))
      .returning({ id: forms.id });
    return deleted.length > 0;
  },

  async saveResponse(data: NewFormResponse): Promise<FormResponse> {
    const [row] = await db.insert(formResponses).values(data).returning();
    return row;
  },

  async listResponses(formId: string, filters: FormResponseFilters = {}) {
    const conditions = [eq(formResponses.formId, formId)];

    if (filters.collegeName) {
      conditions.push(ilike(formResponses.collegeName, `%${filters.collegeName}%`));
    }
    if (filters.stream) {
      conditions.push(eq(formResponses.stream, filters.stream));
    }
    if (filters.yearOfStudy) {
      conditions.push(eq(formResponses.yearOfStudy, filters.yearOfStudy));
    }
    if (filters.search) {
      const q = `%${filters.search}%`;
      const searchOr = or(
        ilike(formResponses.name, q),
        ilike(formResponses.phone, q),
        ilike(formResponses.email, q),
        ilike(formResponses.collegeName, q),
        ilike(formResponses.stream, q)
      );
      if (searchOr) {
        conditions.push(searchOr);
      }
    }

    const whereClause = and(...conditions);
    const limit = filters.limit ?? 100;
    const offset = filters.offset ?? 0;

    const [items, countResult] = await Promise.all([
      db
        .select()
        .from(formResponses)
        .where(whereClause)
        .orderBy(desc(formResponses.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(formResponses)
        .where(whereClause),
    ]);

    return {
      items,
      total: countResult[0]?.count ?? 0,
      limit,
      offset,
    };
  },

  async getResponseStats(formId: string) {
    const responses = await db
      .select()
      .from(formResponses)
      .where(eq(formResponses.formId, formId));

    const total = responses.length;
    const streamCounts: Record<string, number> = {};
    const collegeCounts: Record<string, number> = {};
    const yearCounts: Record<string, number> = {};
    const skillCounts: Record<string, number> = {};
    const goalCounts: Record<string, number> = {};

    for (const r of responses) {
      if (r.stream) {
        streamCounts[r.stream] = (streamCounts[r.stream] || 0) + 1;
      }
      if (r.collegeName) {
        collegeCounts[r.collegeName] = (collegeCounts[r.collegeName] || 0) + 1;
      }
      if (r.yearOfStudy) {
        yearCounts[r.yearOfStudy] = (yearCounts[r.yearOfStudy] || 0) + 1;
      }

      const answers = (r.answers || {}) as Record<string, any>;
      for (const [k, v] of Object.entries(answers)) {
        if (k.startsWith("skills") || k === "aiming_for" || k === "why_learn") {
          const list = Array.isArray(v) ? v : [v];
          for (const item of list) {
            if (item && typeof item === "string") {
              const cleanItem = item.trim();
              if (k.startsWith("skills")) {
                skillCounts[cleanItem] = (skillCounts[cleanItem] || 0) + 1;
              } else if (k === "aiming_for") {
                goalCounts[cleanItem] = (goalCounts[cleanItem] || 0) + 1;
              }
            }
          }
        }
      }
    }

    return {
      totalResponses: total,
      byStream: streamCounts,
      byCollege: collegeCounts,
      byYear: yearCounts,
      topSkills: Object.entries(skillCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([skill, count]) => ({ skill, count })),
      topGoals: Object.entries(goalCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([goal, count]) => ({ goal, count })),
    };
  },
};
