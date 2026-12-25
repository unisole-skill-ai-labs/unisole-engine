import { pool } from "../db";
import { ForbiddenError } from "../errors";

export interface EligibleInternshipPathway {
  id: string;
  title: string;
  slug: string;
}

export interface InternshipEligibilityResult {
  isInternshipEligible: boolean;
  eligiblePathways: EligibleInternshipPathway[];
}

/**
 * Single source of truth for whether a student belongs to a PAID HPU NEP
 * internship track (`pathways.slug LIKE 'internship-%'`).
 *
 * Excludes:
 * - Earlier regular courses (non-`internship-` slugs)
 * - Unpaid internship registrations (no PAID order & not manual/sponsored)
 */
export async function getInternshipEligibility(
  userId: string
): Promise<InternshipEligibilityResult> {
  const res = await pool.query<EligibleInternshipPathway>(
    `SELECT DISTINCT p.id, p.title, p.slug
     FROM public.enrollments e
     JOIN public.pathways p ON p.id = COALESCE(e.pathway_id, e.item_id)
     WHERE e.user_id = $1
       AND e.status = 'ACTIVE'
       AND p.slug LIKE 'internship-%'
       AND (
         e.source IN ('ADMIN_MANUAL', 'CAMPUS_SPONSORED')
         OR EXISTS (
           SELECT 1
           FROM public.orders o
           JOIN public.order_items oi ON oi.order_id = o.id
           WHERE o.user_id = e.user_id
             AND o.status = 'PAID'
             AND oi.item_id = p.id
         )
       )
     ORDER BY p.title ASC`,
    [userId]
  );

  return {
    isInternshipEligible: res.rows.length > 0,
    eligiblePathways: res.rows,
  };
}

export async function assertInternshipEligible(
  userId: string,
  pathwayId?: string
): Promise<InternshipEligibilityResult> {
  const result = await getInternshipEligibility(userId);
  if (!result.isInternshipEligible) {
    throw new ForbiddenError(
      "Logbook and NEP Internship Reports are only available for enrolled paid internship students."
    );
  }
  if (pathwayId && !result.eligiblePathways.some((p) => p.id === pathwayId)) {
    throw new ForbiddenError(
      "This pathway is not an enrolled NEP internship track for your account."
    );
  }
  return result;
}
