-- Phase 8: دعم المصادقة المستقلة بالبريد الإلكتروني وكلمة المرور (فك الارتباط الإلزامي ببوابة Manus OAuth).

ALTER TABLE "app_users"
  ADD COLUMN IF NOT EXISTS "password_hash" text;

CREATE UNIQUE INDEX IF NOT EXISTS "app_users_email_lower_uidx"
  ON "app_users" (lower("email"))
  WHERE "email" IS NOT NULL;
