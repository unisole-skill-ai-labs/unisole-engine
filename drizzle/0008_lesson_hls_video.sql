ALTER TABLE "lessons"
  ADD COLUMN IF NOT EXISTS "video_provider" varchar(20) NOT NULL DEFAULT 'YOUTUBE',
  ADD COLUMN IF NOT EXISTS "video_status" varchar(20) NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "video_hls_path" text,
  ADD COLUMN IF NOT EXISTS "video_error" text,
  ADD COLUMN IF NOT EXISTS "video_updated_at" timestamp with time zone;
