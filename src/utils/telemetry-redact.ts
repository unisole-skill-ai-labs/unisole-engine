import crypto from "crypto";

const SENSITIVE_KEY_RE =
  /(password|passwd|secret|token|authorization|cookie|otp|apikey|api_key|credential|card|cvv|pin|refresh_token|access_token|bearer)/i;

const MAX_DEPTH = 5;
const MAX_ARRAY_ITEMS = 25;
const MAX_OBJECT_KEYS = 40;
const MAX_STRING_LEN = 500;

/**
 * Recursively redacts sensitive keys and bounds size/depth so request/response
 * payloads are safe to persist in Postgres for debugging.
 */
export function redactPayload(
  value: unknown,
  maxBytes = 16384,
  depth = 0
): unknown {
  if (value === null || value === undefined) return null;

  const redacted = redactNode(value, depth);
  try {
    const serialized = JSON.stringify(redacted);
    if (serialized.length <= maxBytes) {
      return redacted;
    }
    return {
      _truncated: true,
      _originalBytes: serialized.length,
      _preview: serialized.slice(0, Math.max(256, maxBytes - 128)),
    };
  } catch {
    return { _unserializable: true };
  }
}

function redactNode(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "number") {
    return Number.isNaN(value) ? null : value;
  }
  if (typeof value === "string") {
    if (value.length > MAX_STRING_LEN) {
      return `${value.slice(0, MAX_STRING_LEN)}… [truncated ${value.length - MAX_STRING_LEN} chars]`;
    }
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return "[MAX_DEPTH]";
  }
  if (Array.isArray(value)) {
    const sliced = value.slice(0, MAX_ARRAY_ITEMS).map((item) => redactNode(item, depth + 1));
    if (value.length > MAX_ARRAY_ITEMS) {
      sliced.push(`… [${value.length - MAX_ARRAY_ITEMS} more items]`);
    }
    return sliced;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    for (let i = 0; i < Math.min(entries.length, MAX_OBJECT_KEYS); i++) {
      const [key, val] = entries[i];
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactNode(val, depth + 1);
      }
    }
    if (entries.length > MAX_OBJECT_KEYS) {
      out._omittedKeys = entries.length - MAX_OBJECT_KEYS;
    }
    return out;
  }
  return String(value).slice(0, MAX_STRING_LEN);
}

/**
 * Redacts sensitive query parameter values in a raw query string (e.g. `?token=abc`).
 */
export function redactQueryString(rawQuery: unknown): string | null {
  if (!rawQuery) return null;
  const s = String(rawQuery).trim();
  if (!s) return null;
  const withoutQ = s.startsWith("?") ? s.slice(1) : s;
  try {
    const params = new URLSearchParams(withoutQ);
    const clean = new URLSearchParams();
    for (const [k, v] of params.entries()) {
      clean.append(k, SENSITIVE_KEY_RE.test(k) ? "[REDACTED]" : v.slice(0, 120));
    }
    const result = clean.toString();
    return result ? result.slice(0, 500) : null;
  } catch {
    return s.slice(0, 500);
  }
}

/**
 * Builds a stable Rollbar-style fingerprint hash so identical errors group together.
 */
export function computeErrorFingerprint(input: {
  source: string;
  errorName: string;
  message: string;
  stack?: string | null;
}): string {
  // Normalize volatile IDs/numbers/UUIDs in message for better grouping
  const normalizedMsg = String(input.message || "")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\b\d{4,}\b/g, "<num>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

  const firstStackLine = String(input.stack || "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("at ")) || "";

  const basis = `${input.source}|${input.errorName}|${normalizedMsg}|${firstStackLine.slice(0, 120)}`;
  return crypto.createHash("sha256").update(basis).digest("hex").slice(0, 24);
}
