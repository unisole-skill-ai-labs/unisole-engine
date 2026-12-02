-- DOWN MIGRATION: Reversible rollback for 0007_perf_indexes.sql

DROP INDEX IF EXISTS idx_users_role_created;
DROP INDEX IF EXISTS idx_calendar_events_time_range;
DROP INDEX IF EXISTS idx_course_modules_course_pos;
DROP INDEX IF EXISTS idx_submissions_created_at;
DROP INDEX IF EXISTS idx_submissions_user_pathway;
DROP INDEX IF EXISTS idx_lesson_progress_user_pathway;
DROP INDEX IF EXISTS idx_enrollments_user_pathway;
