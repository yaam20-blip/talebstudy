-- 0022: مركز قيادة إدارة المدرسة الذكية (الصلاحيات الإدارية الفرعية، نظام المتابعة والإجراءات الإدارية، والإعلانات والتعاميم مع تتبع الاطلاع).
-- ترحيل إضافي بالكامل (Additive & Idempotent) يحافظ على جميع الجداول والبيانات القائمة.

-- 1) الصلاحيات الإدارية الفرعية داخل عضويات المدرسة (مدير، وكيل، مشرف تربوي، شؤون طلاب، مسؤول اختبارات، مسؤول جداول).
ALTER TABLE school_memberships
  ADD COLUMN IF NOT EXISTS admin_sub_role VARCHAR(32) NOT NULL DEFAULT 'principal';

-- 2) سجل المتابعة والإجراءات الإدارية (مرتبط بسجل زمني واضح للملاحظة والرد والإغلاق).
CREATE TABLE IF NOT EXISTS admin_follow_up_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  alert_type VARCHAR(48) NOT NULL DEFAULT 'general',
  severity VARCHAR(16) NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  title VARCHAR(220) NOT NULL,
  description TEXT,
  target_type VARCHAR(32) NOT NULL DEFAULT 'school' CHECK (target_type IN ('school', 'teacher', 'class', 'student', 'subject', 'timetable')),
  target_id UUID,
  target_label VARCHAR(180),
  assigned_to_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  assigned_to_name VARCHAR(160),
  required_action TEXT,
  due_date DATE,
  teacher_response TEXT,
  resolution_note TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  timeline JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_actions_school_status
  ON admin_follow_up_actions (school_id, status, updated_at DESC);

-- 3) الإعلانات والتعاميم المدرسية + سجل الاطلاع عليها.
CREATE TABLE IF NOT EXISTS school_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  title VARCHAR(220) NOT NULL,
  body TEXT NOT NULL,
  audience_type VARCHAR(24) NOT NULL DEFAULT 'all' CHECK (audience_type IN ('all', 'class', 'teachers', 'parents', 'students')),
  target_class_id UUID REFERENCES classes(id) ON DELETE SET NULL,
  publish_date DATE NOT NULL DEFAULT current_date,
  expires_at DATE,
  attachment_url TEXT,
  created_by UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_school_announcements_school
  ON school_announcements (school_id, publish_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS school_announcement_reads (
  announcement_id UUID NOT NULL REFERENCES school_announcements(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (announcement_id, user_id)
);
