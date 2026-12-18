-- 0023: مركز إدارة المستخدمين والهوية والصلاحيات المخصصة (RBAC + حالة الحساب + الإنشاء بالجملة).
-- ترحيل إضافي بالكامل (Additive & Idempotent) يحافظ على جميع الحسابات وكلمات المرور والجلسات القائمة.

-- 1) توسيع جدول المستخدمين الموحد app_users ببيانات الهوية والتواصل وحالة الحساب والأمان.
ALTER TABLE app_users
  ADD COLUMN IF NOT EXISTS phone VARCHAR(32),
  ADD COLUMN IF NOT EXISTS identity_number VARCHAR(64),
  ADD COLUMN IF NOT EXISTS specialization VARCHAR(120),
  ADD COLUMN IF NOT EXISTS account_status VARCHAR(24) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_primary_principal BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_identity_number_unique
  ON app_users (identity_number)
  WHERE identity_number IS NOT NULL AND identity_number <> '';

CREATE INDEX IF NOT EXISTS idx_app_users_account_status
  ON app_users (account_status);

-- 2) جدول الأدوار المخصصة ومصفوفة الصلاحيات الدقيقة لكل مدرسة (15 وحدة × 7 عمليات).
CREATE TABLE IF NOT EXISTS school_custom_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  description TEXT,
  base_role VARCHAR(32) NOT NULL DEFAULT 'school_admin' CHECK (base_role IN ('school_admin', 'teacher', 'student', 'parent')),
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_system BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT school_custom_roles_unique_name UNIQUE (school_id, name)
);

CREATE INDEX IF NOT EXISTS idx_school_custom_roles_school
  ON school_custom_roles (school_id);

-- 3) ربط العضوية بالدور المخصص وحالة العضوية (نشطة / موقوفة / تنتظر التفعيل) مع دعم تعدد الأدوار لنفس المستخدم.
ALTER TABLE school_memberships
  ADD COLUMN IF NOT EXISTS custom_role_id UUID REFERENCES school_custom_roles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS membership_status VARCHAR(24) NOT NULL DEFAULT 'active';

CREATE INDEX IF NOT EXISTS idx_school_memberships_custom_role
  ON school_memberships (custom_role_id)
  WHERE custom_role_id IS NOT NULL;
