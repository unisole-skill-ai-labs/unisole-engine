# @unisole/school — school module of unisole-engine

This folder was the `school-student-system-backend` repository. Since the merge
it lives inside `unisole-engine` as a self-contained module (history kept).
Architecture, rules and env: `docs/architecture/MODULAR_MONOLITH.md`.

## What changed for the school team

| Before (own repo) | Now (module) |
|---|---|
| `npm install` in repo root | `npm install` in the **engine root** (npm workspaces) |
| `npm run dev` → :5050 | `npm run dev:school` (root) or `npm run dev` here → :5050, same URLs |
| `npm test`, `npm run test:*` | same here, or `npm run test:school` from root (all suites) |
| `src/server.js` built the app | `src/app.js` builds a mountable sub-app; `src/server.js` is the standalone runner |
| served `/api/...` | in the engine: `/api/school/...` (old `/api/...` still work) |
| own database `haps_scholar_db` | the engine's database, schema `school` (`SCHOOL_DATABASE_URL` + `SCHOOL_DATABASE_SCHEMA`) |
| `ws://host/` | same, plus `ws://host/ws/school` |
| own CI / CD | `.github/workflows/school-module-ci.yml`; deploy = engine image |

## Rules

- The engine sees only `src/index.js` (+ `src/index.d.ts`). Change anything
  else freely. If you change the contract, update `index.d.ts` and tell the
  engine team.
- Do not import files outside `modules/school/`.
- New top-level router in `src/app.js`? Add its prefix to `src/legacyRoutes.js`
  only if old clients call it without `/school`.
- Read shared env keys via `env()` from `src/config/env.js`.
- Every `.sql` file must start with `SET search_path TO school;` and qualify
  DROP/TRUNCATE with `school.` (enforced by `npm run test:sql-safety`).
  Never reference `public.` - that is the engine's data.
- Add dependencies with `npm install <pkg> -w @unisole/school` from the root.
