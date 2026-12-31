-- Mentor Portal Backend Support:
-- 1. Live class meeting link & scheduled timestamp on lessons (separate from post-class video_url)
-- 2. Read/delivery receipts on batch_messages
-- 3. Numeric marks on lesson_assignment_submissions
-- 4. Delivery channel persistence on notices

ALTER TABLE public.lessons
  ADD COLUMN IF NOT EXISTS meeting_link TEXT,
  ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;

ALTER TABLE public.batch_messages
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_batch_messages_unread
  ON public.batch_messages (batch_id, student_id, channel)
  WHERE read_at IS NULL;

ALTER TABLE public.lesson_assignment_submissions
  ADD COLUMN IF NOT EXISTS marks NUMERIC;

ALTER TABLE public.notices
  ADD COLUMN IF NOT EXISTS channel VARCHAR(40) NOT NULL DEFAULT 'In-App Only';
