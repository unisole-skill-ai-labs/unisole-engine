export interface ParsedUserAgent {
  deviceType: "mobile" | "tablet" | "desktop" | "unknown";
  os: string;
  osFamily: string;
  browser: string;
  browserFamily: string;
}

const SENSITIVE_META_KEY_RE = /(password|passwd|secret|token|authorization|cookie|otp|apikey|api_key|credential|card|cvv)/i;

export function parseUserAgent(rawUa: string | null | undefined): ParsedUserAgent {
  const ua = String(rawUa || "").trim();
  if (!ua) {
    return {
      deviceType: "unknown",
      os: "Unknown",
      osFamily: "Unknown",
      browser: "Unknown",
      browserFamily: "Unknown",
    };
  }

  // Device type
  let deviceType: ParsedUserAgent["deviceType"] = "desktop";
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) {
    deviceType = "tablet";
  } else if (/mobile|iphone|ipod|android.*mobile|blackberry|iemobile|opera mini|windows phone/i.test(ua)) {
    deviceType = "mobile";
  }

  // OS
  let osFamily = "Unknown";
  let os = "Unknown";
  if (/windows nt 10\.0/i.test(ua)) {
    osFamily = "Windows";
    os = "Windows 10/11";
  } else if (/windows nt 6\.3/i.test(ua)) {
    osFamily = "Windows";
    os = "Windows 8.1";
  } else if (/windows nt 6\.1/i.test(ua)) {
    osFamily = "Windows";
    os = "Windows 7";
  } else if (/android\s+([\d.]+)/i.test(ua)) {
    const m = ua.match(/android\s+([\d.]+)/i);
    osFamily = "Android";
    os = m ? `Android ${m[1].split(".").slice(0, 2).join(".")}` : "Android";
  } else if (/(iphone|ipad|ipod).*os\s+([\d_]+)/i.test(ua)) {
    const m = ua.match(/os\s+([\d_]+)/i);
    osFamily = "iOS";
    os = m ? `iOS ${m[1].replace(/_/g, ".").split(".").slice(0, 2).join(".")}` : "iOS";
  } else if (/mac os x\s+([\d_]+)/i.test(ua)) {
    const m = ua.match(/mac os x\s+([\d_]+)/i);
    osFamily = "macOS";
    os = m ? `macOS ${m[1].replace(/_/g, ".").split(".").slice(0, 2).join(".")}` : "macOS";
  } else if (/cros/i.test(ua)) {
    osFamily = "ChromeOS";
    os = "ChromeOS";
  } else if (/linux/i.test(ua)) {
    osFamily = "Linux";
    os = "Linux";
  }

  // Browser (order matters: Edge/Opera/Samsung before Chrome/Safari)
  let browserFamily = "Unknown";
  let browser = "Unknown";
  if (/edg(?:e|a|ios)?\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/edg(?:e|a|ios)?\/([\d.]+)/i);
    browserFamily = "Edge";
    browser = m ? `Edge ${m[1].split(".")[0]}` : "Edge";
  } else if (/opr\/([\d.]+)/i.test(ua) || /opera\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/(?:opr|opera)\/([\d.]+)/i);
    browserFamily = "Opera";
    browser = m ? `Opera ${m[1].split(".")[0]}` : "Opera";
  } else if (/samsungbrowser\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/samsungbrowser\/([\d.]+)/i);
    browserFamily = "Samsung Internet";
    browser = m ? `Samsung Internet ${m[1].split(".")[0]}` : "Samsung Internet";
  } else if (/firefox\/([\d.]+)/i.test(ua) || /fxios\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/(?:firefox|fxios)\/([\d.]+)/i);
    browserFamily = "Firefox";
    browser = m ? `Firefox ${m[1].split(".")[0]}` : "Firefox";
  } else if (/chrome\/([\d.]+)/i.test(ua) || /crios\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/(?:chrome|crios)\/([\d.]+)/i);
    browserFamily = "Chrome";
    browser = m ? `Chrome ${m[1].split(".")[0]}` : "Chrome";
  } else if (/version\/([\d.]+).*safari/i.test(ua)) {
    const m = ua.match(/version\/([\d.]+)/i);
    browserFamily = "Safari";
    browser = m ? `Safari ${m[1].split(".")[0]}` : "Safari";
  } else if (/safari/i.test(ua)) {
    browserFamily = "Safari";
    browser = "Safari";
  }

  return { deviceType, os, osFamily, browser, browserFamily };
}

export function extractClientIp(req: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}): string | null {
  const fwd = req.headers?.["x-forwarded-for"];
  const firstFwd = Array.isArray(fwd) ? fwd[0] : fwd?.split(",")[0];
  const raw = String(firstFwd || req.ip || "").trim();
  if (!raw) return null;
  return raw.replace(/^::ffff:/, "").slice(0, 64);
}

export function sanitizeEventName(raw: unknown): string {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return cleaned || "unknown_event";
}

export function sanitizeCategory(raw: unknown): string {
  const allowed = new Set([
    "auth",
    "navigation",
    "click",
    "learning",
    "communication",
    "admin",
    "system",
    "engagement",
  ]);
  const val = String(raw || "").trim().toLowerCase();
  return allowed.has(val) ? val : "engagement";
}

export function sanitizeSafeString(raw: unknown, maxLen: number): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().replace(/[\u0000-\u001f\u007f]/g, " ");
  if (!s) return null;
  return s.slice(0, maxLen);
}

export function sanitizeMetadata(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 25);
  for (const [k, v] of entries) {
    const key = String(k).trim().slice(0, 48);
    if (!key || SENSITIVE_META_KEY_RE.test(key)) continue;
    if (v === null || typeof v === "boolean" || typeof v === "number") {
      out[key] = v;
    } else if (typeof v === "string") {
      out[key] = v.slice(0, 200);
    }
  }
  const serialized = JSON.stringify(out);
  if (serialized.length > 2048) {
    return { truncated: true };
  }
  return out;
}

export function escapeCsvCell(val: unknown): string {
  let s = val === null || val === undefined ? "" : String(val);
  // Prevent CSV formula injection in Excel / Google Sheets
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
