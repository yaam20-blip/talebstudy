-- Phase 20 (Audit Phase D4): بنك الأسئلة الدائم القابل لإعادة الاستخدام + الاختبارات التشخيصية.
-- ترحيل إضافي فقط (Additive): لا يحذف أو يعدّل أي بيانات قائمة.

ALTER TABLE "weekly_exams"
  ADD COLUMN IF NOT EXISTS "exam_kind" varchar(24) NOT NULL DEFAULT 'weekly';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'weekly_exams_exam_kind_check'
  ) THEN
    ALTER TABLE "weekly_exams"
      ADD CONSTRAINT "weekly_exams_exam_kind_check"
      CHECK ("exam_kind" IN ('weekly', 'diagnostic'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "question_bank" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE CASCADE,
  "created_by" uuid NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "topic_label" varchar(180) NOT NULL,
  "difficulty" varchar(16) NOT NULL DEFAULT 'medium'
    CHECK ("difficulty" IN ('easy', 'medium', 'hard')),
  "question_type" varchar(24) NOT NULL
    CHECK ("question_type" IN ('mcq', 'true_false', 'fill_blank', 'short_answer', 'essay')),
  "prompt" text NOT NULL,
  "options" jsonb,
  "correct_answer" text,
  "points" integer NOT NULL DEFAULT 2 CHECK ("points" BETWEEN 1 AND 50),
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "question_bank_school_subject_idx"
  ON "question_bank" ("school_id", "subject_id", "difficulty", "created_at" DESC);
