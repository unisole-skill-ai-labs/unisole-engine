import { pool } from "../../db";
import { ForbiddenError, NotFoundError } from "../../errors";
import type { CustomRequest } from "../../middleware/auth";

export const ADMIN_ROLES = [
  "SUPER_ADMIN",
  "ADMIN",
  "PROGRAM_MANAGER",
  "COURSE_MANAGER",
] as const;

export const MENTOR_ROLES = [
  "MENTOR",
  "SUPERVISOR",
  "FACULTY_SUPERVISOR",
  "COLLEGE_COORDINATOR",
] as const;

export const STAFF_ROLES = [...ADMIN_ROLES, ...MENTOR_ROLES] as const;

export function getUserRoles(user?: CustomRequest["user"]): string[] {
  if (!user) return [];
  const secondary = Array.isArray((user as any).roles)
    ? (user as any).roles
    : Array.isArray((user as any).metadata?.roles)
    ? (user as any).metadata.roles
    : [];
  return Array.from(
    new Set(
      [user.role, ...secondary]
        .filter(Boolean)
        .map((r) => String(r).toUpperCase())
    )
  );
}

export function isAdminUser(user?: CustomRequest["user"]): boolean {
  const roles = getUserRoles(user);
  return roles.some((r) => (ADMIN_ROLES as readonly string[]).includes(r));
}

export async function assertBatchAccess(
  user: CustomRequest["user"],
  batchId: string
): Promise<{ id: string; mentorId: string | null; supervisorId: string | null; pathwayId: string | null }> {
  const res = await pool.query<{
    id: string;
    mentor_id: string | null;
    supervisor_id: string | null;
    pathway_id: string | null;
  }>(
    `SELECT id, mentor_id, supervisor_id, pathway_id
     FROM public.internship_batches
     WHERE id = $1
     LIMIT 1`,
    [batchId]
  );
  const row = res.rows[0];
  if (!row) {
    throw new NotFoundError("Batch not found.");
  }
  if (!isAdminUser(user)) {
    const uid = user?.id;
    if (!uid || (row.mentor_id !== uid && row.supervisor_id !== uid)) {
      throw new ForbiddenError("You do not have access to this batch.");
    }
  }
  return {
    id: row.id,
    mentorId: row.mentor_id,
    supervisorId: row.supervisor_id,
    pathwayId: row.pathway_id,
  };
}

export async function assertStudentInBatch(
  studentUserId: string,
  batchId: string
): Promise<void> {
  const res = await pool.query(
    `SELECT 1 FROM public.internship_batch_members
     WHERE batch_id = $1 AND user_id = $2
     LIMIT 1`,
    [batchId, studentUserId]
  );
  if (!res.rows[0]) {
    throw new ForbiddenError("Student is not a member of this batch.");
  }
}
