import { pool } from "../db";

export interface BreakdownRow {
  id: string;
  name: string;
  paidCount: number;
  unpaidCount: number;
  totalCount: number;
  revenuePaise: number;
}

export const adminPaymentsAnalyticsService = {
  async getAnalytics() {
    const [orderTotalsRes, regRowsRes] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'PAID')::int AS "paidOrdersCount",
          COUNT(*) FILTER (WHERE status = 'PENDING')::int AS "pendingOrdersCount",
          COALESCE(SUM(total_paise) FILTER (WHERE status = 'PAID'), 0)::bigint AS "totalRevenuePaise"
        FROM public.orders
      `),
      pool.query(`
        SELECT
          r.id AS "registrationId",
          r.user_id AS "userId",
          COALESCE(NULLIF(TRIM(u.name), ''), u.phone, r.user_id) AS "name",
          u.phone AS "phone",
          COALESCE(r.college_id, u.college_id, 'unassigned') AS "collegeId",
          COALESCE(NULLIF(TRIM(c.name), ''), NULLIF(TRIM(r.college_name), ''), NULLIF(TRIM(u.college_name), ''), 'Not specified') AS "collegeName",
          COALESCE(r.program_id, 'unassigned') AS "programId",
          COALESCE(NULLIF(TRIM(pr.name), ''), 'Not specified') AS "programName",
          COALESCE(r.selected_pathway_id, 'unassigned') AS "pathwayId",
          COALESCE(NULLIF(TRIM(p.title), ''), NULLIF(TRIM(r.selected_pathway_title), ''), 'Not selected') AS "pathwayTitle",
          r.year_of_study AS "yearOfStudy",
          r.updated_at AS "updatedAt",
          ord.id AS "orderId",
          ord.order_number AS "orderNumber",
          ord.status AS "orderStatus",
          COALESCE(ord.total_paise, 0)::bigint AS "amountPaise",
          ord.paid_at AS "paidAt",
          enr.status AS "enrollmentStatus"
        FROM public.internship_registrations r
        LEFT JOIN public.users u ON u.id = r.user_id
        LEFT JOIN public.colleges c ON c.id = COALESCE(r.college_id, u.college_id)
        LEFT JOIN public.programs pr ON pr.id = r.program_id
        LEFT JOIN public.pathways p ON p.id = r.selected_pathway_id
        LEFT JOIN LATERAL (
          SELECT o.id, o.order_number, o.status, o.total_paise, o.paid_at
          FROM public.orders o
          WHERE o.user_id = r.user_id
          ORDER BY (CASE WHEN o.status = 'PAID' THEN 0 ELSE 1 END) ASC, o.paid_at DESC NULLS LAST, o.created_at DESC
          LIMIT 1
        ) ord ON true
        LEFT JOIN LATERAL (
          SELECT e.status
          FROM public.enrollments e
          WHERE e.user_id = r.user_id AND e.status = 'ACTIVE'
            AND (r.selected_pathway_id IS NULL OR COALESCE(e.pathway_id, e.item_id) = r.selected_pathway_id)
          LIMIT 1
        ) enr ON true
        ORDER BY (CASE WHEN ord.status = 'PAID' THEN 0 ELSE 1 END) ASC, r.updated_at DESC
      `),
    ]);

    const orderTotals = orderTotalsRes.rows[0] || {
      paidOrdersCount: 0,
      pendingOrdersCount: 0,
      totalRevenuePaise: "0",
    };

    const programMap = new Map<string, BreakdownRow>();
    const courseMap = new Map<string, BreakdownRow>();
    const collegeMap = new Map<string, BreakdownRow>();

    let paidStudentsCount = 0;
    let unpaidStudentsCount = 0;

    const addBucket = (
      map: Map<string, BreakdownRow>,
      id: string,
      name: string,
      isPaid: boolean,
      revenuePaise: number
    ) => {
      const existing = map.get(id) || {
        id,
        name,
        paidCount: 0,
        unpaidCount: 0,
        totalCount: 0,
        revenuePaise: 0,
      };
      if (isPaid) {
        existing.paidCount += 1;
        existing.revenuePaise += revenuePaise;
      } else {
        existing.unpaidCount += 1;
      }
      existing.totalCount += 1;
      map.set(id, existing);
    };

    const students = regRowsRes.rows.map((row) => {
      const isPaid = row.orderStatus === "PAID";
      const amountPaise = isPaid ? Number(row.amountPaise || 0) : 0;

      if (isPaid) paidStudentsCount += 1;
      else unpaidStudentsCount += 1;

      addBucket(programMap, row.programId, row.programName, isPaid, amountPaise);
      addBucket(courseMap, row.pathwayId, row.pathwayTitle, isPaid, amountPaise);
      addBucket(collegeMap, row.collegeId, row.collegeName, isPaid, amountPaise);

      return {
        registrationId: row.registrationId,
        userId: row.userId,
        name: row.name,
        phone: row.phone,
        collegeId: row.collegeId,
        collegeName: row.collegeName,
        programId: row.programId,
        programName: row.programName,
        pathwayId: row.pathwayId,
        pathwayTitle: row.pathwayTitle,
        yearOfStudy: row.yearOfStudy,
        isPaid,
        paymentStatus: isPaid ? "PAID" : row.orderStatus || "UNPAID",
        amountPaise,
        orderNumber: row.orderNumber || null,
        paidAt: row.paidAt || null,
        updatedAt: row.updatedAt || null,
        hasActiveEnrollment: row.enrollmentStatus === "ACTIVE",
      };
    });

    const sortBreakdown = (map: Map<string, BreakdownRow>) =>
      Array.from(map.values()).sort((a, b) => b.paidCount - a.paidCount || b.totalCount - a.totalCount);

    return {
      summary: {
        totalRevenuePaise: Number(orderTotals.totalRevenuePaise || 0),
        paidOrdersCount: Number(orderTotals.paidOrdersCount || 0),
        pendingOrdersCount: Number(orderTotals.pendingOrdersCount || 0),
        paidStudentsCount,
        unpaidStudentsCount,
        totalRegistrationsCount: students.length,
        conversionRate:
          students.length > 0 ? Math.round((paidStudentsCount / students.length) * 100) : 0,
      },
      byProgram: sortBreakdown(programMap),
      byCourse: sortBreakdown(courseMap),
      byCollege: sortBreakdown(collegeMap),
      students,
    };
  },
};
