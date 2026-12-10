-- Phase 14 (Audit P0): إبطال جميع الجلسات النشطة عند تغيير أو استعادة كلمة المرور أو حذف الحساب.

ALTER TABLE "app_users"
  ADD COLUMN IF NOT EXISTS "session_valid_after" timestamptz;
