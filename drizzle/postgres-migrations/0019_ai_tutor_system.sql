-- 0019: جداول نظام «المعلم الذكي AI» (جلسات المحادثة، الرسائل، البطاقات التعليمية، محاولات الإتقان).
-- جميع الجداول معزولة بالكامل حسب student_id ولا تعدّل أي جدول قائم.

CREATE TABLE IF NOT EXISTS ai_tutor_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  school_id UUID REFERENCES schools(id) ON DELETE SET NULL,
  subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL,
  lesson_record_id UUID REFERENCES lesson_records(id) ON DELETE SET NULL,
  service_type VARCHAR(32) NOT NULL DEFAULT 'ask',
  subject_name VARCHAR(120) NOT NULL DEFAULT 'عام',
  unit_label VARCHAR(180),
  lesson_title VARCHAR(200),
  title VARCHAR(200) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_tutor_sessions_student
  ON ai_tutor_sessions (student_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_tutor_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES ai_tutor_sessions(id) ON DELETE CASCADE,
  role VARCHAR(16) NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  source_basis VARCHAR(32) NOT NULL DEFAULT 'curriculum',
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_tutor_messages_session
  ON ai_tutor_messages (session_id, created_at ASC);

CREATE TABLE IF NOT EXISTS ai_flashcards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL,
  lesson_record_id UUID REFERENCES lesson_records(id) ON DELETE SET NULL,
  subject_name VARCHAR(120) NOT NULL DEFAULT 'عام',
  lesson_title VARCHAR(200) NOT NULL DEFAULT 'درس عام',
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  mastery VARCHAR(24) NOT NULL DEFAULT 'review' CHECK (mastery IN ('known', 'review', 'unfamiliar')),
  review_count INTEGER NOT NULL DEFAULT 0,
  next_review_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_flashcards_student_review
  ON ai_flashcards (student_id, next_review_at ASC);

CREATE TABLE IF NOT EXISTS ai_mastery_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL,
  lesson_record_id UUID REFERENCES lesson_records(id) ON DELETE SET NULL,
  subject_name VARCHAR(120) NOT NULL DEFAULT 'عام',
  lesson_title VARCHAR(200) NOT NULL DEFAULT 'اختبار تفاعلي',
  mode VARCHAR(24) NOT NULL DEFAULT 'quiz' CHECK (mode IN ('quiz', 'mastery_loop')),
  attempt_number INTEGER NOT NULL DEFAULT 1,
  difficulty VARCHAR(16) NOT NULL DEFAULT 'medium',
  total_questions INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  percent INTEGER NOT NULL DEFAULT 0,
  weak_points JSONB NOT NULL DEFAULT '[]'::jsonb,
  mastered BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_mastery_attempts_student
  ON ai_mastery_attempts (student_id, created_at DESC);
