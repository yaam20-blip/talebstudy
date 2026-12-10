import pg from "pg";
import { TRPCError } from "@trpc/server";

function readConnectionString() {
  return (
    process.env.SUPABASE_DATABASE_URL ??
    process.env.POSTGRES_DATABASE_URL ??
    process.env.DATABASE_URL ??
    ""
  );
}
let pool: pg.Pool | null = null;

export function getNotificationPool() {
  const connectionString = readConnectionString();
  if (!connectionString) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "خادم PostgreSQL غير مهيأ بعد." });
  }
  if (!pool) {
    // التحقق من شهادة TLS مفعّل افتراضيًا؛ عطّله صراحةً فقط عبر PG_SSL_REJECT_UNAUTHORIZED=false.
    const useSsl =
      /supabase|neon|render|railway|koyeb|sslmode=require/i.test(connectionString) ||
      process.env.PG_SSL === "true";
    pool = new pg.Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX ?? 10),
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      ssl: useSsl ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== "false" } : undefined,
    });
    // أخطاء الاتصالات الخاملة يجب ألا تُسقط عملية Node.
    pool.on("error", (error) => {
      console.error("[postgres] idle client error", error.message);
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

const USER_CACHE_TTL_MS = 5 * 60_000;
const USER_CACHE_MAX = 5_000;
const userIdCache = new Map<string, { id: string; expiresAt: number }>();

/** يضمن وجود المستخدم في app_users؛ يُخزَّن المعرّف مؤقتًا لتفادي كتابة قاعدة البيانات في كل طلب. */
export async function ensureNotificationUser(user: { openId: string; name?: string | null; email?: string | null }) {
  const cacheKey = `${user.openId}\u0000${user.name ?? ""}\u0000${user.email ?? ""}`;
  const cached = userIdCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.id;

  const result = await getPool().query<{ id: string }>(
    `INSERT INTO app_users (open_id, name, email)
     VALUES ($1, $2, $3)
     ON CONFLICT (open_id) DO UPDATE SET name = COALESCE(EXCLUDED.name, app_users.name), email = COALESCE(EXCLUDED.email, app_users.email), updated_at = now()
     RETURNING id`,
    [user.openId, user.name ?? null, user.email ?? null],
  );
  const id = result.rows[0].id;
  if (userIdCache.size >= USER_CACHE_MAX) userIdCache.clear();
  userIdCache.set(cacheKey, { id, expiresAt: Date.now() + USER_CACHE_TTL_MS });
  return id;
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

function appTimezone() {
  return process.env.APP_TIMEZONE ?? "Asia/Riyadh";
}

/** تاريخ اليوم (YYYY-MM-DD) بحسب المنطقة الزمنية للتطبيق وليس UTC. */
function localDateKey(timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export async function enqueueDueNotificationEvents() {
  const db = getPool();
  const timezone = appTimezone();

  // إدراج جماعي بدل حلقة تُنفّذ استعلامًا لكل مهمة (N+1).
  const taskEvents = await db.query(
    `WITH due AS (
       SELECT st.id, ta.student_id AS "recipientId", st.title, st.type::text AS type, COALESCE(np.minutes_before_task, 30) AS "minutesBeforeTask"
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
       SELECT st.id, psl.parent_id AS "recipientId", st.title, st.type::text AS type, COALESCE(np.minutes_before_task, 30) AS "minutesBeforeTask"
       FROM study_tasks st
       JOIN task_assignments ta ON ta.task_id = st.id
       JOIN parent_student_links psl ON psl.student_id = ta.student_id
       LEFT JOIN notification_preferences np ON np.user_id = psl.parent_id
       LEFT JOIN task_progress tp ON tp.task_id = st.id AND tp.student_id = ta.student_id
       WHERE st.due_at IS NOT NULL AND st.due_at > now()
         AND COALESCE(np.enabled, true) = true
         AND COALESCE(tp.status, 'not_started') <> 'completed'
         AND st.due_at - make_interval(mins => COALESCE(np.minutes_before_task, 30)) <= now()
         AND st.due_at <= now() + interval '2 hours'
     )
     INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key)
     SELECT DISTINCT ON (d.id, d."recipientId", d."minutesBeforeTask")
            d."recipientId", 'task-reminder', 'تذكير بالمهمة: ' || d.title,
            'تبقى ' || d."minutesBeforeTask" || ' دقيقة على موعد ' || d.type || '.',
            jsonb_build_object('kind', 'study-task', 'taskId', d.id::text), now(),
            'task-reminder:' || d.id::text || ':' || d."recipientId"::text || ':' || d."minutesBeforeTask"
     FROM due d
     ON CONFLICT (dedupe_key) DO NOTHING`,
  );
  let created = taskEvents.rowCount ?? 0;

  // تنبيهات استباقية لأولياء الأمور عند وجود مهام متأخرة لأبنائهم (مرة واحدة يومياً لكل ابن).
  const todayKey = localDateKey(timezone);
  const parentOverdue = await db.query(
    `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
     SELECT o."parentId",
            'parent-overdue-alert',
            'تنبيه مهام متأخرة — ' || o."studentName",
            'لدى ' || o."studentName" || ' عدد ' || o."overdueCount" || ' مهمة متأخرة تحتاج للمتابعة.',
            jsonb_build_object('kind', 'parent-overdue-alert', 'studentId', o."studentId"::text, 'overdueCount', o."overdueCount"),
            now(),
            'parent-overdue:' || o."parentId"::text || ':' || o."studentId"::text || ':' || $1::text,
            'queued'::notification_status
     FROM (
       SELECT psl.parent_id AS "parentId",
              ta.student_id AS "studentId",
              COALESCE(stu.name, stu.open_id) AS "studentName",
              count(*)::int AS "overdueCount"
       FROM parent_student_links psl
       JOIN task_assignments ta ON ta.student_id = psl.student_id
       JOIN study_tasks st ON st.id = ta.task_id
       JOIN app_users stu ON stu.id = ta.student_id
       LEFT JOIN task_progress tp ON tp.task_id = st.id AND tp.student_id = ta.student_id
       LEFT JOIN notification_preferences np ON np.user_id = psl.parent_id
       WHERE st.due_at IS NOT NULL
         AND st.due_at < now()
         AND COALESCE(tp.status, 'not_started') <> 'completed'
         AND COALESCE(np.enabled, true) = true
       GROUP BY psl.parent_id, ta.student_id, stu.name, stu.open_id
     ) o
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [todayKey],
  );
  created += parentOverdue.rowCount ?? 0;

  // الملخص اليومي: يُحسب اليوم ووقت الإرسال بالمنطقة الزمنية للتطبيق، ويُنشأ فقط حين يحين موعده.
  const summaries = await db.query(
    `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key)
     SELECT s.user_id, 'daily-summary', 'ملخص مذاكرتك اليوم', 'راجع خطة اليوم وتابع إنجاز المهام المتبقية.',
            '{"kind":"daily-summary"}'::jsonb, s.due_at,
            'daily-summary:' || s.user_id::text || ':' || $1::text
     FROM (
       SELECT user_id, (($1::date + daily_summary_time::time) AT TIME ZONE $2::text) AS due_at
       FROM notification_preferences
       WHERE enabled = true AND daily_summary_enabled = true
     ) s
     WHERE s.due_at <= now() + interval '10 minutes' AND s.due_at > now() - interval '3 hours'
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [todayKey, timezone],
  );
  created += summaries.rowCount ?? 0;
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
    if (ids.length) await client.query(`UPDATE notification_events SET status = 'processing', claimed_at = now() WHERE id = ANY($1::uuid[])`, [ids]);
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
    `UPDATE notification_events SET status = 'queued', scheduled_for = now(), claimed_at = NULL
     WHERE status = 'processing' AND COALESCE(claimed_at, created_at) < now() - interval '15 minutes'`,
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

export type InboxNotification = {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  status: string;
  isRead: boolean;
  createdAt: Date | string;
  sentAt: Date | string | null;
};

export async function listUserNotifications(
  userId: string,
  pagination?: { limit?: number; offset?: number },
): Promise<{ items: InboxNotification[]; unreadCount: number }> {
  const limit = Math.min(Math.max(pagination?.limit ?? 30, 1), 100);
  const offset = Math.max(pagination?.offset ?? 0, 0);
  const [itemsResult, unreadResult] = await Promise.all([
    getPool().query<InboxNotification>(
      `SELECT id, type, title, body, data, status::text AS status,
              (status = 'read') AS "isRead",
              created_at AS "createdAt", sent_at AS "sentAt"
       FROM notification_events
       WHERE recipient_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset],
    ),
    getPool().query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM notification_events
       WHERE recipient_id = $1 AND status <> 'read'`,
      [userId],
    ),
  ]);
  return {
    items: itemsResult.rows,
    unreadCount: unreadResult.rows[0]?.count ?? 0,
  };
}

export async function markNotificationRead(userId: string, eventId: string): Promise<{ updated: boolean }> {
  const result = await getPool().query(
    `UPDATE notification_events
     SET status = 'read'
     WHERE id = $1 AND recipient_id = $2 AND status <> 'read'
     RETURNING id`,
    [eventId, userId],
  );
  return { updated: Boolean(result.rows[0]) };
}

export async function markAllNotificationsRead(userId: string): Promise<{ updatedCount: number }> {
  const result = await getPool().query(
    `UPDATE notification_events
     SET status = 'read'
     WHERE recipient_id = $1 AND status <> 'read'`,
    [userId],
  );
  return { updatedCount: result.rowCount ?? 0 };
}
