-- 0024: الهيكل الإداري الهرمي للمنصة والمدارس المتعددة + تفويض الصلاحيات المقيد + المصادقة متعددة العوامل (MFA).
-- ترحيل إضافي بالكامل (Additive & Idempotent) يحافظ على جميع الحسابات والمدارس والجلسات القائمة دون أي تعديل هدّام.

-- 1) توسيع جدول المستخدمين الموحد app_users بأدوار المستوى الأول (إدارة المنصة) وحقول المصادقة متعددة العوامل TOTP MFA.
ALTER TABLE app_users
  ADD COLUMN IF NOT EXISTS platform_role VARCHAR(32),
  ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS mfa_secret TEXT,
  ADD COLUMN IF NOT EXISTS mfa_recovery_hashes JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS mfa_enrolled_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_app_users_platform_role
  ON app_users (platform_role)
  WHERE platform_role IS NOT NULL;

-- 2) توسيع جدول المدارس schools لدعم Multi-Tenant Governance والاشتراكات وحدود الطلاب والإعدادات المستقلة.
ALTER TABLE schools
  ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS plan_tier VARCHAR(32) NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS max_students INTEGER NOT NULL DEFAULT 500,
  ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS platform_notes TEXT,
  ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_schools_status_plan
  ON schools (status, plan_tier);

-- 3) توسيع عضويات المدارس لدعم الأدوار الفرعية للكادر التعليمي (المستوى الثالث) ونطاق الوصول الدقيق (Access Scope).
ALTER TABLE school_memberships
  ADD COLUMN IF NOT EXISTS staff_sub_role VARCHAR(32),
  ADD COLUMN IF NOT EXISTS access_scope VARCHAR(32) NOT NULL DEFAULT 'school',
  ADD COLUMN IF NOT EXISTS scope_label VARCHAR(120);

CREATE INDEX IF NOT EXISTS idx_school_memberships_staff_scope
  ON school_memberships (school_id, role, access_scope)
  WHERE active = true;

-- 4) جدول تفويض الصلاحيات المقيد (Permission Delegations) مع تاريخ انتهاء وسجل إلغاء.
CREATE TABLE IF NOT EXISTS permission_delegations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  delegator_user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  delegate_user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  scope_type VARCHAR(24) NOT NULL DEFAULT 'school' CHECK (scope_type IN ('platform', 'school', 'department', 'class')),
  scope_ref VARCHAR(120),
  delegated_permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT,
  expires_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
  CONSTRAINT permission_delegations_no_self CHECK (delegator_user_id <> delegate_user_id)
);

CREATE INDEX IF NOT EXISTS idx_permission_delegations_active
  ON permission_delegations (delegate_user_id, school_id, active)
  WHERE active = true;

CREATE INDEX IF NOT EXISTS idx_permission_delegations_school
  ON permission_delegations (school_id, created_at DESC);

-- 5) جدول الإعدادات العامة للمنصة (يُدار حصرياً من مالك النظام System Owner).
CREATE TABLE IF NOT EXISTS platform_settings (
  key VARCHAR(80) PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO platform_settings (key, value)
VALUES
  ('security_policy', '{"requireMfaForSensitiveRoles": false, "sessionTimeoutHours": 168, "enforceStrongPasswords": true}'::jsonb),
  ('platform_defaults', '{"maintenanceMode": false, "defaultPlanTier": "standard", "defaultMaxStudents": 500, "defaultTrialDays": 30, "supportEmail": "support@masari.edu"}'::jsonb)
ON CONFLICT (key) DO NOTHING;
