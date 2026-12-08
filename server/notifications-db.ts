import pg from "pg";
import { TRPCError } from "@trpc/server";

const connectionString = process.env.SUPABASE_DATABASE_URL ?? process.env.POSTGRES_DATABASE_URL ?? "";
let pool: pg.Pool | null = null;

export function getNotificationPool() {
  if (!connectionString) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "خادم PostgreSQL غير مهيأ بعد." });
  }
  if (!pool) {
    pool = new pg.Pool({
      connectionString,
      max: 5,
      ssl: connectionString.includes("supabase") ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pool;
}

const getPool = getNotificationPool;

export type NotificationPreferences = {
  enabled: boolean;
  minutesBeforeTask: number;
  dailySummaryEnabled: boolean;
  dailySummaryTime: string;
  quietHoursStart: string;
  quietHoursEnd: string;
};

export async function ensureNotificationUser(user: { openId: string; name?: string | null; email?: string | null }) {
  const result = await getPool().query<{ id: string }>(
    `INSERT INTO app_users (open_id, name, email)
     VALUES ($1, $2, $3)
     ON CONFLICT (open_id) DO UPDATE SET name = COALESCE(EXCLUDED.name, app_users.name), email = COALESCE(EXCLUDED.email, app_users.email), updated_at = now()
     RETURNING id`,
    [user.openId, user.name ?? null, user.email ?? null],
  );
  return result.rows[0].id;
}

export async function getNotificationPreferences(userId: string): Promise<NotificationPreferences> {
  const result = await getPool().query<NotificationPreferences>(
    `INSERT INTO notification_preferences (user_id)
     VALUES ($1)
     ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
     RETURNING enabled, minutes_before_task AS "minutesBeforeTask", daily_summary_enabled AS "dailySummaryEnabled", daily_summary_time AS "dailySummaryTime", quiet_hours_start AS "quietHoursStart", quiet_hours_end AS "quietHoursEnd"`,
    [userId],
  );
  return result.rows[0];
}

export async function updateNotificationPreferences(userId: string, input: NotificationPreferences) {
  const result = await getPool().query<NotificationPreferences>(
    `INSERT INTO notification_preferences (user_id, enabled, minutes_before_task, daily_summary_enabled, daily_summary_time, quiet_hours_start, quiet_hours_end, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled, minutes_before_task = EXCLUDED.minutes_before_task, daily_summary_enabled = EXCLUDED.daily_summary_enabled, daily_summary_time = EXCLUDED.daily_summary_time, quiet_hours_start = EXCLUDED.quiet_hours_start, quiet_hours_end = EXCLUDED.quiet_hours_end, updated_at = now()
     RETURNING enabled, minutes_before_task AS "minutesBeforeTask", daily_summary_enabled AS "dailySummaryEnabled", daily_summary_time AS "dailySummaryTime", quiet_hours_start AS "quietHoursStart", quiet_hours_end AS "quietHoursEnd"`,
    [userId, input.enabled, input.minutesBeforeTask, input.dailySummaryEnabled, input.dailySummaryTime, input.quietHoursStart, input.quietHoursEnd],
  );
  return result.rows[0];
}

export async function registerNotificationDevice(userId: string, input: { expoPushToken: string; platform: string; deviceName?: string; appVersion?: string }) {
  const result = await getPool().query<{ id: string }>(
    `INSERT INTO notification_devices (user_id, expo_push_token, platform, device_name, app_version, active, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, true, now())
     ON CONFLICT (expo_push_token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, device_name = EXCLUDED.device_name, app_version = EXCLUDED.app_version, active = true, last_seen_at = now()
     RETURNING id`,
    [userId, input.expoPushToken, input.platform, input.deviceName ?? null, input.appVersion ?? null],
  );
  return result.rows[0].id;
}

export async function getActiveNotificationTokens(userId: string) {
  const result = await getPool().query<{ id: string; expoPushToken: string }>(
    `SELECT id, expo_push_token AS "expoPushToken" FROM notification_devices WHERE user_id = $1 AND active = true`,
    [userId],
  );
  return result.rows;
}

export async function deactivateNotificationTokens(tokens: string[]) {
  if (!tokens.length) return;
  await getPool().query(`UPDATE notification_devices SET active = false WHERE expo_push_token = ANY($1::varchar[])`, [tokens]);
}

export type ClaimedNotificationEvent = { id: string; recipientId: string; title: string; body: string; data: Record<string, unknown> | null };

export async function enqueueDueNotificationEvents() {
  const db = getPool();
  const taskEvents = await db.query(
    `SELECT st.id, ta.student_id AS "recipientId", st.title, st.type, st.due_at AS "dueAt", COALESCE(np.minutes_before_task, 30) AS "minutesBeforeTask"
     FROM study_tasks st
     JOIN task_assignments ta ON ta.task_id = st.id
     LEFT JOIN notification_preferences np ON np.user_id = ta.student_id
     LEFT JOIN task_progress tp ON tp.task_id = st.id AND tp.student_id = ta.student_id
     WHERE st.due_at IS NOT NULL AND st.due_at > now()
       AND COALESCE(np.enabled, true) = true
       AND COALESCE(tp.status, 'not_started') <> 'completed'
       AND st.due_at - make_interval(mins => COALESCE(np.minutes_before_task, 30)) <= now()
       AND st.due_at <= now() + interval '2 hours'
     UNION ALL
     SELECT st.id, psl.parent_id AS "recipientId", st.title, st.type, st.due_at AS "dueAt", COALESCE(np.minutes_before_task, 30) AS "minutesBeforeTask"
     FROM study_tasks st
     JOIN task_assignments ta ON ta.task_id = st.id
     JOIN parent_student_links psl ON psl.student_id = ta.student_id
     LEFT JOIN notification_preferences np ON np.user_id = psl.parent_id
     LEFT JOIN task_progress tp ON tp.task_id = st.id AND tp.student_id = ta.student_id
     WHERE st.due_at IS NOT NULL AND st.due_at > now()
       AND COALESCE(np.enabled, true) = true
       AND COALESCE(tp.status, 'not_started') <> 'completed'
       AND st.due_at - make_interval(mins => COALESCE(np.minutes_before_task, 30)) <= now()
       AND st.due_at <= now() + interval '2 hours'`,
  );

  let created = 0;
  for (const task of taskEvents.rows as Array<{ id: string; recipientId: string; title: string; type: string; dueAt: Date; minutesBeforeTask: number }>) {
    const dedupeKey = `task-reminder:${task.id}:${task.recipientId}:${task.minutesBeforeTask}`;
    const inserted = await db.query(
      `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key)
       VALUES ($1, 'task-reminder', $2, $3, $4, now(), $5)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [task.recipientId, `تذكير بالمهمة: ${task.title}`, `تبقى ${task.minutesBeforeTask} دقيقة على موعد ${task.type}.`, JSON.stringify({ kind: "study-task", taskId: task.id }), dedupeKey],
    );
    created += inserted.rowCount ?? 0;
  }

  const summaries = await db.query<{ userId: string; summaryTime: string }>(
    `SELECT user_id AS "userId", daily_summary_time AS "summaryTime"
     FROM notification_preferences
     WHERE enabled = true AND daily_summary_enabled = true`,
  );
  for (const summary of summaries.rows) {
    const today = new Date().toISOString().slice(0, 10);
    const dedupeKey = `daily-summary:${summary.userId}:${today}`;
    const inserted = await db.query(
      `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key)
       VALUES ($1, 'daily-summary', 'ملخص مذاكرتك اليوم', 'راجع خطة اليوم وتابع إنجاز المهام المتبقية.', $2,
         CASE WHEN ($3::date + $4::time) > now() THEN ($3::date + $4::time) ELSE ($3::date + interval '1 day' + $4::time) END, $5)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [summary.userId, JSON.stringify({ kind: "daily-summary" }), today, summary.summaryTime, dedupeKey],
    );
    created += inserted.rowCount ?? 0;
  }
  return { created };
}

export async function claimDueNotificationEvents(limit = 100) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query<ClaimedNotificationEvent>(
      `SELECT id, recipient_id AS "recipientId", title, body, data
       FROM notification_events
       WHERE status = 'queued' AND (scheduled_for IS NULL OR scheduled_for <= now())
       ORDER BY scheduled_for NULLS FIRST, created_at
       FOR UPDATE SKIP LOCKED LIMIT $1`,
      [limit],
    );
    const ids = selected.rows.map((event) => event.id);
    if (ids.length) await client.query(`UPDATE notification_events SET status = 'processing' WHERE id = ANY($1::uuid[])`, [ids]);
    await client.query("COMMIT");
    return selected.rows;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function requeueStaleNotificationEvents() {
  const result = await getPool().query(
    `UPDATE notification_events SET status = 'queued', scheduled_for = now()
     WHERE status = 'processing' AND created_at < now() - interval '15 minutes'`,
  );
  return result.rowCount ?? 0;
}

export async function markNotificationEvent(eventId: string, status: "sent" | "failed") {
  await getPool().query(`UPDATE notification_events SET status = $2, sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE sent_at END WHERE id = $1`, [eventId, status]);
}

export async function deferNotificationEvent(eventId: string, minutes = 15) {
  await getPool().query(`UPDATE notification_events SET status = 'queued', scheduled_for = now() + make_interval(mins => $2) WHERE id = $1`, [eventId, minutes]);
}

export async function recordNotificationDelivery(eventId: string, deviceId: string, status: "sent" | "failed", errorCode?: string) {
  await getPool().query(
    `INSERT INTO notification_deliveries (event_id, device_id, status, error_code, attempt_count, delivered_at)
     VALUES ($1, $2, $3, $4, 1, CASE WHEN $3 = 'sent' THEN now() ELSE NULL END)`,
    [eventId, deviceId, status, errorCode ?? null],
  );
}
