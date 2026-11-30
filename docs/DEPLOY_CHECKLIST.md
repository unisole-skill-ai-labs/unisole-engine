# Deployment Checklist

1. **Pre-flight Environment Check (names only, never prints values):**
   ```bash
   npm run check:env
   ```
2. **Staging Deploy:**
   - Merge changes to `staging` and push (`unisole-engine`, `unisole-lms`, `unisole-seo`).
   - Set `PASSWORD_LOGIN_ENABLED=true` and `TEMP_PASSWORD_TTL_HOURS=168` in staging `.env`.
   - Recreate `api-staging`:
     ```bash
     docker compose --env-file .env -f docker-compose.staging.yml up -d --no-deps --force-recreate api-staging
     ```
   - Smoke test `GET /api/auth/methods`, Admin **Students -> Password** modal, and student Password tab login.
3. **Production Deploy:**
   - Merge to `production` and push.
   - Set `PASSWORD_LOGIN_ENABLED=true` and `TEMP_PASSWORD_TTL_HOURS=168` in production `.env`.
   - Recreate `api`:
     ```bash
     docker compose --env-file .env -f docker-compose.prod.yml up -d --no-deps --force-recreate api
     ```
   - Smoke test `GET /api/auth/methods` and 1 student login.
4. **Rollback:**
   - Set `PASSWORD_LOGIN_ENABLED=false` in `.env` and re-run the `docker compose ... up -d --no-deps --force-recreate` command above.
