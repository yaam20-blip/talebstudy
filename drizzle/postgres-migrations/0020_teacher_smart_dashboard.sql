-- 0020: تطوير واجهة المعلم الذكية (حالة نشر المهام، تفاصيل التنفيذ والدرجات، حالة تنفيذ الدرس، ودفتر التحضير الإلكتروني).
-- ترحيل إضافي بالكامل (Additive & Idempotent) يحافظ على جميع البيانات والحقول القائمة.

-- 1) توسيع جدول المهام study_tasks بدعم المسودات، أنواع المهام السبع، التواريخ الصريحة، المرفقات، وطريقة التسليم والدرجة.
ALTER TABLE study_tasks
  ADD COLUMN IF NOT EXISTS publish_status VARCHAR(16) NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS task_kind VARCHAR(32) NOT NULL DEFAULT 'homework',
  ADD COLUMN IF NOT EXISTS assigned_date DATE,
  ADD COLUMN IF NOT EXISTS execution_date DATE,
  ADD COLUMN IF NOT EXISTS start_time VARCHAR(5),
  ADD COLUMN IF NOT EXISTS end_time VARCHAR(5),
  ADD COLUMN IF NOT EXISTS attachment_url TEXT,
  ADD COLUMN IF NOT EXISTS max_score NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS submission_method VARCHAR(32) NOT NULL DEFAULT 'app';

CREATE INDEX IF NOT EXISTS idx_study_tasks_publish_exec
  ON study_tasks (school_id, created_by, publish_status, execution_date);

CREATE INDEX IF NOT EXISTS idx_study_tasks_class_exec_date
  ON study_tasks (class_id, execution_date)
  WHERE publish_status = 'published';

-- 2) توسيع جدول تقدم الطلاب task_progress بدعم تقييم المعلم بالدرجة وإرجاع الواجب للمراجعة.
ALTER TABLE task_progress
  ADD COLUMN IF NOT EXISTS score NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS graded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS returned_for_revision BOOLEAN NOT NULL DEFAULT false;

-- 3) توسيع جدول سجل الدروس lesson_records بحالة التنفيذ الفعلية وملاحظات المعلم والمرفق التعليمي.
ALTER TABLE lesson_records
  ADD COLUMN IF NOT EXISTS execution_state VARCHAR(24) NOT NULL DEFAULT 'not_taught',
  ADD COLUMN IF NOT EXISTS teacher_notes TEXT,
  ADD COLUMN IF NOT EXISTS attachment_url TEXT;

-- تحديث تلقائي غير مدمّر للحالة الافتراضية للسجلات المعتمدة مسبقًا فقط (لا يمس أي سجل محدد مسبقًا).
UPDATE lesson_records
SET execution_state = 'fully_taught'
WHERE execution_state = 'not_taught'
  AND approved_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_lesson_records_teacher_date
  ON lesson_records (teacher_id, lesson_date DESC);

-- 4) دفتر التحضير الإلكتروني للمعلم (teacher_lesson_preps) مع إمكانية التحويل المباشر إلى درس منفّذ.
CREATE TABLE IF NOT EXISTS teacher_lesson_preps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  slot_id UUID REFERENCES timetable_slots(id) ON DELETE SET NULL,
  prep_date DATE NOT NULL,
  unit_number VARCHAR(32),
  unit_name VARCHAR(160),
  lesson_number VARCHAR(32),
  lesson_title VARCHAR(200) NOT NULL,
  objectives TEXT,
  warm_up TEXT,
  teaching_aids TEXT,
  strategies TEXT,
  explanation_steps TEXT,
  assessment_questions TEXT,
  homework_plan TEXT,
  attachment_url TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'converted')),
  converted_lesson_record_id UUID REFERENCES lesson_records(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_teacher_lesson_preps_teacher
  ON teacher_lesson_preps (teacher_id, prep_date DESC);

CREATE INDEX IF NOT EXISTS idx_teacher_lesson_preps_class_subject
  ON teacher_lesson_preps (school_id, class_id, subject_id, prep_date DESC);
