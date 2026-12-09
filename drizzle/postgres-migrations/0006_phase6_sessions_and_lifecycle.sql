-- Phase 6: جدول إبطال الجلسات عند تسجيل الخروج أو حذف الحساب.

CREATE TABLE IF NOT EXISTS "revoked_sessions" (
  "token_hash" varchar(64) PRIMARY KEY,
  "open_id" varchar(128) NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "revoked_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "revoked_sessions_expires_idx"
  ON "revoked_sessions" ("expires_at");
