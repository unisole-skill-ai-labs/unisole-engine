import crypto from "crypto";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "../db";
import {
  enrollments,
  liveAttendanceRecords,
  liveAttendanceSessions,
  pathways,
  users,
} from "../db/schema";

export interface AttendanceRecordInput {
  studentId: string;
  rawName?: string | null;
  cleanedName?: string | null;
  status?: "PRESENT" | "ABSENT" | "LATE";
  firstSeenAt?: string | null;
  attendedDurationSeconds?: number;
  attendedPercentage?: number;
}

export interface SaveAttendanceSessionInput {
  pathwayId?: string;
  title: string;
  meetingCode?: string | null;
  sessionDate: string;
  durationSeconds?: number;
  sourceFileName?: string | null;
  sourceFormat?: "CSV" | "PDF";
  totalParticipantsRaw?: number;
  matchedCount?: number;
  unmatchedCount?: number;
  markAbsentForMissing?: boolean;
  records: AttendanceRecordInput[];
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
}

export const attendanceService = {
  async resolvePathwayContext(pathwayKey = "cs-agentic") {
    const key = (pathwayKey || "cs-agentic").trim();
    const allPathways = await db
      .select({
        id: pathways.id,
        title: pathways.title,
        slug: pathways.slug,
        status: pathways.status,
      })
      .from(pathways);

    const matched = allPathways.filter((p) => {
      if (p.id === key || p.slug === key) return true;
      if (key === "cs-agentic" && /ai\s*agent/i.test(p.title || "")) return true;
      return false;
    });

    const primary =
      matched[0] ||
      allPathways.find((p) => /ai\s*agent/i.test(p.title || "")) ||
      allPathways[0] || {
        id: key,
        title: "AI Agent Engineering",
        slug: key,
        status: "PUBLISHED",
      };

    const candidateIds = Array.from(
      new Set([key, primary.id, primary.slug, ...matched.map((m) => m.id), ...matched.map((m) => m.slug)].filter(Boolean))
    ) as string[];

    return { primary, candidateIds, allPathways };
  },

  async getEnrolledStudents(pathwayKey = "cs-agentic") {
    const { primary, candidateIds, allPathways } = await this.resolvePathwayContext(pathwayKey);

    const rows = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        phone: users.phone,
        collegeName: users.collegeName,
        enrolledAt: enrollments.enrolledAt,
      })
      .from(enrollments)
      .innerJoin(users, eq(enrollments.userId, users.id))
      .where(
        and(
          eq(enrollments.status, "ACTIVE"),
          eq(users.isActive, true),
          or(
            inArray(enrollments.pathwayId, candidateIds),
            inArray(enrollments.itemId, candidateIds)
          )
        )
      );

    // Deduplicate in case a student has multiple enrollment aliases for the same pathway
    const seen = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!seen.has(row.id)) {
        seen.set(row.id, row);
      }
    }

    const students = Array.from(seen.values()).sort((a, b) =>
      (a.name || "").localeCompare(b.name || "")
    );

    return {
      pathway: primary,
      pathways: allPathways,
      students,
    };
  },

  async listSessions(pathwayKey?: string) {
    let whereClause: any = undefined;
    if (pathwayKey) {
      const { candidateIds } = await this.resolvePathwayContext(pathwayKey);
      whereClause = inArray(liveAttendanceSessions.pathwayId, candidateIds);
    }

    const sessions = await db
      .select()
      .from(liveAttendanceSessions)
      .where(whereClause)
      .orderBy(desc(liveAttendanceSessions.sessionDate), desc(liveAttendanceSessions.createdAt));

    if (sessions.length === 0) return [];

    const sessionIds = sessions.map((s) => s.id);
    const statsRows = await db
      .select({
        sessionId: liveAttendanceRecords.sessionId,
        presentCount: sql<number>`count(*) filter (where ${liveAttendanceRecords.status} = 'PRESENT')::int`,
        lateCount: sql<number>`count(*) filter (where ${liveAttendanceRecords.status} = 'LATE')::int`,
        absentCount: sql<number>`count(*) filter (where ${liveAttendanceRecords.status} = 'ABSENT')::int`,
        avgPercentage: sql<number>`coalesce(round(avg(${liveAttendanceRecords.attendedPercentage}) filter (where ${liveAttendanceRecords.status} != 'ABSENT')), 0)::int`,
      })
      .from(liveAttendanceRecords)
      .where(inArray(liveAttendanceRecords.sessionId, sessionIds))
      .groupBy(liveAttendanceRecords.sessionId);

    const statsMap = new Map(statsRows.map((r) => [r.sessionId, r]));

    return sessions.map((s) => {
      const st = statsMap.get(s.id);
      return {
        ...s,
        presentCount: st?.presentCount ?? s.matchedCount,
        lateCount: st?.lateCount ?? 0,
        absentCount: st?.absentCount ?? 0,
        avgAttendedPercentage: st?.avgPercentage ?? 0,
      };
    });
  },

  async getSessionDetail(sessionId: string) {
    const [session] = await db
      .select()
      .from(liveAttendanceSessions)
      .where(eq(liveAttendanceSessions.id, sessionId))
      .limit(1);

    if (!session) return null;

    const records = await db
      .select({
        id: liveAttendanceRecords.id,
        sessionId: liveAttendanceRecords.sessionId,
        pathwayId: liveAttendanceRecords.pathwayId,
        studentId: liveAttendanceRecords.studentId,
        rawName: liveAttendanceRecords.rawName,
        cleanedName: liveAttendanceRecords.cleanedName,
        status: liveAttendanceRecords.status,
        firstSeenAt: liveAttendanceRecords.firstSeenAt,
        attendedDurationSeconds: liveAttendanceRecords.attendedDurationSeconds,
        attendedPercentage: liveAttendanceRecords.attendedPercentage,
        studentName: users.name,
        studentEmail: users.email,
        studentPhone: users.phone,
        collegeName: users.collegeName,
      })
      .from(liveAttendanceRecords)
      .innerJoin(users, eq(liveAttendanceRecords.studentId, users.id))
      .where(eq(liveAttendanceRecords.sessionId, sessionId));

    records.sort((a, b) => {
      if (a.status === "ABSENT" && b.status !== "ABSENT") return 1;
      if (a.status !== "ABSENT" && b.status === "ABSENT") return -1;
      return (b.attendedPercentage || 0) - (a.attendedPercentage || 0);
    });

    return { session, records };
  },

  async saveSession(input: SaveAttendanceSessionInput, uploadedBy?: string | null) {
    const pathwayKey = input.pathwayId || "cs-agentic";
    const { pathway, students } = await this.getEnrolledStudents(pathwayKey);
    const canonicalPathwayId = pathway.slug || pathway.id || pathwayKey;

    const sessionId = makeId("attsess");
    const parsedDate = new Date(input.sessionDate);
    const sessionDateIso = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    // Deduplicate incoming records by studentId (keep highest attendedPercentage)
    const byStudent = new Map<string, AttendanceRecordInput>();
    for (const rec of input.records || []) {
      if (!rec.studentId) continue;
      const existing = byStudent.get(rec.studentId);
      if (
        !existing ||
        (rec.attendedPercentage ?? 0) > (existing.attendedPercentage ?? 0)
      ) {
        byStudent.set(rec.studentId, rec);
      }
    }

    const matchedCount = Array.from(byStudent.values()).filter(
      (r) => (r.status || "PRESENT") !== "ABSENT"
    ).length;

    await db.insert(liveAttendanceSessions).values({
      id: sessionId,
      pathwayId: canonicalPathwayId,
      title: input.title.trim(),
      meetingCode: input.meetingCode?.trim() || null,
      sessionDate: sessionDateIso,
      durationSeconds: Math.max(0, Math.round(input.durationSeconds || 0)),
      sourceFileName: input.sourceFileName || null,
      sourceFormat: input.sourceFormat === "PDF" ? "PDF" : "CSV",
      totalParticipantsRaw: Math.max(0, Math.round(input.totalParticipantsRaw || byStudent.size)),
      matchedCount,
      unmatchedCount: Math.max(0, Math.round(input.unmatchedCount || 0)),
      uploadedBy: uploadedBy || null,
    });

    const rowsToInsert: Array<typeof liveAttendanceRecords.$inferInsert> = [];

    for (const [studentId, rec] of byStudent.entries()) {
      rowsToInsert.push({
        id: makeId("attrec"),
        sessionId,
        pathwayId: canonicalPathwayId,
        studentId,
        rawName: rec.rawName || null,
        cleanedName: rec.cleanedName || null,
        status: rec.status || "PRESENT",
        firstSeenAt: rec.firstSeenAt || null,
        attendedDurationSeconds: Math.max(0, Math.round(rec.attendedDurationSeconds || 0)),
        attendedPercentage: Math.min(100, Math.max(0, Math.round(rec.attendedPercentage || 0))),
      });
    }

    if (input.markAbsentForMissing !== false) {
      for (const student of students) {
        if (!byStudent.has(student.id)) {
          rowsToInsert.push({
            id: makeId("attrec"),
            sessionId,
            pathwayId: canonicalPathwayId,
            studentId: student.id,
            rawName: null,
            cleanedName: student.name || null,
            status: "ABSENT",
            firstSeenAt: null,
            attendedDurationSeconds: 0,
            attendedPercentage: 0,
          });
        }
      }
    }

    if (rowsToInsert.length > 0) {
      await db.insert(liveAttendanceRecords).values(rowsToInsert);
    }

    return this.getSessionDetail(sessionId);
  },

  async deleteSession(sessionId: string) {
    const deleted = await db
      .delete(liveAttendanceSessions)
      .where(eq(liveAttendanceSessions.id, sessionId))
      .returning({ id: liveAttendanceSessions.id });
    return deleted.length > 0;
  },

  async getStudentAttendance(studentId: string, pathwayKey?: string) {
    let whereClause: any = eq(liveAttendanceRecords.studentId, studentId);
    if (pathwayKey) {
      const { candidateIds } = await this.resolvePathwayContext(pathwayKey);
      whereClause = and(
        eq(liveAttendanceRecords.studentId, studentId),
        inArray(liveAttendanceRecords.pathwayId, candidateIds)
      );
    }

    const records = await db
      .select({
        id: liveAttendanceRecords.id,
        sessionId: liveAttendanceRecords.sessionId,
        pathwayId: liveAttendanceRecords.pathwayId,
        status: liveAttendanceRecords.status,
        firstSeenAt: liveAttendanceRecords.firstSeenAt,
        attendedDurationSeconds: liveAttendanceRecords.attendedDurationSeconds,
        attendedPercentage: liveAttendanceRecords.attendedPercentage,
        title: liveAttendanceSessions.title,
        meetingCode: liveAttendanceSessions.meetingCode,
        sessionDate: liveAttendanceSessions.sessionDate,
        sessionDurationSeconds: liveAttendanceSessions.durationSeconds,
      })
      .from(liveAttendanceRecords)
      .innerJoin(
        liveAttendanceSessions,
        eq(liveAttendanceRecords.sessionId, liveAttendanceSessions.id)
      )
      .where(whereClause)
      .orderBy(desc(liveAttendanceSessions.sessionDate));

    const totalSessions = records.length;
    const presentCount = records.filter((r) => r.status === "PRESENT").length;
    const lateCount = records.filter((r) => r.status === "LATE").length;
    const absentCount = records.filter((r) => r.status === "ABSENT").length;
    const attendedSessions = presentCount + lateCount;
    const attendanceRate =
      totalSessions > 0 ? Math.round((attendedSessions / totalSessions) * 100) : 0;

    const attendedPctSum = records
      .filter((r) => r.status !== "ABSENT")
      .reduce((sum, r) => sum + (r.attendedPercentage || 0), 0);
    const avgAttendedPercentage =
      attendedSessions > 0 ? Math.round(attendedPctSum / attendedSessions) : 0;

    const totalAttendedSeconds = records.reduce(
      (sum, r) => sum + (r.attendedDurationSeconds || 0),
      0
    );

    return {
      summary: {
        totalSessions,
        presentCount,
        lateCount,
        absentCount,
        attendanceRate,
        avgAttendedPercentage,
        totalAttendedSeconds,
      },
      records,
    };
  },
};
