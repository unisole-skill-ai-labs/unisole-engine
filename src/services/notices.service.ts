import crypto from "crypto";
import { pool } from "../db";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";

export const NOTICE_TARGET_ROLES = ["COURSE_MANAGER", "MENTOR", "STUDENT"] as const;
export type NoticeTargetRole = (typeof NOTICE_TARGET_ROLES)[number];

export const NOTICE_PRIORITIES = ["NORMAL", "IMPORTANT", "URGENT"] as const;
export type NoticePriority = (typeof NOTICE_PRIORITIES)[number];

const TARGET_ROLE_SET = new Set<string>(NOTICE_TARGET_ROLES);
const PRIORITY_SET = new Set<string>(NOTICE_PRIORITIES);

/**
 * Returns the normalized audience roles a user belongs to when receiving notices.
 * Note: COURSE_AUTHOR is treated equivalently to COURSE_MANAGER across Studio.
 */
function normalizeReceiverRoles(rawRoles: string[]): string[] {
  const out = new Set<string>();
  for (const r of rawRoles) {
    const upper = String(r || "").toUpperCase();
    if (!upper) continue;
    if (upper === "COURSE_AUTHOR") {
      out.add("COURSE_MANAGER");
    } else {
      out.add(upper);
    }
  }
  return Array.from(out);
}

/**
 * Strict Notice sending hierarchy:
 * - SUPER_ADMIN / ADMIN / PROGRAM_MANAGER -> COURSE_MANAGER, MENTOR, STUDENT
 * - COURSE_MANAGER (or COURSE_AUTHOR)     -> MENTOR, STUDENT
 * - MENTOR                                -> STUDENT
 * - Others (SALES, MEMBER, STUDENT)       -> []
 */
export function getAllowedNoticeTargets(rawRoles: string[]): NoticeTargetRole[] {
  const upper = rawRoles.map((r) => String(r || "").toUpperCase());
  const allowed = new Set<NoticeTargetRole>();

  if (
    upper.includes("SUPER_ADMIN") ||
    upper.includes("ADMIN") ||
    upper.includes("PROGRAM_MANAGER")
  ) {
    allowed.add("COURSE_MANAGER");
    allowed.add("MENTOR");
    allowed.add("STUDENT");
  }
  if (upper.includes("COURSE_MANAGER") || upper.includes("COURSE_AUTHOR")) {
    allowed.add("MENTOR");
    allowed.add("STUDENT");
  }
  if (upper.includes("MENTOR")) {
    allowed.add("STUDENT");
  }

  return NOTICE_TARGET_ROLES.filter((role) => allowed.has(role));
}

function getPrimarySenderRole(rawRoles: string[]): string {
  const priorityOrder = [
    "SUPER_ADMIN",
    "ADMIN",
    "PROGRAM_MANAGER",
    "COURSE_MANAGER",
    "COURSE_AUTHOR",
    "MENTOR",
  ];
  const upper = rawRoles.map((r) => String(r || "").toUpperCase());
  for (const role of priorityOrder) {
    if (upper.includes(role)) {
      return role === "COURSE_AUTHOR" ? "COURSE_MANAGER" : role;
    }
  }
  return upper[0] || "STAFF";
}

export const noticesService = {
  getMeta(userRoles: string[]) {
    const allowedTargetRoles = getAllowedNoticeTargets(userRoles);
    return {
      allowedTargetRoles,
      canSend: allowedTargetRoles.length > 0,
      senderRole: getPrimarySenderRole(userRoles),
    };
  },

  async createNotice(params: {
    senderId: string;
    senderRoles: string[];
    title: string;
    body: string;
    priority?: string;
    targetRoles: string[];
  }) {
    const allowedTargets = getAllowedNoticeTargets(params.senderRoles);
    if (allowedTargets.length === 0) {
      throw new ForbiddenError("Your role is not permitted to send notices.");
    }

    const title = String(params.title || "").trim();
    const body = String(params.body || "").trim();
    if (!title) throw new ValidationError("Notice title is required.");
    if (title.length > 200) throw new ValidationError("Notice title must be 200 characters or fewer.");
    if (!body) throw new ValidationError("Notice message is required.");
    if (body.length > 5000) throw new ValidationError("Notice message must be 5000 characters or fewer.");

    const rawTargets = Array.isArray(params.targetRoles) ? params.targetRoles : [];
    const normalizedTargets = Array.from(
      new Set(
        rawTargets
          .map((t) => String(t || "").trim().toUpperCase())
          .filter(Boolean)
      )
    );

    if (normalizedTargets.length === 0) {
      throw new ValidationError("Select at least one recipient role.");
    }

    const invalidRoles = normalizedTargets.filter((r) => !TARGET_ROLE_SET.has(r));
    if (invalidRoles.length > 0) {
      throw new ValidationError(`Invalid recipient role(s): ${invalidRoles.join(", ")}`);
    }

    const unauthorizedRoles = normalizedTargets.filter(
      (r) => !allowedTargets.includes(r as NoticeTargetRole)
    );
    if (unauthorizedRoles.length > 0) {
      throw new ForbiddenError(
        `Your role cannot send notices to: ${unauthorizedRoles.join(", ")}`
      );
    }

    const rawPriority = String(params.priority || "NORMAL").trim().toUpperCase();
    const priority: NoticePriority = PRIORITY_SET.has(rawPriority)
      ? (rawPriority as NoticePriority)
      : "NORMAL";

    const id = `ntc_${crypto.randomUUID()}`;
    const senderRole = getPrimarySenderRole(params.senderRoles);

    const ins = await pool.query(
      `INSERT INTO public.notices
         (id, sender_id, sender_role, title, body, priority, target_roles, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::text[], true, NOW(), NOW())
       RETURNING
         id,
         sender_id AS "senderId",
         sender_role AS "senderRole",
         title,
         body,
         priority,
         target_roles AS "targetRoles",
         is_active AS "isActive",
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [id, params.senderId, senderRole, title, body, priority, normalizedTargets]
    );

    const senderRes = await pool.query(
      `SELECT name, designation FROM public.users WHERE id = $1 LIMIT 1`,
      [params.senderId]
    );
    const senderRow = senderRes.rows[0];

    return {
      ...ins.rows[0],
      senderName: senderRow?.name || "Staff",
      senderDesignation: senderRow?.designation || null,
      readCount: 0,
    };
  },

  async getInbox(userId: string, userRoles: string[], limit = 50) {
    const receiverRoles = normalizeReceiverRoles(userRoles);
    if (receiverRoles.length === 0) {
      return { notices: [], unreadCount: 0 };
    }
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);

    const [listRes, unreadRes] = await Promise.all([
      pool.query(
        `SELECT
           n.id,
           n.sender_id AS "senderId",
           n.sender_role AS "senderRole",
           COALESCE(u.name, 'Unisole Staff') AS "senderName",
           u.designation AS "senderDesignation",
           n.title,
           n.body,
           n.priority,
           n.target_roles AS "targetRoles",
           n.created_at AS "createdAt",
           (nr.user_id IS NOT NULL) AS "isRead",
           nr.read_at AS "readAt"
         FROM public.notices n
         LEFT JOIN public.users u ON u.id = n.sender_id
         LEFT JOIN public.notice_reads nr
           ON nr.notice_id = n.id AND nr.user_id = $1
         WHERE n.is_active = true
           AND n.target_roles && $2::text[]
         ORDER BY n.created_at DESC
         LIMIT $3`,
        [userId, receiverRoles, safeLimit]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS cnt
         FROM public.notices n
         LEFT JOIN public.notice_reads nr
           ON nr.notice_id = n.id AND nr.user_id = $1
         WHERE n.is_active = true
           AND n.target_roles && $2::text[]
           AND nr.user_id IS NULL`,
        [userId, receiverRoles]
      ),
    ]);

    return {
      notices: listRes.rows,
      unreadCount: unreadRes.rows[0]?.cnt || 0,
    };
  },

  async getSent(userId: string, userRoles: string[], limit = 50, scope = "mine") {
    const upper = userRoles.map((r) => String(r || "").toUpperCase());
    const isAdmin = upper.includes("SUPER_ADMIN") || upper.includes("ADMIN");
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const showAll = isAdmin && scope === "all";

    const params: any[] = showAll ? [safeLimit] : [userId, safeLimit];
    const whereClause = showAll
      ? `n.is_active = true`
      : `n.is_active = true AND n.sender_id = $1`;
    const limitParam = showAll ? "$1" : "$2";

    const res = await pool.query(
      `SELECT
         n.id,
         n.sender_id AS "senderId",
         n.sender_role AS "senderRole",
         COALESCE(u.name, 'Unisole Staff') AS "senderName",
         u.designation AS "senderDesignation",
         n.title,
         n.body,
         n.priority,
         n.target_roles AS "targetRoles",
         n.created_at AS "createdAt",
         COUNT(nr.user_id)::int AS "readCount"
       FROM public.notices n
       LEFT JOIN public.users u ON u.id = n.sender_id
       LEFT JOIN public.notice_reads nr ON nr.notice_id = n.id
       WHERE ${whereClause}
       GROUP BY n.id, u.name, u.designation
       ORDER BY n.created_at DESC
       LIMIT ${limitParam}`,
      params
    );

    return { notices: res.rows, canViewAll: isAdmin };
  },

  async markRead(userId: string, userRoles: string[], noticeId: string) {
    const receiverRoles = normalizeReceiverRoles(userRoles);
    if (receiverRoles.length === 0) return null;

    const checkRes = await pool.query(
      `SELECT id FROM public.notices
       WHERE id = $1
         AND is_active = true
         AND target_roles && $2::text[]
       LIMIT 1`,
      [noticeId, receiverRoles]
    );
    if (checkRes.rows.length === 0) {
      return null;
    }

    const res = await pool.query(
      `INSERT INTO public.notice_reads (notice_id, user_id, read_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (notice_id, user_id) DO NOTHING
       RETURNING notice_id AS id, read_at AS "readAt"`,
      [noticeId, userId]
    );

    return {
      id: noticeId,
      isRead: true,
      readAt: res.rows[0]?.readAt || new Date().toISOString(),
    };
  },

  async markAllRead(userId: string, userRoles: string[]) {
    const receiverRoles = normalizeReceiverRoles(userRoles);
    if (receiverRoles.length === 0) return { updated: 0 };

    const res = await pool.query(
      `INSERT INTO public.notice_reads (notice_id, user_id, read_at)
       SELECT n.id, $1, NOW()
       FROM public.notices n
       LEFT JOIN public.notice_reads nr
         ON nr.notice_id = n.id AND nr.user_id = $1
       WHERE n.is_active = true
         AND n.target_roles && $2::text[]
         AND nr.user_id IS NULL
       ON CONFLICT (notice_id, user_id) DO NOTHING`,
      [userId, receiverRoles]
    );

    return { updated: res.rowCount ?? 0 };
  },

  async deleteNotice(userId: string, userRoles: string[], noticeId: string) {
    const upper = userRoles.map((r) => String(r || "").toUpperCase());
    const isAdmin = upper.includes("SUPER_ADMIN") || upper.includes("ADMIN");

    const existingRes = await pool.query(
      `SELECT id, sender_id AS "senderId" FROM public.notices
       WHERE id = $1 AND is_active = true
       LIMIT 1`,
      [noticeId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new NotFoundError("Notice not found.");
    }
    if (!isAdmin && existing.senderId !== userId) {
      throw new ForbiddenError("You can only delete notices you sent.");
    }

    await pool.query(
      `UPDATE public.notices
       SET is_active = false, updated_at = NOW()
       WHERE id = $1`,
      [noticeId]
    );
    return { deleted: true, id: noticeId };
  },
};
