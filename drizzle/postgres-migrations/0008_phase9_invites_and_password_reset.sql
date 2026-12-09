-- Phase 9: رموز الدعوة المدرسية للانضمام الذاتي ورموز استعادة كلمة المرور عبر البريد الإلكتروني.

CREATE TABLE IF NOT EXISTS "school_invite_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
  "class_id" uuid REFERENCES "classes"("id") ON DELETE SET NULL,
  "role" app_role NOT NULL CHECK ("role" IN ('student', 'teacher', 'parent')),
  "code" varchar(32) NOT NULL UNIQUE,
  "max_uses" integer NOT NULL DEFAULT 50 CHECK ("max_uses" > 0 AND "max_uses" <= 1000),
  "uses_count" integer NOT NULL DEFAULT 0 CHECK ("uses_count" >= 0),
  "expires_at" timestamptz NOT NULL,
  "active" boolean NOT NULL DEFAULT true,
  "created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "school_invite_codes_school_idx"
  ON "school_invite_codes" ("school_id", "active", "expires_at");

CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
  "token_hash" varchar(64) PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "expires_at" timestamptz NOT NULL,
  "used_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "password_reset_tokens_user_idx"
  ON "password_reset_tokens" ("user_id", "expires_at");
