import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { getNotificationPool } from "../server/notifications-db";
import { appRouter } from "../server/routers";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

function makeCaller(user: { id: string; openId: string; name: string; email: string }) {
  const now = new Date();
  const fullUser: User = {
    id: user.id,
    openId: user.openId,
    name: user.name,
    email: user.email,
    loginMethod: "password",
    role: "user",
    avatarUrl: null,
    dailyStudyGoalMinutes: 90,
    sessionValidAfter: null,
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  };
  return appRouter.createCaller({
    req: { headers: {}, protocol: "http", hostname: "localhost" } as never,
    res: { clearCookie: () => undefined } as never,
    user: fullUser,
  });
}

describe.skipIf(!hasTestDb)("Student account security guards & Admin MFA reset", () => {
  const suffix = `sec_${Date.now()}`;
  const adminUser = {
    id: "",
    openId: `admin_${suffix}`,
    name: "مدير اختبار الأمان",
    email: `admin_${suffix}@test.local`,
  };
  const studentUser = {
    id: "",
    openId: `student_${suffix}`,
    name: "طالب اختبار الأمان",
    email: `student_${suffix}@test.local`,
  };
  const teacherUser = {
    id: "",
    openId: `teacher_${suffix}`,
    name: "معلم اختبار الأمان",
    email: `teacher_${suffix}@test.local`,
  };
  const parentUser = {
    id: "",
    openId: `parent_${suffix}`,
    name: "ولي أمر اختبار الأمان",
    email: `parent_${suffix}@test.local`,
  };
  let schoolId = "";
  let teacherInviteCode = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const aRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (open_id, name, email, login_method, account_status)
       VALUES ($1, $2, $3, 'password', 'active') RETURNING id`,
      [adminUser.openId, adminUser.name, adminUser.email],
    );
    adminUser.id = aRes.rows[0]!.id;

    const sRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (open_id, name, email, login_method, account_status, mfa_enabled, mfa_secret)
       VALUES ($1, $2, $3, 'password', 'active', true, 'JBSWY3DPEHPK3PXP') RETURNING id`,
      [studentUser.openId, studentUser.name, studentUser.email],
    );
    studentUser.id = sRes.rows[0]!.id;

    const tRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (open_id, name, email, login_method, account_status)
       VALUES ($1, $2, $3, 'password', 'active') RETURNING id`,
      [teacherUser.openId, teacherUser.name, teacherUser.email],
    );
    teacherUser.id = tRes.rows[0]!.id;

    const pRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (open_id, name, email, login_method, account_status)
       VALUES ($1, $2, $3, 'password', 'active') RETURNING id`,
      [parentUser.openId, parentUser.name, parentUser.email],
    );
    parentUser.id = pRes.rows[0]!.id;

    const schRes = await pool.query<{ id: string }>(
      `INSERT INTO schools (name, code) VALUES ($1, $2) RETURNING id`,
      [`مدرسة اختبار ${suffix}`, `sch_${suffix}`],
    );
    schoolId = schRes.rows[0]!.id;

    await pool.query(
      `INSERT INTO school_memberships (school_id, user_id, role, active, admin_sub_role)
       VALUES ($1, $2, 'school_admin', true, 'principal')`,
      [schoolId, adminUser.id],
    );
    await pool.query(
      `INSERT INTO school_memberships (school_id, user_id, role, active)
       VALUES ($1, $2, 'student', true), ($1, $3, 'teacher', true), ($1, $4, 'parent', true)`,
      [schoolId, studentUser.id, teacherUser.id, parentUser.id],
    );

    const adminCaller = makeCaller(adminUser);
    const inv = await adminCaller.school.createInviteCode({
      schoolId,
      role: "teacher",
      maxUses: 5,
      expiresInDays: 7,
    });
    teacherInviteCode = inv.code;
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM audit_logs WHERE school_id = $1`, [schoolId]).catch(() => undefined);
      await pool.query(`DELETE FROM school_invite_codes WHERE school_id = $1`, [schoolId]).catch(() => undefined);
      await pool.query(`DELETE FROM school_memberships WHERE school_id = $1`, [schoolId]).catch(() => undefined);
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]).catch(() => undefined);
    }
    const ids = [adminUser.id, studentUser.id, teacherUser.id, parentUser.id].filter(Boolean);
    if (ids.length) {
      await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [ids]).catch(() => undefined);
    }
  });

  it("blocks student, teacher, and parent accounts from self-deleting", async () => {
    await expect(makeCaller(studentUser).auth.deleteAccount()).rejects.toThrow(/الحسابات المدرسية مُدارة عبر إدارة المدرسة/);
    await expect(makeCaller(teacherUser).auth.deleteAccount()).rejects.toThrow(/الحسابات المدرسية مُدارة عبر إدارة المدرسة/);
    await expect(makeCaller(parentUser).auth.deleteAccount()).rejects.toThrow(/الحسابات المدرسية مُدارة عبر إدارة المدرسة/);
  });

  it("blocks student and parent accounts from escalating privileges via a teacher invite code", async () => {
    await expect(makeCaller(studentUser).school.redeemInviteCode({ code: teacherInviteCode })).rejects.toThrow(
      /لا يُسمح للحسابات المدرسية بتفعيل رموز دعوة/,
    );
    await expect(makeCaller(parentUser).school.redeemInviteCode({ code: teacherInviteCode })).rejects.toThrow(
      /لا يُسمح للحسابات المدرسية بتفعيل رموز دعوة/,
    );
  });

  it("allows school admin to reset a school member's MFA and blocks students from calling resetMfa", async () => {
    const studentCaller = makeCaller(studentUser);
    await expect(
      studentCaller.userManagement.resetMfa({ schoolId, userId: studentUser.id }),
    ).rejects.toThrow();

    const adminCaller = makeCaller(adminUser);
    const res = await adminCaller.userManagement.resetMfa({ schoolId, userId: studentUser.id });
    expect(res.mfaReset).toBe(true);

    const check = await getNotificationPool().query<{ mfaEnabled: boolean; mfaSecret: string | null }>(
      `SELECT mfa_enabled AS "mfaEnabled", mfa_secret AS "mfaSecret" FROM app_users WHERE id = $1`,
      [studentUser.id],
    );
    expect(check.rows[0]?.mfaEnabled).toBe(false);
    expect(check.rows[0]?.mfaSecret).toBeNull();
  });
});
