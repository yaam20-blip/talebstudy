-- Phase 0 hardening: مدة مخططة للمهمة وفهارس للمفاتيح الأكثر استخدامًا.
-- كل الأوامر idempotent حتى يمكن تشغيلها على قاعدة قائمة بأمان.

ALTER TABLE "study_tasks"
  ADD COLUMN IF NOT EXISTS "estimated_minutes" integer NOT NULL DEFAULT 30;

CREATE INDEX IF NOT EXISTS "study_tasks_school_due_idx"
  ON "study_tasks" ("school_id", "due_at");

CREATE INDEX IF NOT EXISTS "study_tasks_created_by_idx"
  ON "study_tasks" ("created_by", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "study_tasks_class_idx"
  ON "study_tasks" ("class_id");

CREATE INDEX IF NOT EXISTS "task_assignments_student_idx"
  ON "task_assignments" ("student_id", "task_id");

CREATE INDEX IF NOT EXISTS "task_progress_student_idx"
  ON "task_progress" ("student_id", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "class_members_student_idx"
  ON "class_members" ("student_id");

CREATE INDEX IF NOT EXISTS "school_memberships_user_idx"
  ON "school_memberships" ("user_id", "active");

CREATE INDEX IF NOT EXISTS "teaching_assignments_teacher_idx"
  ON "teaching_assignments" ("teacher_id", "active");

CREATE INDEX IF NOT EXISTS "parent_student_links_parent_idx"
  ON "parent_student_links" ("parent_id");

CREATE INDEX IF NOT EXISTS "parent_student_links_student_idx"
  ON "parent_student_links" ("student_id");

CREATE INDEX IF NOT EXISTS "notification_events_recipient_idx"
  ON "notification_events" ("recipient_id", "status", "scheduled_for");

CREATE INDEX IF NOT EXISTS "notification_deliveries_event_idx"
  ON "notification_deliveries" ("event_id");
