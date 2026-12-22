-- 0028: تطوير منظومة الفصول المباشرة والسبورة الذكية (الربط بالجدول، سياسات الإدارة، سجل الأحداث، تقارير إعادة الاتصال، وتكامل ما بعد الحصة).
-- ترحيل إضافي بالكامل (Additive & Idempotent) يحافظ على جميع الجداول والبيانات القائمة دون تكرار.

ALTER TABLE live_sessions
  ADD COLUMN IF NOT EXISTS timetable_slot_id UUID REFERENCES timetable_slots(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recording_allowed BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS student_interaction_allowed BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS post_class_summary TEXT,
  ADD COLUMN IF NOT EXISTS post_class_task_id UUID REFERENCES study_tasks(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_live_sessions_timetable_slot
  ON live_sessions (timetable_slot_id)
  WHERE timetable_slot_id IS NOT NULL;

ALTER TABLE live_session_attendance
  ADD COLUMN IF NOT EXISTS reconnect_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attendance_status VARCHAR(24) NOT NULL DEFAULT 'present'
    CHECK (attendance_status IN ('present', 'late', 'partial', 'absent'));

-- سجل أحداث الجلسة المباشرة للتدقيق والإشراف الإداري (دخول، خروج، إعادة اتصال، منح صلاحية، تسجيل، تلخيص AI، إنشاء واجب).
CREATE TABLE IF NOT EXISTS live_session_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  event_type VARCHAR(48) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_live_session_events_session_created
  ON live_session_events (session_id, created_at DESC);
