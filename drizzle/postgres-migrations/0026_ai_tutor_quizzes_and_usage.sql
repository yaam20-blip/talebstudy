-- Phase 35 (AUD-08): نقل اختبارات المعلم الذكي النشطة وسجل استهلاك/حصص الذكاء الاصطناعي إلى PostgreSQL
-- ترحيل إضافي بالكامل (Additive-only) دون المساس بأي جداول أو بيانات قائمة.

CREATE TABLE IF NOT EXISTS ai_active_quizzes (
  token UUID PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL,
  lesson_record_id UUID REFERENCES lesson_records(id) ON DELETE SET NULL,
  subject_name VARCHAR(160) NOT NULL,
  lesson_title VARCHAR(240) NOT NULL,
  mode VARCHAR(32) NOT NULL DEFAULT 'quiz',
  difficulty VARCHAR(24) NOT NULL DEFAULT 'medium',
  questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_active_quizzes_student_expires
  ON ai_active_quizzes (student_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS ai_tutor_usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  school_id UUID REFERENCES schools(id) ON DELETE SET NULL,
  service_type VARCHAR(40) NOT NULL,
  provider VARCHAR(40) NOT NULL,
  has_image BOOLEAN NOT NULL DEFAULT false,
  prompt_chars INT NOT NULL DEFAULT 0,
  reply_chars INT NOT NULL DEFAULT 0,
  estimated_tokens INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_tutor_usage_student_created
  ON ai_tutor_usage_logs (student_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_tutor_usage_school_created
  ON ai_tutor_usage_logs (school_id, created_at DESC);
