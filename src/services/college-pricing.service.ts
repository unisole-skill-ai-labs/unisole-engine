import { pool } from "../db";
import { ConflictError, NotFoundError, ValidationError } from "../errors";

export interface CollegePricingOverrideRow {
  id: string;
  collegeId: string;
  collegeName?: string;
  collegeShortName?: string | null;
  itemId: string | null;
  itemTitle?: string | null;
  pricePaise: number;
  basePaise: number;
  gstPaise: number;
  gstRate: number;
  label: string | null;
  isActive: boolean;
  validFrom: string | null;
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export function splitInclusiveGst(pricePaise: number, gstRate = 18) {
  const total = Math.max(0, Math.round(Number(pricePaise) || 0));
  const basePaise = Math.round(total / (1 + gstRate / 100));
  const gstPaise = total - basePaise;
  return { pricePaise: total, basePaise, gstPaise, gstRate };
}

function hydrateRow(row: any): CollegePricingOverrideRow {
  const split = splitInclusiveGst(Number(row.pricePaise));
  return {
    id: row.id,
    collegeId: row.collegeId,
    collegeName: row.collegeName,
    collegeShortName: row.collegeShortName ?? null,
    itemId: row.itemId ?? null,
    itemTitle: row.itemTitle ?? null,
    pricePaise: split.pricePaise,
    basePaise: split.basePaise,
    gstPaise: split.gstPaise,
    gstRate: split.gstRate,
    label: row.label ?? null,
    isActive: Boolean(row.isActive),
    validFrom: row.validFrom ?? null,
    validUntil: row.validUntil ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const collegePricingService = {
  /** Active overrides currently within validity window (safe for public /internship/options). */
  async listActiveOverrides(): Promise<
    Array<{
      id: string;
      collegeId: string;
      itemId: string | null;
      pricePaise: number;
      basePaise: number;
      gstPaise: number;
      gstRate: number;
      label: string | null;
    }>
  > {
    try {
      const res = await pool.query(
        `SELECT id,
                college_id AS "collegeId",
                item_id AS "itemId",
                price_paise AS "pricePaise",
                label
         FROM public.college_pricing_overrides
         WHERE is_active = true
           AND (valid_from IS NULL OR valid_from <= NOW())
           AND (valid_until IS NULL OR valid_until >= NOW())
         ORDER BY (CASE WHEN item_id IS NOT NULL THEN 0 ELSE 1 END) ASC, updated_at DESC`
      );
      return res.rows.map((r) => {
        const split = splitInclusiveGst(Number(r.pricePaise));
        return {
          id: r.id,
          collegeId: r.collegeId,
          itemId: r.itemId ?? null,
          ...split,
          label: r.label ?? null,
        };
      });
    } catch (err: any) {
      // Graceful fallback if migration hasn't run yet
      if (err?.code === "42P01") return [];
      throw err;
    }
  },

  /**
   * Resolve effective college override price for a given student + pathway.
   * Priority: specific (college_id, item_id) rule beats global (college_id, NULL) rule.
   */
  async resolveEffectivePrice(params: {
    collegeId?: string | null;
    itemId: string;
  }): Promise<{
    id: string;
    collegeId: string;
    itemId: string | null;
    pricePaise: number;
    basePaise: number;
    gstPaise: number;
    gstRate: number;
    label: string | null;
  } | null> {
    if (!params.collegeId) return null;
    try {
      const res = await pool.query(
        `SELECT id,
                college_id AS "collegeId",
                item_id AS "itemId",
                price_paise AS "pricePaise",
                label
         FROM public.college_pricing_overrides
         WHERE college_id = $1
           AND is_active = true
           AND (item_id = $2 OR item_id IS NULL)
           AND (valid_from IS NULL OR valid_from <= NOW())
           AND (valid_until IS NULL OR valid_until >= NOW())
         ORDER BY (CASE WHEN item_id = $2 THEN 0 ELSE 1 END) ASC, updated_at DESC
         LIMIT 1`,
        [params.collegeId, params.itemId]
      );
      if (!res.rows[0]) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        collegeId: r.collegeId,
        itemId: r.itemId ?? null,
        ...splitInclusiveGst(Number(r.pricePaise)),
        label: r.label ?? null,
      };
    } catch (err: any) {
      if (err?.code === "42P01") return null;
      throw err;
    }
  },

  /** Look up a user's college_id from internship_registrations (preferred) or users. */
  async getStudentCollegeId(userId: string): Promise<string | null> {
    const regRes = await pool.query<{ collegeId: string | null }>(
      `SELECT college_id AS "collegeId"
       FROM public.internship_registrations
       WHERE user_id = $1 AND college_id IS NOT NULL
       ORDER BY updated_at DESC
       LIMIT 1`,
      [userId]
    );
    if (regRes.rows[0]?.collegeId) return regRes.rows[0].collegeId;

    const usrRes = await pool.query<{ collegeId: string | null }>(
      `SELECT college_id AS "collegeId" FROM public.users WHERE id = $1 LIMIT 1`,
      [userId]
    );
    return usrRes.rows[0]?.collegeId || null;
  },

  /** Admin: list all college pricing overrides with college & track labels. */
  async adminList(): Promise<CollegePricingOverrideRow[]> {
    const res = await pool.query(
      `SELECT cpo.id,
              cpo.college_id AS "collegeId",
              c.name AS "collegeName",
              c.short_name AS "collegeShortName",
              cpo.item_id AS "itemId",
              p.title AS "itemTitle",
              cpo.price_paise AS "pricePaise",
              cpo.label,
              cpo.is_active AS "isActive",
              cpo.valid_from AS "validFrom",
              cpo.valid_until AS "validUntil",
              cpo.created_at AS "createdAt",
              cpo.updated_at AS "updatedAt"
       FROM public.college_pricing_overrides cpo
       JOIN public.colleges c ON c.id = cpo.college_id
       LEFT JOIN public.pathways p ON p.id = cpo.item_id
       ORDER BY c.name ASC, (CASE WHEN cpo.item_id IS NULL THEN 0 ELSE 1 END) ASC, cpo.updated_at DESC`
    );
    return res.rows.map(hydrateRow);
  },

  async adminCreate(input: {
    collegeId: string;
    itemId?: string | null;
    pricePaise: number;
    label?: string | null;
    isActive?: boolean;
    validFrom?: string | null;
    validUntil?: string | null;
  }): Promise<CollegePricingOverrideRow> {
    const collegeId = String(input.collegeId || "").trim();
    if (!collegeId) throw new ValidationError("College is required.");
    const itemId = input.itemId && String(input.itemId).trim() ? String(input.itemId).trim() : null;
    const pricePaise = Math.round(Number(input.pricePaise));
    if (!Number.isFinite(pricePaise) || pricePaise <= 0) {
      throw new ValidationError("Price must be a positive amount.");
    }

    try {
      const res = await pool.query(
        `INSERT INTO public.college_pricing_overrides
           (college_id, item_id, price_paise, label, is_active, valid_from, valid_until)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [
          collegeId,
          itemId,
          pricePaise,
          input.label?.trim() || null,
          input.isActive !== false,
          input.validFrom || null,
          input.validUntil || null,
        ]
      );
      const list = await this.adminList();
      const created = list.find((r) => r.id === res.rows[0].id);
      if (!created) throw new NotFoundError("Created override not found");
      return created;
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new ConflictError("A pricing rule already exists for this college and scope. Edit the existing rule instead.");
      }
      throw err;
    }
  },

  async adminUpdate(
    id: string,
    input: {
      pricePaise?: number;
      label?: string | null;
      isActive?: boolean;
      validFrom?: string | null;
      validUntil?: string | null;
    }
  ): Promise<CollegePricingOverrideRow> {
    const sets: string[] = [];
    const vals: any[] = [];
    let idx = 1;

    if (input.pricePaise !== undefined) {
      const p = Math.round(Number(input.pricePaise));
      if (!Number.isFinite(p) || p <= 0) throw new ValidationError("Price must be positive.");
      sets.push(`price_paise = $${idx++}`);
      vals.push(p);
    }
    if (input.label !== undefined) {
      sets.push(`label = $${idx++}`);
      vals.push(input.label?.trim() || null);
    }
    if (input.isActive !== undefined) {
      sets.push(`is_active = $${idx++}`);
      vals.push(Boolean(input.isActive));
    }
    if (input.validFrom !== undefined) {
      sets.push(`valid_from = $${idx++}`);
      vals.push(input.validFrom || null);
    }
    if (input.validUntil !== undefined) {
      sets.push(`valid_until = $${idx++}`);
      vals.push(input.validUntil || null);
    }

    if (sets.length === 0) throw new ValidationError("No fields to update.");
    sets.push("updated_at = NOW()");
    vals.push(id);

    const res = await pool.query(
      `UPDATE public.college_pricing_overrides SET ${sets.join(", ")} WHERE id = $${idx} RETURNING id`,
      vals
    );
    if (!res.rows[0]) throw new NotFoundError("College pricing rule not found.");
    const list = await this.adminList();
    return list.find((r) => r.id === id)!;
  },

  async adminDelete(id: string): Promise<void> {
    const res = await pool.query(
      `DELETE FROM public.college_pricing_overrides WHERE id = $1 RETURNING id`,
      [id]
    );
    if (!res.rows[0]) throw new NotFoundError("College pricing rule not found.");
  },
};
