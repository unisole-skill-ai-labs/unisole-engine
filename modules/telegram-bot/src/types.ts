export type UserRole = "ADMIN" | "MENTOR" | "STUDENT";

export type LogbookActivityType = "THEORY" | "PRACTICAL" | "FIELD_WORK";

export type LogbookStatus = "DRAFT" | "SUBMITTED" | "VERIFIED" | "NEEDS_REVISION";

export type DoubtStatus = "OPEN" | "ANSWERED";

export type ReplyMediaType = "text" | "voice" | "photo" | "document";

export const LOGBOOK_PART_TARGETS: Record<LogbookActivityType, number> = {
  THEORY: 30,
  PRACTICAL: 30,
  FIELD_WORK: 60,
};

export const LOGBOOK_TOTAL_TARGET = 120;

export const PART_LABELS: Record<LogbookActivityType, string> = {
  THEORY: "Part A · Theory",
  PRACTICAL: "Part B · Practical",
  FIELD_WORK: "Part C · Field Work",
};

export interface BotUser {
  id: string;
  name: string;
  phone: string;
  email?: string | null;
  role: UserRole;
  rawRole?: string;
  rollNumber?: string | null;
  collegeName?: string | null;
  telegramUserId?: number | null;
  telegramChatId?: number | null;
  telegramUsername?: string | null;
  batchIds: string[];
  mentorId?: string | null;
}

export interface Batch {
  id: string;
  name: string;
  pathwayId?: string | null;
  pathwayTitle: string;
  collegeId?: string | null;
  collegeName: string;
  mentorId: string;
  capacity: number;
  scheduleText: string;
  classDays?: number[];
  classTimeIst?: string | null;
  meetingLink: string;
  status: "ACTIVE" | "DRAFT" | "COMPLETED" | "ARCHIVED";
  telegramChannelId?: string | null;
  telegramChannelTitle?: string | null;
  joinRequestLink?: string | null;
  telegramDiscussionGroupId?: string | null;
  telegramDiscussionGroupTitle?: string | null;
  pinnedSummaryMessageId?: number | null;
}

export interface LogbookEntry {
  id: string;
  userId: string;
  pathwayId?: string | null;
  batchId: string | null;
  weekNumber: number;
  entryDate: string;
  activityType: LogbookActivityType;
  hoursCompleted: number;
  summary: string;
  proofUrl: string | null;
  status: LogbookStatus;
  reviewerNote: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface Doubt {
  id: string;
  studentId: string;
  mentorId: string;
  batchId: string | null;
  text: string;
  source?: "dm" | "discussion";
  reply: string | null;
  replyType?: ReplyMediaType | null;
  replyFileId?: string | null;
  status: DoubtStatus;
  createdAt: string;
  answeredAt: string | null;
}

export interface Assignment {
  id: string;
  batchId: string;
  title: string;
  description: string;
  dueAt: string;
  createdBy: string;
  createdAt: string;
  submissions: Array<{
    studentId: string;
    proofUrl?: string | null;
    note?: string | null;
    submittedAt: string;
  }>;
  reminded24h?: boolean;
  reminded3h?: boolean;
}

export interface Notice {
  id: string;
  title: string;
  body: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  targetBatchIds: string[];
  pinned: boolean;
  createdAt: string;
}

export interface LogbookSummary {
  totalHours: number;
  verifiedHours: number;
  pendingCount: number;
  revisionCount: number;
  verifiedCount: number;
  targetHours: number;
  progressPct: number;
  byPart: Record<LogbookActivityType, { totalHours: number; verifiedHours: number; targetHours: number }>;
}

export interface BatchHealthSnapshot {
  batch: Batch;
  mentorName: string;
  studentCount: number;
  linkedStudentCount: number;
  pendingLogbooks: number;
  verifiedLogbooks: number;
  revisionLogbooks: number;
  totalHours: number;
  verifiedHours: number;
  openDoubts: number;
  upcomingAssignments: number;
  inactiveStudentIds: string[];
}

export interface OpsSummary {
  totalBatches: number;
  linkedChannels: number;
  unlinkedBatches: number;
  linkedDiscussionGroups: number;
  totalStudents: number;
  linkedStudents: number;
  unlinkedStudents: number;
  totalMentors: number;
  linkedMentors: number;
  totalPendingLogbooks: number;
  totalOpenDoubts: number;
  mentorBacklog: Array<{ mentorId: string; mentorName: string; pendingCount: number; openDoubts: number; batchCount: number }>;
  batches: BatchHealthSnapshot[];
}

export interface InviteRecord {
  id: string;
  batchId: string;
  studentId?: string | null;
  inviteLink: string;
  createdBy: string;
  createdAt: string;
  revoked: boolean;
}

export interface PendingJoinRequest {
  telegramUserId: number;
  userChatId: number;
  batchId: string;
  channelId: string;
  requestedAt: string;
}

export interface ChannelSchedule {
  channelId: string;
  daysOfWeek: number[]; // 0=Sun..6=Sat
  timeIst: string; // HH:mm 24h
  customMessage?: string | null;
  enabled: boolean;
}

export interface WeeklyNudgeConfig {
  enabled: boolean;
  dayOfWeek: number; // 0=Sun..6=Sat (default 6=Sat)
  timeIst: string; // HH:mm 24h (default "10:00")
  minHours: number; // default 6
}

export interface AssignmentReminderConfig {
  enabled: boolean;
  firstHoursBefore: number; // default 24
  secondHoursBefore: number; // default 3
}

export interface UnlinkedTracker {
  mentors: Array<{
    id: string;
    name: string;
    phone: string;
    batchCount: number;
    channelNames: string[];
    verifiedLinks: string[];
  }>;
  students: Array<{
    id: string;
    name: string;
    phone: string;
    rollNumber?: string | null;
    batchNames: string[];
    channelNames: string[];
    verifiedLinks: string[];
  }>;
}
