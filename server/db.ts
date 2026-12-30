import { createHash, randomBytes, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";

import type { InsertUser, User } from "../drizzle/postgres-schema";
import { ENV } from "./_core/env";
import { normalizeEmail } from "./_core/password";
import { writeAuditLog } from "./audit-db";
import { getNotificationPool } from "./notifications-db";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizeCode(code: string): string {
  return code.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

export function generateFormattedCode(groups: number, groupLength: number): string {
  const total = groups * groupLength;
  const bytes = randomBytes(total);
  const chars: string[] = [];
  for (let i = 0; i < total; i += 1) {
    chars.push(CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]);
  }
  const parts: string[] = [];
  for (let g = 0; g < groups; g += 1) {
    parts.push(chars.slice(g * groupLength, (g + 1) * groupLength).join(""));
  }
  return parts.join("-");
}

export type LocalAuthUserRecord = User & {
  passwordHash: string | null;
};

export class EmailAlreadyExistsError extends Error {
  constructor() {
    super("هذا البريد الإلكتروني مسجل مسبقًا.");
    this.name = "EmailAlreadyExistsError";
  }
}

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

  const result = await pool.query<User & { accountStatus?: string; mustChangePassword?: boolean }>(
    `SELECT id, open_id AS "openId", name, email, login_method AS "loginMethod", role,
            COALESCE(account_status, 'active') AS "accountStatus",
            COALESCE(must_change_password, false) AS "mustChangePassword",
            session_valid_after AS "sessionValidAfter",
            created_at AS "createdAt", updated_at AS "updatedAt", last_signed_in AS "lastSignedIn"
     FROM app_users
     WHERE open_id = $1
     LIMIT 1`,
    [openId],
  );

  return result.rows[0];
}

export async function getLocalUserByEmail(email: string): Promise<LocalAuthUserRecord | undefined> {
  const pool = getNotificationPool();
  const normalized = normalizeEmail(email);
  const result = await pool.query<LocalAuthUserRecord>(
    `SELECT id, open_id AS "openId", name, email, login_method AS "loginMethod", role,
            password_hash AS "passwordHash",
            session_valid_after AS "sessionValidAfter",
            created_at AS "createdAt", updated_at AS "updatedAt", last_signed_in AS "lastSignedIn"
     FROM app_users
     WHERE lower(email) = $1
     LIMIT 1`,
    [normalized],
  );
  return result.rows[0];
}

export async function getLocalUserWithPasswordByOpenId(openId: string): Promise<LocalAuthUserRecord | undefined> {
  const pool = getNotificationPool();
  const result = await pool.query<LocalAuthUserRecord>(
    `SELECT id, open_id AS "openId", name, email, login_method AS "loginMethod", role,
            password_hash AS "passwordHash",
            session_valid_after AS "sessionValidAfter",
            created_at AS "createdAt", updated_at AS "updatedAt", last_signed_in AS "lastSignedIn"
     FROM app_users
     WHERE open_id = $1
     LIMIT 1`,
    [openId],
  );
  return result.rows[0];
}

export async function createLocalUser(input: {
  name: string;
  email: string;
  passwordHash: string;
}): Promise<User> {
  const pool = getNotificationPool();
  const normalizedEmail = normalizeEmail(input.email);
  const openId = `local_${randomUUID()}`;
  const now = new Date();
  try {
    const result = await pool.query<User>(
      `INSERT INTO app_users (open_id, name, email, password_hash, login_method, role, last_signed_in, updated_at)
       VALUES ($1, $2, $3, $4, 'email', 'user', $5, now())
       RETURNING id, open_id AS "openId", name, email, login_method AS "loginMethod", role,
                 created_at AS "createdAt", updated_at AS "updatedAt", last_signed_in AS "lastSignedIn"`,
      [openId, input.name.trim(), normalizedEmail, input.passwordHash, now],
    );
    return result.rows[0];
  } catch (error) {
    const pgError = error as { code?: string };
    if (pgError.code === "23505") {
      throw new EmailAlreadyExistsError();
    }
    throw error;
  }
}

export async function updateLocalUserPassword(
  openId: string,
  passwordHash: string,
  invalidatedAt: Date = new Date(),
): Promise<Date> {
  const pool = getNotificationPool();
  await pool.query(
    `UPDATE app_users
     SET password_hash = $2,
         session_valid_after = $3,
         must_change_password = false,
         login_method = COALESCE(login_method, 'email'),
         updated_at = now()
     WHERE open_id = $1`,
    [openId, passwordHash, invalidatedAt],
  );
  return invalidatedAt;
}

const PASSWORD_RESET_TTL_MS = 30 * 60_000;

export async function createPasswordResetToken(
  userId: string,
  ttlMs: number = PASSWORD_RESET_TTL_MS,
): Promise<{ code: string; expiresAt: Date }> {
  const pool = getNotificationPool();
  const code = generateFormattedCode(3, 4);
  const tokenHash = hashSessionToken(normalizeCode(code));
  const expiresAt = new Date(Date.now() + ttlMs);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `DELETE FROM password_reset_tokens WHERE user_id = $1 AND (used_at IS NULL OR expires_at < now())`,
      [userId],
    );
    await client.query(
      `INSERT INTO password_reset_tokens (token_hash, user_id, expires_at)
       VALUES ($1, $2, $3)`,
      [tokenHash, userId, expiresAt],
    );
    await client.query("COMMIT");
    return { code, expiresAt };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function consumePasswordResetToken(input: {
  email: string;
  code: string;
  newPasswordHash: string;
}): Promise<{ ok: true; userId: string; openId: string } | { ok: false }> {
  const pool = getNotificationPool();
  const normalizedEmail = normalizeEmail(input.email);
  const normalized = normalizeCode(input.code);
  if (normalized.length < 8) return { ok: false };
  const tokenHash = hashSessionToken(normalized);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{ userId: string; openId: string }>(
      `SELECT u.id AS "userId", u.open_id AS "openId"
       FROM password_reset_tokens prt
       JOIN app_users u ON u.id = prt.user_id
       WHERE prt.token_hash = $1
         AND lower(u.email) = $2
         AND prt.used_at IS NULL
         AND prt.expires_at > now()
       FOR UPDATE OF prt`,
      [tokenHash, normalizedEmail],
    );

    const row = found.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return { ok: false };
    }

    const invalidatedAt = new Date();
    await client.query(`UPDATE password_reset_tokens SET used_at = now() WHERE token_hash = $1`, [tokenHash]);
    await client.query(
      `UPDATE app_users
       SET password_hash = $2,
           session_valid_after = $3,
           must_change_password = false,
           login_method = COALESCE(login_method, 'email'),
           updated_at = now()
       WHERE id = $1`,
      [row.userId, input.newPasswordHash, invalidatedAt],
    );

    await writeAuditLog(
      {
        actorOpenId: row.openId,
        actorUserId: row.userId,
        action: "auth.password_reset",
        targetType: "user",
        targetId: row.userId,
      },
      client,
    );

    await client.query("COMMIT");
    return { ok: true, userId: row.userId, openId: row.openId };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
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
  const result = await pool.query(
    `SELECT 1 FROM revoked_sessions WHERE token_hash = $1 AND expires_at > now() LIMIT 1`,
    [hashSessionToken(token)],
  );
  return Boolean(result.rows[0]);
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

    // منع الحسابات المدرسية المُدارة (طالب / معلم / ولي أمر) من حذف حساباتها ذاتياً في المنصة الخاصة.
    const managedMemberCheck = await client.query<{ isManagedMember: boolean }>(
      `SELECT (
         EXISTS (
           SELECT 1 FROM school_memberships
           WHERE user_id = $1 AND role IN ('student', 'teacher', 'parent') AND active = true
         )
         AND NOT EXISTS (
           SELECT 1 FROM school_memberships
           WHERE user_id = $1 AND role = 'school_admin' AND active = true
         )
         AND (SELECT platform_role FROM app_users WHERE id = $1) IS NULL
       ) AS "isManagedMember"`,
      [userId],
    );
    if (managedMemberCheck.rows[0]?.isManagedMember) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "الحسابات المدرسية مُدارة عبر إدارة المدرسة ولا يمكن حذفها ذاتياً. يرجى التواصل مع إدارة المدرسة.",
      });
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
    await client.query(`DELETE FROM password_reset_tokens WHERE user_id = $1`, [userId]);
    await client.query(`DELETE FROM class_members WHERE student_id = $1`, [userId]);
    await client.query(`DELETE FROM parent_student_links WHERE parent_id = $1 OR student_id = $1`, [userId]);
    await client.query(`DELETE FROM task_assignments WHERE student_id = $1`, [userId]);
    await client.query(`DELETE FROM task_progress WHERE student_id = $1`, [userId]);
    await client.query(`DELETE FROM teaching_assignments WHERE teacher_id = $1`, [userId]);
    await client.query(`DELETE FROM school_memberships WHERE user_id = $1`, [userId]);

    // حماية السجل الأكاديمي للمدرسة: إذا كان المستخدم قد أنشأ مهاماً أو اختبارات أو دروساً أو حصصاً،
    // نجهّل الحساب ونبطل جميع جلساته بدل الحذف الفيزيائي الذي يكسر المراجع أو يمسح جدول المدرسة.
    const academicRefs = await client.query<{ hasAcademicHistory: boolean }>(
      `SELECT (
         EXISTS (SELECT 1 FROM study_tasks WHERE created_by = $1)
         OR EXISTS (SELECT 1 FROM weekly_exams WHERE created_by = $1)
         OR EXISTS (SELECT 1 FROM lesson_records WHERE teacher_id = $1)
         OR EXISTS (SELECT 1 FROM timetable_slots WHERE teacher_id = $1)
       ) AS "hasAcademicHistory"`,
      [userId],
    );

    let mode: "hard" | "anonymized" = "hard";
    if (academicRefs.rows[0]?.hasAcademicHistory) {
      mode = "anonymized";
      await client.query(
        `UPDATE app_users
         SET open_id = $2,
             name = 'حساب محذوف',
             email = NULL,
             password_hash = NULL,
             avatar_url = NULL,
             login_method = NULL,
             role = 'user',
             session_valid_after = now(),
             updated_at = now()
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
