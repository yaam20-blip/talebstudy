import "dotenv/config";
import { randomBytes } from "node:crypto";
import { getNotificationPool } from "../server/notifications-db";
import { hashPassword, normalizeEmail } from "../server/_core/password";
import { writeAuditLog } from "../server/audit-db";

/**
 * أداة تأسيس مالك النظام (System Owner) الأولى للإنتاج أو بيئات التشغيل.
 * آمنة وقابلة للتكرار (Idempotent) وتعمل على قاعدة البيانات الفعلية بدون حذف أي بيانات.
 *
 * مثال التشغيل:
 *   OWNER_EMAIL=owner@masari.edu OWNER_NAME="مالك المنصة" OWNER_PASSWORD="StrongPassword123!" pnpm bootstrap:owner
 */
async function main() {
  const emailRaw = process.env.OWNER_EMAIL?.trim();
  const nameRaw = process.env.OWNER_NAME?.trim() || "مالك النظام — مساري التعليمي";
  const passwordRaw = process.env.OWNER_PASSWORD?.trim();
  const roleRaw = (process.env.PLATFORM_ROLE?.trim() || "system_owner") as
    | "system_owner"
    | "platform_super_admin";

  if (!emailRaw || !emailRaw.includes("@")) {
    throw new Error("OWNER_EMAIL is required (e.g. OWNER_EMAIL=owner@masari.edu).");
  }
  if (roleRaw !== "system_owner" && roleRaw !== "platform_super_admin") {
    throw new Error("PLATFORM_ROLE must be system_owner or platform_super_admin.");
  }

  const email = normalizeEmail(emailRaw);
  const pool = getNotificationPool();

  const existing = await pool.query<{ id: string; openId: string }>(
    `SELECT id, open_id AS "openId" FROM app_users WHERE lower(email) = $1 LIMIT 1`,
    [email],
  );

  let userId: string;
  let openId: string;
  let created = false;

  if (existing.rows[0]) {
    userId = existing.rows[0].id;
    openId = existing.rows[0].openId;
    if (passwordRaw && passwordRaw.length >= 8) {
      const passwordHash = await hashPassword(passwordRaw);
      await pool.query(
        `UPDATE app_users
         SET name = $2,
             role = 'admin',
             platform_role = $3,
             account_status = 'active',
             password_hash = $4,
             updated_at = now()
         WHERE id = $1`,
        [userId, nameRaw, roleRaw, passwordHash],
      );
    } else {
      await pool.query(
        `UPDATE app_users
         SET name = $2,
             role = 'admin',
             platform_role = $3,
             account_status = 'active',
             updated_at = now()
         WHERE id = $1`,
        [userId, nameRaw, roleRaw],
      );
    }
  } else {
    if (!passwordRaw || passwordRaw.length < 8) {
      throw new Error("OWNER_PASSWORD (min 8 chars) is required when creating a new owner account.");
    }
    const passwordHash = await hashPassword(passwordRaw);
    openId = `${roleRaw}_${randomBytes(4).toString("hex")}`;
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO app_users (open_id, name, email, role, platform_role, login_method, password_hash, account_status)
       VALUES ($1, $2, $3, 'admin', $4, 'password', $5, 'active')
       RETURNING id`,
      [openId, nameRaw, email, roleRaw, passwordHash],
    );
    userId = inserted.rows[0].id;
    created = true;
  }

  await writeAuditLog({
    schoolId: null,
    actorOpenId: openId,
    actorUserId: userId,
    action: "platform.owner_bootstrapped",
    targetType: "app_user",
    targetId: userId,
    after: { email, platformRole: roleRaw, created },
  });

  console.log(JSON.stringify({ ok: true, created, userId, openId, email, platformRole: roleRaw }, null, 2));
  await pool.end();
}

main().catch((err) => {
  console.error("[bootstrap:owner] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
