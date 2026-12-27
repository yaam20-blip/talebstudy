-- 0029: فهارس أداء مفقودة (إضافي بالكامل Additive & Idempotent) — نتيجة مراجعة الأداء.

-- صندوق الإشعارات: ترتيب حسب المستلم والأحدث.
CREATE INDEX IF NOT EXISTS idx_notification_events_inbox
  ON notification_events (recipient_id, created_at DESC);

-- حالة غرفة البث: جلب عمليات السبورة لكل حصة بترتيب seq دون فرز في الذاكرة.
CREATE INDEX IF NOT EXISTS idx_live_whiteboard_ops_session_seq
  ON live_whiteboard_ops (session_id, seq ASC);

-- استرداد رموز الدعوة بعد تطبيع الرمز (replace/upper) لا يستفيد من الفهرس الفريد على code.
CREATE INDEX IF NOT EXISTS idx_school_invite_codes_normalized
  ON school_invite_codes ((replace(upper(code), '-', '')));

-- البحث والحذف المتسلسل بحسب الصف/المادة.
CREATE INDEX IF NOT EXISTS idx_teaching_assignments_class_subject
  ON teaching_assignments (class_id, subject_id);

-- سجل التدقيق: بحث بالفاعل وبالهدف داخل المدرسة، وأعمدة ON DELETE SET NULL.
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_user
  ON audit_logs (actor_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_school_target
  ON audit_logs (school_id, target_id, created_at DESC);

-- اختبارات المعلم.
CREATE INDEX IF NOT EXISTS idx_weekly_exams_created_by
  ON weekly_exams (created_by, created_at DESC);
