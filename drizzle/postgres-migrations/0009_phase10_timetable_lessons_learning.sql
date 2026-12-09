-- Phase 10: الجدول المدرسي اليومي، سجل الدروس المعتمدة، الربط التلقائي بالمهام المنزلية،
-- أنشطة المراجعة المرتبطة بموضوع الدرس، خطة المراجعة التراكمية، وجلسات مؤقت المذاكرة.

ALTER TABLE "classes"
  ADD COLUMN IF NOT EXISTS "section" varchar(64),
  ADD COLUMN IF NOT EXISTS "semester" varchar(64);

ALTER TABLE "app_users"
  ADD COLUMN IF NOT EXISTS "avatar_url" text,
  ADD COLUMN IF NOT EXISTS "daily_study_goal_minutes" integer NOT NULL DEFAULT 90
    CHECK ("daily_study_goal_minutes" BETWEEN 10 AND 600);

CREATE TABLE IF NOT EXISTS "timetable_slots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
  "class_id" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE CASCADE,
  "teacher_id" uuid NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "day_of_week" smallint NOT NULL CHECK ("day_of_week" BETWEEN 0 AND 6),
  "period_number" smallint NOT NULL CHECK ("period_number" BETWEEN 1 AND 12),
  "start_time" varchar(5) NOT NULL,
  "end_time" varchar(5) NOT NULL,
  "room" varchar(64),
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "timetable_slot_class_period_uidx"
  ON "timetable_slots" ("class_id", "day_of_week", "period_number")
  WHERE "active" = true;

CREATE UNIQUE INDEX IF NOT EXISTS "timetable_slot_teacher_period_uidx"
  ON "timetable_slots" ("teacher_id", "day_of_week", "period_number")
  WHERE "active" = true;

CREATE INDEX IF NOT EXISTS "timetable_slots_school_day_idx"
  ON "timetable_slots" ("school_id", "day_of_week")
  WHERE "active" = true;

CREATE TABLE IF NOT EXISTS "lesson_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
  "slot_id" uuid NOT NULL REFERENCES "timetable_slots"("id") ON DELETE CASCADE,
  "class_id" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE CASCADE,
  "teacher_id" uuid NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "lesson_date" date NOT NULL,
  "status" varchar(24) NOT NULL DEFAULT 'not_started'
    CHECK ("status" IN ('not_started', 'in_progress', 'completed', 'cancelled')),
  "unit_name" text,
  "lesson_title" text,
  "lesson_topic" text,
  "pages_ref" varchar(120),
  "key_points" jsonb,
  "homework_instructions" text,
  "homework_category" varchar(48) NOT NULL DEFAULT 'مراجعة درس',
  "homework_priority" varchar(16) NOT NULL DEFAULT 'متوسطة',
  "homework_estimated_minutes" integer NOT NULL DEFAULT 30 CHECK ("homework_estimated_minutes" BETWEEN 5 AND 600),
  "homework_due_at" timestamptz,
  "approved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "lesson_records_slot_date_unique" UNIQUE ("slot_id", "lesson_date")
);

CREATE INDEX IF NOT EXISTS "lesson_records_class_date_idx"
  ON "lesson_records" ("class_id", "lesson_date");

CREATE INDEX IF NOT EXISTS "lesson_records_teacher_date_idx"
  ON "lesson_records" ("teacher_id", "lesson_date");

ALTER TABLE "study_tasks"
  ADD COLUMN IF NOT EXISTS "category" varchar(48) NOT NULL DEFAULT 'واجب مدرسي',
  ADD COLUMN IF NOT EXISTS "lesson_record_id" uuid REFERENCES "lesson_records"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "lesson_topic" text,
  ADD COLUMN IF NOT EXISTS "unit_name" text,
  ADD COLUMN IF NOT EXISTS "pages_ref" varchar(120),
  ADD COLUMN IF NOT EXISTS "review_cycle_day" integer;

-- ضمان عدم تكرار المهمة المنزلية الأساسية عند اعتماد نفس الدرس أكثر من مرة.
CREATE UNIQUE INDEX IF NOT EXISTS "study_tasks_lesson_primary_uidx"
  ON "study_tasks" ("lesson_record_id")
  WHERE "lesson_record_id" IS NOT NULL AND "review_cycle_day" IS NULL;

-- ضمان عدم تكرار مهام المراجعة التراكمية لنفس الدرس ونفس الفاصل الزمني (+3 / +7 أيام).
CREATE UNIQUE INDEX IF NOT EXISTS "study_tasks_lesson_review_cycle_uidx"
  ON "study_tasks" ("lesson_record_id", "review_cycle_day")
  WHERE "lesson_record_id" IS NOT NULL AND "review_cycle_day" IS NOT NULL;

ALTER TABLE "task_progress"
  ADD COLUMN IF NOT EXISTS "started_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "attachment_url" text,
  ADD COLUMN IF NOT EXISTS "teacher_feedback" text,
  ADD COLUMN IF NOT EXISTS "feedback_at" timestamptz;

CREATE TABLE IF NOT EXISTS "lesson_review_activities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "lesson_record_id" uuid NOT NULL REFERENCES "lesson_records"("id") ON DELETE CASCADE,
  "activity_type" varchar(32) NOT NULL
    CHECK ("activity_type" IN ('true_false', 'mcq', 'fill_blank', 'short_answer', 'flashcard', 'summary', 'mini_quiz')),
  "prompt" text NOT NULL,
  "options" jsonb,
  "answer" text,
  "approved" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "lesson_review_activities_lesson_idx"
  ON "lesson_review_activities" ("lesson_record_id", "sort_order");

CREATE TABLE IF NOT EXISTS "study_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "student_id" uuid NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "task_id" uuid REFERENCES "study_tasks"("id") ON DELETE SET NULL,
  "started_at" timestamptz NOT NULL,
  "ended_at" timestamptz NOT NULL DEFAULT now(),
  "duration_seconds" integer NOT NULL CHECK ("duration_seconds" >= 0),
  "duration_minutes" integer NOT NULL CHECK ("duration_minutes" >= 0),
  "completed_task" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "study_sessions_student_started_idx"
  ON "study_sessions" ("student_id", "started_at" DESC);
