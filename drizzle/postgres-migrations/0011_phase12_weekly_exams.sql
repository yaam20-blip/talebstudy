-- Phase 12: نظام الاختبارات الأسبوعية المبني على الدروس المعتمدة، بنك الأسئلة،
-- التصحيح التلقائي، تحليل نقاط الضعف، وتوليد المهام العلاجية تلقائياً.

CREATE TABLE IF NOT EXISTS "weekly_exams" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
  "class_id" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE CASCADE,
  "created_by" uuid NOT NULL REFERENCES "app_users"("id"),
  "title" text NOT NULL,
  "week_start" date NOT NULL,
  "week_end" date NOT NULL,
  "lesson_record_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "duration_minutes" integer NOT NULL DEFAULT 30 CHECK ("duration_minutes" BETWEEN 5 AND 180),
  "scheduled_at" timestamptz,
  "pass_percent" integer NOT NULL DEFAULT 60 CHECK ("pass_percent" BETWEEN 1 AND 100),
  "published" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "weekly_exams_class_pub_idx"
  ON "weekly_exams" ("class_id", "published", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "exam_questions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "exam_id" uuid NOT NULL REFERENCES "weekly_exams"("id") ON DELETE CASCADE,
  "lesson_record_id" uuid REFERENCES "lesson_records"("id") ON DELETE SET NULL,
  "topic_label" text,
  "question_type" varchar(24) NOT NULL
    CHECK ("question_type" IN ('mcq', 'true_false', 'fill_blank', 'short_answer', 'essay')),
  "prompt" text NOT NULL,
  "options" jsonb,
  "correct_answer" text,
  "points" integer NOT NULL DEFAULT 2 CHECK ("points" BETWEEN 1 AND 50),
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "exam_questions_exam_order_idx"
  ON "exam_questions" ("exam_id", "sort_order");

CREATE TABLE IF NOT EXISTS "exam_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "exam_id" uuid NOT NULL REFERENCES "weekly_exams"("id") ON DELETE CASCADE,
  "student_id" uuid NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "answers" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "auto_score" integer NOT NULL DEFAULT 0,
  "manual_score" integer NOT NULL DEFAULT 0,
  "total_score" integer NOT NULL DEFAULT 0,
  "max_score" integer NOT NULL DEFAULT 0,
  "percent" integer NOT NULL DEFAULT 0,
  "weak_topics" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "remedial_task_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" varchar(24) NOT NULL DEFAULT 'submitted'
    CHECK ("status" IN ('submitted', 'graded')),
  "teacher_note" text,
  "submitted_at" timestamptz NOT NULL DEFAULT now(),
  "graded_at" timestamptz,
  CONSTRAINT "exam_attempts_exam_student_unique" UNIQUE ("exam_id", "student_id")
);

CREATE INDEX IF NOT EXISTS "exam_attempts_student_idx"
  ON "exam_attempts" ("student_id", "submitted_at" DESC);
