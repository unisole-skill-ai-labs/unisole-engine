import type { LogbookActivityType } from "../types";

export type PendingFlow =
  | { kind: "idle" }
  | { kind: "logbook_week"; part: LogbookActivityType }
  | { kind: "logbook_hours"; part: LogbookActivityType; weekNumber: number }
  | { kind: "logbook_summary"; part: LogbookActivityType; weekNumber: number; hours: number }
  | {
      kind: "logbook_proof";
      part: LogbookActivityType;
      weekNumber: number;
      hours: number;
      summary: string;
    }
  | { kind: "student_doubt" }
  | { kind: "assignment_submit"; assignmentId: string }
  | { kind: "revision_note"; entryId: string }
  | { kind: "doubt_reply"; doubtId: string }
  | { kind: "notice_text"; batchIds: string[]; pin: boolean }
  | { kind: "notice_confirm"; batchIds: string[]; pin: boolean; title: string; body: string }
  | { kind: "link_channel"; batchId: string }
  | { kind: "link_discussion"; batchId: string }
  | { kind: "bulk_csv"; batchId: string }
  | { kind: "new_assignment"; batchIds: string[]; label?: string }
  | { kind: "class_remind_time"; channelId: string; page: number }
  | { kind: "class_remind_msg"; channelId: string; page: number }
  | { kind: "weekly_nudge_time" }
  | { kind: "weekly_nudge_hours" }
  | { kind: "asg_reminder_hours"; which: "first" | "second" }
  | { kind: "ping_mentor_msg" };

export interface SessionData {
  flow: PendingFlow;
  broadcastSelectedBatchIds: string[];
  broadcastPin: boolean;
  broadcastMode: "channel" | "batch";
  broadcastPage: number;
  unlinkedSelectedChannelIds: string[];
  unlinkedPage: number;
  pingSelectedMentorIds: string[];
  pingPage: number;
  pingCustomMessage: string | null;
  vjSelectedChannelIds: string[];
  vjPage: number;
  adminViewMode: "ADMIN" | "MENTOR";
  autoClean: boolean;
  cleanableMessageIds: number[];
}

export function createInitialSession(): SessionData {
  return {
    flow: { kind: "idle" },
    broadcastSelectedBatchIds: [],
    broadcastPin: false,
    broadcastMode: "channel",
    broadcastPage: 0,
    unlinkedSelectedChannelIds: [],
    unlinkedPage: 0,
    pingSelectedMentorIds: [],
    pingPage: 0,
    pingCustomMessage: null,
    vjSelectedChannelIds: [],
    vjPage: 0,
    adminViewMode: "ADMIN",
    autoClean: false,
    cleanableMessageIds: [],
  };
}
