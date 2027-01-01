import fs from "fs";
import path from "path";
import { google } from "googleapis";

export type ProbeStatus = "OK" | "FAIL" | "NOT_CONFIGURED";

export interface ApiProbeResult {
  id: string;
  name: string;
  status: ProbeStatus;
  authMode: "SERVICE_ACCOUNT_DWD" | "NONE";
  httpStatus?: number;
  latencyMs: number;
  summary: string;
  requiredScope: string;
  details?: Record<string, unknown>;
  error?: string;
  fixHint?: string;
}

export interface EnvVarStatus {
  name: string;
  set: boolean;
  preview: string;
  required: boolean;
  requiredFor: string;
}

export interface ScopeStatus {
  scope: string;
  label: string;
  neededFor: string;
}

export interface AccessMatrixRow {
  capability: string;
  superAdminCanDo: boolean;
  currentAppStatus: "WORKING" | "MISSING_SCOPE" | "MISSING_SA_SETUP" | "ERROR";
  reason: string;
}

/**
 * Minimal scopes to authorize ONCE in:
 * admin.google.com -> Security -> Access and data control -> API controls -> Domain-wide delegation
 */
export const REQUIRED_WORKSPACE_SCOPES: ScopeStatus[] = [
  {
    scope: "https://www.googleapis.com/auth/admin.directory.user.readonly",
    label: "Admin SDK — Users (Read-only)",
    neededFor: "Listing all 4-5 Workspace IDs, aliases & status",
  },
  {
    scope: "https://www.googleapis.com/auth/admin.directory.group.readonly",
    label: "Admin SDK — Groups (Read-only)",
    neededFor: "Listing Workspace groups",
  },
  {
    scope: "https://www.googleapis.com/auth/admin.directory.domain.readonly",
    label: "Admin SDK — Domains (Read-only)",
    neededFor: "Listing verified Workspace domains",
  },
  {
    scope: "https://www.googleapis.com/auth/calendar.events",
    label: "Calendar Events",
    neededFor: "Scheduling classes & sending calendar invites",
  },
  {
    scope: "https://www.googleapis.com/auth/meetings.space.created",
    label: "Meet Spaces (Create/Manage)",
    neededFor: "Creating Meet links, OPEN access & auto-record/transcribe",
  },
  {
    scope: "https://www.googleapis.com/auth/meetings.space.readonly",
    label: "Meet Spaces (Read-only)",
    neededFor: "Reading conferenceRecords, recordings & transcripts",
  },
  {
    scope: "https://www.googleapis.com/auth/drive.readonly",
    label: "Drive (Read-only)",
    neededFor: "Reading Meet recordings & transcripts saved to Workspace Drive",
  },
];

function maskValue(val?: string): string {
  if (!val) return "—";
  if (val.length <= 10) return `SET (${val.length} chars)`;
  return `${val.slice(0, 6)}...${val.slice(-4)} (${val.length} chars)`;
}

function extractHttpStatus(err: any): number | undefined {
  return (
    err?.status ||
    err?.code ||
    err?.response?.status ||
    (typeof err?.cause?.status === "number" ? err.cause.status : undefined)
  );
}

function extractErrorMessage(err: any): string {
  return (
    err?.response?.data?.error?.message ||
    err?.response?.data?.error_description ||
    (typeof err?.response?.data?.error === "string" ? err.response.data.error : "") ||
    err?.message ||
    String(err)
  );
}

function buildFixHint(errMsg: string, httpStatus: number | undefined, requiredScope: string): string {
  const lower = errMsg.toLowerCase();
  if (lower.includes("unauthorized_client")) {
    return `Service Account Client ID is NOT authorized in admin.google.com -> Security -> API controls -> Domain-wide delegation for scope: ${requiredScope}`;
  }
  if (lower.includes("insufficient authentication scopes") || lower.includes("insufficientpermissions")) {
    return `Add scope ${requiredScope} in Domain-Wide Delegation inside admin.google.com.`;
  }
  if (lower.includes("has not been used") || lower.includes("not enabled") || lower.includes("accessnotconfigured")) {
    return "Enable this API in your Workspace Google Cloud Console -> APIs & Services -> Library.";
  }
  if (lower.includes("invalid_grant")) {
    return "Check that GOOGLE_WORKSPACE_ADMIN_EMAIL is a valid active Super Admin email in your Workspace domain.";
  }
  if (httpStatus === 404) {
    return "Resource not found (check GOOGLE_WORKSPACE_DRIVE_FOLDER_ID or resource ID).";
  }
  if (httpStatus === 403) {
    return `Forbidden (403). Verify Super Admin role, enabled API, and DWD scope: ${requiredScope}`;
  }
  return "Check Service Account JSON, enabled APIs, and Domain-Wide Delegation settings.";
}

interface ServiceAccountCreds {
  client_email: string;
  private_key: string;
  client_id?: string;
  project_id?: string;
  source: "GOOGLE_WORKSPACE_SA_JSON" | "GOOGLE_WORKSPACE_SA_KEY_PATH";
  path?: string;
}

function loadServiceAccountCreds(): { creds: ServiceAccountCreds | null; error?: string } {
  const inlineJson = (process.env.GOOGLE_WORKSPACE_SA_JSON || "").trim();
  if (inlineJson) {
    try {
      const parsed = JSON.parse(inlineJson);
      if (!parsed.client_email || !parsed.private_key) {
        return { creds: null, error: "GOOGLE_WORKSPACE_SA_JSON missing client_email or private_key." };
      }
      return {
        creds: {
          client_email: parsed.client_email,
          private_key: parsed.private_key,
          client_id: parsed.client_id,
          project_id: parsed.project_id,
          source: "GOOGLE_WORKSPACE_SA_JSON",
        },
      };
    } catch (err: any) {
      return { creds: null, error: `Invalid GOOGLE_WORKSPACE_SA_JSON: ${err?.message || "parse error"}` };
    }
  }

  const keyPathRaw = (process.env.GOOGLE_WORKSPACE_SA_KEY_PATH || "").trim();
  if (keyPathRaw) {
    const resolved = path.isAbsolute(keyPathRaw) ? keyPathRaw : path.resolve(process.cwd(), keyPathRaw);
    if (!fs.existsSync(resolved)) {
      return { creds: null, error: `Service account key file not found at: ${resolved}` };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(resolved, "utf-8"));
      if (!parsed.client_email || !parsed.private_key) {
        return { creds: null, error: "Service account JSON file missing client_email or private_key." };
      }
      return {
        creds: {
          client_email: parsed.client_email,
          private_key: parsed.private_key,
          client_id: parsed.client_id,
          project_id: parsed.project_id,
          source: "GOOGLE_WORKSPACE_SA_KEY_PATH",
          path: resolved,
        },
      };
    } catch (err: any) {
      return { creds: null, error: `Failed reading service account JSON: ${err?.message || "parse error"}` };
    }
  }

  return { creds: null };
}

function getServiceAccountJwt(creds: ServiceAccountCreds, subjectEmail: string, scopes: string[]) {
  return new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes,
    subject: subjectEmail,
  });
}

async function runProbe(
  meta: Pick<ApiProbeResult, "id" | "name" | "authMode" | "requiredScope">,
  fn: () => Promise<{ summary: string; details?: Record<string, unknown> }>
): Promise<ApiProbeResult> {
  const start = Date.now();
  try {
    const out = await fn();
    return {
      ...meta,
      status: "OK",
      httpStatus: 200,
      latencyMs: Date.now() - start,
      summary: out.summary,
      details: out.details,
    };
  } catch (err: any) {
    const httpStatus = extractHttpStatus(err);
    const errorMsg = extractErrorMessage(err);
    return {
      ...meta,
      status: "FAIL",
      httpStatus,
      latencyMs: Date.now() - start,
      summary: errorMsg.slice(0, 180),
      error: errorMsg,
      fixHint: buildFixHint(errorMsg, httpStatus, meta.requiredScope),
    };
  }
}

export async function runGoogleWorkspaceDiagnostics() {
  const { creds: saCreds, error: saLoadError } = loadServiceAccountCreds();
  const saJsonSet = Boolean(process.env.GOOGLE_WORKSPACE_SA_JSON?.trim());
  const saPathSet = Boolean(process.env.GOOGLE_WORKSPACE_SA_KEY_PATH?.trim());
  const saSourceLabel = saJsonSet
    ? "Using GOOGLE_WORKSPACE_SA_JSON (inline JSON)"
    : saPathSet
      ? process.env.GOOGLE_WORKSPACE_SA_KEY_PATH!.trim()
      : "—";

  const envVars: EnvVarStatus[] = [
    {
      name: "GOOGLE_WORKSPACE_SA_JSON / _KEY_PATH",
      set: Boolean(saCreds),
      preview: saSourceLabel,
      required: true,
      requiredFor: "Workspace Service Account credential (provide either inline JSON or key path)",
    },
    {
      name: "GOOGLE_WORKSPACE_ADMIN_EMAIL",
      set: Boolean(process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL?.trim()),
      preview: process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL?.trim() || "—",
      required: true,
      requiredFor: "Your Workspace Business Standard Super Admin email (for DWD impersonation)",
    },
    {
      name: "GOOGLE_WORKSPACE_DRIVE_FOLDER_ID",
      set: Boolean(process.env.GOOGLE_WORKSPACE_DRIVE_FOLDER_ID?.trim()),
      preview: maskValue(process.env.GOOGLE_WORKSPACE_DRIVE_FOLDER_ID?.trim()),
      required: false,
      requiredFor: "Dedicated Workspace Drive folder ID for LMS V2 recordings",
    },
  ];

  const adminEmail = (process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL || "").trim();
  const workspaceFolderId = (process.env.GOOGLE_WORKSPACE_DRIVE_FOLDER_ID || "").trim();
  const saReady = Boolean(saCreds && adminEmail);

  const missingMsg = saLoadError
    ? saLoadError
    : !saCreds && !adminEmail
      ? "Set GOOGLE_WORKSPACE_SA_KEY_PATH (or _JSON) and GOOGLE_WORKSPACE_ADMIN_EMAIL in unisole-engine env."
      : !saCreds
        ? "Set GOOGLE_WORKSPACE_SA_KEY_PATH (or _JSON) in unisole-engine env."
        : "Set GOOGLE_WORKSPACE_ADMIN_EMAIL in unisole-engine env.";

  const notConfiguredProbe = (
    id: string,
    name: string,
    requiredScope: string,
    fixHint?: string
  ): ApiProbeResult => ({
    id,
    name,
    status: "NOT_CONFIGURED",
    authMode: "NONE",
    latencyMs: 0,
    summary: missingMsg,
    requiredScope,
    fixHint:
      fixHint ||
      "Create a Service Account in your Workspace Google Cloud project, authorize Domain-Wide Delegation in admin.google.com, and set the env vars.",
  });

  const probes: ApiProbeResult[] = [];

  // 1. Admin SDK — Directory Users
  if (!saReady || !saCreds) {
    probes.push(
      notConfiguredProbe(
        "admin-users",
        "Admin SDK — Directory Users",
        "https://www.googleapis.com/auth/admin.directory.user.readonly"
      )
    );
  } else {
    probes.push(
      await runProbe(
        {
          id: "admin-users",
          name: "Admin SDK — Directory Users",
          authMode: "SERVICE_ACCOUNT_DWD",
          requiredScope: "https://www.googleapis.com/auth/admin.directory.user.readonly",
        },
        async () => {
          const jwt = getServiceAccountJwt(saCreds, adminEmail, [
            "https://www.googleapis.com/auth/admin.directory.user.readonly",
          ]);
          const admin = google.admin({ version: "directory_v1", auth: jwt });
          const res = await admin.users.list({
            customer: "my_customer",
            maxResults: 50,
            orderBy: "email",
          });
          const users = (res.data.users || []).map((u) => ({
            id: u.id,
            email: u.primaryEmail,
            name: u.name?.fullName,
            suspended: Boolean(u.suspended),
            isAdmin: Boolean(u.isAdmin),
            lastLoginTime: u.lastLoginTime || null,
            aliases: u.aliases || [],
          }));
          return {
            summary: `Found ${users.length} Workspace user(s)`,
            details: { count: users.length, users },
          };
        }
      )
    );
  }

  // 2. Admin SDK — Directory Groups
  if (!saReady || !saCreds) {
    probes.push(
      notConfiguredProbe(
        "admin-groups",
        "Admin SDK — Directory Groups",
        "https://www.googleapis.com/auth/admin.directory.group.readonly"
      )
    );
  } else {
    probes.push(
      await runProbe(
        {
          id: "admin-groups",
          name: "Admin SDK — Directory Groups",
          authMode: "SERVICE_ACCOUNT_DWD",
          requiredScope: "https://www.googleapis.com/auth/admin.directory.group.readonly",
        },
        async () => {
          const jwt = getServiceAccountJwt(saCreds, adminEmail, [
            "https://www.googleapis.com/auth/admin.directory.group.readonly",
          ]);
          const admin = google.admin({ version: "directory_v1", auth: jwt });
          const res = await admin.groups.list({
            customer: "my_customer",
            maxResults: 50,
          });
          const groups = (res.data.groups || []).map((g) => ({
            id: g.id,
            email: g.email,
            name: g.name,
            directMembersCount: g.directMembersCount,
          }));
          return {
            summary: `Found ${groups.length} group(s)`,
            details: { count: groups.length, groups },
          };
        }
      )
    );
  }

  // 3. Admin SDK — Domains
  if (!saReady || !saCreds) {
    probes.push(
      notConfiguredProbe(
        "admin-domains",
        "Admin SDK — Domains",
        "https://www.googleapis.com/auth/admin.directory.domain.readonly"
      )
    );
  } else {
    probes.push(
      await runProbe(
        {
          id: "admin-domains",
          name: "Admin SDK — Domains",
          authMode: "SERVICE_ACCOUNT_DWD",
          requiredScope: "https://www.googleapis.com/auth/admin.directory.domain.readonly",
        },
        async () => {
          const jwt = getServiceAccountJwt(saCreds, adminEmail, [
            "https://www.googleapis.com/auth/admin.directory.domain.readonly",
          ]);
          const admin = google.admin({ version: "directory_v1", auth: jwt });
          const res = await admin.domains.list({ customer: "my_customer" });
          const domains = (res.data.domains || []).map((d) => ({
            domainName: d.domainName,
            isPrimary: Boolean(d.isPrimary),
            verified: Boolean(d.verified),
          }));
          return {
            summary: `Found ${domains.length} domain(s): ${domains.map((d) => d.domainName).join(", ") || "none"}`,
            details: { count: domains.length, domains },
          };
        }
      )
    );
  }

  // 4. Google Drive API v3 (Workspace Super Admin account)
  if (!saReady || !saCreds) {
    probes.push(
      notConfiguredProbe(
        "drive-about",
        "Workspace Drive API v3 (Storage & Account)",
        "https://www.googleapis.com/auth/drive.readonly"
      )
    );
    probes.push(
      notConfiguredProbe(
        "drive-workspace-folder",
        "Workspace Drive Folder (Optional LMS V2)",
        "https://www.googleapis.com/auth/drive.readonly",
        "Optional: set GOOGLE_WORKSPACE_DRIVE_FOLDER_ID to verify a dedicated Workspace folder for LMS V2."
      )
    );
  } else {
    const driveJwt = getServiceAccountJwt(saCreds, adminEmail, [
      "https://www.googleapis.com/auth/drive.readonly",
    ]);
    const drive = google.drive({ version: "v3", auth: driveJwt });

    probes.push(
      await runProbe(
        {
          id: "drive-about",
          name: "Workspace Drive API v3 (Storage & Account)",
          authMode: "SERVICE_ACCOUNT_DWD",
          requiredScope: "https://www.googleapis.com/auth/drive.readonly",
        },
        async () => {
          const res = await drive.about.get({
            fields: "user(displayName,emailAddress),storageQuota(limit,usage)",
          });
          const user = res.data.user;
          const quota = res.data.storageQuota;
          const usageGb = quota?.usage ? (Number(quota.usage) / 1024 ** 3).toFixed(2) : "0";
          const limitGb = quota?.limit ? (Number(quota.limit) / 1024 ** 3).toFixed(2) : "unlimited";
          return {
            summary: `Connected as ${user?.emailAddress || user?.displayName || adminEmail} — ${usageGb} GB / ${limitGb} GB`,
            details: { emailAddress: user?.emailAddress || null, usageGB: usageGb, limitGB: limitGb },
          };
        }
      )
    );

    if (!workspaceFolderId) {
      probes.push({
        id: "drive-workspace-folder",
        name: "Workspace Drive Folder (Optional LMS V2)",
        status: "NOT_CONFIGURED",
        authMode: "NONE",
        latencyMs: 0,
        summary: "GOOGLE_WORKSPACE_DRIVE_FOLDER_ID not set (optional).",
        requiredScope: "https://www.googleapis.com/auth/drive.readonly",
      });
    } else {
      probes.push(
        await runProbe(
          {
            id: "drive-workspace-folder",
            name: "Workspace Drive Folder (Optional LMS V2)",
            authMode: "SERVICE_ACCOUNT_DWD",
            requiredScope: "https://www.googleapis.com/auth/drive.readonly",
          },
          async () => {
            const res = await drive.files.get({
              fileId: workspaceFolderId,
              fields: "id,name,mimeType,trashed,webViewLink",
              supportsAllDrives: true,
            });
            if (res.data.trashed) {
              throw new Error(`Folder "${res.data.name}" (${workspaceFolderId}) is in Trash.`);
            }
            return {
              summary: `OK — "${res.data.name}" (${res.data.id})`,
              details: { id: res.data.id, name: res.data.name, webViewLink: res.data.webViewLink || null },
            };
          }
        )
      );
    }
  }

  // 5. Google Calendar API v3
  if (!saReady || !saCreds) {
    probes.push(
      notConfiguredProbe(
        "calendar-v3",
        "Google Calendar API v3",
        "https://www.googleapis.com/auth/calendar.events"
      )
    );
  } else {
    probes.push(
      await runProbe(
        {
          id: "calendar-v3",
          name: "Google Calendar API v3",
          authMode: "SERVICE_ACCOUNT_DWD",
          requiredScope: "https://www.googleapis.com/auth/calendar.events",
        },
        async () => {
          const jwt = getServiceAccountJwt(saCreds, adminEmail, [
            "https://www.googleapis.com/auth/calendar.events",
          ]);
          const calendar = google.calendar({ version: "v3", auth: jwt });
          const res = await calendar.events.list({
            calendarId: "primary",
            maxResults: 5,
            singleEvents: true,
          });
          return {
            summary: `Calendar reachable (${res.data.items?.length ?? 0} sample event(s))`,
            details: { sampleCount: res.data.items?.length ?? 0 },
          };
        }
      )
    );
  }

  // 6. Google Meet REST API v2
  if (!saReady || !saCreds) {
    probes.push(
      notConfiguredProbe(
        "meet-v2",
        "Google Meet REST API v2",
        "https://www.googleapis.com/auth/meetings.space.readonly"
      )
    );
  } else {
    probes.push(
      await runProbe(
        {
          id: "meet-v2",
          name: "Google Meet REST API v2",
          authMode: "SERVICE_ACCOUNT_DWD",
          requiredScope: "https://www.googleapis.com/auth/meetings.space.readonly",
        },
        async () => {
          const jwt = getServiceAccountJwt(saCreds, adminEmail, [
            "https://www.googleapis.com/auth/meetings.space.readonly",
          ]);
          const meet = google.meet({ version: "v2", auth: jwt });
          const res = await meet.conferenceRecords.list({ pageSize: 5 });
          const records = res.data.conferenceRecords || [];
          return {
            summary: `Meet API reachable (${records.length} recent conference record(s))`,
            details: { count: records.length },
          };
        }
      )
    );
  }

  const findProbe = (id: string) => probes.find((p) => p.id === id);
  const statusFromProbe = (id: string): AccessMatrixRow["currentAppStatus"] => {
    const p = findProbe(id);
    if (!p || p.status === "NOT_CONFIGURED") return "MISSING_SA_SETUP";
    if (p.status === "OK") return "WORKING";
    if ((p.error || "").toLowerCase().includes("scope") || p.httpStatus === 403) return "MISSING_SCOPE";
    return "ERROR";
  };

  const superAdminAccessMatrix: AccessMatrixRow[] = [
    {
      capability: "List all 4-5 Google Workspace email IDs, aliases & status",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("admin-users"),
      reason: findProbe("admin-users")?.summary || "Requires SA + DWD",
    },
    {
      capability: "List Workspace groups (e.g. mentors@, support@)",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("admin-groups"),
      reason: findProbe("admin-groups")?.summary || "Requires SA + DWD",
    },
    {
      capability: "Inspect connected & verified domains",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("admin-domains"),
      reason: findProbe("admin-domains")?.summary || "Requires SA + DWD",
    },
    {
      capability: "Read Workspace Drive storage & recordings",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("drive-about"),
      reason: findProbe("drive-about")?.summary || "Requires SA + DWD",
    },
    {
      capability: "Schedule Google Calendar events & send invites",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("calendar-v3"),
      reason: findProbe("calendar-v3")?.summary || "Requires SA + DWD",
    },
    {
      capability: "Create Meet spaces (OPEN + auto-record + auto-transcribe)",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("meet-v2"),
      reason: findProbe("meet-v2")?.summary || "Requires SA + DWD",
    },
    {
      capability: "Fetch recordings & transcripts from Workspace Drive into LMS V2",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("meet-v2"),
      reason:
        findProbe("meet-v2")?.status === "OK" && findProbe("drive-about")?.status === "OK"
          ? "Meet v2 + Workspace Drive reachable"
          : "Requires Meet v2 API + Workspace Drive read scope",
    },
  ];

  return {
    timestamp: new Date().toISOString(),
    sdk: { package: "googleapis", loaded: true },
    isolatedFromLegacyLms: true,
    legacyNote:
      "Old LMS credentials (GOOGLE_OAUTH_* / GDRIVE_ROOT_FOLDER_ID) are completely isolated and untouched by this LMS V2 Workspace integration.",
    summary: {
      totalProbes: probes.length,
      working: probes.filter((p) => p.status === "OK").length,
      failing: probes.filter((p) => p.status === "FAIL").length,
      notConfigured: probes.filter((p) => p.status === "NOT_CONFIGURED").length,
      activeAuthModes: saReady ? ["SERVICE_ACCOUNT_DWD"] : [],
    },
    authFlow: {
      serviceAccountDwd: {
        configured: saReady,
        saEmail: saCreds?.client_email || null,
        saClientId: saCreds?.client_id || null,
        saProjectId: saCreds?.project_id || null,
        saSource: saCreds?.source || null,
        adminImpersonationEmail: adminEmail || null,
        loadError: saLoadError || null,
        dwdScopesCsv: REQUIRED_WORKSPACE_SCOPES.map((s) => s.scope).join(","),
        description:
          "Dedicated LMS V2 flow — Service Account with Domain-Wide Delegation impersonates your Google Workspace Business Standard Super Admin (or any of the 4-5 host accounts) without touching old LMS creds.",
      },
    },
    envVars,
    scopeChecklist: REQUIRED_WORKSPACE_SCOPES,
    probes,
    superAdminAccessMatrix,
  };
}

export async function listWorkspaceUsersViaAdminSdk() {
  const { creds, error } = loadServiceAccountCreds();
  const adminEmail = (process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL || "").trim();
  if (!creds || !adminEmail) {
    throw new Error(
      error ||
        "Workspace Service Account not configured yet. Set GOOGLE_WORKSPACE_SA_KEY_PATH (or _JSON) and GOOGLE_WORKSPACE_ADMIN_EMAIL."
    );
  }
  const jwt = getServiceAccountJwt(creds, adminEmail, [
    "https://www.googleapis.com/auth/admin.directory.user.readonly",
  ]);
  const admin = google.admin({ version: "directory_v1", auth: jwt });
  const res = await admin.users.list({
    customer: "my_customer",
    maxResults: 100,
    orderBy: "email",
  });
  return (res.data.users || []).map((u) => ({
    id: u.id,
    primaryEmail: u.primaryEmail,
    fullName: u.name?.fullName || "",
    suspended: Boolean(u.suspended),
    isAdmin: Boolean(u.isAdmin),
    isDelegatedAdmin: Boolean(u.isDelegatedAdmin),
    aliases: u.aliases || [],
    lastLoginTime: u.lastLoginTime || null,
    creationTime: u.creationTime || null,
  }));
}

export async function testCreateMeetSpace(options?: {
  hostEmail?: string;
  accessType?: "OPEN" | "TRUSTED" | "RESTRICTED";
  autoRecord?: boolean;
  autoTranscribe?: boolean;
}) {
  const { creds, error } = loadServiceAccountCreds();
  const defaultAdmin = (process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL || "").trim();
  const hostEmail = (options?.hostEmail || defaultAdmin || "").trim();

  if (!creds || !hostEmail) {
    throw new Error(
      error ||
        "Workspace Service Account not configured yet. Set GOOGLE_WORKSPACE_SA_KEY_PATH (or _JSON) and GOOGLE_WORKSPACE_ADMIN_EMAIL."
    );
  }

  const scope = "https://www.googleapis.com/auth/meetings.space.created";
  const authClient = getServiceAccountJwt(creds, hostEmail, [scope]);
  const meet = google.meet({ version: "v2", auth: authClient });

  const accessType = options?.accessType || "OPEN";
  const autoRecord = options?.autoRecord !== false;
  const autoTranscribe = options?.autoTranscribe !== false;

  const res = await meet.spaces.create({
    requestBody: {
      config: {
        accessType,
        artifactConfig: {
          recordingConfig: {
            autoRecordingGeneration: autoRecord ? "ON" : "OFF",
          },
          transcriptionConfig: {
            autoTranscriptionGeneration: autoTranscribe ? "ON" : "OFF",
          },
        },
      },
    },
  });

  return {
    authMode: "SERVICE_ACCOUNT_DWD",
    impersonatedHost: hostEmail,
    space: res.data,
  };
}

export const DEFAULT_MEET_HOST_POOL = [
  "ajay.mokta@unisole.org",
  "contact@unisole.org",
] as const;

export function isGoogleWorkspaceConfigured(): boolean {
  const { creds } = loadServiceAccountCreds();
  const adminEmail = (process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL || "").trim();
  return Boolean(creds && adminEmail);
}

export function extractMeetCodeFromUrl(url?: string | null): string | null {
  if (!url) return null;
  const m = String(url).match(/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})/i);
  return m ? m[1].toLowerCase() : null;
}

export interface MeetSpaceMeta {
  type: "GOOGLE_MEET_META";
  spaceName: string;
  meetingUri: string;
  meetingCode: string | null;
  hostEmail: string;
  accessType: "OPEN" | "TRUSTED" | "RESTRICTED";
  autoRecord: boolean;
  autoTranscribe: boolean;
  conferenceRecordId?: string | null;
  conferenceCount?: number;
  recordingState?: string | null;
  recordingUrl?: string | null;
  transcriptState?: string | null;
  transcriptUrl?: string | null;
  participants?: Array<{
    displayName: string;
    user?: string | null;
    earliestStartTime?: string | null;
    latestEndTime?: string | null;
  }>;
  lastSyncedAt?: string | null;
}

export async function createClassMeetSpace(options?: {
  hostEmail?: string;
  accessType?: "OPEN" | "TRUSTED" | "RESTRICTED";
  autoRecord?: boolean;
  autoTranscribe?: boolean;
}): Promise<MeetSpaceMeta> {
  const result = await testCreateMeetSpace(options);
  const space = result.space;
  if (!space?.name || !space?.meetingUri) {
    throw new Error("Google Meet API did not return a valid space name or meetingUri.");
  }
  return {
    type: "GOOGLE_MEET_META",
    spaceName: space.name,
    meetingUri: space.meetingUri,
    meetingCode: space.meetingCode || extractMeetCodeFromUrl(space.meetingUri),
    hostEmail: result.impersonatedHost,
    accessType: options?.accessType || "OPEN",
    autoRecord: options?.autoRecord !== false,
    autoTranscribe: options?.autoTranscribe !== false,
    conferenceRecordId: null,
    conferenceCount: 0,
    recordingState: null,
    recordingUrl: null,
    transcriptState: null,
    transcriptUrl: null,
    participants: [],
    lastSyncedAt: null,
  };
}

export async function syncMeetSpaceArtifacts(params: {
  spaceName?: string | null;
  meetingCode?: string | null;
  meetingUri?: string | null;
  hostEmail?: string | null;
}) {
  const { creds, error } = loadServiceAccountCreds();
  const defaultAdmin = (process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL || "").trim();
  const hostEmail = (params.hostEmail || defaultAdmin || "").trim();
  if (!creds || !hostEmail) {
    throw new Error(
      error ||
        "Workspace Service Account not configured. Set GOOGLE_WORKSPACE_SA_JSON (or _KEY_PATH) and GOOGLE_WORKSPACE_ADMIN_EMAIL."
    );
  }

  const jwt = getServiceAccountJwt(creds, hostEmail, [
    "https://www.googleapis.com/auth/meetings.space.readonly",
  ]);
  const meet = google.meet({ version: "v2", auth: jwt });

  let spaceName = (params.spaceName || "").trim();
  const meetingCode = (params.meetingCode || extractMeetCodeFromUrl(params.meetingUri) || "").trim();
  if (!spaceName && meetingCode) {
    const s = await meet.spaces.get({ name: `spaces/${meetingCode}` });
    spaceName = s.data.name || "";
  }
  if (!spaceName) {
    throw new Error("No Google Meet space name or meeting code found for this lecture.");
  }

  const crRes = await meet.conferenceRecords.list({
    filter: `space.name = "${spaceName}"`,
    pageSize: 20,
  });
  const records = (crRes.data.conferenceRecords || []).sort((a, b) => {
    const ta = a.startTime ? new Date(a.startTime).getTime() : 0;
    const tb = b.startTime ? new Date(b.startTime).getTime() : 0;
    return tb - ta;
  });

  if (records.length === 0) {
    return {
      spaceName,
      hostEmail,
      conferenceCount: 0,
      conferenceRecordId: null,
      recordingState: null,
      recordingUrl: null,
      transcriptState: null,
      transcriptUrl: null,
      participants: [],
      lastSyncedAt: new Date().toISOString(),
    };
  }

  // Pick the latest conference record that has recordings/transcripts, else the most recent one
  let chosen = records[0];
  let chosenRecordings: any[] = [];
  let chosenTranscripts: any[] = [];
  let chosenParticipants: any[] = [];

  for (const r of records) {
    if (!r.name) continue;
    const [recRes, trRes, partRes] = await Promise.all([
      meet.conferenceRecords.recordings.list({ parent: r.name }).catch(() => ({ data: { recordings: [] } })),
      meet.conferenceRecords.transcripts.list({ parent: r.name }).catch(() => ({ data: { transcripts: [] } })),
      meet.conferenceRecords.participants.list({ parent: r.name }).catch(() => ({ data: { participants: [] } })),
    ]);
    const recs = recRes.data.recordings || [];
    const trs = trRes.data.transcripts || [];
    const parts = partRes.data.participants || [];
    if (recs.length > 0 || trs.length > 0) {
      chosen = r;
      chosenRecordings = recs;
      chosenTranscripts = trs;
      chosenParticipants = parts;
      break;
    }
    if (r === records[0]) {
      chosenParticipants = parts;
    }
  }

  const latestRec = chosenRecordings[0] || null;
  const latestTr = chosenTranscripts[0] || null;
  const recordingUrl =
    latestRec?.driveDestination?.exportUri ||
    (latestRec?.driveDestination?.file
      ? `https://drive.google.com/file/d/${latestRec.driveDestination.file}/view`
      : null);
  const transcriptUrl =
    latestTr?.docsDestination?.exportUri ||
    (latestTr?.docsDestination?.document
      ? `https://docs.google.com/document/d/${latestTr.docsDestination.document}/edit`
      : null);

  const participants = chosenParticipants.map((p) => ({
    displayName:
      p.signedinUser?.displayName ||
      p.anonymousUser?.displayName ||
      p.phoneUser?.displayName ||
      "Guest",
    user: p.signedinUser?.user || null,
    earliestStartTime: p.earliestStartTime || null,
    latestEndTime: p.latestEndTime || null,
  }));

  return {
    spaceName,
    hostEmail,
    conferenceCount: records.length,
    conferenceRecordId: chosen.name || null,
    recordingState: latestRec?.state || null,
    recordingUrl,
    transcriptState: latestTr?.state || null,
    transcriptUrl,
    participants,
    lastSyncedAt: new Date().toISOString(),
  };
}
