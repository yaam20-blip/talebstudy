-- 0018: جدول إعادة الجدولة الشخصية للطالب (منفصل تماماً عن الموعد الرسمي study_tasks.due_at المعتمد من المعلم).

CREATE TABLE IF NOT EXISTS student_task_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES study_tasks(id) ON DELETE CASCADE,
  planned_date DATE NOT NULL,
  planned_start_time VARCHAR(5) NOT NULL,
  planned_end_time VARCHAR(5) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'rescheduled',
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT student_task_schedules_unique UNIQUE (student_id, task_id)
);

CREATE INDEX IF NOT EXISTS idx_student_task_schedules_student_date
  ON student_task_schedules (student_id, planned_date);
