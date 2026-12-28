import {
  LOGBOOK_PART_TARGETS,
  LOGBOOK_TOTAL_TARGET,
  type Assignment,
  type Batch,
  type BatchHealthSnapshot,
  type BotUser,
  type ChannelSchedule,
  type Doubt,
  type InviteRecord,
  type LogbookActivityType,
  type LogbookEntry,
  type LogbookSummary,
  type Notice,
  type OpsSummary,
  type PendingJoinRequest,
  type ReplyMediaType,
  type UnlinkedTracker,
  type UserRole,
} from "../types";

export function computeSummary(entries: LogbookEntry[]): LogbookSummary {
  const byPart: LogbookSummary["byPart"] = {
    THEORY: { totalHours: 0, verifiedHours: 0, targetHours: LOGBOOK_PART_TARGETS.THEORY },
    PRACTICAL: { totalHours: 0, verifiedHours: 0, targetHours: LOGBOOK_PART_TARGETS.PRACTICAL },
    FIELD_WORK: { totalHours: 0, verifiedHours: 0, targetHours: LOGBOOK_PART_TARGETS.FIELD_WORK },
  };
  let totalHours = 0;
  let verifiedHours = 0;
  let pendingCount = 0;
  let revisionCount = 0;
  let verifiedCount = 0;

  for (const e of entries) {
    const h = Number(e.hoursCompleted) || 0;
    totalHours += h;
    const part: LogbookActivityType =
      e.activityType === "THEORY" || e.activityType === "FIELD_WORK" ? e.activityType : "PRACTICAL";
    byPart[part].totalHours += h;
    if (e.status === "VERIFIED") {
      verifiedHours += h;
      verifiedCount += 1;
      byPart[part].verifiedHours += h;
    } else if (e.status === "SUBMITTED") {
      pendingCount += 1;
    } else if (e.status === "NEEDS_REVISION") {
      revisionCount += 1;
    }
  }

  for (const p of ["THEORY", "PRACTICAL", "FIELD_WORK"] as const) {
    byPart[p].totalHours = Math.round(byPart[p].totalHours * 100) / 100;
    byPart[p].verifiedHours = Math.round(byPart[p].verifiedHours * 100) / 100;
  }
  totalHours = Math.round(totalHours * 100) / 100;
  verifiedHours = Math.round(verifiedHours * 100) / 100;

  return {
    totalHours,
    verifiedHours,
    pendingCount,
    revisionCount,
    verifiedCount,
    targetHours: LOGBOOK_TOTAL_TARGET,
    progressPct: Math.min(100, Math.round((verifiedHours / LOGBOOK_TOTAL_TARGET) * 100)),
    byPart,
  };
}

export interface BotDataAdapter {
  readonly mode: "postgres";
  findUserByTelegramId(telegramUserId: number): Promise<BotUser | undefined>;
  findUserById(userId: string): Promise<BotUser | undefined>;
  linkTelegramByPhone(params: {
    phone: string;
    telegramUserId: number;
    telegramChatId: number;
    telegramUsername?: string;
  }): Promise<BotUser | null>;
  unlinkTelegramById(telegramUserId: number): Promise<boolean>;
  listUsersByRole(role: UserRole): Promise<BotUser[]>;
  upsertStudentIntoBatch(params: {
    name: string;
    phone: string;
    batchId: string;
    assignedBy?: string;
    rollNumber?: string | null;
    collegeName?: string | null;
  }): Promise<{ user: BotUser; created: boolean } | null>;
  removeStudentFromBatch(
    studentId: string,
    batchId: string
  ): Promise<{ user: BotUser | null; invitesToRevoke: InviteRecord[] }>;
  listBatchesForUser(user: BotUser): Promise<Batch[]>;
  getBatchById(batchId: string): Promise<Batch | undefined>;
  getBatchByChannelId(channelId: string): Promise<Batch | undefined>;
  getBatchByDiscussionGroupId(groupId: string): Promise<Batch | undefined>;
  setBatchJoinRequestLink(batchId: string, link: string): Promise<Batch | null>;
  upsertPendingJoinRequest(req: PendingJoinRequest): Promise<void>;
  listPendingJoinRequestsForUser(telegramUserId: number): Promise<PendingJoinRequest[]>;
  removePendingJoinRequest(telegramUserId: number, channelId: string): Promise<void>;
  createBatch(params: {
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
  }): Promise<Batch>;
  listStudentsInBatch(batchId: string): Promise<BotUser[]>;
  linkBatchChannel(batchId: string, channelId: string, channelTitle?: string): Promise<Batch | null>;
  unlinkBatchChannel(batchId: string): Promise<Batch | null>;
  linkBatchDiscussionGroup(batchId: string, groupId: string, groupTitle?: string): Promise<Batch | null>;
  unlinkBatchDiscussionGroup(batchId: string): Promise<Batch | null>;
  setBatchPinnedMessageId(batchId: string, messageId: number): Promise<void>;
  getStudentEntries(userId: string): Promise<LogbookEntry[]>;
  getStudentSummary(userId: string): Promise<LogbookSummary>;
  getStudentAttendanceStats(userId: string): Promise<{ total: number; present: number; pct: number | null }>;
  getStudentHoursLastDays(userId: string, days: number): Promise<number>;
  createLogbookEntry(params: {
    userId: string;
    batchId: string | null;
    weekNumber?: number;
    activityType: LogbookActivityType;
    hoursCompleted: number;
    summary: string;
    proofUrl?: string | null;
  }): Promise<LogbookEntry>;
  deleteUnverifiedEntry(
    userId: string,
    entryId: string
  ): Promise<{ deleted: true } | { error: string }>;
  getLogbookEntryById(entryId: string): Promise<LogbookEntry | undefined>;
  listPendingLogbooksForReviewer(reviewer: BotUser, batchId?: string): Promise<LogbookEntry[]>;
  listLogbooksForBatch(batchId: string): Promise<LogbookEntry[]>;
  verifyLogbookEntry(params: {
    entryId: string;
    reviewer: BotUser;
    status: "VERIFIED" | "NEEDS_REVISION";
    note?: string | null;
  }): Promise<{ entry: LogbookEntry } | { error: string }>;
  createDoubt(params: {
    student?: BotUser;
    studentId?: string;
    batchId?: string | null;
    mentorId?: string;
    text: string;
    source?: "dm" | "discussion";
  }): Promise<Doubt | null>;
  getDoubtById(doubtId: string): Promise<Doubt | undefined>;
  listStudentDoubts(studentId: string): Promise<Doubt[]>;
  listOpenDoubtsForReviewer(reviewer: BotUser): Promise<Doubt[]>;
  replyToDoubt(params: {
    doubtId: string;
    reviewer: BotUser;
    reply: string;
    replyType?: ReplyMediaType;
    replyFileId?: string | null;
  }): Promise<{ doubt: Doubt } | { error: string }>;
  listAssignmentsForBatch(batchId: string): Promise<Assignment[]>;
  listAllAssignments(): Promise<Assignment[]>;
  getAssignmentById(assignmentId: string): Promise<Assignment | undefined>;
  createAssignment(params: {
    batchId: string;
    title: string;
    description: string;
    dueAt: string;
    createdBy: string;
  }): Promise<Assignment>;
  submitAssignment(params: {
    assignmentId: string;
    studentId: string;
    proofUrl?: string | null;
    note?: string | null;
  }): Promise<Assignment | null>;
  markAssignmentReminded(assignmentId: string, window: "24h" | "3h"): Promise<void>;
  hasClassReminderBeenSent(key: string): Promise<boolean>;
  markClassReminderSent(key: string): Promise<void>;
  getLastWeeklyNudgeKey(): Promise<string | null>;
  setLastWeeklyNudgeKey(key: string): Promise<void>;
  recordNotice(params: {
    sender: BotUser;
    title: string;
    body: string;
    targetBatchIds: string[];
    pinned: boolean;
  }): Promise<Notice>;
  recordInvite(params: {
    batchId: string;
    studentId?: string | null;
    inviteLink: string;
    createdBy: string;
  }): Promise<InviteRecord>;
  getUnlinkedTracker(channelIds?: string[]): Promise<UnlinkedTracker>;
  getChannelSchedule(channelId: string): Promise<ChannelSchedule | null>;
  listChannelSchedules(): Promise<ChannelSchedule[]>;
  upsertChannelSchedule(schedule: ChannelSchedule): Promise<ChannelSchedule>;
  getBotSetting<T = any>(key: string): Promise<T | null>;
  setBotSetting<T = any>(key: string, value: T): Promise<void>;
  getBatchHealth(batchId: string): Promise<BatchHealthSnapshot | null>;
  getOpsSummary(): Promise<OpsSummary>;
}
