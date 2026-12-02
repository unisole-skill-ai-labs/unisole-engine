# Unisole Engine

> **Modular monolith.** This repository also contains the school / student
> system backend as the module `modules/school` (`@unisole/school`, served at
> `/api/school`). Both ship in one image and one process but are owned and
> tested separately. Start here: [docs/architecture/MODULAR_MONOLITH.md](docs/architecture/MODULAR_MONOLITH.md).

Production TypeScript backend engine for the Unisole EdTech Platform — an Express + Drizzle (PostgreSQL) REST API with real-time Socket.IO support.

## Tech Stack

- **Runtime:** Node.js 22 (Alpine)
- **Framework:** Express 4 + Socket.IO 4.8
- **ORM:** Drizzle ORM 0.45 + `pg`
- **Database:** PostgreSQL 16
- **Authentication:** Phone OTP (`otp_verifications`), staff username/password login, SSO codes (`sso_codes`), bcrypt hashing & JWT
- **Storage & Payments:** Azure Blob Storage, Google Cloud Storage, Razorpay
- **Language:** TypeScript 5.5 (strict)
- **Deployment:** Docker (multi-stage build) + Docker Compose

## Getting Started

### Prerequisites

- Node 20+ and PostgreSQL (local dev), or Docker + Docker Compose

### Local Development

```bash
npm install
cp .env.example .env        # set DATABASE_URL, JWT_SECRET, JWT_REFRESH_SECRET, etc.
npm run db:seed:dev         # seed system data (or npm run build && npm run db:seed)
npm run dev                 # tsx watch, http://localhost:3000
```

### Docker (recommended)

```bash
docker compose up -d --build
```

- API (`unisole-engine`): `http://localhost:3000`
- Postgres 16 (`db`): `localhost:5433` (mapped to container `5432`; creds `postgres` / `postgres`, database `unisole`)
- Admin (`unisole-admin`): `http://localhost:5173`
- LMS (`unisole-lms`): `http://localhost:5174`
- SEO (`unisole-seo`): `http://localhost:5175`

## Scripts

| Command                   | Description                                            |
| ------------------------- | ------------------------------------------------------ |
| `npm run dev`             | Watch mode dev server (`tsx watch src/index.ts`)       |
| `npm run build`           | Compile TypeScript to `dist/`                          |
| `npm run start`           | Run compiled server (`node dist/index.js`)             |
| `npm run typecheck`       | Type-check without emitting (`tsc --noEmit`)           |
| `npm run check:env`       | Verify required production env vars are set            |
| `npm run db:generate`     | Generate Drizzle migrations                            |
| `npm run db:push`         | Push schema to database                                |
| `npm run db:migrate`      | Apply migrations (compiled)                            |
| `npm run db:migrate:dev`  | Apply migrations (`tsx`)                               |
| `npm run db:seed`         | Seed system data (compiled)                            |
| `npm run db:seed:dev`     | Seed system data (`tsx`)                               |
| `npm run db:seed:partners`| Seed partner colleges (compiled)                       |
| `npm run db:seed:demo`    | Seed demo analytics (compiled)                         |
| `npm run db:seed:survey`  | Seed survey data (`tsx`)                               |
| `npm run db:sync:pathways`| Sync canonical pathways (compiled / `:dev` for `tsx`)  |
| `npm run seed:ai-agent`   | Seed AI Agent curriculum (compiled / `:dev` for `tsx`) |
| `npm run seed:genai`      | Seed GenAI curriculum (compiled / `:dev` for `tsx`)    |
| `npm run db:seed:calendar`| Seed AI Agent calendar (compiled / `:dev` for `tsx`)   |
| `npm run video:diagnose`  | Diagnose video pipeline (`tsx`)                        |
| `npm run video:validate`  | Validate HLS video streams                             |
| `npm run video:reencode`  | Re-encode HLS video streams                            |
| `npm run gdrive:auth`     | Authenticate Google Drive integration                  |
| `npm run drive:diagnose`  | Diagnose Google Drive integration                      |
| `npm run backfill:dry-run`| Dry-run legacy backfill                                |

## Architecture

Layered architecture — each request flows in one direction:

```text
Route Group → Middleware → Controller → Service → Repository → PostgreSQL
```

| Layer        | Responsibility                                              | Location            |
| ------------ | ----------------------------------------------------------- | ------------------- |
| Route        | Path mapping, rate limiting, auth middleware wiring         | `src/routes/`       |
| Middleware   | Cross-cutting: JWT auth, role check, validation, errors     | `src/middleware/`   |
| Controller   | HTTP request parsing, response formatting                   | `src/controllers/`  |
| Service      | Business logic, validation, hierarchy & storage services    | `src/services/`     |
| Repository   | Data access layer (Drizzle ORM & SQL)                       | `src/repositories/` |
| DB Schema    | Drizzle tables, sequences, enums, relations, init DDL       | `src/db/`           |
| Realtime     | Socket.IO presentation & live audience rooms                | `src/socket/`       |

## API Route Groups

Base path: `http://localhost:3000` (Health checks: `GET /`, `GET /health`, `GET /api/health`)

### 1. Authentication (`/api/auth`)
- `POST /api/auth/check-user` — Look up user by phone
- `POST /api/auth/admin-login` — Staff / admin username & password login
- `POST /api/auth/login` — Student / roadshow login
- OTP send/verify, token refresh, SSO code creation/exchange, and `/me`

### 2. Admin & Staff Operations (`/api/admin/*`)
Protected by `authMiddleware` and `requireRole(["SUPER_ADMIN", "ADMIN", "MEMBER", "SALES", "MENTOR", "COURSE_MANAGER", "PROGRAM_MANAGER"])`:
- `/api/admin/dashboard` — Dashboard stats & academic metrics
- `/api/admin/my-work` — Centralized staff task & lead workspace
- `/api/admin/leads` — Lead management CRM
- `/api/admin/projects`, `/api/admin/sub-projects`, `/api/admin/hierarchy` — WorkSole projects & hierarchy
- `/api/admin/tasks`, `/api/admin/team`, `/api/admin/templates`, `/api/admin/daily-logs` — Team, tasks, SOP templates & EOD logs
- `/api/admin/students`, `/api/admin/colleges`, `/api/admin/branches`, `/api/admin/categories` — Platform entities
- `/api/admin/pathways`, `/api/admin/courses`, `/api/admin/modules`, `/api/admin/lessons` — Curriculum CRUD & sequencing
- `/api/admin/videos`, `/api/admin/lessons/:id/video` — Video upload & HLS processing
- `/api/admin/enrollments`, `/api/admin/submissions`, `/api/admin/mentorship` — Enrollments, submissions & mentorship
- `/api/admin/presentations`, `/api/admin/surveys` — Roadshow presentations & surveys
- Financial suite (`SUPER_ADMIN` & `ADMIN` only): `/api/admin/orders`, `/api/admin/pricing`, `/api/admin/coupons`, `/api/admin/payments`

### 3. Student LMS (`/api/lms/*`)
Protected by `authMiddleware` (plus short-lived `playJwt` token query param for HLS playlists):
- `GET /api/lms/me`, `PUT /api/lms/me` — Learner profile
- `GET /api/lms/dashboard`, `GET /api/lms/dashboard/summary` — Dashboard aggregation
- `POST /api/lms/module-visit` — Record module visit
- `GET /api/lms/pathways`, `GET /api/lms/pathways/:id` — Enrolled pathways & curriculum tree
- `GET /api/lms/lessons/:id` — Lesson content
- `GET /api/lms/lessons/:id/hls/*` — Signed HLS playlist & segment delivery
- `GET /api/lms/lessons/:id/attachment`, `GET /api/lms/lessons/:id/resources/:resourceId` — Lesson attachments & resources
- Mentorship, calendar events, notes, assignment submissions, enrollments & payments

### 4. Public Catalog (`/api/public/*`) — Unauthenticated
- `GET /api/public/courses`, `GET /api/public/courses/:slug` — Published courses
- `GET /api/public/pathways`, `GET /api/public/pathways/:slug`, `GET /api/public/programs` — Published pathways & programs
- `GET /api/public/categories`, `GET /api/public/colleges`, `GET /api/public/branches` — Active metadata
- `GET /api/public/pricing`, `POST /api/public/coupons/validate` — Public pricing & coupon validation
- `GET /api/public/presentations/sessions/:sessionCode`, `POST /api/public/presentations/sessions/:sessionCode/join` — Live roadshow sessions

### 5. Standalone, Partner & Webhook Routes
- `/api/orders`, `/api/payments` — Order & payment flows
- `/api/webhooks` — Payment webhooks (e.g. Razorpay)
- `/api/iapt`, `/api/v1/iapt` — IAPT NAIN registrations
- `/api/workshop`, `/api/public/workshop` — Workshop registration & slots
- `/api/surveys`, `/api/public/surveys` — Public survey endpoints

## Database Schema (46 Tables in `src/db/schema.ts`)

- **Core & Auth:** `users`, `otp_verifications`, `sso_codes`, `colleges`, `branches`, `categories`
- **Curriculum & Pathways:** `pathways`, `pathway_categories`, `pathway_colleges`, `courses`, `pathway_courses`, `modules`, `course_modules`, `lessons`, `module_lessons`
- **Commerce & Pricing:** `offerings_pricing`, `coupons`, `orders`, `order_items`, `payments`, `enrollments`
- **Learning & Mentorship:** `lesson_progress`, `submissions`, `course_assignments`, `assignment_submissions`, `notes`, `calendar_events`, `program_managers`, `mentors`, `mentor_mentees`
- **WorkSole & Operations:** `team_departments`, `task_templates`, `projects`, `sub_projects`, `tasks`, `task_subtasks`, `task_comments`, `daily_eod_logs`
- **Presentations, Leads & Surveys:** `presentations`, `presentation_sessions`, `presentation_leads`, `leads`, `lead_call_logs`, `surveys`, `survey_responses`
- **Programs & Registrations:** `iapt_nain_registrations`
