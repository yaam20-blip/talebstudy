-- 0017: إضافة حقول رقم الوحدة ورقم الدرس واسم الدرس بشكل إضافي وآمن دون مساس بالبيانات القائمة.

ALTER TABLE lesson_records
  ADD COLUMN IF NOT EXISTS unit_number VARCHAR(32),
  ADD COLUMN IF NOT EXISTS lesson_number VARCHAR(32);

ALTER TABLE study_tasks
  ADD COLUMN IF NOT EXISTS unit_number VARCHAR(32),
  ADD COLUMN IF NOT EXISTS lesson_number VARCHAR(32),
  ADD COLUMN IF NOT EXISTS lesson_title TEXT;
