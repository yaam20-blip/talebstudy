-- 0025: نظام السبورة الذكية والفصول الافتراضية المباشرة (Live Classroom & Interactive Whiteboard).
-- ترحيل إضافي بالكامل (Additive & Idempotent) يحافظ على جميع الجداول والبيانات القائمة.

-- 1) جدول الحصص الافتراضية المباشرة (مرتبط بالمدرسة والصف والمادة والمعلم واختيارياً بسجل الدرس).
CREATE TABLE IF NOT EXISTS live_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  lesson_record_id UUID REFERENCES lesson_records(id) ON DELETE SET NULL,
  unit_number VARCHAR(32),
  lesson_number VARCHAR(32),
  lesson_title VARCHAR(200),
  title VARCHAR(200) NOT NULL,
  description TEXT,
  room_code VARCHAR(32) NOT NULL UNIQUE,
  join_secret VARCHAR(64) NOT NULL,
  scheduled_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  duration_minutes INTEGER NOT NULL DEFAULT 45,
  status VARCHAR(24) NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'starting_soon', 'live', 'ended', 'cancelled')),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  chat_enabled BOOLEAN NOT NULL DEFAULT true,
  student_draw_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  student_draw_expires_at TIMESTAMPTZ,
  student_mic_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  recording_consent BOOLEAN NOT NULL DEFAULT false,
  recording_status VARCHAR(24) NOT NULL DEFAULT 'none'
    CHECK (recording_status IN ('none', 'recording', 'available')),
  recording_url TEXT,
  recording_duration_sec INTEGER NOT NULL DEFAULT 0,
  active_page_index INTEGER NOT NULL DEFAULT 0,
  page_count INTEGER NOT NULL DEFAULT 1,
  allowed_student_ids JSONB,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_live_sessions_school_status
  ON live_sessions (school_id, status, scheduled_start DESC);

CREATE INDEX IF NOT EXISTS idx_live_sessions_class_status
  ON live_sessions (class_id, status, scheduled_start DESC);

CREATE INDEX IF NOT EXISTS idx_live_sessions_teacher
  ON live_sessions (teacher_id, scheduled_start DESC);

-- 2) صفحات السبورة الذكية (تدعم الخلفيات الفارغة والشبكية والمسطرة وملفات PDF والصور).
CREATE TABLE IF NOT EXISTS live_whiteboard_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  page_index INTEGER NOT NULL,
  title VARCHAR(120) NOT NULL DEFAULT 'الصفحة 1',
  background_type VARCHAR(24) NOT NULL DEFAULT 'blank'
    CHECK (background_type IN ('blank', 'grid', 'lined', 'image', 'pdf_page')),
  background_url TEXT,
  background_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT live_whiteboard_pages_unique UNIQUE (session_id, page_index)
);

-- 3) سجل عمليات السبورة المتجهة (Vector Ops مرتبة بتسلسل seq لضمان المزامنة دون إرسال صور متكررة).
CREATE TABLE IF NOT EXISTS live_whiteboard_ops (
  seq BIGSERIAL PRIMARY KEY,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  page_index INTEGER NOT NULL DEFAULT 0,
  actor_user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  op_id VARCHAR(64) NOT NULL,
  op_type VARCHAR(24) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  reverted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT live_whiteboard_ops_unique_op UNIQUE (session_id, op_id)
);

CREATE INDEX IF NOT EXISTS idx_live_whiteboard_ops_session_page_seq
  ON live_whiteboard_ops (session_id, page_index, seq ASC);

-- 4) سجل الحضور الفعلي والمشاركة (يميز بين وقت الاتصال ووقت التفاعل الفعلي).
CREATE TABLE IF NOT EXISTS live_session_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  role VARCHAR(24) NOT NULL DEFAULT 'student',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  connected_seconds INTEGER NOT NULL DEFAULT 0,
  engaged_seconds INTEGER NOT NULL DEFAULT 0,
  interaction_count INTEGER NOT NULL DEFAULT 0,
  hand_raised BOOLEAN NOT NULL DEFAULT false,
  hand_raised_at TIMESTAMPTZ,
  connection_state VARCHAR(24) NOT NULL DEFAULT 'connected'
    CHECK (connection_state IN ('connected', 'reconnecting', 'disconnected')),
  CONSTRAINT live_session_attendance_unique UNIQUE (session_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_live_session_attendance_session
  ON live_session_attendance (session_id, connection_state);

-- 5) المحادثة الكتابية والأسئلة المباشرة داخل الفصل.
CREATE TABLE IF NOT EXISTS live_session_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  sender_name VARCHAR(160) NOT NULL,
  sender_role VARCHAR(24) NOT NULL DEFAULT 'student',
  kind VARCHAR(20) NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'question', 'system')),
  body TEXT NOT NULL,
  answered BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_live_session_messages_session_created
  ON live_session_messages (session_id, created_at ASC);

-- 6) الاستطلاعات والأسئلة السريعة (اختيار من متعدد أثناء الشرح).
CREATE TABLE IF NOT EXISTS live_session_polls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_option_index INTEGER,
  status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS live_session_poll_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id UUID NOT NULL REFERENCES live_session_polls(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  option_index INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT live_session_poll_votes_unique UNIQUE (poll_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_live_session_polls_session
  ON live_session_polls (session_id, created_at DESC);

-- 7) الملفات والعروض والصور المشتركة داخل الحصة المباشرة مع مزامنة رقم الصفحة.
CREATE TABLE IF NOT EXISTS live_session_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  file_type VARCHAR(24) NOT NULL DEFAULT 'image' CHECK (file_type IN ('pdf', 'image', 'presentation')),
  file_url TEXT NOT NULL,
  page_count INTEGER NOT NULL DEFAULT 1,
  current_page INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_live_session_files_session
  ON live_session_files (session_id, created_at DESC);
