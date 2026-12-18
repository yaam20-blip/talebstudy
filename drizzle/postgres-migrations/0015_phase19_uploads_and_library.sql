-- Phase 19 (Audit Phase D3): رفع صور وملفات الواجبات بأمان + مكتبة المادة («مكتبتي»).
-- ترحيل إضافي فقط (Additive): لا يحذف أو يعدّل أي بيانات قائمة.

CREATE TABLE IF NOT EXISTS "uploaded_files" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid REFERENCES "schools"("id") ON DELETE CASCADE,
  "owner_user_id" uuid NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "task_id" uuid REFERENCES "study_tasks"("id") ON DELETE SET NULL,
  "scope" varchar(24) NOT NULL CHECK ("scope" IN ('homework', 'library')),
  "original_name" varchar(240) NOT NULL,
  "mime_type" varchar(64) NOT NULL
    CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  "size_bytes" integer NOT NULL CHECK ("size_bytes" > 0 AND "size_bytes" <= 5242880),
  "storage_key" varchar(255) NOT NULL UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "uploaded_files_owner_idx"
  ON "uploaded_files" ("owner_user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "uploaded_files_school_idx"
  ON "uploaded_files" ("school_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "subject_resources" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE CASCADE,
  "class_id" uuid REFERENCES "classes"("id") ON DELETE SET NULL,
  "created_by" uuid NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "title" varchar(200) NOT NULL,
  "resource_type" varchar(24) NOT NULL DEFAULT 'summary'
    CHECK ("resource_type" IN ('summary', 'worksheet', 'reference', 'file')),
  "description" text,
  "external_url" text,
  "file_id" uuid REFERENCES "uploaded_files"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "subject_resources_school_subject_idx"
  ON "subject_resources" ("school_id", "subject_id", "created_at" DESC);
