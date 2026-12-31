import crypto from "crypto";
import { eq, or, and, ilike, sql } from "drizzle-orm";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { db, pool } from "../db";
import { users, User, colleges, branches } from "../db/schema";
import { HttpError, ValidationError, NotFoundError, UnauthorizedError, ForbiddenError } from "../errors";
import { usersRepository } from "../repositories/users.repository";
import { leadsRepository } from "../repositories/leads.repository";
import { collegesRepository } from "../repositories/colleges.repository";
import { branchesRepository } from "../repositories/branches.repository";
import { presentationsRepository } from "../repositories/presentations.repository";
import { otpService } from "./otp.service";
import {
  isPasswordLoginEnabled,
  verifyPasswordConstantTime,
  hashPassword,
  validatePasswordPolicy,
  logAuthAudit,
} from "./password.service";
import { JWT_SECRET, JWT_REFRESH_SECRET } from "../middleware/auth";
import { toTitleCase, normalizePhone } from "../helpers/formatters";

const LOCKOUT_MAX_FAILURES = 5;
const LOCKOUT_MINUTES = 15;
const unknownPhoneFailures = new Map<string, { count: number; lockedUntil: number | null }>();

function generateTokens(user: {
  id: string;
  phone: string;
  role: string;
  username?: string | null;
  name?: string | null;
  collegeName?: string | null;
  branch?: string | null;
  designation?: string | null;
  departmentId?: string | null;
  metadata?: any;
}) {
  let permissions = (user.metadata && Array.isArray(user.metadata.permissions))
    ? user.metadata.permissions
    : [];

  if (permissions.length === 0) {
    const des = (user.designation || "").toUpperCase();
    const role = (user.role || "").toUpperCase();
    if (role === "SALES" || des.includes("SALES") || des.includes("TELECALL") || des.includes("COUNSEL")) {
      permissions = ["leads:view", "leads:manage"];
    }
  }

  const roles = (user.metadata && Array.isArray((user.metadata as any).roles))
    ? (user.metadata as any).roles
    : [];

  const payload = {
    id: user.id,
    phone: user.phone,
    username: user.username || null,
    role: user.role,
    roles,
    metadata: user.metadata || null,
    name: user.name,
    collegeName: user.collegeName,
    branch: user.branch,
    designation: user.designation || null,
    departmentId: user.departmentId || null,
    permissions,
  };
  const accessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
  const refreshToken = jwt.sign({ id: user.id }, JWT_REFRESH_SECRET, {
    expiresIn: "30d",
  });
  return {
    token: accessToken,
    accessToken,
    refreshToken,
  };
}

export const authService = {
  async adminLogin(body: { username?: string; email?: string; password?: string; phone?: string }) {
    const { username, email, password, phone } = body;
    const loginIdentifier = (username || email || phone || "").trim();
    if (!loginIdentifier) {
      throw new ValidationError("Username is required");
    }
    if (!password || typeof password !== "string" || password.length === 0) {
      throw new ValidationError("Password is required");
    }

    const cleanLower = loginIdentifier.toLowerCase();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(loginIdentifier);
    const whereConditions = [
      sql`LOWER(BTRIM(COALESCE(${users.username}, ''))) = ${cleanLower}`,
      sql`LOWER(BTRIM(COALESCE(${users.email}, ''))) = ${cleanLower}`,
    ];
    if (!loginIdentifier.includes("@")) {
      const compactPhone = loginIdentifier.replace(/[^\d+]/g, "");
      const digitsOnly = loginIdentifier.replace(/\D/g, "");
      if (digitsOnly.length >= 7) {
        whereConditions.push(eq(users.phone, loginIdentifier));
        if (compactPhone && compactPhone !== loginIdentifier) {
          whereConditions.push(eq(users.phone, compactPhone));
        }
        if (digitsOnly.length >= 10) {
          const last10 = digitsOnly.slice(-10);
          whereConditions.push(eq(users.phone, `+91${last10}`));
          whereConditions.push(
            sql`RIGHT(REGEXP_REPLACE(COALESCE(${users.phone}, ''), '\\D', '', 'g'), 10) = ${last10}`
          );
        }
      }
    }
    if (isUuid) {
      whereConditions.push(eq(users.id, loginIdentifier));
    }

    const rows = await db
      .select()
      .from(users)
      .where(or(...whereConditions))
      .limit(10);

    if (rows.length === 0) {
      throw new UnauthorizedError("Invalid username or password");
    }

    const STAFF_ROLES = [
      "SUPER_ADMIN",
      "ADMIN",
      "MEMBER",
      "SALES",
      "MENTOR",
      "SUPERVISOR",
      "FACULTY_SUPERVISOR",
      "COLLEGE_COORDINATOR",
      "COURSE_MANAGER",
      "PROGRAM_MANAGER",
    ];

    const isStaffUser = (u: (typeof rows)[number]) => {
      const roles = [
        u.role,
        ...(Array.isArray((u.metadata as any)?.roles) ? (u.metadata as any).roles : []),
      ];
      return roles.some((r) => STAFF_ROLES.includes(String(r || "").toUpperCase()));
    };

    const priorityScore = (u: (typeof rows)[number]) => {
      const uName = (u.username || "").trim().toLowerCase();
      const uEmail = (u.email || "").trim().toLowerCase();
      let score = 0;
      if (uName && uName === cleanLower) score += 100;
      else if (uEmail && uEmail === cleanLower) score += 50;
      if (u.password) score += 10;
      return score;
    };

    // Filter to active staff accounts with a password set, ordered deterministically so
    // duplicate student/inactive/passwordless rows sharing an email never shadow a mentor account.
    const candidates = rows
      .filter((u) => u.isActive && isStaffUser(u) && Boolean(u.password))
      .sort((a, b) => {
        const diff = priorityScore(b) - priorityScore(a);
        if (diff !== 0) return diff;
        return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
      });

    if (candidates.length === 0) {
      throw new UnauthorizedError("Invalid username or password");
    }

    let matchedUser: (typeof rows)[number] | null = null;
    for (const candidate of candidates) {
      if (!candidate.password) continue;
      let isMatch = false;
      try {
        isMatch = await bcrypt.compare(password, candidate.password);
      } catch {
        isMatch = false;
      }

      // Legacy plaintext migration fallback (auto-upgrade to bcrypt hash on successful login)
      if (!isMatch && candidate.password === password) {
        isMatch = true;
        const newHash = await bcrypt.hash(password, 10);
        await usersRepository.update(candidate.id, { password: newHash });
      }

      if (isMatch) {
        matchedUser = candidate;
        break;
      }
    }

    if (!matchedUser) {
      throw new UnauthorizedError("Invalid username or password");
    }

    const tokens = generateTokens(matchedUser);
    const { password: _p, ...safeUser } = matchedUser;
    return {
      ...tokens,
      user: { ...safeUser, mustChangePassword: Boolean(matchedUser.mustChangePassword) },
      mustChangePassword: Boolean(matchedUser.mustChangePassword),
    };
  },

  async checkUser(body: { phone?: string }) {
    const { phone } = body;
    if (!phone || typeof phone !== "string" || phone.trim().length === 0) {
      throw new ValidationError("Mobile number is required");
    }
    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone) {
      throw new ValidationError("Please provide a valid 10-digit mobile number");
    }

    const clean10Digit = normalizedPhone.slice(-10);
    let user = await usersRepository.getByPhone(normalizedPhone);
    if (!user) {
      user = await usersRepository.getByPhone(clean10Digit);
    }
    if (!user) {
      return { exists: false };
    }

    return {
      exists: true,
      user: {
        id: user.id,
        phone: user.phone,
        name: user.name,
        role: user.role,
        collegeId: user.collegeId,
        collegeName: user.collegeName,
        branch: user.branch,
      },
    };
  },

  async sendOtp(body: { phone?: string; channel?: string }) {
    const { phone, channel } = body;
    if (!phone || typeof phone !== "string" || phone.trim().length === 0) {
      throw new ValidationError("Mobile number is required");
    }
    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone) {
      throw new ValidationError("Please provide a valid 10-digit mobile number");
    }

    const otpChannel = channel === "WHATSAPP" ? ("WHATSAPP" as const) : ("SMS" as const);
    const result = await otpService.sendOtp(normalizedPhone, otpChannel);

    if (!result.success) {
      return result;
    }

    const existingUser = await usersRepository.getByPhone(normalizedPhone);
    return {
      ...result,
      exists: !!existingUser,
      user: existingUser
        ? {
            name: existingUser.name,
            phone: existingUser.phone,
            role: existingUser.role,
          }
        : undefined,
    };
  },

  async login(body: {
    phone?: string;
    username?: string;
    password?: string;
    name?: string;
    college?: string;
    collegeName?: string;
    collegeId?: string;
    branch?: string;
    signupSource?: string;
    source?: string;
    sessionCode?: string;
    sessionId?: string;
    metadata?: Record<string, any>;
  }) {
    if (body.username || (body.password && !body.phone)) {
      return this.adminLogin(body);
    }

    const isRoadshowMode =
      process.env.NODE_ENV !== "production" &&
      (process.env.ROADSHOW_MODE === "true" || process.env.ENABLE_ROADSHOW_LOGIN === "true");

    let isValidPresentationSessionQr = false;
    if (body.signupSource === "SESSION_QR" && typeof body.sessionCode === "string" && body.sessionCode.trim()) {
      try {
        const session = await presentationsRepository.getSessionByCode(body.sessionCode.trim());
        if (session) {
          isValidPresentationSessionQr = true;
        }
      } catch {
        isValidPresentationSessionQr = false;
      }
    }

    if (!isRoadshowMode && !isValidPresentationSessionQr && !(body as any).internalVerified) {
      throw new ValidationError(
        "Direct mobile login without OTP is disabled. Please verify your mobile number with an OTP."
      );
    }

    const {
      phone,
      name,
      college,
      collegeName,
      collegeId,
      branch,
      signupSource,
      source,
      sessionCode,
      sessionId,
      metadata,
    } = body;
    if (!phone || typeof phone !== "string" || phone.trim().length === 0) {
      throw new ValidationError("Mobile number is required");
    }

    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone) {
      throw new ValidationError("Please provide a valid 10-digit mobile number");
    }

    // Look up user by normalized phone (+91...) or raw 10-digit phone
    const clean10Digit = normalizedPhone.slice(-10);
    let user: any = null;
    try {
      user = await usersRepository.getByPhone(normalizedPhone);
      if (!user) {
        user = await usersRepository.getByPhone(clean10Digit);
        if (user) {
          // Upgrade user's phone in DB to normalized E.164 (+91) format
          user = await usersRepository.update(user.id, { phone: normalizedPhone });
        }
      }
    } catch (dbErr: any) {
      if (process.env.NODE_ENV === "production") {
        throw new HttpError(503, "Database service is temporarily unavailable. Please try again shortly.");
      }
      console.warn("[AuthService] Database offline or query issue, serving resilient learner profile:", dbErr?.message || dbErr);
      const isDemoNumber = normalizedPhone.includes("9876543210");
      const fallbackUser: any = {
        id: isDemoNumber ? "usr_aarav_sharma_demo" : `usr_${clean10Digit}`,
        phone: normalizedPhone,
        name: name && name.trim() ? toTitleCase(name) : (isDemoNumber ? "Aarav Sharma" : `Learner ${clean10Digit.slice(-4)}`),
        email: isDemoNumber ? "aarav.sharma@unisole.org" : `learner_${clean10Digit.slice(-4)}@unisole.org`,
        avatar: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=256&q=80",
        collegeName: collegeName || college || "Indian Institute of Information Technology (IIIT)",
        branch: branch || "Computer Science & Engineering (AI/ML)",
        role: "STUDENT",
        isActive: true,
        signupSource: "DEMO_PORTAL",
        metadata: {
          semester: "6th Semester",
          targetRole: "Founding AI Engineer / LLM Architect",
          github: "https://github.com/aarav-sharma-ai",
          linkedin: "https://linkedin.com/in/aarav-sharma",
          bio: "AI Engineer in training building production RAG & Agentic workflows.",
        },
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const tokens = generateTokens(fallbackUser);
      return { ...tokens, user: fallbackUser };
    }

    let resolvedCollegeName = (collegeName || college || "").trim() || null;
    let resolvedBranch = (branch || "").trim() || null;
    let resolvedCollegeId: string | null = (collegeId || "").trim() || null;
    const resolvedSessionCode = (sessionCode || "").trim().toUpperCase() || null;

    // Auto-resolve college by name if collegeId not provided
    if (resolvedCollegeName && !resolvedCollegeId) {
      try {
        const [existingCollege] = await db
          .select()
          .from(colleges)
          .where(ilike(colleges.name, `%${resolvedCollegeName}%`))
          .limit(1);

        if (existingCollege) {
          resolvedCollegeId = existingCollege.id;
          resolvedCollegeName = existingCollege.name;
        } else {
          // Check by keywords e.g. Hydro Engineering / Bandla / Bilaspur
          const [fuzzyCollege] = await db
            .select()
            .from(colleges)
            .where(
              or(
                ilike(colleges.name, "%Hydro%"),
                ilike(colleges.name, "%Bandla%"),
                ilike(colleges.shortName, "%Hydro%"),
                ilike(colleges.shortName, "%Bandla%")
              )
            )
            .limit(1);

          if (fuzzyCollege && resolvedCollegeName.toLowerCase().includes("hydro")) {
            resolvedCollegeId = fuzzyCollege.id;
            resolvedCollegeName = fuzzyCollege.name;
          } else {
            const slug =
              resolvedCollegeName
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/(^-|-$)/g, "")
                .slice(0, 40) + `-${Date.now().toString(36)}`;

            const newCol = await collegesRepository.create({
              name: resolvedCollegeName,
              slug,
              isActive: true,
            });
            if (newCol) {
              resolvedCollegeId = newCol.id;
            }
          }
        }
      } catch (colErr) {
        console.warn("[AuthService] Dynamic college lookup notice:", colErr);
      }
    }

    // Auto-register branch under college if not present
    if (resolvedBranch && resolvedCollegeId) {
      try {
        const [existingBranch] = await db
          .select()
          .from(branches)
          .where(
            and(
              eq(branches.collegeId, resolvedCollegeId),
              ilike(branches.name, resolvedBranch)
            )
          )
          .limit(1);

        if (!existingBranch) {
          const code =
            resolvedBranch
              .toUpperCase()
              .replace(/[^A-Z0-9]/g, "")
              .slice(0, 10) || "GEN";

          await branchesRepository.create({
            name: resolvedBranch,
            code,
            collegeId: resolvedCollegeId,
            isActive: true,
          });
        }
      } catch (brErr) {
        console.warn("[AuthService] Branch creation notice:", brErr);
      }
    }

    // Resolve source attribution: PAMPHLET_QR, SESSION_QR, IAPT, AI_WORKSHOP, PROFESSOR_NETWORK, NON_PAMPHLET
    const rawSource = (signupSource || source || "").trim().toUpperCase();
    let effectiveSource = "NON_PAMPHLET";
    if (rawSource === "PAMPHLET_QR" || rawSource === "PAMPHLET") {
      effectiveSource = "PAMPHLET_QR";
    } else if (rawSource === "SESSION_QR" || rawSource.includes("SESSION") || resolvedSessionCode) {
      effectiveSource = "SESSION_QR";
    } else if (rawSource === "IAPT" || rawSource.includes("IAPT")) {
      effectiveSource = "IAPT";
    } else if (rawSource === "AI_WORKSHOP" || rawSource === "WORKSHOP" || rawSource === "AI_MASTERCLASS") {
      effectiveSource = "AI_WORKSHOP";
    } else if (rawSource === "PROFESSOR_NETWORK" || rawSource === "PROFESSOR" || rawSource === "FACULTY") {
      effectiveSource = "PROFESSOR_NETWORK";
    } else if (rawSource === "NON_PAMPHLET" || rawSource === "DIRECT_WEB" || rawSource === "ORGANIC") {
      effectiveSource = "NON_PAMPHLET";
    } else if (rawSource) {
      effectiveSource = rawSource;
    }

    if (!user) {
      // User doesn't exist -> Create new user with role 'STUDENT'
      const userName =
        name && name.trim() ? toTitleCase(name) : `Learner ${normalizedPhone.slice(-4)}`;

      user = await usersRepository.create({
        phone: normalizedPhone,
        name: userName,
        collegeId: resolvedCollegeId,
        collegeName: resolvedCollegeName,
        branch: resolvedBranch,
        role: "STUDENT",
        isActive: true,
        signupSource: effectiveSource,
        signupSessionCode: resolvedSessionCode,
        signupCollegeId: resolvedCollegeId,
        signupCollegeName: resolvedCollegeName,
        metadata: metadata || {},
      });
    } else if (user.role === "STUDENT") {
      // Only student accounts get lead/signup source attribution and branch updates
      const updateData: Partial<User> = {};
      if (name && name.trim()) {
        const formattedName = toTitleCase(name);
        if (
          !user.name ||
          user.name.startsWith("Learner ") ||
          user.name !== formattedName
        ) {
          updateData.name = formattedName;
        }
      }
      if (resolvedCollegeName && (!user.collegeName || user.collegeName !== resolvedCollegeName)) {
        updateData.collegeName = resolvedCollegeName;
      }
      if (resolvedCollegeId && (!user.collegeId || user.collegeId !== resolvedCollegeId)) {
        updateData.collegeId = resolvedCollegeId;
      }
      if (resolvedBranch && (!user.branch || user.branch !== resolvedBranch)) {
        updateData.branch = resolvedBranch;
      }
      if (resolvedSessionCode && !user.signupSessionCode) {
        updateData.signupSessionCode = resolvedSessionCode;
      }
      if (resolvedCollegeId && !user.signupCollegeId) {
        updateData.signupCollegeId = resolvedCollegeId;
      }
      if (resolvedCollegeName && !user.signupCollegeName) {
        updateData.signupCollegeName = resolvedCollegeName;
      }
      if (metadata && typeof metadata === "object") {
        const prevMeta = (typeof user.metadata === "object" && user.metadata !== null)
          ? (user.metadata as Record<string, any>)
          : {};
        updateData.metadata = { ...prevMeta, ...metadata };
      }
      // If user had default NON_PAMPHLET or none, and joined via specific source like PAMPHLET_QR or SESSION_QR
      if (
        (!user.signupSource || user.signupSource === "NON_PAMPHLET") &&
        effectiveSource !== "NON_PAMPHLET"
      ) {
        updateData.signupSource = effectiveSource;
      }

      if (Object.keys(updateData).length > 0) {
        user = await usersRepository.update(user.id, updateData);
      }
    }
    // Non-student accounts (ADMIN, SUPER_ADMIN, MEMBER) are authenticated cleanly without student modifications.

    // Auto-sync student into CRM Leads
    if (user && user.role === "STUDENT") {
      try {
        await leadsRepository.upsertUserAsLead(user);
      } catch (e) {
        console.error("Auto-sync lead failed on login:", e);
      }
    }

    const tokens = generateTokens(user!);
    return { ...tokens, user };
  },

  async verifyOtp(body: {
    phone?: string;
    otp?: string;
    name?: string;
    college?: string;
    collegeName?: string;
    collegeId?: string;
    branch?: string;
    signupSource?: string;
    source?: string;
    sessionCode?: string;
    sessionId?: string;
    metadata?: Record<string, any>;
  }) {
    const { phone, otp } = body;
    if (!phone || typeof phone !== "string" || phone.trim().length === 0) {
      throw new ValidationError("Mobile number is required");
    }
    if (!otp || typeof otp !== "string" || otp.trim().length === 0) {
      throw new ValidationError("Verification code is required");
    }

    const isValid = await otpService.verifyOtp(phone, otp);
    if (!isValid) {
      throw new ValidationError("Invalid or expired verification code. Please check and try again.");
    }

    return this.login({ ...body, internalVerified: true } as any);
  },

  async refreshToken(body: { refreshToken?: string }) {
    const { refreshToken } = body;

    if (!refreshToken) {
      throw new ValidationError("Refresh token is required");
    }

    try {
      const decoded = jwt.verify(refreshToken, JWT_REFRESH_SECRET) as {
        id: string;
        iat?: number;
      };
      const user = await usersRepository.getById(decoded.id);
      if (!user || user.isActive === false) {
        throw new UnauthorizedError("Account is inactive or no longer exists");
      }
      if (user.passwordUpdatedAt && decoded.iat) {
        const updatedSec = Math.floor(new Date(user.passwordUpdatedAt).getTime() / 1000);
        if (decoded.iat < updatedSec) {
          throw new UnauthorizedError("Session expired due to password change. Please log in again.");
        }
      }

      const tokens = generateTokens(user);
      const { password: _p, ...safeUser } = user;
      return { ...tokens, user: safeUser };
    } catch {
      throw new UnauthorizedError("Invalid or expired refresh token");
    }
  },

  async me(id: string) {
    let user: any = null;
    try {
      user = await usersRepository.getById(id);
      if (user) {
        if (user.isActive === false) {
          throw new UnauthorizedError("Account has been deactivated. Please contact Super Administrator.");
        }
        const tokens = generateTokens(user);
        const { password: _p, ...safeUser } = user;
        return {
          ...safeUser,
          hasPassword: Boolean(user.password),
          token: tokens.token,
          accessToken: tokens.accessToken,
        };
      }
    } catch (e: any) {
      if (e instanceof UnauthorizedError) throw e;
      if (process.env.NODE_ENV === "production") {
        throw new NotFoundError("User not found");
      }
      console.warn("[AuthService] DB query notice in me(), falling back to demo student:", e?.message || e);
    }

    if (process.env.NODE_ENV === "production") {
      throw new NotFoundError("User not found");
    }

    const fallbackUser: any = {
      id: id || "usr_aarav_sharma_demo",
      phone: "+919876543210",
      name: "Aarav Sharma",
      email: "aarav.sharma@unisole.org",
      avatar: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=256&q=80",
      collegeName: "Indian Institute of Information Technology (IIIT)",
      branch: "Computer Science & Engineering (AI/ML)",
      role: "STUDENT",
      isActive: true,
      signupSource: "DEMO_PORTAL",
      metadata: {
        semester: "6th Semester",
        targetRole: "Founding AI Engineer / LLM Architect",
        github: "https://github.com/aarav-sharma-ai",
        linkedin: "https://linkedin.com/in/aarav-sharma",
        bio: "AI Engineer in training building production RAG & Agentic workflows.",
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const tokens = generateTokens(fallbackUser);
    return {
      ...fallbackUser,
      token: tokens.token,
      accessToken: tokens.accessToken,
    };
  },

  async createSsoCode(userId: string): Promise<{ code: string }> {
    if (!userId || typeof userId !== "string" || userId.trim().length === 0) {
      throw new ValidationError("User ID is required");
    }

    const user = await usersRepository.getById(userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedError("Account not found or deactivated");
    }

    const rawCode = crypto.randomBytes(32).toString("base64url");
    const codeHash = crypto.createHash("sha256").update(rawCode).digest("hex");
    const expiresAt = new Date(Date.now() + 60 * 1000).toISOString();
    const id = `sso_${crypto.randomUUID()}`;

    await pool.query(
      `INSERT INTO "public"."sso_codes" ("id", "code_hash", "user_id", "expires_at", "created_at")
       VALUES ($1, $2, $3, $4, NOW())`,
      [id, codeHash, userId, expiresAt]
    );

    return { code: rawCode };
  },

  async exchangeSsoCode(code: string) {
    if (!code || typeof code !== "string" || code.trim().length === 0) {
      throw new UnauthorizedError("Invalid or expired login code");
    }

    const codeHash = crypto.createHash("sha256").update(code.trim()).digest("hex");

    // Atomic update: only marks used if currently unused and not expired
    const result = await pool.query(
      `UPDATE "public"."sso_codes"
       SET "used_at" = NOW()
       WHERE "code_hash" = $1
         AND "used_at" IS NULL
         AND "expires_at" > NOW()
       RETURNING "user_id"`,
      [codeHash]
    );

    if (!result.rows || result.rows.length === 0) {
      throw new UnauthorizedError("Invalid or expired login code");
    }

    const userId = result.rows[0].user_id;
    const user = await usersRepository.getById(userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedError("Invalid or expired login code");
    }

    // Clean up expired codes asynchronously
    pool.query(`DELETE FROM "public"."sso_codes" WHERE "expires_at" < NOW() - INTERVAL '1 hour'`)
      .catch((err) => console.warn("[AuthService] SSO cleanup notice:", err?.message || err));

    const tokens = generateTokens(user);
    return {
      ...tokens,
      user,
    };
  },

  getMethods() {
    return {
      otpEnabled: true,
      passwordLoginEnabled: isPasswordLoginEnabled(),
      passwordNoForcedChange: true,
    };
  },

  async passwordLogin(
    body: { phone?: string; password?: string },
    ip?: string
  ) {
    if (!isPasswordLoginEnabled()) {
      throw new HttpError(
        503,
        "Password login is currently disabled.",
        undefined,
        "PASSWORD_LOGIN_DISABLED"
      );
    }

    const { phone, password } = body;
    if (!phone || typeof phone !== "string" || !password || typeof password !== "string") {
      throw new ValidationError("Phone number and password are required");
    }

    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone) {
      throw new ValidationError("Please provide a valid 10-digit mobile number");
    }

    const clean10Digit = normalizedPhone.slice(-10);
    let user = await usersRepository.getByPhone(normalizedPhone);
    if (!user) {
      user = await usersRepository.getByPhone(clean10Digit);
    }

    const isEligibleStudent = Boolean(
      user && user.role === "STUDENT" && user.isActive !== false && user.password
    );

    if (!isEligibleStudent || !user) {
      const state = unknownPhoneFailures.get(clean10Digit);
      if (state?.lockedUntil && state.lockedUntil > Date.now()) {
        await verifyPasswordConstantTime(password, null);
        const mins = Math.max(1, Math.ceil((state.lockedUntil - Date.now()) / 60000));
        throw new HttpError(
          429,
          `Too many attempts. Try again in ${mins} minutes.`,
          { retryAfterMinutes: mins },
          "ACCOUNT_LOCKED"
        );
      }

      await verifyPasswordConstantTime(password, null);
      const nextCount = (state?.count || 0) + 1;
      if (nextCount >= LOCKOUT_MAX_FAILURES) {
        unknownPhoneFailures.set(clean10Digit, {
          count: nextCount,
          lockedUntil: Date.now() + LOCKOUT_MINUTES * 60 * 1000,
        });
      } else {
        unknownPhoneFailures.set(clean10Digit, { count: nextCount, lockedUntil: null });
      }
      throw new UnauthorizedError("Invalid phone number or password");
    }

    // Real active STUDENT with a password
    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
      await verifyPasswordConstantTime(password, null);
      const mins = Math.max(
        1,
        Math.ceil((new Date(user.lockedUntil).getTime() - Date.now()) / 60000)
      );
      throw new HttpError(
        429,
        `Too many attempts. Try again in ${mins} minutes.`,
        { retryAfterMinutes: mins },
        "ACCOUNT_LOCKED"
      );
    }

    const isMatch = await verifyPasswordConstantTime(password, user.password);
    if (!isMatch) {
      const nextCount = (user.failedLoginCount || 0) + 1;
      const shouldLock = nextCount >= LOCKOUT_MAX_FAILURES;
      const lockedUntil = shouldLock
        ? new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000).toISOString()
        : null;
      await db
        .update(users)
        .set({
          failedLoginCount: nextCount,
          lockedUntil,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(users.id, user.id));

      if (shouldLock) {
        await logAuthAudit({
          actorUserId: user.id,
          targetUserId: user.id,
          action: "PASSWORD_LOGIN_LOCKED",
          ip,
        });
      }
      throw new UnauthorizedError("Invalid phone number or password");
    }

    // Correct password verified — now check temporary password expiry
    if (user.passwordExpiresAt && new Date(user.passwordExpiresAt).getTime() <= Date.now()) {
      throw new UnauthorizedError(
        "Your temporary password has expired. Please ask your admin for a new one.",
        undefined,
        "TEMP_PASSWORD_EXPIRED"
      );
    }

    // Reset lockout & counter on success
    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await db
        .update(users)
        .set({
          failedLoginCount: 0,
          lockedUntil: null,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(users.id, user.id));
    }

    await logAuthAudit({
      actorUserId: user.id,
      targetUserId: user.id,
      action: "PASSWORD_LOGIN_SUCCESS",
      ip,
    });

    const tokens = generateTokens(user);
    const { password: _p, ...safeUser } = user;
    return {
      ...tokens,
      user: { ...safeUser, hasPassword: Boolean(user.password) },
      mustChangePassword: Boolean(user.mustChangePassword),
    };
  },

  async changePassword(
    userId: string,
    body: { currentPassword?: string; newPassword?: string },
    ip?: string
  ) {
    const user = await usersRepository.getById(userId);
    if (!user || user.isActive === false) {
      throw new UnauthorizedError("Account is inactive or not found");
    }

    if (!user.password) {
      throw new ForbiddenError(
        "Password login is not enabled for your account. Please ask an admin to set a temporary password."
      );
    }

    if (!user.mustChangePassword) {
      if (!body.currentPassword || typeof body.currentPassword !== "string") {
        throw new ValidationError("Current password is required");
      }
      const isCurrentValid = await verifyPasswordConstantTime(body.currentPassword, user.password);
      if (!isCurrentValid) {
        throw new UnauthorizedError("Current password is incorrect");
      }
    }

    const validNew = validatePasswordPolicy(body.newPassword, {
      phone: user.phone,
      name: user.name,
    });
    const newHash = await hashPassword(validNew);
    const nowIso = new Date().toISOString();

    const updatedRows = await db
      .update(users)
      .set({
        password: newHash,
        mustChangePassword: false,
        passwordExpiresAt: null,
        passwordUpdatedAt: nowIso,
        failedLoginCount: 0,
        lockedUntil: null,
        updatedAt: nowIso,
      })
      .where(eq(users.id, user.id))
      .returning();

    const updatedUser = updatedRows[0] || user;

    await logAuthAudit({
      actorUserId: user.id,
      targetUserId: user.id,
      action: "STUDENT_CHANGE_PASSWORD",
      ip,
    });

    const tokens = generateTokens(updatedUser);
    const { password: _p, ...safeUser } = updatedUser;
    return {
      ...tokens,
      user: { ...safeUser, hasPassword: true },
      mustChangePassword: false,
    };
  },

  async impersonateUser(
    actor: {
      id: string;
      role: string;
      name?: string | null;
      isImpersonation?: boolean;
      act?: { sub: string; role: string; name?: string | null };
    },
    targetUserId: string,
    ip?: string
  ) {
    if (actor.isImpersonation || actor.act) {
      throw new ForbiddenError("Cannot impersonate another user while already impersonating.");
    }

    const actorRole = String(actor.role || "").toUpperCase();
    if (actorRole !== "SUPER_ADMIN" && actorRole !== "ADMIN") {
      throw new ForbiddenError("Forbidden: Only admins can impersonate learners.");
    }

    const cleanTargetId = String(targetUserId || "").trim();
    if (!cleanTargetId) {
      throw new ValidationError("Target userId is required.");
    }

    const target = await usersRepository.getById(cleanTargetId);
    if (!target || target.isActive === false) {
      throw new NotFoundError("Target user not found or inactive.");
    }

    if (target.id === actor.id) {
      throw new ValidationError("You cannot impersonate your own account.");
    }

    const targetRole = String(target.role || "").toUpperCase();
    const targetSecondaryRoles: string[] = Array.isArray((target.metadata as any)?.roles)
      ? (target.metadata as any).roles.map((r: any) => String(r || "").toUpperCase())
      : [];
    const allTargetRoles = [targetRole, ...targetSecondaryRoles];

    if (allTargetRoles.includes("SUPER_ADMIN")) {
      throw new ForbiddenError("Cannot impersonate a SUPER_ADMIN account.");
    }
    if (actorRole === "ADMIN" && allTargetRoles.includes("ADMIN")) {
      throw new ForbiddenError("ADMIN cannot impersonate another ADMIN account.");
    }

    const actClaim = {
      sub: actor.id,
      role: actorRole,
      name: actor.name || null,
    };

    const payload = {
      sub: target.id,
      id: target.id,
      phone: target.phone,
      username: target.username || null,
      role: target.role,
      roles: targetSecondaryRoles,
      metadata: target.metadata || null,
      name: target.name,
      collegeName: target.collegeName,
      branch: target.branch,
      designation: target.designation || null,
      departmentId: target.departmentId || null,
      permissions: [] as string[],
      isImpersonation: true,
      act: actClaim,
    };

    // Industry standard: short-lived access token only, NO refresh token issued
    const accessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: "60m" });

    await logAuthAudit({
      actorUserId: actor.id,
      targetUserId: target.id,
      action: "IMPERSONATE_START",
      ip,
    });

    const { password: _p, ...safeTarget } = target;
    return {
      token: accessToken,
      accessToken,
      expiresIn: 3600,
      isImpersonation: true,
      act: actClaim,
      user: {
        ...safeTarget,
        isImpersonation: true,
        act: actClaim,
      },
    };
  },

  async stopImpersonation(
    currentUser: {
      id: string;
      isImpersonation?: boolean;
      act?: { sub: string; role: string; name?: string | null };
    },
    ip?: string
  ) {
    if (!currentUser.isImpersonation && !currentUser.act) {
      return { success: true, wasImpersonating: false };
    }

    await logAuthAudit({
      actorUserId: currentUser.act?.sub || currentUser.id,
      targetUserId: currentUser.id,
      action: "IMPERSONATE_END",
      ip,
    });

    return { success: true, wasImpersonating: true };
  },
};
