-- Phase 1: تكامل البيانات، مفاتيح منع التكرار، وسجل التدقيق.
-- كل الأوامر idempotent قدر الإمكان حتى يمكن تطبيقها على قاعدة قائمة.

-- ---------- 1. قيود التفرد داخل المدرسة ----------
CREATE UNIQUE INDEX IF NOT EXISTS "classes_school_name_unique"
  ON "classes" ("school_id", "name");

CREATE UNIQUE INDEX IF NOT EXISTS "subjects_school_name_unique"
  ON "subjects" ("school_id", lower("name"));

-- ---------- 2. منع تكرار إنشاء المهمة ----------
ALTER TABLE "study_tasks" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(128);

CREATE UNIQUE INDEX IF NOT EXISTS "study_tasks_idempotency_unique"
  ON "study_tasks" ("school_id", "created_by", "idempotency_key");

-- ---------- 3. سجل التدقيق ----------
CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid REFERENCES "schools"("id") ON DELETE SET NULL,
  "actor_open_id" varchar(128) NOT NULL,
  "actor_user_id" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
  "action" varchar(120) NOT NULL,
  "target_type" varchar(64),
  "target_id" varchar(128),
  "before" jsonb,
  "after" jsonb,
  "metadata" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "audit_logs_school_created_idx"
  ON "audit_logs" ("school_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "audit_logs_actor_created_idx"
  ON "audit_logs" ("actor_open_id", "created_at" DESC);

-- ---------- 4. Triggers لسلامة النطاق المدرسي ----------

-- 4.1 المهمة: الصف والمادة يجب أن يتبعا نفس المدرسة.
CREATE OR REPLACE FUNCTION enforce_study_task_school_scope() RETURNS trigger AS $$
BEGIN
  IF NEW.class_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM classes WHERE id = NEW.class_id AND school_id = NEW.school_id
  ) THEN
    RAISE EXCEPTION 'study_task_class_school_mismatch';
  END IF;
  IF NEW.subject_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM subjects WHERE id = NEW.subject_id AND school_id = NEW.school_id
  ) THEN
    RAISE EXCEPTION 'study_task_subject_school_mismatch';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS study_tasks_school_scope ON "study_tasks";
CREATE TRIGGER study_tasks_school_scope
  BEFORE INSERT OR UPDATE ON "study_tasks"
  FOR EACH ROW EXECUTE FUNCTION enforce_study_task_school_scope();

-- 4.2 عضو الصف: الطالب يجب أن يكون عضوية طالب فعالة في مدرسة الصف.
CREATE OR REPLACE FUNCTION enforce_class_member_school_scope() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM classes c
    JOIN school_memberships sm
      ON sm.school_id = c.school_id
     AND sm.user_id = NEW.student_id
     AND sm.role = 'student'
     AND sm.active = true
    WHERE c.id = NEW.class_id
  ) THEN
    RAISE EXCEPTION 'class_member_school_mismatch';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS class_members_school_scope ON "class_members";
CREATE TRIGGER class_members_school_scope
  BEFORE INSERT OR UPDATE ON "class_members"
  FOR EACH ROW EXECUTE FUNCTION enforce_class_member_school_scope();

-- 4.3 إسناد المهمة: الطالب يجب أن يكون عضوية طالب فعالة في مدرسة المهمة.
CREATE OR REPLACE FUNCTION enforce_task_assignment_school_scope() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM study_tasks st
    JOIN school_memberships sm
      ON sm.school_id = st.school_id
     AND sm.user_id = NEW.student_id
     AND sm.role = 'student'
     AND sm.active = true
    WHERE st.id = NEW.task_id
  ) THEN
    RAISE EXCEPTION 'task_assignment_school_mismatch';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS task_assignments_school_scope ON "task_assignments";
CREATE TRIGGER task_assignments_school_scope
  BEFORE INSERT OR UPDATE ON "task_assignments"
  FOR EACH ROW EXECUTE FUNCTION enforce_task_assignment_school_scope();

-- 4.4 تكليف المعلم: المعلم فعال في مدرسة الصف، والمادة لنفس المدرسة.
CREATE OR REPLACE FUNCTION enforce_teaching_assignment_school_scope() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM classes c
    JOIN subjects s ON s.id = NEW.subject_id AND s.school_id = c.school_id
    JOIN school_memberships sm
      ON sm.school_id = c.school_id
     AND sm.user_id = NEW.teacher_id
     AND sm.role = 'teacher'
     AND sm.active = true
    WHERE c.id = NEW.class_id
  ) THEN
    RAISE EXCEPTION 'teaching_assignment_school_mismatch';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS teaching_assignments_school_scope ON "teaching_assignments";
CREATE TRIGGER teaching_assignments_school_scope
  BEFORE INSERT OR UPDATE ON "teaching_assignments"
  FOR EACH ROW EXECUTE FUNCTION enforce_teaching_assignment_school_scope();
