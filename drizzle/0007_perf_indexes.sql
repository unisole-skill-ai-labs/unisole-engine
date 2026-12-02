-- UP MIGRATION: Additive performance indexes for high-volume query acceleration
-- Reversible down migration: drizzle/0007_perf_indexes_down.sql

-- 1. Enrollments composite index: user_id + pathway_id (for pathway permission and progress lookups)
CREATE INDEX IF NOT EXISTS idx_enrollments_user_pathway ON enrollments(user_id, pathway_id);

-- 2. Lesson progress composite index: user_id + pathway_id (eliminates Seq Scan in getStudentProgress)
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_pathway ON lesson_progress(user_id, pathway_id);

-- 3. Submissions composite index: user_id + pathway_id (for fast student submissions filter)
CREATE INDEX IF NOT EXISTS idx_submissions_user_pathway ON submissions(user_id, pathway_id);

-- 4. Submissions created_at sort index (for submissions audit timeline)
CREATE INDEX IF NOT EXISTS idx_submissions_created_at ON submissions(created_at DESC);

-- 5. Course modules composite index: course_id + position (for module ordering without file sort)
CREATE INDEX IF NOT EXISTS idx_course_modules_course_pos ON course_modules(course_id, position);

-- 6. Calendar events time range index (for schedule lookups)
CREATE INDEX IF NOT EXISTS idx_calendar_events_time_range ON calendar_events(start_time, end_time);

-- 7. Users composite index: role + created_at (for admin students roster filtering & pagination)
CREATE INDEX IF NOT EXISTS idx_users_role_created ON users(role, created_at DESC);
