# Unisole backend: modular monolith

`unisole-engine` now contains two backends that ship as **one deployable**
(one Docker image, one Node process, one port) but are built as **separate
modules** so two teams can work on them at the same time:

| Area | Folder | Package | Owner | URL space |
|---|---|---|---|---|
| Engine (LMS, auth, orders, payments, workshops, admin CMS, video) | `src/` | `unisole-engine` | Engine team | `/api/auth`, `/api/admin`, `/api/lms`, `/api/public`, ... |
| School / student system (HAPS-AI Scholar: question bank, tests and DPPs, study board, voice tutor, analytics) | `modules/school/` | `@unisole/school` | School team | `/api/school/*` (+ legacy `/api/*` aliases) |
| Platform seam (module loading, mounting, lifecycle) | `src/platform/` | part of engine | Both teams | `/api/platform/modules` |

The school code came from `UnisoleSchool2026/school-student-system-backend@main`
(commit `f1a4da0`) with **full git history** (imported with `git subtree`).

## Architecture

```mermaid
flowchart TB
  FE1[Engine frontends<br/>admin / LMS / public site] -->|HTTPS + Socket.IO| NGINX
  FE2[School frontend<br/>HAPS-AI Scholar] -->|HTTPS + WebSocket| NGINX
  NGINX[nginx] --> PROC

  subgraph PROC["unisole-engine process (port 3000)"]
    direction TB
    HTTP[HTTP server] --> HOST
    subgraph HOST["src/platform (module host)"]
      LEG[legacy URL rewrite<br/>/api/questions -> /api/school/questions]
      GUARD[503 guard if module failed]
    end
    HOST -->|/api/school/*| SCHOOL
    HOST -->|everything else| ENGINE
    subgraph SCHOOL["modules/school  (@unisole/school)"]
      SAPP[own Express sub-app<br/>CORS, 25 MB body, rate limits, errors]
      SWS[WebSocket hub<br/>non /socket.io upgrades]
    end
    subgraph ENGINE["src/  (engine)"]
      EAPP[cors, json, routes, error handler]
      EIO[Socket.IO /socket.io]
    end
  end

  subgraph PG["PostgreSQL database: unisole (one database)"]
    DB1[(schema public<br/>engine tables)]
    DB2[(schema school<br/>school tables)]
  end
  ENGINE --> DB1
  SCHOOL --> DB2
  SCHOOL -.optional.-> KAFKA[(Kafka)]
  SCHOOL -.-> GEMINI[Gemini / Groq APIs]
```

### Request routing

```mermaid
flowchart LR
  R[Incoming request] --> A{URL starts with a<br/>school legacy prefix?<br/>/api/questions, /api/tenant ...}
  A -- yes, SCHOOL_LEGACY_ROUTES=true --> B[rewrite to /api/school/...]
  A -- no --> C{starts with /api/school?}
  B --> C
  C -- yes --> D{school module status}
  D -- failed --> E[503 JSON]
  D -- ready --> F[school sub-app]
  C -- no --> G[engine middleware + routes]
```

### WebSockets on one port

```mermaid
flowchart LR
  U[HTTP Upgrade] --> Q{path starts with /socket.io?}
  Q -- yes --> S[engine Socket.IO<br/>presentations]
  Q -- no --> W[school ws hub<br/>classroom telemetry<br/>ws://host/ or ws://host/ws/school]
```

## Repository layout

```
unisole-engine/
├─ src/                          engine (TypeScript)  — engine team
│  ├─ platform/                  module host          — both teams
│  │  ├─ types.ts                PlatformModule contract
│  │  ├─ registry.ts             the ONLY place that loads modules
│  │  └─ host.ts                 mount, legacy aliases, lifecycle, 503 guard
│  └─ index.ts                   calls mountModules / initModules / ...
├─ modules/
│  └─ school/                    @unisole/school (JavaScript) — school team
│     ├─ package.json            own dependencies (npm workspace)
│     ├─ src/index.js            PUBLIC contract (createSchoolModule)
│     ├─ src/index.d.ts          its TypeScript types
│     ├─ src/app.js              Express sub-app, relative routes
│     ├─ src/realtime.js         ws hub (noServer)
│     ├─ src/legacyRoutes.js     old /api/* prefixes
│     ├─ src/config/env.js       SCHOOL_* env access
│     ├─ src/server.js           standalone runner (port 5050)
│     └─ scripts/, database/, tests/, docs/   unchanged
├─ scripts/check-module-boundaries.mjs
├─ .github/workflows/  engine-ci.yml | school-module-ci.yml | platform-ci.yml
└─ .github/CODEOWNERS
```

## The rules that keep the teams independent

1. **One door in.** The engine may only `require("@unisole/school")`, and only
   from `src/platform/registry.ts`. Everything inside `modules/school/src/`
   except `index.js` / `index.d.ts` is private to the school team.
2. **No reaching out.** Module code may not import anything outside its own
   folder (not the engine's `src/`, not another module).
3. **Own URL space.** The module owns `/api/school/*`. The engine may not add
   routes under the module's legacy prefixes (list in `legacyRoutes.js`).
4. **Own middleware.** Each module is mounted *before* the engine's global
   middleware and brings its own CORS, body limits, rate limits, 404 and error
   handler. Engine middleware never runs for school requests and vice versa.
5. **Own data, one database.** Engine and school share ONE PostgreSQL
   database (`unisole`). Engine tables live in schema `public`; every school
   connection uses `search_path = school`, so school tables live in schema
   `school` and can never resolve to an engine table (both have a `users`
   table, for example). Every school `.sql` file starts with
   `SET search_path TO school;` and qualifies its DROPs
   (`npm run test:sql-safety -w @unisole/school`). `drizzle.config.ts` has
   `schemaFilter: ["public"]` so drizzle-kit never touches `school`.
   `node scripts/check-database-isolation.mjs` verifies a live database.
6. **Own env namespace.** Generic names (`DATABASE_URL`, `PORT`,
   `CORS_ORIGIN`, `DATA_DIR`, `TRUST_PROXY`, `DATABASE_SSL`,
   `DATABASE_REQUIRED`, `FRONTEND_URL`) belong to the engine; the school
   module reads them only as `SCHOOL_*` when hosted.
7. **Failure isolation.** If the school module fails to start, its URLs return
   503 and `/api/platform/modules` shows why; the engine keeps serving.

Rules 1-3 are enforced in CI by `npm run check:boundaries`.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `ENABLED_MODULES` | `school` | Modules to load. `none` = engine only (module code is never loaded). |
| `SCHOOL_DATABASE_URL` | unset (memory) | Same URL as `DATABASE_URL` (merged database). |
| `SCHOOL_DATABASE_SCHEMA` | `school` | Schema holding all school tables (created automatically; `public` is refused). |
| `SCHOOL_DATABASE_POOL_MAX` | `10` | School connection pool (engine uses 50; PostgreSQL default limit is 100). |
| `SCHOOL_ALLOW_LOCALHOST_ORIGINS` | `true`, `false` if `NODE_ENV=production` | May frontends on `http://localhost:*` call the API? Staging yes, production no. |
| `SCHOOL_DATABASE_REQUIRED` | `false` | `true` in production: school answers 503 instead of running without saved data. |
| `SCHOOL_DATABASE_SSL` | on when `NODE_ENV=production` | Set `false` for the compose-internal Postgres. |
| `SCHOOL_DATABASE_AUTO_CREATE` | `true` | Only used if the URL names a database that does not exist yet. |
| `SCHOOL_LEGACY_ROUTES` | `true` | Keep old `/api/questions`... URLs. Turn off after the school frontend moves to `/api/school`. |
| `SCHOOL_CORS_ORIGIN` / `SCHOOL_FRONTEND_URL` | allow all | Deployed school frontends, e.g. `https://unisole-school.vercel.app`; `*` wildcard allowed inside a host (`https://unisole-school-*.vercel.app`). Applies to HTTP and WebSocket. |
| `SCHOOL_DATA_DIR` | `/app/data/school` in Docker | Runtime files of the school module. |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `KAFKA_*`, `WHATSAPP_*`, `RATE_LIMIT_*`, `DEFAULT_SCHOOL_ID` | | School-only keys, same names as before. |

## Day-to-day commands (from the repo root)

| Task | Command |
|---|---|
| Install everything | `npm install` |
| Run merged backend (engine + school) | `npm run dev` |
| Run school module alone on :5050 (old URLs) | `npm run dev:school` |
| Run engine alone | `ENABLED_MODULES=none npm run dev` |
| School tests (11 suites) | `npm run test:school` |
| Engine typecheck | `npm run typecheck` |
| Boundary check | `npm run check:boundaries` |
| Everything CI checks locally | `npm run verify` |
| Add a dependency to the school module | `npm install <pkg> -w @unisole/school` |
| Add a dependency to the engine | `npm install <pkg>` |

## Frontend migration (school frontend)

1. Point the school frontend's API base URL at the engine host. Old paths
   keep working through the legacy aliases.
2. Change the health check from `/api/health` (now the engine's) to
   `/api/school/health`.
3. WebSocket: `ws://<engine-host>/` keeps working; prefer
   `ws://<engine-host>/ws/school`.
4. Gradually switch calls to `/api/school/...`. Responses with the header
   `X-Unisole-Legacy-Route` show which calls still use old URLs.
5. When none are left, set `SCHOOL_LEGACY_ROUTES=false` and delete the
   prefixes from `legacyRoutes.js`.

## Adding another module later

1. `modules/<name>/package.json` named `@unisole/<name>`, main file exporting a
   factory that returns a `PlatformModule` (see `src/platform/types.ts`).
2. Register it in `src/platform/registry.ts` and add it to `ENABLED_MODULES`.
3. Add its `package.json` COPY line in both stages of the `Dockerfile`.
4. Add owners in `.github/CODEOWNERS` and a path-filtered workflow.

## Moving a module out again (if one day it needs its own service)

The module already has its own package, database, env namespace, URL space and
standalone runner (`src/server.js`). Extraction = deploy `modules/<name>` as its
own container, route `/api/<name>` to it in nginx, remove it from
`ENABLED_MODULES`. No code in the engine has to change.

## Fresh database (new environment)

The engine's start-up DDL creates only part of its tables on an empty
database (this was already so on `production` before the merge). For a brand
new database run, once, before the first start:

```
DATABASE_URL=... npx drizzle-kit push --force   # engine tables (public only)
npm run db:migrate && npm run db:seed:system
```

The school schema is created by the school module on its first start.
