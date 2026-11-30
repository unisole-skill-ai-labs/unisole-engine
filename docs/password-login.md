# Student Password Login Fallback

## How It Works
- **OTP remains the default** student login method (`POST /api/auth/send-otp`, `POST /api/auth/verify-otp`).
- When OTP delivery fails (e.g., Fast2SMS WhatsApp or SMS outage), the backend marks the OTP row `FAILED`, logs a non-secret error line, and returns **HTTP `503`** (`OTP_DELIVERY_FAILED`) so the UI never advances to the OTP entry screen and offers **"Try again"**, **"Send code by SMS instead"**, and (on `unisole-lms` when enabled) **"Login with Password"** (while `unisole-seo` shows a link to log in on the Learning portal).
- When `PASSWORD_LOGIN_ENABLED=true`, `GET /api/auth/methods` exposes `{ otpEnabled: true, passwordLoginEnabled: true, passwordNoForcedChange: true }`, which reveals the **"Password"** tab on `unisole-lms` (the `unisole-seo` website stays OTP-only).
- Students cannot self-register with a password during an outage. Only `SUPER_ADMIN` and `ADMIN` can issue, reset, unlock, or clear student passwords from the LMS **Students** page.
- Generated passwords are 10 characters from an unambiguous alphabet (`crypto.randomInt`, guaranteed >=1 letter and >=1 digit), or admins can type a custom password (8–72 chars, >=1 letter and >=1 digit). Both are stored only as `bcrypt` (cost `10`) hashes.
- By default, admin-set passwords have **no expiry** (`password_expires_at = null`) and **no forced password change** (`must_change_password = false`). Admins can optionally choose **24 hours** or **7 days** expiry (`TEMP_PASSWORD_TTL_HOURS`, default `168` hours) and optionally check **"Ask the student to change it at first login"**.
- Staff accounts (`ADMIN`, `SUPER_ADMIN`, `MENTOR`, `PROGRAM_MANAGER`, etc.) cannot use `/api/auth/password-login` (returns generic `401`); staff continue using `/admin/login` or OTP.
- Changing a password updates `password_updated_at`, which immediately invalidates older access and refresh tokens.

## Environment Variables (Names Only)
- `PASSWORD_LOGIN_ENABLED` — Set to `"true"` to enable `/api/auth/password-login` and show the Password tab in the UI; any other value (default `"false"`) returns `503` and hides the tab.
- `TEMP_PASSWORD_TTL_HOURS` — Duration in hours used when an admin chooses the optional `"7 days"` expiry (default `168`; unused when `"Never"` is selected).

## Kill Switch & Turning It On / Off on the Server
1. SSH into the server and open the `.env` file used by Docker Compose.
2. Set `PASSWORD_LOGIN_ENABLED=true` (to turn on) or `PASSWORD_LOGIN_ENABLED=false` (to turn off immediately).
3. Recreate only the `api` container so the new environment variable takes effect without touching the database:
   ```bash
   docker compose --env-file .env -f docker-compose.prod.yml up -d --no-deps --force-recreate api
   ```
4. Verify `GET /api/auth/methods` returns `"passwordLoginEnabled": true` (or `false`).

## How Admins Create and Hand Over Passwords Safely
1. In the LMS, open **Admin -> Students** (visible to `SUPER_ADMIN` and `ADMIN` only).
2. For one student: click **Password** on the student row (or **Set / reset password** in the student drawer) and click **Generate Temporary Password**.
3. For multiple students: select checkboxes, click **Set passwords for selected**, confirm the student count (optionally filtering to `ACTIVE` enrollments), and download the one-time CSV if needed.
4. **Handover rule:** **Share by phone or in person. Never in a group chat.** Temporary passwords are shown once and cannot be retrieved again from the server.

## Lockout & Rate-Limit Rules
- **Per-account lockout:** 5 consecutive failed password attempts lock the account for **15 minutes**, returning `429` (`Too many attempts. Try again in N minutes.`). Both known and unknown phone numbers follow the same response and `bcrypt` timing class to prevent account enumeration.
- **Rate limits:** Per-phone limit of **10 failed attempts per 15 minutes** (successful logins are not penalized); per-IP limit of **200 attempts per 15 minutes** to accommodate shared college Wi-Fi NATs.
- Admins can unlock a student early via **Unlock** in the student password modal (`POST /api/admin/students/:id/unlock`).

## Rollback
1. **Instant disable (no deploy):** Set `PASSWORD_LOGIN_ENABLED=false` in `.env` and recreate the `api` container (see Kill Switch above).
2. **Code rollback:** Revert or redeploy the previous container/Vercel build. All schema additions (`must_change_password`, `password_updated_at`, `failed_login_count`, `locked_until`, `password_expires_at`, `auth_audit_logs`) are additive and safe to leave in place.

## Privacy Notes
- Plaintext passwords are never stored in the database, never written to server logs, and never returned after the single creation response.
- `auth_audit_logs` records only `id`, `actor_user_id`, `target_user_id`, `action`, `ip`, and `created_at` (never passwords or hashes).
- Bulk CSV exports are generated strictly in browser memory and cleared when the modal closes.
