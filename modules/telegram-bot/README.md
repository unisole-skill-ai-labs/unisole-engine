# `@unisole/telegram-bot` (Engine Platform Module)

Self-contained, toggleable Telegram bot module inside `unisole-engine/modules/telegram-bot/`.

## Enable / Instant Rollback
- **Enable:** Add `telegram-bot` to `ENABLED_MODULES` in `unisole-engine/.env`:
  ```env
  ENABLED_MODULES=school,telegram-bot
  TELEGRAM_BOT_TOKEN=<your_bot_token>
  TELEGRAM_BOT_USERNAME=<bot_username>
  TELEGRAM_BOT_MODE=polling   # or "webhook" in production
  ```
- **Instant Rollback (zero code changes):** Set `ENABLED_MODULES=school` or `TELEGRAM_BOT_ENABLED=false` and restart `unisole-engine`. The module is never loaded or started.
- **Full Removal:** Delete `modules/telegram-bot/`, remove the `telegram-bot` entry from `src/platform/registry.ts`, and remove `"@unisole/telegram-bot"` from root `package.json`.

## Schema Safety
All database changes are **strictly additive and idempotent** (`src/store/schema.ts`):
- Adds nullable columns to `users` and `internship_batches`.
- Creates module-owned tables: `telegram_invites`, `telegram_pending_join_requests`, `telegram_reminder_state`, `telegram_bot_assignments`, `telegram_bot_assignment_submissions`.

## Health & Webhook
- `GET /api/telegram-bot/health`
- `POST /api/telegram-bot/webhook` (active when `TELEGRAM_BOT_MODE=webhook`)
