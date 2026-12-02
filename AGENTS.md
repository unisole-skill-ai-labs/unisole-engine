# AGENTS.md

Guidance for developers and AI coding agents working in **unisole-engine** — the TypeScript/Express + Drizzle ORM (PostgreSQL) backend API for the Unisole EdTech platform.

## Project Overview

- **Runtime & Stack:** Node.js 22 (Alpine), Express 4, Socket.IO 4.8, Drizzle ORM 0.45 + `pg`, PostgreSQL 16, TypeScript 5.5 (strict).
- **Architecture:** Unidirectional layered flow:
  `Route Group (src/routes/) -> Middleware (src/middleware/) -> Controller (src/controllers/) -> Service (src/services/) -> Repository (src/repositories/) -> PostgreSQL (src/db/schema.ts)`

## Commands

```bash
npm install                  # install dependencies
npm run dev                  # watch-mode API on http://localhost:3000
npm run typecheck            # tsc --noEmit
npm run build                # compile TypeScript to dist/
npm run check:env            # verify required production env var names (never prints values)
npm run db:push              # push Drizzle schema to DATABASE_URL
npm run db:migrate:dev       # run SQL migrations
npm run db:seed:dev          # seed foundational system data
```

## Key Conventions

- **Environment variables:** Copy `.env.example` to `.env` for local development. Never commit `.env` or real secrets. All AI/LLM, storage, OTP, and payment keys belong only in the server `.env`.
- **Auth:**
  - Students log in via Phone OTP (`/api/auth/send-otp`, `/api/auth/verify-otp`) or optional LMS Password login (`/api/auth/password-login` when `PASSWORD_LOGIN_ENABLED=true`).
  - Staff (`ADMIN`, `SUPER_ADMIN`, `MENTOR`, etc.) use `/api/auth/admin-login` or OTP and are blocked from student password login.
  - `GET /api/auth/methods` returns `{ otpEnabled, passwordLoginEnabled, passwordNoForcedChange }`.
- **LMS Enrollment Parity:** `lmsService.getActiveUserEnrollments` and `hasActiveAccessToKeys` in `src/services/lms.service.ts` are the single source of truth for student Courses list, Dashboard summary, and pathway/lesson access checks.
- **Storage & Video:** Supports `local`, `gdrive`, and `azure` (HLS) modes configured via `VIDEO_STORAGE_MODE` and `STORAGE_STRICT`.
- **AI / SmartBoard:** Gated by `AI_FEATURES_ENABLED=true`. Uses `LLM_PROVIDER` (default `gemini`) and `LLM_FALLBACK_PROVIDER` (default `groq`) with `GEMINI_MODEL` (`gemini-2.5-flash`) and `GROQ_MODEL` (`llama-3.3-70b-versatile`).
