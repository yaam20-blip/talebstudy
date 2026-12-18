-- 0021: إضافة نافذة فتح وإغلاق الاختبار الأسبوعي/التشخيصي (opens_at, closes_at) للتحكم الدقيق بدخول الطلاب وربطه بالتقويم.
-- ترحيل إضافي بالكامل لا يعدّل البيانات القائمة.

ALTER TABLE weekly_exams
  ADD COLUMN IF NOT EXISTS opens_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS closes_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_weekly_exams_window
  ON weekly_exams (school_id, class_id, opens_at, closes_at);
