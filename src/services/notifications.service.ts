import crypto from "crypto";
import { pool } from "../db";

export type DeadlineMilestone = "24h" | "12h" | "6h" | "1h";

function getMilestoneForRemainingMs(msRemaining: number): DeadlineMilestone | null {
  if (msRemaining <= 0) return null;
  if (msRemaining <= 60 * 60 * 1000) return "1h";
  if (msRemaining <= 6 * 60 * 60 * 1000) return "6h";
  if (msRemaining <= 12 * 60 * 60 * 1000) return "12h";
  if (msRemaining <= 24 * 60 * 60 * 1000) return "24h";
  return null;
}

function formatMilestoneText(milestone: DeadlineMilestone, title: string): {
  notifTitle: string;
  message: string;
} {
  const labelMap: Record<DeadlineMilestone, string> = {
    "24h": "1 day left",
    "12h": "12 hours left",
    "6h": "6 hours left",
    "1h": "Less than 60 minutes left",
  };
  const left = labelMap[milestone];
  return {
    notifTitle: `Reminder: ${left} — ${title}`,
    message: `You have ${left.toLowerCase()} to submit "${title}". Complete and submit it before the 2-day deadline expires.`,
  };
}

export const notificationsService = {
  /**
   * Sweep published assignments/quizzes with an active deadline_at and create
   * milestone reminders ONLY for enrolled students who have NOT submitted yet.
   */
  async sweepDeadlineNotifications(now: Date = new Date()): Promise<{ inserted: number }> {
    const nowIso = now.toISOString();
    const lessonsRes = await pool.query(
      `SELECT DISTINCT
         l.id AS lesson_id,
         l.title,
         l.deadline_at,
         cm.course_id
       FROM public.lessons l
       JOIN public.module_lessons ml ON ml.lesson_id = l.id
       JOIN public.course_modules cm ON cm.module_id = ml.module_id
       WHERE l.status = 'PUBLISHED'
         AND l.is_active = true
         AND l.deadline_at IS NOT NULL
         AND l.deadline_at > $1::timestamptz
         AND l.deadline_at <= ($1::timestamptz + INTERVAL '24 hours')`,
      [nowIso]
    );

    let inserted = 0;

    for (const row of lessonsRes.rows) {
      const deadlineMs = new Date(row.deadline_at).getTime();
      const msRemaining = deadlineMs - now.getTime();
      const milestone = getMilestoneForRemainingMs(msRemaining);
      if (!milestone) continue;

      const { notifTitle, message } = formatMilestoneText(milestone, row.title);

      // Find all actively enrolled students for this course who have NOT submitted yet
      const targetsRes = await pool.query(
        `SELECT DISTINCT e.user_id
         FROM public.enrollments e
         JOIN public.users u ON u.id = e.user_id
         WHERE e.status = 'ACTIVE'
           AND u.role = 'STUDENT'
           AND u.is_active = true
           AND (e.pathway_id = $1 OR e.item_id = $1)
           AND NOT EXISTS (
             SELECT 1
             FROM public.submissions s
             WHERE s.lesson_id = $2
               AND s.user_id = e.user_id
               AND UPPER(COALESCE(s.status::text, 'SUBMITTED')) <> 'DRAFT'
           )
           AND NOT EXISTS (
             SELECT 1
             FROM public.lesson_assignment_submissions las
             WHERE las.assignment_id = $2
               AND las.student_id = e.user_id
           )`,
        [row.course_id, row.lesson_id]
      );

      for (const target of targetsRes.rows) {
        const id = `notif_${crypto.randomUUID()}`;
        const ins = await pool.query(
          `INSERT INTO public.notifications
             (id, user_id, lesson_id, course_id, type, milestone, title, message, is_read, created_at)
           VALUES ($1, $2, $3, $4, 'DEADLINE_REMINDER', $5, $6, $7, false, NOW())
           ON CONFLICT ("user_id", "lesson_id", "milestone") DO NOTHING`,
          [id, target.user_id, row.lesson_id, row.course_id, milestone, notifTitle, message]
        );
        inserted += ins.rowCount ?? 0;
      }
    }

    return { inserted };
  },

  async getUserNotifications(userId: string, limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const [listRes, unreadRes] = await Promise.all([
      pool.query(
        `SELECT n.id,
                n.user_id AS "userId",
                n.lesson_id AS "lessonId",
                n.course_id AS "courseId",
                n.type,
                n.milestone,
                n.title,
                n.message,
                n.is_read AS "isRead",
                n.read_at AS "readAt",
                n.created_at AS "createdAt",
                l.deadline_at AS "deadlineAt"
         FROM public.notifications n
         LEFT JOIN public.lessons l ON l.id = n.lesson_id
         WHERE n.user_id = $1
         ORDER BY n.created_at DESC
         LIMIT $2`,
        [userId, safeLimit]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS cnt
         FROM public.notifications
         WHERE user_id = $1 AND is_read = false`,
        [userId]
      ),
    ]);

    return {
      notifications: listRes.rows,
      unreadCount: unreadRes.rows[0]?.cnt || 0,
    };
  },

  async markAsRead(userId: string, notificationId: string) {
    const res = await pool.query(
      `UPDATE public.notifications
       SET is_read = true, read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND user_id = $2
       RETURNING id, is_read AS "isRead", read_at AS "readAt"`,
      [notificationId, userId]
    );
    return res.rows[0] || null;
  },

  async markAllAsRead(userId: string) {
    const res = await pool.query(
      `UPDATE public.notifications
       SET is_read = true, read_at = COALESCE(read_at, NOW())
       WHERE user_id = $1 AND is_read = false`,
      [userId]
    );
    return { updated: res.rowCount ?? 0 };
  },
};

let schedulerTimer: NodeJS.Timeout | null = null;

export function startDeadlineNotificationScheduler() {
  if (schedulerTimer) return;
  const runSweep = () => {
    notificationsService.sweepDeadlineNotifications().catch((err) => {
      console.warn("[NOTIFICATIONS] Deadline sweep failed:", err?.message || err);
    });
  };
  // Initial sweep shortly after boot, then every 5 minutes
  setTimeout(runSweep, 15_000).unref();
  schedulerTimer = setInterval(runSweep, 5 * 60 * 1000);
  schedulerTimer.unref();
}
