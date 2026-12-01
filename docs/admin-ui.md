# Admin & Mentor UI Architecture (`unisole-lms` & `unisole-engine`)

## Role & Access Rules (Server-Enforced)
Role checks inspect `req.user.role`, `req.user.roles`, and `req.user.metadata.roles` via `unisole-engine/src/utils/admin-roles.ts`:
- `SUPER_ADMIN` / `ADMIN`: Full global read/write access across Dashboard, Courses, Students, Submissions, Calendar, and Live Attendance.
- `MENTOR`: Scoped strictly to their own active mentees (`mentor_mentees.status = 'ACTIVE'`) on Dashboard, Students (read-only), and Submissions (list, detail, file stream, and review/grade).
- `PROGRAM_MANAGER` / `COURSE_MANAGER`: Keep access to Courses, Calendar, and Live Attendance. Cannot view or review Submissions unless the user also holds `MENTOR` (in which case they are scoped to their own active mentees).
- `STUDENT`: Blocked from `/admin` UI and `/api/admin/*` endpoints.

## Navigation & Layout (`AdminLayout.tsx`)
- Desktop: Fixed `240px` (`w-60`) always-open sidebar (no collapse button, ignores `admin_sidebar_collapsed`).
- Mobile (`< 768px`): Top bar with menu button opening an accessible drawer (`role="dialog"`, focus trap, `Escape` closes, closes on navigation).
- Header: `Unisole Admin`. Footer: user name, plain role label, `Open student app`, `Log out`, theme toggle.
- Primary items: `Dashboard` (`/admin`), `Courses` (`/admin/courses`), `Students` (`/admin/students`), `Submissions` (`/admin/submissions` with role-scoped pending badge hidden when 0).
- `Schedule` group: `Calendar` (`/admin/calendar`), `Live Attendance` (`/admin/attendance`).
- Legacy `/admin/mentor-view` redirects to `/admin/students`.

## Dashboard (`/admin` & `GET /api/admin/dashboard/summary-lite`)
- Three clickable stat cards (`To review`, `Total learners`, `Active courses`) plus `Latest submissions` (up to 8 newest items needing review).
- `PROGRAM_MANAGER` / `COURSE_MANAGER` without `MENTOR` redirect to `/admin/courses`.

## Unified Submissions (`/admin/submissions`, `/admin/submissions/:assignmentId`)
- `GET /api/admin/submissions/unified` and `GET /api/admin/submissions/unified/:assignmentId` unify `submissions` (excluding `QUIZ`/`MCQ`/`DRAFT`) and `lesson_assignment_submissions`.
- Test accounts and unlinked (`Orphaned`) activities are excluded by default (admins may toggle them on; unlinked titles fall back to `"Deleted activity"`).
- Review side panel (`role="dialog"`, focus trap, `Escape` closes, `Prev`/`Next` + `ArrowLeft`/`ArrowRight`) supports text links, `PdfViewer`, images, text/code, video, instructions accordion, comments, and `Mark as reviewed` / `Mark as not reviewed`.

## Students (`/admin/students` & `GET /api/admin/students`)
- Server-side pagination (`paginated=true`), search, course/mentor/status filters, `More filters` popover for password status, and `Hide test accounts` enabled by default.
