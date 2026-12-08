import type { InsertUser, User } from "../drizzle/postgres-schema";
import { ENV } from "./_core/env";
import { getNotificationPool } from "./notifications-db";

/**
 * طبقة مستخدمي المصادقة الموحدة على PostgreSQL (جدول app_users).
 * تم الاستغناء عن MySQL لتوحيد مصدر الحقيقة وتقليل تعقيد التشغيل.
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
