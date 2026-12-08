-- Phase 4: توحيد جدول مصادقة المستخدمين داخل app_users في PostgreSQL للاستغناء التام عن MySQL.

DO $$ BEGIN
  CREATE TYPE "system_user_role" AS ENUM ('user', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "app_users"
  ADD COLUMN IF NOT EXISTS "login_method" varchar(64),
  ADD COLUMN IF NOT EXISTS "role" system_user_role NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS "last_signed_in" timestamptz NOT NULL DEFAULT now();
