import { Response } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, pool } from "../db";
import { authAuditLogs, enrollments, users } from "../db/schema";
import { asyncHandler } from "../middleware/async-handler";
import { CustomRequest } from "../middleware/auth";
import { getClientIp } from "../middleware/rate-limiter";
import { NotFoundError, ValidationError } from "../errors";
import {
  generateTemporaryPassword,
  hashPassword,
  logAuthAudit,
  resolvePasswordExpiry,
  validatePasswordPolicy,
} from "../services/password.service";

const MAX_BULK_PASSWORD_COUNT = 100;

export const adminStudentPasswordController = {
  setTempPassword: asyncHandler(async (req: CustomRequest, res: Response) => {
    const { id } = req.params;
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    const target = rows[0];
    if (!target) {
      throw new NotFoundError("Student not found");
    }
    if (target.role !== "STUDENT") {
      throw new ValidationError("Passwords can only be managed here for STUDENT accounts");
    }

    const body = req.body || {};
    const mode: "generate" | "custom" =
      body.mode === "custom" || (body.mode === undefined && typeof body.password === "string")
        ? "custom"
        : "generate";
    if (body.mode !== undefined && body.mode !== "generate" && body.mode !== "custom") {
      throw new ValidationError("Invalid mode. Allowed values: generate, custom.");
    }

    const mustChangePassword = Boolean(body.mustChangeOnFirstLogin);
    const { option: expiryOption, expiresAt } = resolvePasswordExpiry(body.expiry);

    const plaintext =
      mode === "custom"
        ? validatePasswordPolicy(body.password, { phone: target.phone })
        : generateTemporaryPassword(10);

    const passwordHash = await hashPassword(plaintext);
    const nowIso = new Date().toISOString();

    await db
      .update(users)
      .set({
        password: passwordHash,
        mustChangePassword,
        passwordUpdatedAt: nowIso,
        passwordExpiresAt: expiresAt,
        failedLoginCount: 0,
        lockedUntil: null,
        updatedAt: nowIso,
      })
      .where(eq(users.id, target.id));

    await logAuthAudit({
      actorUserId: req.user?.id || null,
      targetUserId: target.id,
      action: `ADMIN_SET_PWD:${mode}:mc=${mustChangePassword ? 1 : 0}:exp=${expiryOption}`,
      ip: getClientIp(req),
    });

    if (mode === "custom") {
      res.status(200).json({
        studentId: target.id,
        mode: "custom",
        expiresAt,
        mustChangePassword,
      });
      return;
    }

    res.status(200).json({
      studentId: target.id,
      mode: "generate",
      password: plaintext,
      temporaryPassword: plaintext,
      expiresAt,
      mustChangePassword,
    });
  }),

  bulkSetTempPasswords: asyncHandler(async (req: CustomRequest, res: Response) => {
    const body = req.body || {};
    if (body.password !== undefined || body.mode === "custom") {
      throw new ValidationError("Bulk password generation does not allow custom passwords");
    }

    const { studentIds, activeEnrolledOnly } = body;
    if (!Array.isArray(studentIds) || studentIds.length === 0) {
      throw new ValidationError("studentIds must be a non-empty array");
    }
    const uniqueIds = Array.from(new Set(studentIds.map((x: any) => String(x).trim()).filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new ValidationError("studentIds must contain valid IDs");
    }
    if (uniqueIds.length > MAX_BULK_PASSWORD_COUNT) {
      throw new ValidationError(`Bulk password generation is capped at ${MAX_BULK_PASSWORD_COUNT} students per request`);
    }

    const mustChangePassword = Boolean(body.mustChangeOnFirstLogin);
    const { option: expiryOption, expiresAt } = resolvePasswordExpiry(body.expiry);

    let eligible = await db
      .select({
        id: users.id,
        name: users.name,
        phone: users.phone,
        role: users.role,
      })
      .from(users)
      .where(and(inArray(users.id, uniqueIds), eq(users.role, "STUDENT")));

    if (activeEnrolledOnly === true && eligible.length > 0) {
      const activeRows = await db
        .select({ userId: enrollments.userId })
        .from(enrollments)
        .where(
          and(
            inArray(
              enrollments.userId,
              eligible.map((s) => s.id)
            ),
            eq(enrollments.status, "ACTIVE")
          )
        );
      const activeSet = new Set(activeRows.map((r) => r.userId));
      eligible = eligible.filter((s) => activeSet.has(s.id));
    }

    const nowIso = new Date().toISOString();
    const ip = getClientIp(req);
    const items: Array<{
      studentId: string;
      name: string | null;
      phone: string;
      password: string;
      temporaryPassword: string;
      expiresAt: string | null;
    }> = [];

    for (const student of eligible) {
      const generated = generateTemporaryPassword(10);
      const passwordHash = await hashPassword(generated);

      await db
        .update(users)
        .set({
          password: passwordHash,
          mustChangePassword,
          passwordUpdatedAt: nowIso,
          passwordExpiresAt: expiresAt,
          failedLoginCount: 0,
          lockedUntil: null,
          updatedAt: nowIso,
        })
        .where(eq(users.id, student.id));

      await logAuthAudit({
        actorUserId: req.user?.id || null,
        targetUserId: student.id,
        action: `ADMIN_BULK_PWD:mc=${mustChangePassword ? 1 : 0}:exp=${expiryOption}`,
        ip,
      });

      items.push({
        studentId: student.id,
        name: student.name,
        phone: student.phone,
        password: generated,
        temporaryPassword: generated,
        expiresAt,
      });
    }

    res.status(200).json({
      count: items.length,
      expiresAt,
      mustChangePassword,
      items,
    });
  }),

  clearPassword: asyncHandler(async (req: CustomRequest, res: Response) => {
    const { id } = req.params;
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    const target = rows[0];
    if (!target) {
      throw new NotFoundError("Student not found");
    }
    if (target.role !== "STUDENT") {
      throw new ValidationError("Passwords can only be managed here for STUDENT accounts");
    }

    const nowIso = new Date().toISOString();
    await db
      .update(users)
      .set({
        password: null,
        mustChangePassword: false,
        passwordUpdatedAt: nowIso,
        passwordExpiresAt: null,
        failedLoginCount: 0,
        lockedUntil: null,
        updatedAt: nowIso,
      })
      .where(eq(users.id, target.id));

    await logAuthAudit({
      actorUserId: req.user?.id || null,
      targetUserId: target.id,
      action: "ADMIN_CLEAR_PASSWORD",
      ip: getClientIp(req),
    });

    res.status(200).json({ studentId: target.id, cleared: true });
  }),

  unlockAccount: asyncHandler(async (req: CustomRequest, res: Response) => {
    const { id } = req.params;
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    const target = rows[0];
    if (!target) {
      throw new NotFoundError("Student not found");
    }
    if (target.role !== "STUDENT") {
      throw new ValidationError("Only STUDENT accounts can be unlocked here");
    }

    await db
      .update(users)
      .set({
        failedLoginCount: 0,
        lockedUntil: null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(users.id, target.id));

    await logAuthAudit({
      actorUserId: req.user?.id || null,
      targetUserId: target.id,
      action: "ADMIN_UNLOCK_ACCOUNT",
      ip: getClientIp(req),
    });

    res.status(200).json({ studentId: target.id, unlocked: true });
  }),

  getPasswordStatus: asyncHandler(async (req: CustomRequest, res: Response) => {
    const { id } = req.params;
    const rows = await db
      .select({
        id: users.id,
        role: users.role,
        password: users.password,
        passwordUpdatedAt: users.passwordUpdatedAt,
        mustChangePassword: users.mustChangePassword,
        passwordExpiresAt: users.passwordExpiresAt,
        failedLoginCount: users.failedLoginCount,
        lockedUntil: users.lockedUntil,
      })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);

    const target = rows[0];
    if (!target) {
      throw new NotFoundError("Student not found");
    }
    if (target.role !== "STUDENT") {
      throw new ValidationError("Only STUDENT accounts can be inspected here");
    }

    let lastLoginAt: string | null = null;
    try {
      const loginRow = await db
        .select({ createdAt: authAuditLogs.createdAt })
        .from(authAuditLogs)
        .where(
          and(
            eq(authAuditLogs.targetUserId, target.id),
            eq(authAuditLogs.action, "PASSWORD_LOGIN_SUCCESS")
          )
        )
        .orderBy(desc(authAuditLogs.createdAt))
        .limit(1);
      lastLoginAt = loginRow[0]?.createdAt ?? null;
    } catch {
      lastLoginAt = null;
    }

    const isLocked = Boolean(
      target.lockedUntil && new Date(target.lockedUntil).getTime() > Date.now()
    );

    res.status(200).json({
      studentId: target.id,
      hasPassword: Boolean(target.password),
      passwordUpdatedAt: target.passwordUpdatedAt ?? null,
      mustChangePassword: Boolean(target.mustChangePassword),
      passwordExpiresAt: target.passwordExpiresAt ?? null,
      isLocked,
      lockedUntil: isLocked ? target.lockedUntil : null,
      lastLoginAt,
    });
  }),
};
