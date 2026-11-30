import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { db } from "../db";
import { authAuditLogs } from "../db/schema";
import { ValidationError } from "../errors";

const BCRYPT_COST = 10;
const DUMMY_BCRYPT_HASH = bcrypt.hashSync("unisole-timing-parity-dummy-secret", BCRYPT_COST);

const UNAMBIGUOUS_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz";
const UNAMBIGUOUS_DIGITS = "23456789";
const UNAMBIGUOUS_ALPHABET = UNAMBIGUOUS_LETTERS + UNAMBIGUOUS_DIGITS;

const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwerty123",
  "unisole123",
  "admin123",
  "welcome1",
  "letmein1",
  "iloveyou1",
  "abc12345",
  "student1",
]);

export function isPasswordLoginEnabled(): boolean {
  return String(process.env.PASSWORD_LOGIN_ENABLED || "").toLowerCase().trim() === "true";
}

export function getTempPasswordTtlHours(): number {
  const raw = Number(process.env.TEMP_PASSWORD_TTL_HOURS);
  return Number.isFinite(raw) && raw > 0 ? raw : 168;
}

export async function verifyPasswordConstantTime(
  plaintext: string,
  storedHash: string | null | undefined
): Promise<boolean> {
  if (!storedHash || !storedHash.startsWith("$2")) {
    await bcrypt.compare(plaintext, DUMMY_BCRYPT_HASH);
    return false;
  }
  return bcrypt.compare(plaintext, storedHash);
}

export async function hashPassword(plaintext: string): Promise<string> {
  return bcrypt.hash(plaintext, BCRYPT_COST);
}

export function generateTemporaryPassword(length = 10): string {
  const chars: string[] = [
    UNAMBIGUOUS_LETTERS[crypto.randomInt(0, UNAMBIGUOUS_LETTERS.length)],
    UNAMBIGUOUS_DIGITS[crypto.randomInt(0, UNAMBIGUOUS_DIGITS.length)],
  ];
  for (let i = chars.length; i < length; i++) {
    chars.push(UNAMBIGUOUS_ALPHABET[crypto.randomInt(0, UNAMBIGUOUS_ALPHABET.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

export type PasswordExpiryOption = "never" | "24h" | "7d";

export function resolvePasswordExpiry(expiry?: unknown): {
  option: PasswordExpiryOption;
  expiresAt: string | null;
} {
  if (expiry === undefined || expiry === null || expiry === "" || expiry === "never") {
    return { option: "never", expiresAt: null };
  }
  if (expiry === "24h") {
    return {
      option: "24h",
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    };
  }
  if (expiry === "7d") {
    return {
      option: "7d",
      expiresAt: new Date(Date.now() + getTempPasswordTtlHours() * 3600 * 1000).toISOString(),
    };
  }
  throw new ValidationError("Invalid expiry option. Allowed values: never, 24h, 7d.");
}

export function validatePasswordPolicy(
  password: unknown,
  user: { phone?: string | null; name?: string | null }
): string {
  if (typeof password !== "string") {
    throw new ValidationError("Password must be a string between 8 and 72 characters.");
  }
  if (password.length < 8 || password.length > 72) {
    throw new ValidationError("Password must be between 8 and 72 characters.");
  }
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    throw new ValidationError("Password must include at least one letter and one number.");
  }

  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    throw new ValidationError("This password is too common. Please choose a stronger password.");
  }

  const cleanPhone = (user.phone || "").replace(/\D/g, "").slice(-10);
  if (cleanPhone.length === 10 && lower.includes(cleanPhone)) {
    throw new ValidationError("Password cannot contain your phone number.");
  }

  const cleanName = (user.name || "").trim().toLowerCase();
  if (cleanName.length >= 3 && (lower === cleanName || lower.includes(cleanName))) {
    throw new ValidationError("Password cannot contain your name.");
  }

  return password;
}

export async function logAuthAudit(params: {
  actorUserId?: string | null;
  targetUserId?: string | null;
  action: string;
  ip?: string | null;
}): Promise<void> {
  try {
    await db.insert(authAuditLogs).values({
      id: `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`,
      actorUserId: params.actorUserId ?? null,
      targetUserId: params.targetUserId ?? null,
      action: params.action,
      ip: params.ip ? String(params.ip).slice(0, 64) : null,
    });
  } catch (err) {
    console.error("[AUTH-AUDIT] Failed to write auth audit log:", err);
  }
}
