import fs from "fs";
import path from "path";
import { google } from "googleapis";

export type ProbeStatus = "OK" | "FAIL" | "NOT_CONFIGURED";

export interface ApiProbeResult {
  id: string;
  name: string;
  status: ProbeStatus;
  authMode: "OAUTH2" | "SERVICE_ACCOUNT_DWD" | "NONE";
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
  category: "OAUTH2" | "DRIVE" | "WORKSPACE_SA";
  requiredFor: string;
}

export interface ScopeStatus {
  scope: string;
  label: string;
  grantedInOAuth: boolean;
  neededFor: string;
}

export interface AccessMatrixRow {
  capability: string;
  superAdminCanDo: boolean;
  currentAppStatus: "WORKING" | "MISSING_SCOPE" | "MISSING_SA_SETUP" | "ERROR";
  reason: string;
}

export const REQUIRED_WORKSPACE_SCOPES = [
  {
    scope: "https://www.googleapis.com/auth/drive.file",
    label: "Drive (App-created files)",
    neededFor: "LMS submissions & root Unisole-LMS folder",
  },
  {
    scope: "https://www.googleapis.com/auth/drive.readonly",
    label: "Drive (Read-only)",
    neededFor: "Reading Meet recordings & transcripts saved to Drive",
  },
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
] as const;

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
  if (lower.includes("insufficient authentication scopes") || lower.includes("insufficientpermissions")) {
    return `Missing scope: ${requiredScope}. Re-authorize OAuth2 or add this scope in Domain-Wide Delegation.`;
  }
  if (lower.includes("has not been used") || lower.includes("not enabled") || lower.includes("accessnotconfigured")) {
    return "Enable this API in Google Cloud Console -> APIs & Services -> Library.";
  }
  if (lower.includes("unauthorized_client")) {
    return "Service Account Client ID is not authorized in admin.google.com -> Security -> API controls -> Domain-wide delegation for this scope.";
  }
  if (lower.includes("invalid_grant")) {
    return "Refresh token expired/revoked (common if OAuth consent screen is in Testing mode >7 days) or impersonated admin email is invalid.";
  }
  if (httpStatus === 404) {
    return "Resource not found (check folder ID or whether the API endpoint/resource exists).";
  }
  if (httpStatus === 403) {
    return `Forbidden (403). Verify Super Admin role, enabled API, and scope: ${requiredScope}`;
  }
  return "Check Google Cloud Console credentials, enabled APIs, and Workspace Admin permissions.";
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

function getOAuthClient() {
  const clientId = (process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET || "").trim();
  const refreshToken = (process.env.GOOGLE_OAUTH_REFRESH_TOKEN || "").trim();
  if (!clientId || !clientSecret || !refreshToken) return null;

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  return oauth2Client;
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
  const envVars: EnvVarStatus[] = [
    {
      name: "GOOGLE_OAUTH_CLIENT_ID",
      set: Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID?.trim()),
      preview: maskValue(process.env.GOOGLE_OAUTH_CLIENT_ID?.trim()),
      category: "OAUTH2",
      requiredFor: "OAuth2 Drive integration (existing)",
    },
    {
      name: "GOOGLE_OAUTH_CLIENT_SECRET",
      set: Boolean(process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim()),
      preview: process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() ? `SET (${process.env.GOOGLE_OAUTH_CLIENT_SECRET.trim().length} chars)` : "—",
      category: "OAUTH2",
      requiredFor: "OAuth2 Drive integration (existing)",
    },
    {
      name: "GOOGLE_OAUTH_REFRESH_TOKEN",
      set: Boolean(process.env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim()),
      preview: process.env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim() ? `SET (${process.env.GOOGLE_OAUTH_REFRESH_TOKEN.trim().length} chars)` : "—",
      category: "OAUTH2",
      requiredFor: "OAuth2 Drive integration (existing)",
    },
    {
      name: "GDRIVE_ROOT_FOLDER_ID",
      set: Boolean(process.env.GDRIVE_ROOT_FOLDER_ID?.trim()),
      preview: maskValue(process.env.GDRIVE_ROOT_FOLDER_ID?.trim()),
      category: "DRIVE",
      requiredFor: "Root Unisole-LMS Drive folder",
    },
    {
      name: "GOOGLE_WORKSPACE_SA_KEY_PATH",
      set: Boolean(process.env.GOOGLE_WORKSPACE_SA_KEY_PATH?.trim()),
      preview: process.env.GOOGLE_WORKSPACE_SA_KEY_PATH?.trim() || "—",
      category: "WORKSPACE_SA",
      requiredFor: "Service Account JSON path (Admin SDK / Meet v2)",
    },
    {
      name: "GOOGLE_WORKSPACE_SA_JSON",
      set: Boolean(process.env.GOOGLE_WORKSPACE_SA_JSON?.trim()),
      preview: process.env.GOOGLE_WORKSPACE_SA_JSON?.trim() ? "SET (inline JSON)" : "—",
      category: "WORKSPACE_SA",
      requiredFor: "Alternative inline Service Account JSON",
    },
    {
      name: "GOOGLE_WORKSPACE_ADMIN_EMAIL",
      set: Boolean(process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL?.trim()),
      preview: process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL?.trim() || "—",
      category: "WORKSPACE_SA",
      requiredFor: "Super Admin email to impersonate via DWD",
    },
  ];

  const oauthClient = getOAuthClient();
  const { creds: saCreds, error: saLoadError } = loadServiceAccountCreds();
  const adminEmail = (process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL || "").trim();
  const saReady = Boolean(saCreds && adminEmail);

  const probes: ApiProbeResult[] = [];
  let grantedOAuthScopes: string[] = [];
  let oauthEmail: string | null = null;
  let oauthTokenExpirySec: number | null = null;

  // 1. OAuth2 Token Info Probe
  if (!oauthClient) {
    probes.push({
      id: "oauth2-token",
      name: "OAuth2 Token Exchange & Info",
      status: "NOT_CONFIGURED",
      authMode: "NONE",
      latencyMs: 0,
      summary: "Missing GOOGLE_OAUTH_CLIENT_ID / SECRET / REFRESH_TOKEN",
      requiredScope: "https://www.googleapis.com/auth/drive.file",
      fixHint: "Run npm run gdrive:auth or set OAuth2 env vars in unisole-engine/.env",
    });
  } else {
    const tokenProbe = await runProbe(
      {
        id: "oauth2-token",
        name: "OAuth2 Token Exchange & Info",
        authMode: "OAUTH2",
        requiredScope: "oauth2 tokeninfo",
      },
      async () => {
        const tokenRes = await oauthClient.getAccessToken();
        const accessToken = tokenRes.token;
        if (!accessToken) {
          throw new Error("OAuth2 refresh did not return an access_token.");
        }
        const info = await oauthClient.getTokenInfo(accessToken);
        grantedOAuthScopes = info.scopes || [];
        oauthEmail = info.email || null;
        oauthTokenExpirySec = info.expiry_date
          ? Math.max(0, Math.round((info.expiry_date - Date.now()) / 1000))
          : null;
        return {
          summary: `Active token${oauthEmail ? ` for ${oauthEmail}` : ""} (${grantedOAuthScopes.length} scope(s))`,
          details: {
            email: oauthEmail,
            scopes: grantedOAuthScopes,
            expiresInSec: oauthTokenExpirySec,
          },
        };
      }
    );
    probes.push(tokenProbe);
  }

  // 2. Drive API v3 About / Storage Probe (prefer SA if ready, else OAuth2)
  const driveAuthMode: "OAUTH2" | "SERVICE_ACCOUNT_DWD" | "NONE" = saReady
    ? "SERVICE_ACCOUNT_DWD"
    : oauthClient
      ? "OAUTH2"
      : "NONE";

  if (driveAuthMode === "NONE") {
    probes.push({
      id: "drive-about",
      name: "Google Drive API v3 (Account & Quota)",
      status: "NOT_CONFIGURED",
      authMode: "NONE",
      latencyMs: 0,
      summary: "No OAuth2 or Service Account credentials configured.",
      requiredScope: "https://www.googleapis.com/auth/drive.file",
    });
  } else {
    const driveAuth =
      driveAuthMode === "SERVICE_ACCOUNT_DWD" && saCreds
        ? getServiceAccountJwt(saCreds, adminEmail, ["https://www.googleapis.com/auth/drive.readonly"])
        : oauthClient!;
    const drive = google.drive({ version: "v3", auth: driveAuth });

    probes.push(
      await runProbe(
        {
          id: "drive-about",
          name: "Google Drive API v3 (Account & Quota)",
          authMode: driveAuthMode,
          requiredScope:
            driveAuthMode === "SERVICE_ACCOUNT_DWD"
              ? "https://www.googleapis.com/auth/drive.readonly"
              : "https://www.googleapis.com/auth/drive.file",
        },
        async () => {
          const res = await drive.about.get({
            fields: "user(displayName,emailAddress),storageQuota(limit,usage,usageInDrive)",
          });
          const user = res.data.user;
          const quota = res.data.storageQuota;
          const usageGb = quota?.usage ? (Number(quota.usage) / 1024 ** 3).toFixed(2) : "0";
          const limitGb = quota?.limit ? (Number(quota.limit) / 1024 ** 3).toFixed(2) : "unlimited";
          return {
            summary: `Connected as ${user?.emailAddress || user?.displayName || "unknown"} — ${usageGb} GB / ${limitGb} GB`,
            details: {
              emailAddress: user?.emailAddress || null,
              displayName: user?.displayName || null,
              usageGB: usageGb,
              limitGB: limitGb,
            },
          };
        }
      )
    );

    const rootFolderId = (process.env.GDRIVE_ROOT_FOLDER_ID || "").trim();
    if (!rootFolderId) {
      probes.push({
        id: "drive-root-folder",
        name: "Google Drive Root Folder (Unisole-LMS)",
        status: "NOT_CONFIGURED",
        authMode: driveAuthMode,
        latencyMs: 0,
        summary: "GDRIVE_ROOT_FOLDER_ID is not set.",
        requiredScope: "https://www.googleapis.com/auth/drive.file",
      });
    } else {
      probes.push(
        await runProbe(
          {
            id: "drive-root-folder",
            name: "Google Drive Root Folder (Unisole-LMS)",
            authMode: driveAuthMode,
            requiredScope: "https://www.googleapis.com/auth/drive.file",
          },
          async () => {
            const res = await drive.files.get({
              fileId: rootFolderId,
              fields: "id,name,mimeType,trashed,webViewLink",
              supportsAllDrives: true,
            });
            if (res.data.trashed) {
              throw new Error(`Folder "${res.data.name}" (${rootFolderId}) is in Trash.`);
            }
            return {
              summary: `OK — "${res.data.name}" (${res.data.id})`,
              details: {
                id: res.data.id,
                name: res.data.name,
                mimeType: res.data.mimeType,
                webViewLink: res.data.webViewLink || null,
              },
            };
          }
        )
      );
    }
  }

  // 3. Admin SDK Directory Probes (Users, Groups, Domains)
  const adminProbeConfigs = [
    {
      id: "admin-users",
      name: "Admin SDK — Directory Users",
      requiredScope: "https://www.googleapis.com/auth/admin.directory.user.readonly",
      run: async (jwt: any) => {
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
          isDelegatedAdmin: Boolean(u.isDelegatedAdmin),
          lastLoginTime: u.lastLoginTime || null,
          aliases: u.aliases || [],
        }));
        return {
          summary: `Found ${users.length} Workspace user(s)`,
          details: { count: users.length, users },
        };
      },
    },
    {
      id: "admin-groups",
      name: "Admin SDK — Directory Groups",
      requiredScope: "https://www.googleapis.com/auth/admin.directory.group.readonly",
      run: async (jwt: any) => {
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
      },
    },
    {
      id: "admin-domains",
      name: "Admin SDK — Domains",
      requiredScope: "https://www.googleapis.com/auth/admin.directory.domain.readonly",
      run: async (jwt: any) => {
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
      },
    },
  ];

  for (const cfg of adminProbeConfigs) {
    if (!saReady || !saCreds) {
      probes.push({
        id: cfg.id,
        name: cfg.name,
        status: "NOT_CONFIGURED",
        authMode: "NONE",
        latencyMs: 0,
        summary: saLoadError
          ? saLoadError
          : "Requires GOOGLE_WORKSPACE_SA_KEY_PATH (or _JSON) + GOOGLE_WORKSPACE_ADMIN_EMAIL.",
        requiredScope: cfg.requiredScope,
        fixHint:
          "Create a Service Account in Google Cloud Console, enable Domain-Wide Delegation in admin.google.com with this scope, and set the env vars.",
      });
    } else {
      const jwt = getServiceAccountJwt(saCreds, adminEmail, [cfg.requiredScope]);
      probes.push(
        await runProbe(
          {
            id: cfg.id,
            name: cfg.name,
            authMode: "SERVICE_ACCOUNT_DWD",
            requiredScope: cfg.requiredScope,
          },
          () => cfg.run(jwt)
        )
      );
    }
  }

  // 4. Google Calendar API v3 Probe
  const calAuth = saReady && saCreds
    ? getServiceAccountJwt(saCreds, adminEmail, ["https://www.googleapis.com/auth/calendar.events"])
    : oauthClient;
  const calMode: "OAUTH2" | "SERVICE_ACCOUNT_DWD" | "NONE" = saReady
    ? "SERVICE_ACCOUNT_DWD"
    : oauthClient
      ? "OAUTH2"
      : "NONE";

  if (!calAuth) {
    probes.push({
      id: "calendar-v3",
      name: "Google Calendar API v3",
      status: "NOT_CONFIGURED",
      authMode: "NONE",
      latencyMs: 0,
      summary: "No OAuth2 or Service Account credentials configured.",
      requiredScope: "https://www.googleapis.com/auth/calendar.events",
    });
  } else {
    probes.push(
      await runProbe(
        {
          id: "calendar-v3",
          name: "Google Calendar API v3",
          authMode: calMode,
          requiredScope: "https://www.googleapis.com/auth/calendar.events",
        },
        async () => {
          const calendar = google.calendar({ version: "v3", auth: calAuth });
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

  // 5. Google Meet REST API v2 Probe
  const meetAuth = saReady && saCreds
    ? getServiceAccountJwt(saCreds, adminEmail, ["https://www.googleapis.com/auth/meetings.space.readonly"])
    : oauthClient;
  const meetMode: "OAUTH2" | "SERVICE_ACCOUNT_DWD" | "NONE" = saReady
    ? "SERVICE_ACCOUNT_DWD"
    : oauthClient
      ? "OAUTH2"
      : "NONE";

  if (!meetAuth) {
    probes.push({
      id: "meet-v2",
      name: "Google Meet REST API v2",
      status: "NOT_CONFIGURED",
      authMode: "NONE",
      latencyMs: 0,
      summary: "No OAuth2 or Service Account credentials configured.",
      requiredScope: "https://www.googleapis.com/auth/meetings.space.readonly",
    });
  } else {
    probes.push(
      await runProbe(
        {
          id: "meet-v2",
          name: "Google Meet REST API v2",
          authMode: meetMode,
          requiredScope: "https://www.googleapis.com/auth/meetings.space.readonly",
        },
        async () => {
          const meet = google.meet({ version: "v2", auth: meetAuth });
          const res = await meet.conferenceRecords.list({ pageSize: 5 });
          const records = res.data.conferenceRecords || [];
          return {
            summary: `Meet API reachable (${records.length} recent conference record(s))`,
            details: {
              count: records.length,
              records: records.map((r) => ({
                name: r.name,
                startTime: r.startTime,
                endTime: r.endTime,
                space: r.space,
              })),
            },
          };
        }
      )
    );
  }

  // Scopes checklist
  const scopeChecklist: ScopeStatus[] = REQUIRED_WORKSPACE_SCOPES.map((s) => ({
    scope: s.scope,
    label: s.label,
    neededFor: s.neededFor,
    grantedInOAuth: grantedOAuthScopes.includes(s.scope),
  }));

  // Super Admin Access Matrix
  const findProbe = (id: string) => probes.find((p) => p.id === id);
  const statusFromProbe = (id: string): AccessMatrixRow["currentAppStatus"] => {
    const p = findProbe(id);
    if (!p) return "MISSING_SA_SETUP";
    if (p.status === "OK") return "WORKING";
    if (p.status === "NOT_CONFIGURED") return "MISSING_SA_SETUP";
    if ((p.error || "").toLowerCase().includes("scope") || p.httpStatus === 403) return "MISSING_SCOPE";
    return "ERROR";
  };

  const superAdminAccessMatrix: AccessMatrixRow[] = [
    {
      capability: "Store & read LMS files in Unisole-LMS Drive folder",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("drive-root-folder"),
      reason: findProbe("drive-root-folder")?.summary || "Not probed",
    },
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
      capability: "Schedule Google Calendar events & send invites",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("calendar-v3"),
      reason: findProbe("calendar-v3")?.summary || "Needs calendar.events scope",
    },
    {
      capability: "Create Meet spaces (OPEN + auto-record + auto-transcribe)",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("meet-v2"),
      reason: findProbe("meet-v2")?.summary || "Needs Meet v2 API + scopes",
    },
    {
      capability: "Fetch recordings & transcripts into LMS from Drive",
      superAdminCanDo: true,
      currentAppStatus: statusFromProbe("meet-v2"),
      reason:
        findProbe("meet-v2")?.status === "OK" && findProbe("drive-about")?.status === "OK"
          ? "Meet v2 + Drive API reachable"
          : "Requires Meet v2 API + Drive read access",
    },
  ];

  const workingCount = probes.filter((p) => p.status === "OK").length;
  const failingCount = probes.filter((p) => p.status === "FAIL").length;
  const unconfiguredCount = probes.filter((p) => p.status === "NOT_CONFIGURED").length;

  return {
    timestamp: new Date().toISOString(),
    sdk: {
      package: "googleapis",
      loaded: true,
    },
    summary: {
      totalProbes: probes.length,
      working: workingCount,
      failing: failingCount,
      notConfigured: unconfiguredCount,
      activeAuthModes: [
        ...(oauthClient ? ["OAUTH2"] : []),
        ...(saReady ? ["SERVICE_ACCOUNT_DWD"] : []),
      ],
    },
    authFlow: {
      currentOAuth2: {
        configured: Boolean(oauthClient),
        email: oauthEmail,
        grantedScopes: grantedOAuthScopes,
        expiresInSec: oauthTokenExpirySec,
        description:
          "Existing flow from gdrive:auth — uses OAuth2 refresh token (currently for Drive file storage). Cannot call Admin SDK Directory API for org-wide users unless granted by a Super Admin.",
      },
      serviceAccountDwd: {
        configured: saReady,
        saEmail: saCreds?.client_email || null,
        saClientId: saCreds?.client_id || null,
        saSource: saCreds?.source || null,
        adminImpersonationEmail: adminEmail || null,
        loadError: saLoadError || null,
        description:
          "Target Workspace flow — Service Account with Domain-Wide Delegation impersonates your Super Admin (or any of the 4-5 host accounts) to manage Admin SDK, Meet v2, Calendar, and Drive.",
      },
    },
    envVars,
    scopeChecklist,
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
        "Service Account + GOOGLE_WORKSPACE_ADMIN_EMAIL not configured. Set GOOGLE_WORKSPACE_SA_KEY_PATH (or _JSON) and GOOGLE_WORKSPACE_ADMIN_EMAIL."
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
  const { creds } = loadServiceAccountCreds();
  const defaultAdmin = (process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL || "").trim();
  const hostEmail = (options?.hostEmail || defaultAdmin || "").trim();
  const scope = "https://www.googleapis.com/auth/meetings.space.created";

  let authMode: "SERVICE_ACCOUNT_DWD" | "OAUTH2";
  let authClient: any;

  if (creds && hostEmail) {
    authMode = "SERVICE_ACCOUNT_DWD";
    authClient = getServiceAccountJwt(creds, hostEmail, [scope]);
  } else {
    const oauthClient = getOAuthClient();
    if (!oauthClient) {
      throw new Error("Neither Service Account+DWD nor OAuth2 credentials are configured.");
    }
    authMode = "OAUTH2";
    authClient = oauthClient;
  }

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
    authMode,
    impersonatedHost: authMode === "SERVICE_ACCOUNT_DWD" ? hostEmail : null,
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
