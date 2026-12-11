-- Phase 15 (Audit P1): فرض مؤقت الاختبار من الخادم (started_at + حالة in_progress).

ALTER TABLE "exam_attempts"
  ADD COLUMN IF NOT EXISTS "started_at" timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'exam_attempts'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE "exam_attempts" DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END $$;

ALTER TABLE "exam_attempts"
  ADD CONSTRAINT "exam_attempts_status_check"
  CHECK ("status" IN ('in_progress', 'submitted', 'graded'));
