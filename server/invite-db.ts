import { TRPCError } from "@trpc/server";
import { writeAuditLog } from "./audit-db";
import { generateFormattedCode, normalizeCode } from "./db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import type { SchoolUser } from "./school-db";
import { assertSchoolActive, assertStudentQuotaAvailable } from "./tenant-guards";

export type InviteRole = "student" | "teacher" | "parent";

export type SchoolInviteCodeItem = {
  id: string;
  schoolId: string;
  classId: string | null;
  className: string | null;
  role: InviteRole;
  code: string;
  maxUses: number;
  usesCount: number;
  expiresAt: string;
  active: boolean;
  createdAt: string;
};

async function requireSchoolAdmin(user: SchoolUser, schoolId: string): Promise<{ appUserId: string }> {
  const appUserId = await ensureNotificationUser(user);
  const result = await getNotificationPool().query<{ id: string }>(
    `SELECT id FROM school_memberships
     WHERE user_id = $1 AND school_id = $2 AND role = 'school_admin' AND active = true
     LIMIT 1`,
    [appUserId, schoolId],
  );
  if (!result.rows[0]) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إدارة هذه المدرسة." });
  }
  return { appUserId };
}

export async function createSchoolInviteCode(
  user: SchoolUser,
  input: {
    schoolId: string;
    role: InviteRole;
    classId?: string | null;
    maxUses?: number;
    expiresInDays?: number;
  },
): Promise<SchoolInviteCodeItem> {
  const { appUserId } = await requireSchoolAdmin(user, input.schoolId);
  const pool = getNotificationPool();

  let classId: string | null = input.classId ?? null;
  let className: string | null = null;
  if (classId) {
    if (input.role !== "student") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "ربط رمز الدعوة بصف دراسي متاح لدور الطالب فقط.",
      });
    }
    const cls = await pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM classes WHERE id = $1 AND school_id = $2 LIMIT 1`,
      [classId, input.schoolId],
    );
    if (!cls.rows[0]) {
      throw new TRPCError({ code: "NOT_FOUND", message: "الصف المحدد غير تابع لهذه المدرسة." });
    }
    className = cls.rows[0].name;
  }

  const maxUses = Math.min(1000, Math.max(1, input.maxUses ?? 50));
  const expiresInDays = Math.min(90, Math.max(1, input.expiresInDays ?? 14));
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60_000);

  let createdRow:
    | {
        id: string;
        schoolId: string;
        classId: string | null;
        role: InviteRole;
        code: string;
        maxUses: number;
        usesCount: number;
        expiresAt: Date;
        active: boolean;
        createdAt: Date;
      }
    | undefined;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateFormattedCode(2, 4);
    try {
      const inserted = await pool.query<{
        id: string;
        schoolId: string;
        classId: string | null;
        role: InviteRole;
        code: string;
        maxUses: number;
        usesCount: number;
        expiresAt: Date;
        active: boolean;
        createdAt: Date;
      }>(
        `INSERT INTO school_invite_codes (school_id, class_id, role, code, max_uses, expires_at, created_by)
         VALUES ($1, $2, $3::app_role, $4, $5, $6, $7)
         RETURNING id, school_id AS "schoolId", class_id AS "classId", role, code,
                   max_uses AS "maxUses", uses_count AS "usesCount",
                   expires_at AS "expiresAt", active, created_at AS "createdAt"`,
        [input.schoolId, classId, input.role, code, maxUses, expiresAt, appUserId],
      );
      createdRow = inserted.rows[0];
      break;
    } catch (error) {
      const pgErr = error as { code?: string };
      if (pgErr.code === "23505" && attempt < 4) continue;
      throw error;
    }
  }

  if (!createdRow) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر توليد رمز دعوة فريد." });
  }

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: appUserId,
    action: "school.invite.create",
    targetType: "school_invite_code",
    targetId: createdRow.id,
    after: { role: input.role, classId, maxUses, expiresAt: createdRow.expiresAt.toISOString() },
  });

  return {
    ...createdRow,
    className,
    expiresAt: createdRow.expiresAt.toISOString(),
    createdAt: createdRow.createdAt.toISOString(),
  };
}

export async function listSchoolInviteCodes(user: SchoolUser, schoolId: string): Promise<SchoolInviteCodeItem[]> {
  await requireSchoolAdmin(user, schoolId);
  const result = await getNotificationPool().query<{
    id: string;
    schoolId: string;
    classId: string | null;
    className: string | null;
    role: InviteRole;
    code: string;
    maxUses: number;
    usesCount: number;
    expiresAt: Date;
    active: boolean;
    createdAt: Date;
  }>(
    `SELECT sic.id, sic.school_id AS "schoolId", sic.class_id AS "classId", c.name AS "className",
            sic.role, sic.code, sic.max_uses AS "maxUses", sic.uses_count AS "usesCount",
            sic.expires_at AS "expiresAt", sic.active, sic.created_at AS "createdAt"
     FROM school_invite_codes sic
     LEFT JOIN classes c ON c.id = sic.class_id
     WHERE sic.school_id = $1
     ORDER BY sic.active DESC, sic.created_at DESC
     LIMIT 50`,
    [schoolId],
  );

  return result.rows.map((row) => ({
    ...row,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function revokeSchoolInviteCode(
  user: SchoolUser,
  input: { schoolId: string; inviteId: string },
): Promise<{ revoked: true }> {
  const { appUserId } = await requireSchoolAdmin(user, input.schoolId);
  const result = await getNotificationPool().query<{ id: string }>(
    `UPDATE school_invite_codes
     SET active = false
     WHERE id = $1 AND school_id = $2
     RETURNING id`,
    [input.inviteId, input.schoolId],
  );
  if (!result.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "رمز الدعوة غير موجود." });
  }
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: appUserId,
    action: "school.invite.revoke",
    targetType: "school_invite_code",
    targetId: input.inviteId,
  });
  return { revoked: true };
}

export async function redeemSchoolInviteCode(
  user: SchoolUser,
  rawCode: string,
): Promise<{
  schoolId: string;
  schoolName: string;
  role: InviteRole;
  classId: string | null;
  className: string | null;
  alreadyMember: boolean;
}> {
  const normalized = normalizeCode(rawCode);
  if (normalized.length < 6) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "صيغة رمز الدعوة غير صالحة." });
  }

  const appUserId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const inviteResult = await client.query<{
      id: string;
      schoolId: string;
      schoolName: string;
      classId: string | null;
      className: string | null;
      role: InviteRole;
      maxUses: number;
      usesCount: number;
      expiresAt: Date;
      active: boolean;
    }>(
      `SELECT sic.id, sic.school_id AS "schoolId", s.name AS "schoolName",
              sic.class_id AS "classId", c.name AS "className",
              sic.role, sic.max_uses AS "maxUses", sic.uses_count AS "usesCount",
              sic.expires_at AS "expiresAt", sic.active
       FROM school_invite_codes sic
       JOIN schools s ON s.id = sic.school_id
       LEFT JOIN classes c ON c.id = sic.class_id
       WHERE replace(upper(sic.code), '-', '') = $1
       FOR UPDATE OF sic`,
      [normalized],
    );

    const invite = inviteResult.rows[0];
    if (!invite || !invite.active) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "رمز الدعوة غير صحيح أو تم إيقافه." });
    }
    if (invite.expiresAt.getTime() <= Date.now()) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت صلاحية رمز الدعوة." });
    }

    const existingMembership = await client.query<{ active: boolean }>(
      `SELECT active FROM school_memberships
       WHERE school_id = $1 AND user_id = $2 AND role = $3::app_role
       LIMIT 1`,
      [invite.schoolId, appUserId, invite.role],
    );
    const wasActiveMember = existingMembership.rows[0]?.active === true;

    let wasInClass = true;
    if (invite.classId && invite.role === "student") {
      const existingClass = await client.query(
        `SELECT 1 FROM class_members WHERE class_id = $1 AND student_id = $2 LIMIT 1`,
        [invite.classId, appUserId],
      );
      wasInClass = Boolean(existingClass.rows[0]);
    }

    const alreadyMember = wasActiveMember && wasInClass;

    // منع تصعيد الصلاحيات: لا يُسمح للحسابات المدرسية (طالب / معلم / ولي أمر) بتفعيل رموز دعوة لأدوار أو صفوف أخرى.
    if (!alreadyMember) {
      const callerRolesRes = await client.query<{ roles: string[]; platformRole: string | null }>(
        `SELECT
           COALESCE(array_agg(DISTINCT sm.role::text) FILTER (WHERE sm.active = true), ARRAY[]::text[]) AS roles,
           MAX(au.platform_role) AS "platformRole"
         FROM app_users au
         LEFT JOIN school_memberships sm ON sm.user_id = au.id
         WHERE au.id = $1
         GROUP BY au.id`,
        [appUserId],
      );
      const callerRoles = callerRolesRes.rows[0]?.roles ?? [];
      const callerPlatformRole = callerRolesRes.rows[0]?.platformRole ?? null;
      const isSchoolManagedNonAdmin =
        callerRoles.some((r) => r === "student" || r === "teacher" || r === "parent") &&
        !callerRoles.includes("school_admin") &&
        !callerPlatformRole;
      if (isSchoolManagedNonAdmin) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            "لا يُسمح للحسابات المدرسية بتفعيل رموز دعوة أو ترقية الصلاحيات ذاتياً. يتم تعديل الأدوار والصفوف عبر إدارة المدرسة فقط.",
        });
      }
    }

    if (!alreadyMember && invite.usesCount >= invite.maxUses) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "بلغ رمز الدعوة الحد الأقصى للاستخدام." });
    }

    // إنفاذ حالة المدرسة وسقف الطلاب في الباقة عند الانضمام بالدعوة
    await assertSchoolActive(invite.schoolId);
    if (!alreadyMember && invite.role === "student" && !wasActiveMember) {
      await assertStudentQuotaAvailable(invite.schoolId, 1);
    }

    await client.query(
      `INSERT INTO school_memberships (school_id, user_id, role, active)
       VALUES ($1, $2, $3::app_role, true)
       ON CONFLICT (school_id, user_id, role) DO UPDATE SET active = true`,
      [invite.schoolId, appUserId, invite.role],
    );

    if (invite.classId && invite.role === "student") {
      await client.query(
        `INSERT INTO class_members (class_id, student_id)
         VALUES ($1, $2)
         ON CONFLICT (class_id, student_id) DO NOTHING`,
        [invite.classId, appUserId],
      );
    }

    if (!alreadyMember) {
      await client.query(
        `UPDATE school_invite_codes SET uses_count = uses_count + 1 WHERE id = $1`,
        [invite.id],
      );
    }

    await writeAuditLog(
      {
        schoolId: invite.schoolId,
        actorOpenId: user.openId,
        actorUserId: appUserId,
        action: "school.invite.redeem",
        targetType: "school_invite_code",
        targetId: invite.id,
        metadata: { role: invite.role, classId: invite.classId, alreadyMember },
      },
      client,
    );

    await client.query("COMMIT");
    return {
      schoolId: invite.schoolId,
      schoolName: invite.schoolName,
      role: invite.role,
      classId: invite.classId,
      className: invite.className,
      alreadyMember,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
