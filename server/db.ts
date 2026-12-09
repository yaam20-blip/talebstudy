import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";

import type { InsertUser, User } from "../drizzle/postgres-schema";
import { ENV } from "./_core/env";
import { writeAuditLog } from "./audit-db";
import { getNotificationPool } from "./notifications-db";

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * طبقة مستخدمي المصادقة الموحدة على PostgreSQL (جدول app_users)
 * مع إبطال الجلسات وحذف الحساب بما يتوافق مع متطلبات المتاجر.
 */
export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  let pool;
  try {
    pool = getNotificationPool();
  } catch {
    console.warn("[Database] Cannot upsert user: PostgreSQL not configured");
    return;
  }

  const role =
    user.role ?? (ENV.ownerOpenId && user.openId === ENV.ownerOpenId ? "admin" : undefined);
  const lastSignedIn = user.lastSignedIn ?? new Date();

  try {
    await pool.query(
      `INSERT INTO app_users (open_id, name, email, login_method, role, last_signed_in, updated_at)
       VALUES ($1, $2, $3, $4, COALESCE($5::system_user_role, 'user'::system_user_role), $6, now())
       ON CONFLICT (open_id) DO UPDATE SET
         name = COALESCE($2, app_users.name),
         email = COALESCE($3, app_users.email),
         login_method = COALESCE($4, app_users.login_method),
         role = COALESCE($5::system_user_role, app_users.role),
         last_signed_in = $6,
         updated_at = now()`,
      [
        user.openId,
        user.name === undefined ? null : user.name,
        user.email === undefined ? null : user.email,
        user.loginMethod === undefined ? null : user.loginMethod,
        role ?? null,
        lastSignedIn,
      ],
    );
  } catch (error) {
    console.error("[Database] Failed to upsert user");
    throw error;
  }
}

export async function getUserByOpenId(openId: string): Promise<User | undefined> {
  let pool;
  try {
    pool = getNotificationPool();
  } catch {
    console.warn("[Database] Cannot get user: PostgreSQL not configured");
    return undefined;
  }

  const result = await pool.query<User>(
    `SELECT id, open_id AS "openId", name, email, login_method AS "loginMethod", role,
            created_at AS "createdAt", updated_at AS "updatedAt", last_signed_in AS "lastSignedIn"
     FROM app_users
     WHERE open_id = $1
     LIMIT 1`,
    [openId],
  );

  return result.rows[0];
}

export async function revokeSessionToken(token: string, openId: string, expiresAt: Date): Promise<void> {
  if (!token) return;
  let pool;
  try {
    pool = getNotificationPool();
  } catch {
    return;
  }
  const tokenHash = hashSessionToken(token);
  await pool.query(
    `INSERT INTO revoked_sessions (token_hash, open_id, expires_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (token_hash) DO NOTHING`,
    [tokenHash, openId, expiresAt],
  );
  // تنظيف خفيف للجلسات المنتهية تلقائيًا.
  await pool.query(`DELETE FROM revoked_sessions WHERE expires_at < now()`).catch(() => undefined);
}

export async function isSessionRevoked(token: string): Promise<boolean> {
  if (!token) return false;
  let pool;
  try {
    pool = getNotificationPool();
  } catch {
    return false;
  }
  try {
    const result = await pool.query(
      `SELECT 1 FROM revoked_sessions WHERE token_hash = $1 AND expires_at > now() LIMIT 1`,
      [hashSessionToken(token)],
    );
    return Boolean(result.rows[0]);
  } catch {
    return false;
  }
}

/**
 * يحذف الحساب ويزيل جميع البيانات الشخصية والأجهزة والعضويات.
 * إذا كان للمستخدم مهام أنشأها لمعلمين/مدرسة يتم تجهيل السجل بدل كسر مرجع المهام المدرسية.
 */
export async function deleteUserAccount(openId: string): Promise<{ deleted: true; mode: "hard" | "anonymized" }> {
  const pool = getNotificationPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{ id: string }>(
      `SELECT id FROM app_users WHERE open_id = $1 LIMIT 1`,
      [openId],
    );
    const userId = found.rows[0]?.id;
    if (!userId) {
      await client.query("COMMIT");
      return { deleted: true, mode: "hard" };
    }

    // منع حذف آخر مدير نشط لمدرسة ما زال بها أعضاء نشطون آخرون.
    const soleAdmin = await client.query<{ schoolId: string }>(
      `SELECT sm.school_id AS "schoolId"
       FROM school_memberships sm
       WHERE sm.user_id = $1 AND sm.role = 'school_admin' AND sm.active = true
         AND (SELECT count(*)::int FROM school_memberships a
              WHERE a.school_id = sm.school_id AND a.role = 'school_admin' AND a.active = true) <= 1
         AND EXISTS (SELECT 1 FROM school_memberships m
                     WHERE m.school_id = sm.school_id AND m.user_id <> $1 AND m.active = true)
       LIMIT 1`,
      [userId],
    );
    if (soleAdmin.rows[0]) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "أنت آخر مدير نشط لمدرسة بها أعضاء. عيّن مديرًا آخر قبل حذف حسابك.",
      });
    }

    await client.query(`DELETE FROM notification_devices WHERE user_id = $1`, [userId]);
    await client.query(`DELETE FROM notification_preferences WHERE user_id = $1`, [userId]);
    await client.query(`DELETE FROM notification_events WHERE recipient_id = $1`, [userId]);
    await client.query(`DELETE FROM class_members WHERE student_id = $1`, [userId]);
    await client.query(`DELETE FROM parent_student_links WHERE parent_id = $1 OR student_id = $1`, [userId]);
    await client.query(`DELETE FROM task_assignments WHERE student_id = $1`, [userId]);
    await client.query(`DELETE FROM task_progress WHERE student_id = $1`, [userId]);
    await client.query(`DELETE FROM teaching_assignments WHERE teacher_id = $1`, [userId]);
    await client.query(`DELETE FROM school_memberships WHERE user_id = $1`, [userId]);

    const authoredTasks = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM study_tasks WHERE created_by = $1`,
      [userId],
    );

    let mode: "hard" | "anonymized" = "hard";
    if ((authoredTasks.rows[0]?.count ?? 0) > 0) {
      mode = "anonymized";
      await client.query(
        `UPDATE app_users
         SET open_id = $2, name = 'حساب محذوف', email = NULL, login_method = NULL, role = 'user', updated_at = now()
         WHERE id = $1`,
        [userId, `deleted:${userId}`],
      );
    } else {
      await client.query(`DELETE FROM app_users WHERE id = $1`, [userId]);
    }

    await writeAuditLog(
      {
        actorOpenId: openId,
        action: "account.delete",
        targetType: "user",
        targetId: userId,
        metadata: { mode },
      },
      client,
    );

    await client.query("COMMIT");
    return { deleted: true, mode };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
