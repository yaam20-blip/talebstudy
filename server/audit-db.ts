import { TRPCError } from "@trpc/server";

import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

export type AuditActor = { openId: string };
export type AuditEntry = {
  schoolId?: string | null;
  actorOpenId: string;
  actorUserId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: unknown;
};

type Queryable = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;
};

/**
 * يكتب سجل تدقيق ولا يُفشل العملية الأصلية إذا تعذر التسجيل.
 * يمكن تمرير عميل داخل معاملة لضمان الذرّية.
 */
export async function writeAuditLog(entry: AuditEntry, db?: Queryable) {
  const insertSql = `INSERT INTO audit_logs (school_id, actor_open_id, actor_user_id, action, target_type, target_id, before, after, metadata)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`;
  const values = [
    entry.schoolId ?? null,
    entry.actorOpenId,
    entry.actorUserId ?? null,
    entry.action,
    entry.targetType ?? null,
    entry.targetId ?? null,
    entry.before === undefined ? null : JSON.stringify(entry.before),
    entry.after === undefined ? null : JSON.stringify(entry.after),
    entry.metadata === undefined ? null : JSON.stringify(entry.metadata),
  ];

  if (db) {
    // داخل معاملة: SAVEPOINT يمنع فشل التدقيق من إفساد المعاملة بالكامل (حالة 25P02).
    try {
      await db.query("SAVEPOINT audit_log_write");
      await db.query(insertSql, values);
      await db.query("RELEASE SAVEPOINT audit_log_write");
    } catch (error) {
      console.warn("[Audit] failed to write audit log", error);
      try {
        await db.query("ROLLBACK TO SAVEPOINT audit_log_write");
      } catch {
        // الاتصال نفسه فشل؛ ستتولى المعاملة المستدعية التراجع.
      }
    }
    return;
  }

  try {
    await getNotificationPool().query(insertSql, values);
  } catch (error) {
    console.warn("[Audit] failed to write audit log", error);
  }
}

export async function listAuditLogs(
  user: { openId: string; name?: string | null; email?: string | null },
  input: { schoolId: string; limit?: number; offset?: number },
) {
  const userId = await ensureNotificationUser(user);
  const allowed = await getNotificationPool().query(
    `SELECT 1 FROM school_memberships
     WHERE user_id = $1 AND school_id = $2 AND role = 'school_admin' AND active = true LIMIT 1`,
    [userId, input.schoolId],
  );
  if (!allowed.rows[0]) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض سجل هذه المدرسة." });
  }

  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const offset = Math.max(input.offset ?? 0, 0);
  const result = await getNotificationPool().query(
    `SELECT id, school_id AS "schoolId", actor_open_id AS "actorOpenId", actor_user_id AS "actorUserId",
            action, target_type AS "targetType", target_id AS "targetId", before, after, metadata,
            created_at AS "createdAt"
     FROM audit_logs
     WHERE school_id = $1
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    [input.schoolId, limit, offset],
  );
  return result.rows;
}
