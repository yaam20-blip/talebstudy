-- Phase 2: تتبع وقت استلام الحدث من العامل بدل الاعتماد على created_at،
-- حتى لا يُعاد جدولة إشعارات قيد المعالجة بشكل خاطئ.

ALTER TABLE "notification_events"
  ADD COLUMN IF NOT EXISTS "claimed_at" timestamptz;

CREATE INDEX IF NOT EXISTS "notification_events_processing_idx"
  ON "notification_events" ("claimed_at")
  WHERE "status" = 'processing';
