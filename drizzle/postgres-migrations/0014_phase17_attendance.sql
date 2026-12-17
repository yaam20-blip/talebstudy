-- Phase 17 (Audit Phase D1): الحضور والغياب لكل حصة + ربط الغياب بمهمة تعويضية للدرس الفائت.
-- ترحيل إضافي فقط (Additive): لا يحذف أو يعدّل أي بيانات موجودة.

CREATE TABLE IF NOT EXISTS "attendance_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
  "slot_id" uuid NOT NULL REFERENCES "timetable_slots"("id") ON DELETE CASCADE,
  "class_id" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "student_id" uuid NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "lesson_date" date NOT NULL,
  "status" varchar(16) NOT NULL
    CHECK ("status" IN ('present', 'absent', 'late', 'excused')),
  "note" varchar(300),
  "recorded_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
  "makeup_task_id" uuid REFERENCES "study_tasks"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "attendance_slot_date_student_unique" UNIQUE ("slot_id", "lesson_date", "student_id")
);

CREATE INDEX IF NOT EXISTS "attendance_student_date_idx"
  ON "attendance_records" ("student_id", "lesson_date");

CREATE INDEX IF NOT EXISTS "attendance_class_date_idx"
  ON "attendance_records" ("class_id", "lesson_date");

CREATE INDEX IF NOT EXISTS "attendance_school_date_idx"
  ON "attendance_records" ("school_id", "lesson_date");
