# Google Workspace (Business Standard) Integration — LMS V2 Handoff

This integration connects **Unisole LMS V2** to the **Google Workspace Business Standard** organization (`unisole.org`) using the official `googleapis` SDK and a **Service Account with Domain-Wide Delegation (DWD)**.

> **Important:** Legacy LMS Google Drive credentials (`GOOGLE_OAUTH_*` and `GDRIVE_ROOT_FOLDER_ID`) are **completely isolated and untouched**. Do not mix them with the Workspace env vars below.

---

## 1. What Is Already Built

### Backend (`unisole-engine`)
- `src/services/google-workspace.service.ts` — live diagnostics, Admin SDK user listing, and Meet space creation (`accessType: "OPEN"`, `autoRecordingGeneration`, `autoTranscriptionGeneration`).
- `src/routes/google-workspace.ts` — mounted at `/api/google-workspace/*` (protected by `SUPER_ADMIN` / `ADMIN` JWT in `staging` and `production`):
  - `GET /api/google-workspace/diagnostics`
  - `GET /api/google-workspace/users`
  - `POST /api/google-workspace/test-meet`

### Frontend (`unisole-lms-v2`)
- `src/pages/admin/AdminGoogleWorkspaceScreen.tsx` — bare-minimum Admin diagnostics UI at **`/admin/google-workspace`** (visible **only** to `admin` role in LMS V2).

---

## 2. Environment Variables Required (`unisole-engine`)

```env
GOOGLE_WORKSPACE_ADMIN_EMAIL=ajay.mokta@unisole.org
GOOGLE_WORKSPACE_SA_JSON='<single-line service account json>'
# OR for local dev / mounted key file:
# GOOGLE_WORKSPACE_SA_KEY_PATH=/path/to/unisole-lms-v2-workspace-sa.json
# Optional dedicated Drive folder ID for LMS V2 recordings:
# GOOGLE_WORKSPACE_DRIVE_FOLDER_ID=
```

Forwarded in `docker-compose.prod.yml` and `docker-compose.staging.yml`.

---

## 3. Google Cloud & Workspace Setup (Already Completed)
- **Organization:** `unisole.org` (`897815044764`)
- **GCP Project:** `unisole-lms-v2-workspace`
- **Enabled APIs:** `Admin SDK API`, `Google Meet REST API`, `Google Calendar API`, `Google Drive API`
- **Service Account:** `unisole-lms-v2-meet@unisole-lms-v2-workspace.iam.gserviceaccount.com`
- **DWD Client ID:** `118020228581456610365` (authorized with 7 scopes in `admin.google.com`)
- **Authorized DWD Scopes:**
  - `https://www.googleapis.com/auth/admin.directory.user.readonly`
  - `https://www.googleapis.com/auth/admin.directory.group.readonly`
  - `https://www.googleapis.com/auth/admin.directory.domain.readonly`
  - `https://www.googleapis.com/auth/calendar.events`
  - `https://www.googleapis.com/auth/meetings.space.created`
  - `https://www.googleapis.com/auth/meetings.space.readonly`
  - `https://www.googleapis.com/auth/drive.readonly`
- **Workspace Policy:** `iam.managed.disableServiceAccountKeyCreation` was temporarily disabled only to create the key and restored back to **`Enforced`**.
- **Connected Seats (5 Active):** `ajay.mokta@unisole.org`, `contact@unisole.org`, `mentor2@unisole.org`, `mentor3@unisole.org`, `mentor4@unisole.org`.

---

## 4. Proven Live Test Findings (Critical for Next Dev)
1. **6/6 core API probes pass** (`admin-users`, `admin-groups`, `admin-domains`, `drive-about`, `calendar-v3`, `meet-v2`). Pooled Drive quota: **10 TB**.
2. **1 single Service Account** can impersonate **any** of the 5 `unisole.org` accounts to create Meet spaces.
3. **`accessType: "OPEN"` works** — external `@gmail.com` mentors/students join with zero knocking, and `conferenceRecords.participants` tracks exact join/leave times.
4. **Google's Hard Rule for Native Auto-Recording & Auto-Transcription:**
   - Even with `autoRecordingGeneration: "ON"` and `autoTranscriptionGeneration: "ON"`, Google will **NOT** start recording/transcription if **only external `@gmail.com` users** are in the meeting.
   - An **internal `unisole.org` Workspace host account MUST join** the call for native recording & transcription to trigger (confirmed live: started within **3 seconds** of `ajay.mokta@unisole.org` joining; transcript reached `FILE_GENERATED` in Google Docs).
