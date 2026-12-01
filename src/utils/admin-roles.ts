import { sql } from "drizzle-orm";
import { db } from "../db";

export function extractUserRoles(user: any): string[] {
  if (!user) return [];
  return Array.from(
    new Set(
      [
        user.role,
        ...(Array.isArray(user.roles) ? user.roles : []),
        ...(Array.isArray(user.metadata?.roles) ? user.metadata.roles : []),
      ]
        .filter(Boolean)
        .map((r) => String(r).toUpperCase())
    )
  );
}

export function isFullAdminRoles(roles: string[]): boolean {
  const upper = roles.map((r) => String(r).toUpperCase());
  return upper.includes("SUPER_ADMIN") || upper.includes("ADMIN");
}

export function canAccessSubmissionsRoles(roles: string[]): boolean {
  const upper = roles.map((r) => String(r).toUpperCase());
  return isFullAdminRoles(upper) || upper.includes("MENTOR");
}

export function isMentorScopedReviewer(roles: string[]): boolean {
  const upper = roles.map((r) => String(r).toUpperCase());
  return upper.includes("MENTOR") && !isFullAdminRoles(upper);
}

export async function isActiveMenteeOf(mentorUserId: string, studentUserId: string): Promise<boolean> {
  if (!mentorUserId || !studentUserId) return false;
  const res = await db.execute(sql`
    SELECT 1 FROM mentor_mentees mm
    JOIN mentors m ON m.id = mm.mentor_id
    WHERE mm.mentee_id = ${studentUserId}
      AND m.user_id = ${mentorUserId}
      AND mm.status = 'ACTIVE'
    LIMIT 1
  `);
  return (res.rows?.length || 0) > 0;
}

export function notTestAccountSql(userAlias = "u") {
  const u = sql.raw(userAlias);
  return sql`NOT (
    COALESCE(${u}.phone, '') LIKE '%999999%'
    OR COALESCE(${u}.phone, '') LIKE '%123456%'
    OR LOWER(COALESCE(${u}.email, '')) LIKE '%test@%'
    OR LOWER(COALESCE(${u}.email, '')) LIKE '%example.com%'
    OR LOWER(COALESCE(${u}.name, '')) LIKE '%test user%'
    OR LOWER(COALESCE(${u}.name, '')) LIKE '%sample%'
    OR COALESCE(${u}.metadata->>'is_test', 'false') = 'true'
    OR COALESCE(${u}.metadata->>'test', 'false') = 'true'
  )`;
}
