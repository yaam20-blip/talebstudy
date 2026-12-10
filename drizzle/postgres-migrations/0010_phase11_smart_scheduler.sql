-- Phase 11: تفضيلات الروتين اليومي للطالب لمحرك الجدولة المنزلية الذكية ومنع تراكم المهام.

ALTER TABLE "app_users"
  ADD COLUMN IF NOT EXISTS "school_end_time" varchar(5) NOT NULL DEFAULT '13:30',
  ADD COLUMN IF NOT EXISTS "lunch_rest_minutes" integer NOT NULL DEFAULT 60
    CHECK ("lunch_rest_minutes" BETWEEN 0 AND 180),
  ADD COLUMN IF NOT EXISTS "sleep_time" varchar(5) NOT NULL DEFAULT '21:30',
  ADD COLUMN IF NOT EXISTS "evening_break_start" varchar(5) NOT NULL DEFAULT '18:00',
  ADD COLUMN IF NOT EXISTS "evening_break_minutes" integer NOT NULL DEFAULT 60
    CHECK ("evening_break_minutes" BETWEEN 0 AND 120),
  ADD COLUMN IF NOT EXISTS "max_session_minutes" integer NOT NULL DEFAULT 50
    CHECK ("max_session_minutes" BETWEEN 20 AND 60),
  ADD COLUMN IF NOT EXISTS "short_break_minutes" integer NOT NULL DEFAULT 15
    CHECK ("short_break_minutes" BETWEEN 5 AND 30),
  ADD COLUMN IF NOT EXISTS "max_daily_study_minutes" integer NOT NULL DEFAULT 225
    CHECK ("max_daily_study_minutes" BETWEEN 30 AND 360);
