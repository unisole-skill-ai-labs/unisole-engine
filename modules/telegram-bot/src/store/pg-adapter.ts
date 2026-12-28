import crypto from "crypto";
import type { Pool } from "pg";
import type {
  Assignment,
  Batch,
  BatchHealthSnapshot,
  BotUser,
  ChannelSchedule,
  Doubt,
  InviteRecord,
  LogbookActivityType,
  LogbookEntry,
  Notice,
  OpsSummary,
  PendingJoinRequest,
  ReplyMediaType,
  UnlinkedTracker,
  UserRole,
} from "../types";
import { computeSummary, type BotDataAdapter } from "./adapter";

function normalizePhoneTail(phone: string): string {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function mapBotRole(rawRole: string | null | undefined, metadata: any): UserRole {
  const roles = new Set<string>();
  if (rawRole) roles.add(String(rawRole).toUpperCase());
  if (Array.isArray(metadata?.roles)) {
    for (const r of metadata.roles) roles.add(String(r).toUpperCase());
  }
  if (roles.has("SUPER_ADMIN") || roles.has("ADMIN") || roles.has("PROGRAM_MANAGER")) {
    return "ADMIN";
  }
  if (roles.has("MENTOR")) return "MENTOR";
  return "STUDENT";
}

function normalizeActivityType(raw: unknown): LogbookActivityType {
  const upper = String(raw || "PRACTICAL").trim().toUpperCase();
  if (upper === "THEORY" || upper === "FIELD_WORK") return upper;
  return "PRACTICAL";
}

function parseClassDays(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
    if (nums.length > 0) return nums;
  }
  return [1, 3, 5];
}

export class PgBotAdapter implements BotDataAdapter {
  readonly mode = "postgres" as const;

  constructor(
    private readonly pool: Pool,
    private readonly defaultPathwayId: string
  ) {}

  private async hydrateUser(row: any): Promise<BotUser> {
    const role = mapBotRole(row.role, row.metadata);
    let batchIds: string[] = [];
    let mentorId: string | null = null;

    if (role === "MENTOR") {
      const bRes = await this.pool.query(
        `SELECT id FROM public.internship_batches WHERE mentor_id = $1`,
        [row.id]
      );
      batchIds = bRes.rows.map((r) => r.id);
    } else if (role === "STUDENT") {
      const [bRes, mRes] = await Promise.all([
        this.pool.query(
          `SELECT batch_id FROM public.internship_batch_members WHERE user_id = $1 ORDER BY assigned_at DESC`,
          [row.id]
        ),
        this.pool.query(
          `SELECT m.user_id
           FROM public.mentor_mentees mm
           JOIN public.mentors m ON m.id = mm.mentor_id
           WHERE mm.mentee_id = $1 AND mm.status = 'ACTIVE'
           ORDER BY mm.updated_at DESC NULLS LAST
           LIMIT 1`,
          [row.id]
        ),
      ]);
      batchIds = bRes.rows.map((r) => r.batch_id);
      mentorId = mRes.rows[0]?.user_id || null;
      if (!mentorId && batchIds[0]) {
        const bm = await this.pool.query(
          `SELECT mentor_id FROM public.internship_batches WHERE id = $1 LIMIT 1`,
          [batchIds[0]]
        );
        mentorId = bm.rows[0]?.mentor_id || null;
      }
    }

    return {
      id: row.id,
      name: row.name || row.username || row.phone || row.id,
      phone: row.phone || "",
      email: row.email || null,
      role,
      rawRole: row.role,
      rollNumber: row.university_roll_number || null,
      collegeName: row.college_name_joined || row.college_name || null,
      telegramUserId: row.telegram_user_id ? Number(row.telegram_user_id) : null,
      telegramChatId: row.telegram_chat_id ? Number(row.telegram_chat_id) : null,
      telegramUsername: row.telegram_username || null,
      batchIds,
      mentorId,
    };
  }

  private mapBatchRow(row: any): Batch {
    return {
      id: row.id,
      name: row.name,
      pathwayId: row.pathway_id || null,
      pathwayTitle: row.pathway_title || "NEP Internship",
      collegeId: row.college_id || null,
      collegeName: row.college_name || "Partner College",
      mentorId: row.mentor_id || "",
      capacity: Number(row.capacity || 45),
      scheduleText: row.schedule_text || "Schedule TBA",
      classDays: parseClassDays(row.class_days),
      classTimeIst: row.class_time_ist || "18:00",
      meetingLink: row.meeting_link || "https://meet.google.com/new",
      status: row.status || "ACTIVE",
      telegramChannelId: row.telegram_channel_id || null,
      telegramChannelTitle: row.telegram_channel_title || null,
      joinRequestLink: row.join_request_link || null,
      telegramDiscussionGroupId: row.telegram_discussion_group_id || null,
      telegramDiscussionGroupTitle: row.telegram_discussion_group_title || null,
      pinnedSummaryMessageId: row.pinned_summary_message_id ? Number(row.pinned_summary_message_id) : null,
    };
  }

  private formatPgDate(val: unknown): string {
    if (!val) return "";
    if (val instanceof Date) {
      const y = val.getFullYear();
      const m = String(val.getMonth() + 1).padStart(2, "0");
      const d = String(val.getDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
    const s = String(val);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
    }
    return s.slice(0, 10);
  }

  private mapLogbookRow(row: any): LogbookEntry {
    return {
      id: row.id,
      userId: row.user_id,
      pathwayId: row.pathway_id,
      batchId: row.batch_id || null,
      weekNumber: Number(row.week_number),
      entryDate: this.formatPgDate(row.entry_date),
      activityType: normalizeActivityType(row.activity_type),
      hoursCompleted: Number(row.hours_completed),
      summary: row.summary || "",
      proofUrl: row.proof_url || null,
      status: row.status,
      reviewerNote: row.reviewer_note || null,
      verifiedBy: row.verified_by || null,
      verifiedAt: row.verified_at ? new Date(row.verified_at).toISOString() : null,
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    };
  }

  private async mapDoubtRow(row: any): Promise<Doubt> {
    // Find owning mentor via student's active mentor_mentees or batch
    let mentorId = "";
    let batchId: string | null = null;
    const bm = await this.pool.query(
      `SELECT b.id, b.mentor_id
       FROM public.internship_batch_members m
       JOIN public.internship_batches b ON b.id = m.batch_id
       WHERE m.user_id = $1
       ORDER BY m.assigned_at DESC
       LIMIT 1`,
      [row.user_id]
    );
    if (bm.rows[0]) {
      batchId = bm.rows[0].id;
      mentorId = bm.rows[0].mentor_id || "";
    }
    if (!mentorId) {
      const mm = await this.pool.query(
        `SELECT m.user_id
         FROM public.mentor_mentees mm
         JOIN public.mentors m ON m.id = mm.mentor_id
         WHERE mm.mentee_id = $1 AND mm.status = 'ACTIVE'
         LIMIT 1`,
        [row.user_id]
      );
      mentorId = mm.rows[0]?.user_id || "";
    }

    return {
      id: row.id,
      studentId: row.user_id,
      mentorId,
      batchId,
      text: row.doubt_text || "",
      source: String(row.doubt_text || "").startsWith("[#doubt]") ? "discussion" : "dm",
      reply: row.admin_reply || null,
      replyType: "text",
      replyFileId: null,
      status: String(row.status).toUpperCase() === "OPEN" ? "OPEN" : "ANSWERED",
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
      answeredAt: row.resolved_at ? new Date(row.resolved_at).toISOString() : null,
    };
  }

  private readonly BATCH_SELECT = `
    SELECT b.*, p.title AS pathway_title, c.name AS college_name
    FROM public.internship_batches b
    LEFT JOIN public.pathways p ON p.id = b.pathway_id
    LEFT JOIN public.colleges c ON c.id = b.college_id
  `;

  private readonly USER_SELECT = `
    SELECT u.*, c.name AS college_name_joined
    FROM public.users u
    LEFT JOIN public.colleges c ON c.id = u.college_id
  `;

  async findUserByTelegramId(telegramUserId: number): Promise<BotUser | undefined> {
    const res = await this.pool.query(
      `${this.USER_SELECT} WHERE u.telegram_user_id = $1::bigint LIMIT 1`,
      [telegramUserId]
    );
    if (!res.rows[0]) return undefined;
    return this.hydrateUser(res.rows[0]);
  }

  async findUserById(userId: string): Promise<BotUser | undefined> {
    const res = await this.pool.query(`${this.USER_SELECT} WHERE u.id = $1 LIMIT 1`, [userId]);
    if (!res.rows[0]) return undefined;
    return this.hydrateUser(res.rows[0]);
  }

  async linkTelegramByPhone(params: {
    phone: string;
    telegramUserId: number;
    telegramChatId: number;
    telegramUsername?: string;
  }): Promise<BotUser | null> {
    const tail = normalizePhoneTail(params.phone);
    if (tail.length < 7) return null;

    const match = await this.pool.query(
      `${this.USER_SELECT}
       WHERE RIGHT(regexp_replace(COALESCE(u.phone, ''), '\\D', '', 'g'), 10) = $1
         AND u.is_active = true
       ORDER BY u.created_at ASC
       LIMIT 1`,
      [tail]
    );
    if (!match.rows[0]) return null;
    const userId = match.rows[0].id;

    // Clear previous owner of this Telegram ID cleanly
    await this.pool.query(
      `UPDATE public.users
       SET telegram_user_id = NULL, telegram_chat_id = NULL, telegram_username = NULL, updated_at = NOW()
       WHERE telegram_user_id = $1::bigint AND id <> $2`,
      [params.telegramUserId, userId]
    );

    await this.pool.query(
      `UPDATE public.users
       SET telegram_user_id = $2::bigint, telegram_chat_id = $3::bigint, telegram_username = $4, updated_at = NOW()
       WHERE id = $1`,
      [userId, params.telegramUserId, params.telegramChatId, params.telegramUsername || null]
    );

    return (await this.findUserById(userId)) || null;
  }

  async unlinkTelegramById(telegramUserId: number): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE public.users
       SET telegram_user_id = NULL, telegram_chat_id = NULL, telegram_username = NULL, updated_at = NOW()
       WHERE telegram_user_id = $1::bigint`,
      [telegramUserId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listUsersByRole(role: UserRole): Promise<BotUser[]> {
    let where = `u.is_active = true`;
    if (role === "ADMIN") {
      where += ` AND (u.role::text IN ('SUPER_ADMIN','ADMIN','PROGRAM_MANAGER') OR u.metadata->'roles' ?| array['SUPER_ADMIN','ADMIN','PROGRAM_MANAGER'])`;
    } else if (role === "MENTOR") {
      where += ` AND u.role::text = 'MENTOR' AND NOT (COALESCE(u.metadata->>'portalRole', '') IN ('COLLEGE_COORDINATOR', 'FACULTY_SUPERVISOR')) AND NOT (COALESCE(u.metadata->'roles', '[]'::jsonb) ?| array['COLLEGE_COORDINATOR', 'FACULTY_SUPERVISOR'])`;
    } else {
      where += ` AND u.role::text = 'STUDENT'`;
    }
    const res = await this.pool.query(`${this.USER_SELECT} WHERE ${where} ORDER BY u.name ASC NULLS LAST`);
    return Promise.all(res.rows.map((r) => this.hydrateUser(r)));
  }

  async upsertStudentIntoBatch(params: {
    name: string;
    phone: string;
    batchId: string;
    assignedBy?: string;
    rollNumber?: string | null;
    collegeName?: string | null;
  }): Promise<{ user: BotUser; created: boolean } | null> {
    const batch = await this.getBatchById(params.batchId);
    if (!batch) return null;

    const tail = normalizePhoneTail(params.phone);
    if (tail.length < 7) return null;

    const existing = await this.pool.query(
      `SELECT id FROM public.users
       WHERE RIGHT(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $1
       LIMIT 1`,
      [tail]
    );

    let userId: string;
    let created = false;
    if (existing.rows[0]) {
      userId = existing.rows[0].id;
      if (params.rollNumber) {
        await this.pool.query(
          `UPDATE public.users SET university_roll_number = $2, updated_at = NOW() WHERE id = $1`,
          [userId, params.rollNumber]
        );
      }
    } else {
      userId = newId("usr_tg");
      await this.pool.query(
        `INSERT INTO public.users (id, phone, name, role, university_roll_number, college_id, college_name, is_active, created_at, updated_at)
         VALUES ($1, $2, $3, 'STUDENT', $4, $5, $6, true, NOW(), NOW())`,
        [
          userId,
          tail,
          params.name.trim(),
          params.rollNumber?.trim() || null,
          batch.collegeId || null,
          params.collegeName?.trim() || batch.collegeName,
        ]
      );
      created = true;
    }

    await this.pool.query(
      `INSERT INTO public.internship_batch_members (batch_id, user_id, assigned_by, assigned_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (batch_id, user_id) DO NOTHING`,
      [batch.id, userId, params.assignedBy || null]
    );

    // Sync active mentor_mentees mapping when the batch has a mentor
    if (batch.mentorId) {
      const mRes = await this.pool.query(
        `SELECT id FROM public.mentors WHERE user_id = $1 LIMIT 1`,
        [batch.mentorId]
      );
      if (mRes.rows[0]?.id) {
        await this.pool.query(
          `INSERT INTO public.mentor_mentees (id, mentor_id, mentee_id, status, created_at, updated_at)
           VALUES ($1, $2, $3, 'ACTIVE', NOW(), NOW())
           ON CONFLICT (mentor_id, mentee_id) DO UPDATE SET status = 'ACTIVE', updated_at = NOW()`,
          [newId("mm"), mRes.rows[0].id, userId]
        ).catch(() => {});
      }
    }

    const hydrated = await this.findUserById(userId);
    if (!hydrated) return null;
    return { user: hydrated, created };
  }

  async removeStudentFromBatch(studentId: string, batchId: string): Promise<{
    user: BotUser | null;
    invitesToRevoke: InviteRecord[];
  }> {
    const user = (await this.findUserById(studentId)) || null;
    await this.pool.query(
      `DELETE FROM public.internship_batch_members WHERE batch_id = $1 AND user_id = $2`,
      [batchId, studentId]
    );

    const invRes = await this.pool.query(
      `UPDATE public.telegram_invites
       SET revoked = true
       WHERE batch_id = $1 AND student_id = $2 AND revoked = false
       RETURNING id, batch_id AS "batchId", student_id AS "studentId", invite_link AS "inviteLink",
                 created_by AS "createdBy", revoked, created_at AS "createdAt"`,
      [batchId, studentId]
    );

    return {
      user,
      invitesToRevoke: invRes.rows.map((r) => ({
        ...r,
        createdAt: new Date(r.createdAt).toISOString(),
      })),
    };
  }

  async listBatchesForUser(user: BotUser): Promise<Batch[]> {
    if (user.role === "ADMIN") {
      const res = await this.pool.query(`${this.BATCH_SELECT} ORDER BY b.created_at DESC`);
      return res.rows.map((r) => this.mapBatchRow(r));
    }
    if (user.role === "MENTOR") {
      const res = await this.pool.query(
        `${this.BATCH_SELECT} WHERE b.mentor_id = $1 ORDER BY b.created_at DESC`,
        [user.id]
      );
      return res.rows.map((r) => this.mapBatchRow(r));
    }
    const res = await this.pool.query(
      `${this.BATCH_SELECT}
       JOIN public.internship_batch_members bm ON bm.batch_id = b.id
       WHERE bm.user_id = $1
       ORDER BY b.created_at DESC`,
      [user.id]
    );
    return res.rows.map((r) => this.mapBatchRow(r));
  }

  async getBatchById(batchId: string): Promise<Batch | undefined> {
    const res = await this.pool.query(`${this.BATCH_SELECT} WHERE b.id = $1 LIMIT 1`, [batchId]);
    return res.rows[0] ? this.mapBatchRow(res.rows[0]) : undefined;
  }

  async getBatchByChannelId(channelId: string): Promise<Batch | undefined> {
    const res = await this.pool.query(
      `${this.BATCH_SELECT} WHERE b.telegram_channel_id = $1 LIMIT 1`,
      [channelId]
    );
    return res.rows[0] ? this.mapBatchRow(res.rows[0]) : undefined;
  }

  async getBatchByDiscussionGroupId(groupId: string): Promise<Batch | undefined> {
    const res = await this.pool.query(
      `${this.BATCH_SELECT} WHERE b.telegram_discussion_group_id = $1 LIMIT 1`,
      [groupId]
    );
    return res.rows[0] ? this.mapBatchRow(res.rows[0]) : undefined;
  }

  async setBatchJoinRequestLink(batchId: string, link: string): Promise<Batch | null> {
    await this.pool.query(
      `UPDATE public.internship_batches SET join_request_link = $2, updated_at = NOW() WHERE id = $1`,
      [batchId, link]
    );
    return (await this.getBatchById(batchId)) || null;
  }

  async upsertPendingJoinRequest(req: PendingJoinRequest): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.telegram_pending_join_requests (telegram_user_id, user_chat_id, batch_id, channel_id, requested_at)
       VALUES ($1::bigint, $2::bigint, $3, $4, $5::timestamptz)
       ON CONFLICT (telegram_user_id, channel_id) DO UPDATE
         SET user_chat_id = EXCLUDED.user_chat_id,
             batch_id = EXCLUDED.batch_id,
             requested_at = EXCLUDED.requested_at`,
      [req.telegramUserId, req.userChatId, req.batchId, req.channelId, req.requestedAt]
    );
  }

  async listPendingJoinRequestsForUser(telegramUserId: number): Promise<PendingJoinRequest[]> {
    const res = await this.pool.query(
      `SELECT telegram_user_id, user_chat_id, batch_id, channel_id, requested_at
       FROM public.telegram_pending_join_requests
       WHERE telegram_user_id = $1::bigint`,
      [telegramUserId]
    );
    return res.rows.map((r) => ({
      telegramUserId: Number(r.telegram_user_id),
      userChatId: Number(r.user_chat_id),
      batchId: r.batch_id,
      channelId: r.channel_id,
      requestedAt: new Date(r.requested_at).toISOString(),
    }));
  }

  async removePendingJoinRequest(telegramUserId: number, channelId: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM public.telegram_pending_join_requests
       WHERE telegram_user_id = $1::bigint AND channel_id = $2`,
      [telegramUserId, channelId]
    );
  }

  async createBatch(params: {
    name: string;
    pathwayId?: string | null;
    pathwayTitle: string;
    collegeId?: string | null;
    collegeName: string;
    mentorId: string;
    scheduleText: string;
    classDays?: number[];
    classTimeIst?: string | null;
    meetingLink: string;
    capacity?: number;
  }): Promise<Batch> {
    const id = newId("batch");
    await this.pool.query(
      `INSERT INTO public.internship_batches (
         id, name, grouping_level, pathway_id, college_id, mentor_id, capacity,
         schedule_text, meeting_link, class_days, class_time_ist, status, created_at, updated_at
       )
       VALUES ($1, $2, 'PROJECT', $3, $4, $5, $6, $7, $8, $9::jsonb, $10, 'ACTIVE', NOW(), NOW())`,
      [
        id,
        params.name.trim(),
        params.pathwayId || this.defaultPathwayId,
        params.collegeId || null,
        params.mentorId || null,
        params.capacity ?? 45,
        params.scheduleText.trim(),
        params.meetingLink.trim(),
        JSON.stringify(params.classDays && params.classDays.length ? params.classDays : [1, 3, 5]),
        params.classTimeIst || "18:00",
      ]
    );
    return (await this.getBatchById(id))!;
  }

  async listStudentsInBatch(batchId: string): Promise<BotUser[]> {
    const res = await this.pool.query(
      `${this.USER_SELECT}
       JOIN public.internship_batch_members bm ON bm.user_id = u.id
       WHERE bm.batch_id = $1
       ORDER BY u.name ASC NULLS LAST`,
      [batchId]
    );
    return Promise.all(res.rows.map((r) => this.hydrateUser(r)));
  }

  async linkBatchChannel(batchId: string, channelId: string, channelTitle?: string): Promise<Batch | null> {
    await this.pool.query(
      `UPDATE public.internship_batches
       SET telegram_channel_id = $2, telegram_channel_title = $3, pinned_summary_message_id = NULL, updated_at = NOW()
       WHERE id = $1`,
      [batchId, channelId, channelTitle || channelId]
    );
    return (await this.getBatchById(batchId)) || null;
  }

  async unlinkBatchChannel(batchId: string): Promise<Batch | null> {
    await this.pool.query(
      `UPDATE public.internship_batches
       SET telegram_channel_id = NULL, telegram_channel_title = NULL, pinned_summary_message_id = NULL, updated_at = NOW()
       WHERE id = $1`,
      [batchId]
    );
    return (await this.getBatchById(batchId)) || null;
  }

  async linkBatchDiscussionGroup(batchId: string, groupId: string, groupTitle?: string): Promise<Batch | null> {
    await this.pool.query(
      `UPDATE public.internship_batches
       SET telegram_discussion_group_id = $2, telegram_discussion_group_title = $3, updated_at = NOW()
       WHERE id = $1`,
      [batchId, groupId, groupTitle || groupId]
    );
    return (await this.getBatchById(batchId)) || null;
  }

  async unlinkBatchDiscussionGroup(batchId: string): Promise<Batch | null> {
    await this.pool.query(
      `UPDATE public.internship_batches
       SET telegram_discussion_group_id = NULL, telegram_discussion_group_title = NULL, updated_at = NOW()
       WHERE id = $1`,
      [batchId]
    );
    return (await this.getBatchById(batchId)) || null;
  }

  async setBatchPinnedMessageId(batchId: string, messageId: number): Promise<void> {
    await this.pool.query(
      `UPDATE public.internship_batches SET pinned_summary_message_id = $2, updated_at = NOW() WHERE id = $1`,
      [batchId, messageId]
    );
  }

  async getStudentEntries(userId: string): Promise<LogbookEntry[]> {
    const res = await this.pool.query(
      `SELECT * FROM public.internship_logbook_entries
       WHERE user_id = $1
       ORDER BY entry_date DESC, created_at DESC`,
      [userId]
    );
    return res.rows.map((r) => this.mapLogbookRow(r));
  }

  async getStudentSummary(userId: string) {
    return computeSummary(await this.getStudentEntries(userId));
  }

  async getStudentAttendanceStats(
    userId: string
  ): Promise<{ total: number; present: number; pct: number | null }> {
    try {
      const res = await this.pool.query<{ total: string; present: string }>(
        `SELECT
           COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE UPPER(status) IN ('PRESENT', 'LATE'))::text AS present
         FROM public.live_attendance_records
         WHERE student_id = $1`,
        [userId]
      );
      const total = Number(res.rows[0]?.total || 0);
      const present = Number(res.rows[0]?.present || 0);
      return { total, present, pct: total > 0 ? Math.round((present / total) * 100) : null };
    } catch {
      return { total: 0, present: 0, pct: null };
    }
  }

  async getStudentHoursLastDays(userId: string, days: number): Promise<number> {
    const res = await this.pool.query<{ total: string }>(
      `SELECT COALESCE(SUM(hours_completed), 0)::text AS total
       FROM public.internship_logbook_entries
       WHERE user_id = $1 AND entry_date >= CURRENT_DATE - $2::int`,
      [userId, days]
    );
    return Math.round(Number(res.rows[0]?.total || 0) * 100) / 100;
  }

  async createLogbookEntry(params: {
    userId: string;
    batchId: string | null;
    weekNumber?: number;
    activityType: LogbookActivityType;
    hoursCompleted: number;
    summary: string;
    proofUrl?: string | null;
  }): Promise<LogbookEntry> {
    // Resolve pathwayId from batch -> active enrollment -> configured default
    let pathwayId: string | null = null;
    if (params.batchId) {
      const b = await this.pool.query(
        `SELECT pathway_id FROM public.internship_batches WHERE id = $1 LIMIT 1`,
        [params.batchId]
      );
      pathwayId = b.rows[0]?.pathway_id || null;
    }
    if (!pathwayId) {
      const e = await this.pool.query(
        `SELECT pathway_id FROM public.enrollments WHERE user_id = $1 AND status = 'ACTIVE' AND pathway_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
        [params.userId]
      );
      pathwayId = e.rows[0]?.pathway_id || this.defaultPathwayId;
    }

    let weekNumber = Number(params.weekNumber);
    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 52) {
      const wkRes = await this.pool.query<{ wk: number }>(
        `SELECT COALESCE(MAX(week_number), 1)::int AS wk
         FROM public.internship_logbook_entries
         WHERE user_id = $1`,
        [params.userId]
      );
      weekNumber = Math.max(1, Math.min(52, Number(wkRes.rows[0]?.wk || 1)));
    }

    const res = await this.pool.query(
      `INSERT INTO public.internship_logbook_entries (
         user_id, pathway_id, batch_id, week_number, entry_date,
         hours_completed, activity_type, summary, proof_url, status, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, CURRENT_DATE, $5::numeric, $6, $7, $8, 'SUBMITTED', NOW(), NOW())
       RETURNING *`,
      [
        params.userId,
        pathwayId,
        params.batchId,
        weekNumber,
        params.hoursCompleted,
        params.activityType,
        params.summary.trim(),
        params.proofUrl?.trim() || null,
      ]
    );
    return this.mapLogbookRow(res.rows[0]);
  }

  async deleteUnverifiedEntry(
    userId: string,
    entryId: string
  ): Promise<{ deleted: true } | { error: string }> {
    const existing = await this.getLogbookEntryById(entryId).catch(() => undefined);
    if (!existing) return { error: "Logbook entry not found." };
    if (existing.userId !== userId) return { error: "You can only revoke your own entries." };
    if (existing.status === "VERIFIED") {
      return { error: "Verified entries are locked and cannot be revoked." };
    }
    await this.pool.query(
      `DELETE FROM public.internship_logbook_entries WHERE id = $1::uuid AND user_id = $2`,
      [entryId, userId]
    );
    return { deleted: true };
  }

  async getLogbookEntryById(entryId: string): Promise<LogbookEntry | undefined> {
    const res = await this.pool.query(
      `SELECT * FROM public.internship_logbook_entries WHERE id = $1::uuid LIMIT 1`,
      [entryId]
    );
    return res.rows[0] ? this.mapLogbookRow(res.rows[0]) : undefined;
  }

  async listPendingLogbooksForReviewer(reviewer: BotUser, batchId?: string): Promise<LogbookEntry[]> {
    const isMentorOnly = reviewer.role === "MENTOR";
    const res = await this.pool.query(
      `SELECT e.*
       FROM public.internship_logbook_entries e
       WHERE e.status = 'SUBMITTED'
         AND ($1::varchar IS NULL OR e.batch_id = $1::varchar)
         AND ($2::varchar IS NULL OR
           (e.batch_id IS NOT NULL AND EXISTS (
             SELECT 1 FROM public.internship_batches b
             WHERE b.id = e.batch_id AND b.mentor_id = $2::varchar
           ))
           OR (e.batch_id IS NULL AND (
             EXISTS (
               SELECT 1 FROM public.internship_batch_members bm
               JOIN public.internship_batches b ON b.id = bm.batch_id
               WHERE bm.user_id = e.user_id AND b.mentor_id = $2::varchar
             )
             OR EXISTS (
               SELECT 1 FROM public.mentor_mentees mm
               JOIN public.mentors m ON m.id = mm.mentor_id
               WHERE m.user_id = $2::varchar AND mm.mentee_id = e.user_id AND mm.status = 'ACTIVE'
             )
           ))
         )
       ORDER BY e.created_at ASC
       LIMIT 50`,
      [batchId || null, isMentorOnly ? reviewer.id : null]
    );
    return res.rows.map((r) => this.mapLogbookRow(r));
  }

  async listLogbooksForBatch(batchId: string): Promise<LogbookEntry[]> {
    const res = await this.pool.query(
      `SELECT e.*
       FROM public.internship_logbook_entries e
       WHERE e.batch_id = $1
          OR (e.batch_id IS NULL AND EXISTS (
            SELECT 1 FROM public.internship_batch_members bm
            WHERE bm.user_id = e.user_id AND bm.batch_id = $1
          ))
       ORDER BY e.entry_date DESC`,
      [batchId]
    );
    return res.rows.map((r) => this.mapLogbookRow(r));
  }

  async verifyLogbookEntry(params: {
    entryId: string;
    reviewer: BotUser;
    status: "VERIFIED" | "NEEDS_REVISION";
    note?: string | null;
  }): Promise<{ entry: LogbookEntry } | { error: string }> {
    const existing = await this.getLogbookEntryById(params.entryId).catch(() => undefined);
    if (!existing) return { error: "Logbook entry not found." };

    if (params.reviewer.role === "MENTOR") {
      if (existing.batchId) {
        const b = await this.getBatchById(existing.batchId);
        if (!b || b.mentorId !== params.reviewer.id) {
          return { error: "Forbidden: This entry belongs to another mentor's batch." };
        }
      } else {
        const allowed = await this.pool.query<{ ok: boolean }>(
          `SELECT (
             EXISTS (
               SELECT 1 FROM public.internship_batch_members bm
               JOIN public.internship_batches b ON b.id = bm.batch_id
               WHERE bm.user_id = $2 AND b.mentor_id = $1
             )
             OR EXISTS (
               SELECT 1 FROM public.mentor_mentees mm
               JOIN public.mentors m ON m.id = mm.mentor_id
               WHERE m.user_id = $1 AND mm.mentee_id = $2 AND mm.status = 'ACTIVE'
             )
           ) AS ok`,
          [params.reviewer.id, existing.userId]
        );
        if (!allowed.rows[0]?.ok) {
          return { error: "Forbidden: This student is not assigned to you." };
        }
      }
    }

    const res = await this.pool.query(
      `UPDATE public.internship_logbook_entries
       SET status = $2,
           verified_by = $3,
           verified_at = CASE WHEN $2 = 'VERIFIED' THEN NOW() ELSE NULL END,
           reviewer_note = COALESCE($4, reviewer_note),
           updated_at = NOW()
       WHERE id = $1::uuid
       RETURNING *`,
      [params.entryId, params.status, params.reviewer.id, params.note?.trim() || null]
    );
    return { entry: this.mapLogbookRow(res.rows[0]) };
  }

  async createDoubt(params: {
    student?: BotUser;
    studentId?: string;
    batchId?: string | null;
    mentorId?: string;
    text: string;
    source?: "dm" | "discussion";
  }): Promise<Doubt | null> {
    const userId = params.student?.id || params.studentId;
    if (!userId) return null;

    // Note: assignment_doubts.user_id references users.id; skip DB insert if anonymous group sender
    if (userId.startsWith("tg_")) {
      return {
        id: newId("dbt_anon"),
        studentId: userId,
        mentorId: params.mentorId || "",
        batchId: params.batchId || null,
        text: params.text.trim(),
        source: params.source || "discussion",
        reply: null,
        replyType: null,
        replyFileId: null,
        status: "OPEN",
        createdAt: new Date().toISOString(),
        answeredAt: null,
      };
    }

    const taggedText =
      params.source === "discussion" ? `[#doubt] ${params.text.trim()}` : params.text.trim();
    const id = newId("dbt");
    const res = await this.pool.query(
      `INSERT INTO public.assignment_doubts
         (id, user_id, lesson_id, question_numbers, doubt_text, status, created_at, updated_at)
       VALUES ($1, $2, 'general-mentor', '[]'::jsonb, $3, 'OPEN', NOW(), NOW())
       RETURNING *`,
      [id, userId, taggedText]
    );
    const mapped = await this.mapDoubtRow(res.rows[0]);
    if (params.mentorId) mapped.mentorId = params.mentorId;
    if (params.batchId) mapped.batchId = params.batchId;
    return mapped;
  }

  async getDoubtById(doubtId: string): Promise<Doubt | undefined> {
    const res = await this.pool.query(
      `SELECT * FROM public.assignment_doubts WHERE id = $1 LIMIT 1`,
      [doubtId]
    );
    return res.rows[0] ? this.mapDoubtRow(res.rows[0]) : undefined;
  }

  async listStudentDoubts(studentId: string): Promise<Doubt[]> {
    const res = await this.pool.query(
      `SELECT * FROM public.assignment_doubts
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 10`,
      [studentId]
    );
    return Promise.all(res.rows.map((r) => this.mapDoubtRow(r)));
  }

  async listOpenDoubtsForReviewer(reviewer: BotUser): Promise<Doubt[]> {
    const res = await this.pool.query(
      `SELECT * FROM public.assignment_doubts WHERE status = 'OPEN' ORDER BY created_at ASC LIMIT 30`
    );
    const mapped = await Promise.all(res.rows.map((r) => this.mapDoubtRow(r)));
    if (reviewer.role === "ADMIN") return mapped;
    return mapped.filter((d) => d.mentorId === reviewer.id);
  }

  async replyToDoubt(params: {
    doubtId: string;
    reviewer: BotUser;
    reply: string;
    replyType?: ReplyMediaType;
    replyFileId?: string | null;
  }): Promise<{ doubt: Doubt } | { error: string }> {
    const existing = await this.getDoubtById(params.doubtId);
    if (!existing) return { error: "Doubt not found." };
    if (params.reviewer.role === "MENTOR" && existing.mentorId && existing.mentorId !== params.reviewer.id) {
      return { error: "Forbidden: This doubt belongs to another mentor." };
    }

    const storedReply =
      params.replyType && params.replyType !== "text"
        ? `[Sent via Telegram as ${params.replyType.toUpperCase()}] ${params.reply}`.trim()
        : params.reply.trim();

    const res = await this.pool.query(
      `UPDATE public.assignment_doubts
       SET admin_reply = $2, status = 'RESOLVED', resolved_at = NOW(), updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [params.doubtId, storedReply]
    );
    const mapped = await this.mapDoubtRow(res.rows[0]);
    mapped.replyType = params.replyType || "text";
    mapped.replyFileId = params.replyFileId || null;
    return { doubt: mapped };
  }

  private async hydrateAssignment(row: any): Promise<Assignment> {
    const subRes = await this.pool.query(
      `SELECT student_id, proof_url, note, submitted_at
       FROM public.telegram_bot_assignment_submissions
       WHERE assignment_id = $1`,
      [row.id]
    );
    return {
      id: row.id,
      batchId: row.batch_id,
      title: row.title,
      description: row.description,
      dueAt: new Date(row.due_at).toISOString(),
      createdBy: row.created_by,
      createdAt: new Date(row.created_at).toISOString(),
      reminded24h: Boolean(row.reminded_24h),
      reminded3h: Boolean(row.reminded_3h),
      submissions: subRes.rows.map((s) => ({
        studentId: s.student_id,
        proofUrl: s.proof_url || null,
        note: s.note || null,
        submittedAt: new Date(s.submitted_at).toISOString(),
      })),
    };
  }

  async listAssignmentsForBatch(batchId: string): Promise<Assignment[]> {
    const res = await this.pool.query(
      `SELECT * FROM public.telegram_bot_assignments WHERE batch_id = $1 ORDER BY due_at ASC`,
      [batchId]
    );
    return Promise.all(res.rows.map((r) => this.hydrateAssignment(r)));
  }

  async listAllAssignments(): Promise<Assignment[]> {
    const res = await this.pool.query(
      `SELECT * FROM public.telegram_bot_assignments ORDER BY due_at ASC`
    );
    return Promise.all(res.rows.map((r) => this.hydrateAssignment(r)));
  }

  async getAssignmentById(assignmentId: string): Promise<Assignment | undefined> {
    const res = await this.pool.query(
      `SELECT * FROM public.telegram_bot_assignments WHERE id = $1 LIMIT 1`,
      [assignmentId]
    );
    return res.rows[0] ? this.hydrateAssignment(res.rows[0]) : undefined;
  }

  async createAssignment(params: {
    batchId: string;
    title: string;
    description: string;
    dueAt: string;
    createdBy: string;
  }): Promise<Assignment> {
    const id = newId("asg");
    const res = await this.pool.query(
      `INSERT INTO public.telegram_bot_assignments (id, batch_id, title, description, due_at, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5::timestamptz, $6, NOW())
       RETURNING *`,
      [id, params.batchId, params.title.trim(), params.description.trim(), params.dueAt, params.createdBy]
    );
    return this.hydrateAssignment(res.rows[0]);
  }

  async submitAssignment(params: {
    assignmentId: string;
    studentId: string;
    proofUrl?: string | null;
    note?: string | null;
  }): Promise<Assignment | null> {
    const existing = await this.getAssignmentById(params.assignmentId);
    if (!existing) return null;
    await this.pool.query(
      `INSERT INTO public.telegram_bot_assignment_submissions (assignment_id, student_id, proof_url, note, submitted_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (assignment_id, student_id) DO UPDATE
         SET proof_url = COALESCE(EXCLUDED.proof_url, public.telegram_bot_assignment_submissions.proof_url),
             note = COALESCE(EXCLUDED.note, public.telegram_bot_assignment_submissions.note),
             submitted_at = NOW()`,
      [params.assignmentId, params.studentId, params.proofUrl || null, params.note || null]
    );
    return (await this.getAssignmentById(params.assignmentId)) || null;
  }

  async markAssignmentReminded(assignmentId: string, window: "24h" | "3h"): Promise<void> {
    const col = window === "24h" ? "reminded_24h" : "reminded_3h";
    await this.pool.query(
      `UPDATE public.telegram_bot_assignments SET ${col} = true WHERE id = $1`,
      [assignmentId]
    );
  }

  async hasClassReminderBeenSent(key: string): Promise<boolean> {
    const res = await this.pool.query(
      `SELECT 1 FROM public.telegram_reminder_state WHERE key = $1 LIMIT 1`,
      [key]
    );
    return res.rows.length > 0;
  }

  async markClassReminderSent(key: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.telegram_reminder_state (key, sent_at) VALUES ($1, NOW()) ON CONFLICT DO NOTHING`,
      [key]
    );
  }

  async getLastWeeklyNudgeKey(): Promise<string | null> {
    const res = await this.pool.query(
      `SELECT key FROM public.telegram_reminder_state WHERE key LIKE 'weekly:%' ORDER BY sent_at DESC LIMIT 1`
    );
    return res.rows[0]?.key ? String(res.rows[0].key).slice(7) : null;
  }

  async setLastWeeklyNudgeKey(key: string): Promise<void> {
    await this.markClassReminderSent(`weekly:${key}`);
  }

  async recordNotice(params: {
    sender: BotUser;
    title: string;
    body: string;
    targetBatchIds: string[];
    pinned: boolean;
  }): Promise<Notice> {
    const id = newId("ntc");
    await this.pool.query(
      `INSERT INTO public.notices (id, sender_id, sender_role, title, body, priority, target_roles, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, ARRAY['STUDENT']::text[], true, NOW(), NOW())`,
      [
        id,
        params.sender.id,
        params.sender.rawRole || params.sender.role,
        params.title.trim().slice(0, 200),
        params.body.trim().slice(0, 5000),
        params.pinned ? "IMPORTANT" : "NORMAL",
      ]
    ).catch(() => {});

    return {
      id,
      title: params.title.trim(),
      body: params.body.trim(),
      senderId: params.sender.id,
      senderName: params.sender.name,
      senderRole: params.sender.role,
      targetBatchIds: params.targetBatchIds,
      pinned: params.pinned,
      createdAt: new Date().toISOString(),
    };
  }

  async recordInvite(params: {
    batchId: string;
    studentId?: string | null;
    inviteLink: string;
    createdBy: string;
  }): Promise<InviteRecord> {
    const id = newId("inv");
    const res = await this.pool.query(
      `INSERT INTO public.telegram_invites (id, batch_id, student_id, invite_link, created_by, revoked, created_at)
       VALUES ($1, $2, $3, $4, $5, false, NOW())
       RETURNING id, batch_id AS "batchId", student_id AS "studentId", invite_link AS "inviteLink",
                 created_by AS "createdBy", revoked, created_at AS "createdAt"`,
      [id, params.batchId, params.studentId || null, params.inviteLink, params.createdBy]
    );
    return {
      ...res.rows[0],
      createdAt: new Date(res.rows[0].createdAt).toISOString(),
    };
  }

  async getUnlinkedTracker(channelIds?: string[]): Promise<UnlinkedTracker> {
    const [mentors, students] = await Promise.all([
      this.listUsersByRole("MENTOR"),
      this.listUsersByRole("STUDENT"),
    ]);
    const batchesRes = await this.pool.query(
      `SELECT id, name, mentor_id, telegram_channel_id, telegram_channel_title, join_request_link
       FROM public.internship_batches`
    );
    const filterSet = channelIds && channelIds.length > 0 ? new Set(channelIds) : null;
    const allBatches = batchesRes.rows as Array<{
      id: string;
      name: string;
      mentor_id: string | null;
      telegram_channel_id: string | null;
      telegram_channel_title: string | null;
      join_request_link: string | null;
    }>;
    const batchMap = new Map(allBatches.map((r) => [r.id, r]));

    const collectChannels = (bs: typeof allBatches) => {
      const names = new Set<string>();
      const links = new Set<string>();
      for (const b of bs) {
        if (b.telegram_channel_id) {
          names.add(b.telegram_channel_title || b.telegram_channel_id);
        }
        if (b.join_request_link) {
          links.add(b.join_request_link);
        }
      }
      return {
        channelNames: Array.from(names),
        verifiedLinks: Array.from(links),
      };
    };

    const unlinkedMentors = mentors
      .filter((m) => !m.telegramChatId)
      .map((m) => {
        const mBatches = allBatches.filter((b) => b.mentor_id === m.id);
        const matched = filterSet
          ? mBatches.filter((b) => b.telegram_channel_id && filterSet.has(b.telegram_channel_id))
          : mBatches;
        if (filterSet && matched.length === 0) return null;
        const { channelNames, verifiedLinks } = collectChannels(matched);
        return {
          id: m.id,
          name: m.name,
          phone: m.phone,
          batchCount: matched.length,
          channelNames,
          verifiedLinks,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const unlinkedStudents = students
      .filter((s) => !s.telegramChatId)
      .map((s) => {
        const sBatches = s.batchIds
          .map((id) => batchMap.get(id))
          .filter((b): b is NonNullable<typeof b> => Boolean(b));
        const matched = filterSet
          ? sBatches.filter((b) => b.telegram_channel_id && filterSet.has(b.telegram_channel_id))
          : sBatches;
        if (filterSet && matched.length === 0) return null;
        const { channelNames, verifiedLinks } = collectChannels(matched);
        return {
          id: s.id,
          name: s.name,
          phone: s.phone,
          rollNumber: s.rollNumber,
          batchNames: matched.map((b) => b.name),
          channelNames,
          verifiedLinks,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return {
      mentors: unlinkedMentors,
      students: unlinkedStudents,
    };
  }

  async getChannelSchedule(channelId: string): Promise<ChannelSchedule | null> {
    const res = await this.pool.query(
      `SELECT channel_id, days_of_week, time_ist, custom_message, enabled
       FROM public.telegram_channel_schedules
       WHERE channel_id = $1`,
      [channelId]
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      channelId: r.channel_id,
      daysOfWeek: Array.isArray(r.days_of_week) ? r.days_of_week.map(Number) : [1, 3, 5],
      timeIst: r.time_ist || "18:00",
      customMessage: r.custom_message || null,
      enabled: Boolean(r.enabled),
    };
  }

  async listChannelSchedules(): Promise<ChannelSchedule[]> {
    const res = await this.pool.query(
      `SELECT channel_id, days_of_week, time_ist, custom_message, enabled
       FROM public.telegram_channel_schedules`
    );
    return res.rows.map((r) => ({
      channelId: r.channel_id,
      daysOfWeek: Array.isArray(r.days_of_week) ? r.days_of_week.map(Number) : [1, 3, 5],
      timeIst: r.time_ist || "18:00",
      customMessage: r.custom_message || null,
      enabled: Boolean(r.enabled),
    }));
  }

  async upsertChannelSchedule(schedule: ChannelSchedule): Promise<ChannelSchedule> {
    await this.pool.query(
      `INSERT INTO public.telegram_channel_schedules
         (channel_id, days_of_week, time_ist, custom_message, enabled, updated_at)
       VALUES ($1, $2::jsonb, $3, $4, $5, NOW())
       ON CONFLICT (channel_id) DO UPDATE SET
         days_of_week = EXCLUDED.days_of_week,
         time_ist = EXCLUDED.time_ist,
         custom_message = EXCLUDED.custom_message,
         enabled = EXCLUDED.enabled,
         updated_at = NOW()`,
      [
        schedule.channelId,
        JSON.stringify(schedule.daysOfWeek),
        schedule.timeIst,
        schedule.customMessage || null,
        schedule.enabled,
      ]
    );
    return schedule;
  }

  async getBotSetting<T = any>(key: string): Promise<T | null> {
    const res = await this.pool.query(
      `SELECT value FROM public.telegram_bot_settings WHERE key = $1`,
      [key]
    );
    return res.rows[0] ? (res.rows[0].value as T) : null;
  }

  async setBotSetting<T = any>(key: string, value: T): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.telegram_bot_settings (key, value, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, JSON.stringify(value)]
    );
  }

  async getBatchHealth(batchId: string): Promise<BatchHealthSnapshot | null> {
    const batch = await this.getBatchById(batchId);
    if (!batch) return null;
    const [mentor, students, entries, assignments] = await Promise.all([
      batch.mentorId ? this.findUserById(batch.mentorId) : Promise.resolve(undefined),
      this.listStudentsInBatch(batchId),
      this.listLogbooksForBatch(batchId),
      this.listAssignmentsForBatch(batchId),
    ]);

    const openDoubtsRes = await this.pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM public.assignment_doubts d
       WHERE d.status = 'OPEN'
         AND EXISTS (
           SELECT 1 FROM public.internship_batch_members bm
           WHERE bm.user_id = d.user_id AND bm.batch_id = $1
         )`,
      [batchId]
    );

    const cutoff = new Date(Date.now() - 7 * 86400 * 1000).toISOString().slice(0, 10);
    const inactiveStudentIds = students
      .filter((s) => !entries.some((e) => e.userId === s.id && e.entryDate >= cutoff))
      .map((s) => s.id);

    const sum = computeSummary(entries);
    const now = Date.now();
    return {
      batch,
      mentorName: mentor?.name || batch.mentorId || "Unassigned",
      studentCount: students.length,
      linkedStudentCount: students.filter((s) => Boolean(s.telegramChatId)).length,
      pendingLogbooks: sum.pendingCount,
      verifiedLogbooks: sum.verifiedCount,
      revisionLogbooks: sum.revisionCount,
      totalHours: sum.totalHours,
      verifiedHours: sum.verifiedHours,
      openDoubts: Number(openDoubtsRes.rows[0]?.cnt || 0),
      upcomingAssignments: assignments.filter((a) => new Date(a.dueAt).getTime() >= now).length,
      inactiveStudentIds,
    };
  }

  async getOpsSummary(): Promise<OpsSummary> {
    const bRes = await this.pool.query(`SELECT id FROM public.internship_batches ORDER BY created_at DESC`);
    const [batches, allStudents, mentors, openDoubtsRes] = await Promise.all([
      Promise.all(bRes.rows.map((r) => this.getBatchHealth(r.id))),
      this.listUsersByRole("STUDENT"),
      this.listUsersByRole("MENTOR"),
      this.pool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.assignment_doubts WHERE status = 'OPEN'`),
    ]);

    const validBatches = batches.filter((b): b is BatchHealthSnapshot => Boolean(b));
    const mentorBacklog = mentors
      .map((m) => {
        const mBatches = validBatches.filter((b) => b.batch.mentorId === m.id);
        return {
          mentorId: m.id,
          mentorName: m.name,
          pendingCount: mBatches.reduce((s, b) => s + b.pendingLogbooks, 0),
          openDoubts: mBatches.reduce((s, b) => s + b.openDoubts, 0),
          batchCount: mBatches.length,
        };
      })
      .sort((a, b) => b.pendingCount + b.openDoubts - (a.pendingCount + a.openDoubts));

    const linkedStudents = allStudents.filter((s) => Boolean(s.telegramChatId)).length;
    return {
      totalBatches: validBatches.length,
      linkedChannels: validBatches.filter((b) => Boolean(b.batch.telegramChannelId)).length,
      unlinkedBatches: validBatches.filter((b) => !b.batch.telegramChannelId).length,
      linkedDiscussionGroups: validBatches.filter((b) => Boolean(b.batch.telegramDiscussionGroupId)).length,
      totalStudents: allStudents.length,
      linkedStudents,
      unlinkedStudents: allStudents.length - linkedStudents,
      totalMentors: mentors.length,
      linkedMentors: mentors.filter((m) => Boolean(m.telegramChatId)).length,
      totalPendingLogbooks: validBatches.reduce((s, b) => s + b.pendingLogbooks, 0),
      totalOpenDoubts: Number(openDoubtsRes.rows[0]?.cnt || 0),
      mentorBacklog,
      batches: validBatches,
    };
  }
}
