import assert from "node:assert/strict";
import http from "node:http";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";

// Ensure test env points to throwaway local DB if provided
process.env.OTP_PROVIDER = "MOCK";
process.env.PASSWORD_LOGIN_ENABLED = "true";
process.env.TEMP_PASSWORD_TTL_HOURS = "168";

import express from "express";
import { authRouter } from "../routes/auth";
import { adminRouter } from "../routes/admin";
import { errorHandler } from "../middleware/error-handler";
import { db, pool } from "../db";
import { initializeDatabase } from "../db/init";
import { authAuditLogs, users } from "../db/schema";
import { JWT_SECRET } from "../middleware/auth";
import { validatePasswordPolicy, generateTemporaryPassword } from "../services/password.service";

function makeToken(user: { id: string; phone: string; role: string; name?: string }, iatOffsetSec = 0) {
  const nowSec = Math.floor(Date.now() / 1000) + iatOffsetSec;
  return jwt.sign(
    {
      id: user.id,
      phone: user.phone,
      role: user.role,
      name: user.name || "Test User",
      iat: nowSec,
    },
    JWT_SECRET,
    { expiresIn: "1h" }
  );
}

async function reqJson(baseUrl: string, method: string, path: string, body?: any, token?: string) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, body: json };
}

async function run() {
  // 1. Unit checks for password policy & generator
  const gen = generateTemporaryPassword(10);
  assert.equal(gen.length, 10);
  assert.equal(/[01OIl]/.test(gen), false, "Must use unambiguous alphabet");

  assert.throws(() => validatePasswordPolicy("short1", { phone: "9876543210", name: "Test" }));
  assert.throws(() => validatePasswordPolicy("onlyletters", { phone: "9876543210", name: "Test" }));
  assert.throws(() => validatePasswordPolicy("12345678", { phone: "9876543210", name: "Test" }));
  assert.throws(() => validatePasswordPolicy("password123", { phone: "9876543210", name: "Test" }));
  assert.throws(() => validatePasswordPolicy("a9876543210b", { phone: "9876543210", name: "Test" }));
  assert.throws(() => validatePasswordPolicy("Aarav999", { phone: "9876543210", name: "Aarav" }));
  assert.equal(validatePasswordPolicy("ValidPass99!", { phone: "9876543210", name: "Aarav" }), "ValidPass99!");

  // 2. Idempotent migration check
  await initializeDatabase();
  await initializeDatabase();

  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRouter);
  app.use("/api/admin", adminRouter);
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

  const testStudentId = `usr_pwd_test_${Date.now()}`;
  const testAdminId = `usr_adm_test_${Date.now()}`;
  const testMentorId = `usr_mnt_test_${Date.now()}`;
  const testPhone = `99900${String(Date.now()).slice(-5)}`;
  const unknownPhone = `99800${String(Date.now()).slice(-5)}`;

  try {
    // Seed synthetic test users
    await db.insert(users).values([
      {
        id: testStudentId,
        phone: testPhone,
        name: "Phase Two Student",
        role: "STUDENT",
        isActive: true,
      },
      {
        id: testAdminId,
        phone: `99700${String(Date.now()).slice(-5)}`,
        name: "Phase Two Admin",
        role: "ADMIN",
        isActive: true,
      },
      {
        id: testMentorId,
        phone: `99600${String(Date.now()).slice(-5)}`,
        name: "Phase Two Mentor",
        role: "MENTOR",
        isActive: true,
      },
    ]);

    const adminToken = makeToken({ id: testAdminId, phone: "9970000001", role: "ADMIN" });
    const superAdminToken = makeToken({ id: testAdminId, phone: "9970000001", role: "SUPER_ADMIN" });
    const mentorToken = makeToken({ id: testMentorId, phone: "9960000001", role: "MENTOR" });
    const studentSelfToken = makeToken({ id: testStudentId, phone: testPhone, role: "STUDENT" });

    // 3. GET /api/auth/methods + kill switch
    const mOn = await reqJson(baseUrl, "GET", "/api/auth/methods");
    assert.equal(mOn.status, 200);
    assert.deepEqual(mOn.body, { otpEnabled: true, passwordLoginEnabled: true });
    assert.ok(mOn.headers.get("cache-control")?.includes("max-age="));

    process.env.PASSWORD_LOGIN_ENABLED = "false";
    const mOff = await reqJson(baseUrl, "GET", "/api/auth/methods");
    assert.deepEqual(mOff.body, { otpEnabled: true, passwordLoginEnabled: false });
    const disabledLogin = await reqJson(baseUrl, "POST", "/api/auth/password-login", {
      phone: testPhone,
      password: "Anything123",
    });
    assert.equal(disabledLogin.status, 503);
    process.env.PASSWORD_LOGIN_ENABLED = "true";

    // 4. Role checks (SUPER_ADMIN & ADMIN allowed; MENTOR & STUDENT 403)
    const mentorAttempt = await reqJson(baseUrl, "POST", `/api/admin/students/${testStudentId}/password`, {}, mentorToken);
    assert.equal(mentorAttempt.status, 403);
    const studentAttempt = await reqJson(baseUrl, "POST", `/api/admin/students/${testStudentId}/password`, {}, studentSelfToken);
    assert.equal(studentAttempt.status, 403);

    // 5. Admin sets temp password (ADMIN)
    const setRes = await reqJson(baseUrl, "POST", `/api/admin/students/${testStudentId}/password`, {}, adminToken);
    assert.equal(setRes.status, 200);
    assert.equal(setRes.body.studentId, testStudentId);
    assert.equal(setRes.body.temporaryPassword.length, 10);
    assert.equal(setRes.body.mustChangePassword, true);
    assert.ok(setRes.body.expiresAt);
    const tempPwd = setRes.body.temporaryPassword;

    // 6. Password status metadata never leaks hash or password
    const statusRes = await reqJson(baseUrl, "GET", `/api/admin/students/${testStudentId}/password-status`, undefined, superAdminToken);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.hasPassword, true);
    assert.equal(statusRes.body.mustChangePassword, true);
    assert.equal(statusRes.body.isLocked, false);
    assert.equal(JSON.stringify(statusRes.body).includes(tempPwd), false);
    assert.equal(JSON.stringify(statusRes.body).includes("$2"), false);

    // 7. Wrong password vs unknown phone: identical response & timing class
    const t0 = Date.now();
    const wrongKnown = await reqJson(baseUrl, "POST", "/api/auth/password-login", {
      phone: testPhone,
      password: "WrongPassword99",
    });
    const knownMs = Date.now() - t0;

    const t1 = Date.now();
    const wrongUnknown = await reqJson(baseUrl, "POST", "/api/auth/password-login", {
      phone: unknownPhone,
      password: "WrongPassword99",
    });
    const unknownMs = Date.now() - t1;

    assert.equal(wrongKnown.status, 401);
    assert.equal(wrongUnknown.status, 401);
    assert.equal(wrongKnown.body.error, "Invalid phone number or password");
    assert.equal(wrongUnknown.body.error, "Invalid phone number or password");
    assert.ok(unknownMs >= 15, `Unknown phone should still run bcrypt compare (${unknownMs}ms vs ${knownMs}ms)`);

    // 8. Lockout after 5 failures (both known and unknown)
    for (let i = 0; i < 4; i++) {
      await reqJson(baseUrl, "POST", "/api/auth/password-login", { phone: testPhone, password: "WrongPassword99" });
      await reqJson(baseUrl, "POST", "/api/auth/password-login", { phone: unknownPhone, password: "WrongPassword99" });
    }
    const lockedKnown = await reqJson(baseUrl, "POST", "/api/auth/password-login", { phone: testPhone, password: tempPwd });
    const lockedUnknown = await reqJson(baseUrl, "POST", "/api/auth/password-login", { phone: unknownPhone, password: "WrongPassword99" });
    assert.equal(lockedKnown.status, 429);
    assert.equal(lockedUnknown.status, 429);
    assert.match(lockedKnown.body.error, /^Too many attempts\. Try again in \d+ minutes\.$/);
    assert.match(lockedUnknown.body.error, /^Too many attempts\. Try again in \d+ minutes\.$/);

    // 9. Admin unlock
    const unlockRes = await reqJson(baseUrl, "POST", `/api/admin/students/${testStudentId}/unlock`, {}, adminToken);
    assert.equal(unlockRes.status, 200);
    assert.equal(unlockRes.body.unlocked, true);

    // 10. Temp password login + SSO handoff
    const loginRes = await reqJson(baseUrl, "POST", "/api/auth/password-login", {
      phone: testPhone,
      password: tempPwd,
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.mustChangePassword, true);
    assert.ok(loginRes.body.token);
    assert.ok(loginRes.body.refreshToken);

    const ssoCreate = await reqJson(baseUrl, "POST", "/api/auth/sso/create", {}, loginRes.body.token);
    assert.equal(ssoCreate.status, 200);
    assert.ok(ssoCreate.body.code);
    const ssoExchange = await reqJson(baseUrl, "POST", "/api/auth/sso/exchange", { code: ssoCreate.body.code });
    assert.equal(ssoExchange.status, 200);
    assert.equal(ssoExchange.body.user.id, testStudentId);

    // 11. Expired temporary password: wrong pwd -> generic 401, right pwd -> expired
    await db
      .update(users)
      .set({ passwordExpiresAt: new Date(Date.now() - 60_000).toISOString() })
      .where(eq(users.id, testStudentId));
    const expWrong = await reqJson(baseUrl, "POST", "/api/auth/password-login", {
      phone: testPhone,
      password: "WrongPassword99",
    });
    assert.equal(expWrong.status, 401);
    assert.equal(expWrong.body.error, "Invalid phone number or password");

    const expRight = await reqJson(baseUrl, "POST", "/api/auth/password-login", {
      phone: testPhone,
      password: tempPwd,
    });
    assert.equal(expRight.status, 401);
    assert.equal(expRight.body.code, "TEMP_PASSWORD_EXPIRED");

    // 12. Change password + old token invalidation
    const oldToken = makeToken({ id: testStudentId, phone: testPhone, role: "STUDENT" }, -10);
    const oldRefresh = jwt.sign(
      { id: testStudentId, iat: Math.floor(Date.now() / 1000) - 10 },
      process.env.JWT_REFRESH_SECRET || "unisole-refresh-secret-key",
      { expiresIn: "1h" }
    );

    const changeRes = await reqJson(
      baseUrl,
      "POST",
      "/api/auth/change-password",
      { newPassword: "NewStrongPass99" },
      loginRes.body.token
    );
    assert.equal(changeRes.status, 200);
    assert.equal(changeRes.body.mustChangePassword, false);
    assert.ok(changeRes.body.token);

    const oldMe = await reqJson(baseUrl, "GET", "/api/auth/me", undefined, oldToken);
    assert.equal(oldMe.status, 401, "Old access token issued before password_updated_at must be rejected");
    const oldRefRes = await reqJson(baseUrl, "POST", "/api/auth/refresh", { refreshToken: oldRefresh });
    assert.equal(oldRefRes.status, 401, "Old refresh token issued before password_updated_at must be rejected");

    const newMe = await reqJson(baseUrl, "GET", "/api/auth/me", undefined, changeRes.body.token);
    assert.equal(newMe.status, 200);
    assert.equal(newMe.body.hasPassword, true);

    // 12b. Forced change clears passwordExpiresAt and mustChangePassword in DB so new password never expires
    const [afterChangeRow] = await db
      .select({ mustChangePassword: users.mustChangePassword, passwordExpiresAt: users.passwordExpiresAt })
      .from(users)
      .where(eq(users.id, testStudentId));
    assert.equal(afterChangeRow.mustChangePassword, false);
    assert.equal(afterChangeRow.passwordExpiresAt, null, "New password must never expire after forced change");

    // 12c. Student who has a password can still log in with OTP (with SSO), and password remains valid
    const otpWithPwdSend = await reqJson(baseUrl, "POST", "/api/auth/send-otp", { phone: testPhone, channel: "SMS" });
    assert.equal(otpWithPwdSend.status, 200);
    const otpWithPwdVerify = await reqJson(baseUrl, "POST", "/api/auth/verify-otp", { phone: testPhone, otp: "1234" });
    assert.equal(otpWithPwdVerify.status, 200);
    assert.ok(otpWithPwdVerify.body.token);
    const otpSsoCreate = await reqJson(baseUrl, "POST", "/api/auth/sso/create", {}, otpWithPwdVerify.body.token);
    assert.equal(otpSsoCreate.status, 200);
    const otpSsoEx = await reqJson(baseUrl, "POST", "/api/auth/sso/exchange", { code: otpSsoCreate.body.code });
    assert.equal(otpSsoEx.status, 200);
    const pwdStillWorks = await reqJson(baseUrl, "POST", "/api/auth/password-login", {
      phone: testPhone,
      password: "NewStrongPass99",
    });
    assert.equal(pwdStillWorks.status, 200);

    // 12d. Failed-password lockout affects ONLY password login, never OTP
    await db
      .update(users)
      .set({ failedLoginCount: 5, lockedUntil: new Date(Date.now() + 10 * 60_000).toISOString() })
      .where(eq(users.id, testStudentId));
    const pwdBlocked = await reqJson(baseUrl, "POST", "/api/auth/password-login", {
      phone: testPhone,
      password: "NewStrongPass99",
    });
    assert.equal(pwdBlocked.status, 429);
    const otpDuringLockSend = await reqJson(baseUrl, "POST", "/api/auth/send-otp", { phone: testPhone, channel: "SMS" });
    assert.equal(otpDuringLockSend.status, 200);
    const otpDuringLockVerify = await reqJson(baseUrl, "POST", "/api/auth/verify-otp", { phone: testPhone, otp: "1234" });
    assert.equal(otpDuringLockVerify.status, 200);
    await reqJson(baseUrl, "POST", `/api/admin/students/${testStudentId}/unlock`, {}, adminToken);

    // 13. Bulk password cap (> 100) & valid bulk
    const overCapIds = Array.from({ length: 101 }, (_, i) => `id_${i}`);
    const bulkCapRes = await reqJson(
      baseUrl,
      "POST",
      "/api/admin/students/bulk-password",
      { studentIds: overCapIds },
      adminToken
    );
    assert.equal(bulkCapRes.status, 400);

    const bulkOkRes = await reqJson(
      baseUrl,
      "POST",
      "/api/admin/students/bulk-password",
      { studentIds: [testStudentId] },
      adminToken
    );
    assert.equal(bulkOkRes.status, 200);
    assert.equal(bulkOkRes.body.count, 1);
    assert.equal(bulkOkRes.body.items[0].temporaryPassword.length, 10);

    // 14. Clear password & confirm student with no admin-set password cannot set one via change-password (403)
    const clearRes = await reqJson(baseUrl, "DELETE", `/api/admin/students/${testStudentId}/password`, undefined, adminToken);
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.body.cleared, true);

    const otpNoPwdSend = await reqJson(baseUrl, "POST", "/api/auth/send-otp", { phone: testPhone, channel: "SMS" });
    assert.equal(otpNoPwdSend.status, 200);
    const otpNoPwdVerify = await reqJson(baseUrl, "POST", "/api/auth/verify-otp", { phone: testPhone, otp: "1234" });
    assert.equal(otpNoPwdVerify.status, 200);
    const selfSetAttempt = await reqJson(
      baseUrl,
      "POST",
      "/api/auth/change-password",
      { newPassword: "StudentSelfSet99" },
      otpNoPwdVerify.body.token
    );
    assert.equal(selfSetAttempt.status, 403, "Student without admin-set password must be forbidden from setting one");

    // 15. OTP login still works
    const otpSend = await reqJson(baseUrl, "POST", "/api/auth/send-otp", { phone: testPhone, channel: "SMS" });
    assert.equal(otpSend.status, 200);
    assert.equal(otpSend.body.success, true);
    const otpVerify = await reqJson(baseUrl, "POST", "/api/auth/verify-otp", { phone: testPhone, otp: "1234" });
    assert.equal(otpVerify.status, 200);
    assert.ok(otpVerify.body.token);

    // 16. Audit logs written without secrets
    const auditRows = await db
      .select()
      .from(authAuditLogs)
      .where(eq(authAuditLogs.targetUserId, testStudentId));
    assert.ok(auditRows.length >= 4, "Expected multiple audit log rows for test student");
    const serializedAudit = JSON.stringify(auditRows);
    assert.equal(serializedAudit.includes("NewStrongPass99"), false);
    assert.equal(serializedAudit.includes(tempPwd), false);

    console.log("PASS: phase2-password-login.test.ts");
  } finally {
    await db.delete(authAuditLogs).where(eq(authAuditLogs.targetUserId, testStudentId)).catch(() => {});
    await db.delete(users).where(eq(users.id, testStudentId)).catch(() => {});
    await db.delete(users).where(eq(users.id, testAdminId)).catch(() => {});
    await db.delete(users).where(eq(users.id, testMentorId)).catch(() => {});
    server.close();
    await pool.end();
  }
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
