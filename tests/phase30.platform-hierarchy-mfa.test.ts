import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { generateTotpCode, generateTotpSecret, verifyTotpCode } from "../server/_core/totp";
import { getNotificationPool } from "../server/notifications-db";
import { verifyUserLoginMfa } from "../server/platform-governance-db";
import { appRouter } from "../server/routers";
import {
  EDUCATIONAL_STAFF_ROLES,
  END_USER_ROLES,
  hasPlatformCapability,
  HIERARCHY_ROLE_DEFINITIONS,
  PLATFORM_ROLES,
  SCHOOL_ADMIN_ROLES,
  validateDelegationWithinScope,
} from "../shared/platform-hierarchy";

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

describe("phase 30: 4-tier hierarchy, bounded delegation & TOTP unit checks", () => {
  it("defines all 20 hierarchical roles across 4 tiers with accurate capability boundaries", () => {
    expect(PLATFORM_ROLES.length).toBe(6);
    expect(SCHOOL_ADMIN_ROLES.length).toBe(8);
    expect(EDUCATIONAL_STAFF_ROLES.length).toBe(4);
    expect(END_USER_ROLES.length).toBe(2);
    expect(Object.keys(HIERARCHY_ROLE_DEFINITIONS).length).toBe(20);

    expect(hasPlatformCapability("system_owner", "manage_platform_admins")).toBe(true);
    expect(hasPlatformCapability("system_owner", "manage_platform_settings")).toBe(true);
    expect(hasPlatformCapability("platform_super_admin", "manage_platform_admins")).toBe(false);
    expect(hasPlatformCapability("platform_super_admin", "create_principals")).toBe(true);
    expect(hasPlatformCapability("security_officer", "security_audit")).toBe(true);
    expect(hasPlatformCapability("security_officer", "create_principals")).toBe(false);
    expect(hasPlatformCapability("support_manager", "support_users")).toBe(true);
    expect(hasPlatformCapability("support_manager", "revoke_any_session")).toBe(false);
  });

  it("prevents privilege escalation and scope expansion in bounded delegation", () => {
    const delegatorMatrix = {
      students: ["view", "edit"] as ("view" | "edit")[],
      reports: ["view", "export"] as ("view" | "export")[],
    };

    expect(
      validateDelegationWithinScope({
        delegatorScope: "school",
        requestedScope: "department",
        delegatorMatrix,
        requestedMatrix: { students: ["view"], reports: ["export"] },
      }),
    ).toEqual({ ok: true });

    const escalatedPerm = validateDelegationWithinScope({
      delegatorScope: "school",
      requestedScope: "school",
      delegatorMatrix,
      requestedMatrix: { students: ["delete"] },
    });
    expect(escalatedPerm.ok).toBe(false);

    const escalatedScope = validateDelegationWithinScope({
      delegatorScope: "department",
      requestedScope: "school",
      delegatorMatrix,
      requestedMatrix: { students: ["view"] },
    });
    expect(escalatedScope.ok).toBe(false);
  });

  it("generates and verifies RFC 6238 6-digit TOTP codes accurately", () => {
    const secret = generateTotpSecret();
    expect(secret.length).toBeGreaterThanOrEqual(24);
    const now = Date.now();
    const code = generateTotpCode(secret, now);
    expect(/^\d{6}$/.test(code)).toBe(true);
    expect(verifyTotpCode(secret, code, now)).toBe(true);
    expect(verifyTotpCode(secret, "000000", now)).toBe(code === "000000");
  });
});

describe.skipIf(!hasTestDb)("phase 30: Multi-Tenant Governance, Bounded Delegation & MFA E2E", () => {
  const tag = `p30_${randomUUID().slice(0, 8)}`;
  const createdSchoolIds: string[] = [];
  const createdUserIds: string[] = [];

  let ownerUser: { id: string; openId: string; name: string; email: string };
  let superAdminUser: { id: string; openId: string; name: string; email: string };
  let securityUser: { id: string; openId: string; name: string; email: string };
  let principalA: { id: string; openId: string; name: string; email: string };
  let principalB: { id: string; openId: string; name: string; email: string };
  let teacherA: { id: string; openId: string; name: string; email: string };
  let schoolAId = "";
  let schoolBId = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const ownerRes = await pool.query<{ id: string; open_id: string; name: string; email: string }>(
      `INSERT INTO app_users (open_id, name, email, role, platform_role, account_status)
       VALUES ($1, 'مالك النظام الاختباري', $2, 'admin', 'system_owner', 'active')
       RETURNING id, open_id, name, email`,
      [`owner_${tag}`, `owner.${tag}@masari.test`],
    );
    ownerUser = {
      id: ownerRes.rows[0].id,
      openId: ownerRes.rows[0].open_id,
      name: ownerRes.rows[0].name,
      email: ownerRes.rows[0].email,
    };
    createdUserIds.push(ownerUser.id);
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (createdSchoolIds.length) {
      await pool.query(`DELETE FROM schools WHERE id = ANY($1::uuid[])`, [createdSchoolIds]);
    }
    if (createdUserIds.length) {
      await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
    }
  });

  it("enforces hierarchy: System Owner -> Platform Super Admin -> School Principal with strict Multi-Tenant isolation", async () => {
    const ownerCaller = makeCaller(ownerUser);

    // 1) مالك النظام يعيّن مدير المنصة ومسؤول الأمان ويحدّث إعدادات المنصة
    const superAdminRes = await ownerCaller.platform.upsertAdmin({
      name: "مدير المنصة الاختباري",
      email: `super.${tag}@masari.test`,
      platformRole: "platform_super_admin",
    });
    expect(superAdminRes.platformRole).toBe("platform_super_admin");
    expect(superAdminRes.temporaryPassword).toBeTruthy();
    createdUserIds.push(superAdminRes.userId);

    const securityRes = await ownerCaller.platform.upsertAdmin({
      name: "مسؤول الأمان الاختباري",
      email: `sec.${tag}@masari.test`,
      platformRole: "security_officer",
    });
    createdUserIds.push(securityRes.userId);

    const pool = getNotificationPool();
    const uRows = await pool.query<{ id: string; open_id: string; name: string; email: string }>(
      `SELECT id, open_id, name, email FROM app_users WHERE id = ANY($1::uuid[])`,
      [[superAdminRes.userId, securityRes.userId]],
    );
    const superRow = uRows.rows.find((r) => r.id === superAdminRes.userId)!;
    const secRow = uRows.rows.find((r) => r.id === securityRes.userId)!;
    superAdminUser = { id: superRow.id, openId: superRow.open_id, name: superRow.name, email: superRow.email };
    securityUser = { id: secRow.id, openId: secRow.open_id, name: secRow.name, email: secRow.email };

    const settingsUpdated = await ownerCaller.platform.updateSettings({
      requireMfaForSensitiveRoles: true,
      defaultMaxStudents: 800,
    });
    expect(settingsUpdated.security_policy.requireMfaForSensitiveRoles).toBe(true);

    // 2) مدير المنصة لا يستطيع تعيين مديري منصة أو تعديل إعدادات مالك النظام
    const superCaller = makeCaller(superAdminUser);
    await expect(
      superCaller.platform.upsertAdmin({
        name: "محاولة غير مصرح بها",
        email: `unauth.${tag}@masari.test`,
        platformRole: "platform_deputy",
      }),
    ).rejects.toThrow();

    await expect(
      superCaller.platform.updateSettings({ maintenanceMode: true }),
    ).rejects.toThrow();

    // 3) مدير المنصة ينشئ مدرستين مستقلتين (A و B) مع تعيين مدير لكل مدرسة
    const createdA = await superCaller.platform.createSchoolWithPrincipal({
      schoolName: `مدرسة التميز أ ${tag}`,
      schoolCode: `school-a-${tag}`,
      planTier: "pro",
      principalName: "مدير مدرسة أ",
      principalEmail: `principal.a.${tag}@masari.test`,
    });
    schoolAId = createdA.schoolId;
    createdSchoolIds.push(schoolAId);
    createdUserIds.push(createdA.principalUserId);

    const createdB = await superCaller.platform.createSchoolWithPrincipal({
      schoolName: `مدرسة التميز ب ${tag}`,
      schoolCode: `school-b-${tag}`,
      planTier: "standard",
      principalName: "مدير مدرسة ب",
      principalEmail: `principal.b.${tag}@masari.test`,
    });
    schoolBId = createdB.schoolId;
    createdSchoolIds.push(schoolBId);
    createdUserIds.push(createdB.principalUserId);

    const pRows = await pool.query<{ id: string; open_id: string; name: string; email: string }>(
      `SELECT id, open_id, name, email FROM app_users WHERE id = ANY($1::uuid[])`,
      [[createdA.principalUserId, createdB.principalUserId]],
    );
    const pA = pRows.rows.find((r) => r.id === createdA.principalUserId)!;
    const pB = pRows.rows.find((r) => r.id === createdB.principalUserId)!;
    principalA = { id: pA.id, openId: pA.open_id, name: pA.name, email: pA.email };
    principalB = { id: pB.id, openId: pB.open_id, name: pB.name, email: pB.email };

    // 4) عزل متعدد المدارس (Multi-Tenant Isolation): مدير مدرسة أ ممنوع من لوحة المنصة وممنوع من مدرسة ب!
    const principalACaller = makeCaller(principalA);
    const profileA = await principalACaller.roles.profile();
    expect(profileA.platformRole).toBeNull();
    expect(profileA.roles).toContain("admin");

    await expect(principalACaller.platform.overview()).rejects.toThrow();
    await expect(principalACaller.platform.listSchools()).rejects.toThrow();
    await expect(principalACaller.userManagement.stats({ schoolId: schoolBId })).rejects.toThrow();

    // بينما مدير مدرسة أ يدير مدرسته أ بنجاح
    const statsA = await principalACaller.userManagement.stats({ schoolId: schoolAId });
    expect(statsA.totalUsers).toBeGreaterThanOrEqual(1);

    // 5) مسار الأمان المستقل (Security Officer): يراجع سجل العمليات ويلغي الجلسات، لكن لا يمس مالك النظام ولا ينشئ مدارس
    const secCaller = makeCaller(securityUser);
    const logs = await secCaller.platform.auditLogs({ limit: 20 });
    expect(logs.some((l) => l.action === "platform.school_created_with_principal")).toBe(true);
    await expect(
      secCaller.platform.revokeUserSessions({ targetUserId: ownerUser.id }),
    ).rejects.toThrow();
    await expect(
      secCaller.platform.createSchoolWithPrincipal({
        schoolName: "غير مصرح",
        schoolCode: `sec-fail-${tag}`,
        principalName: "فشل",
        principalEmail: `secfail.${tag}@masari.test`,
      }),
    ).rejects.toThrow();
  });

  it("enforces bounded permission delegation strictly within the same school and revokes cleanly", async () => {
    const principalACaller = makeCaller(principalA);

    // إنشاء معلم في مدرسة أ
    const createdTeacher = await principalACaller.userManagement.create({
      schoolId: schoolAId,
      kind: "department_head",
      name: "رئيس قسم العلوم",
      email: `depthead.a.${tag}@masari.test`,
      specialization: "العلوم",
    });
    createdUserIds.push(createdTeacher.userId);
    teacherA = {
      id: createdTeacher.userId,
      openId: createdTeacher.openId,
      name: "رئيس قسم العلوم",
      email: createdTeacher.email,
    };

    // منع التفويض لمستخدم من مدرسة أخرى (عزل المدارس)
    await expect(
      principalACaller.platform.grantDelegation({
        schoolId: schoolAId,
        delegateUserId: principalB.id,
        scopeType: "school",
        delegatedPermissions: { students: ["view"] },
      }),
    ).rejects.toThrow();

    // منع توسيع النطاق إلى platform من قِبل مدير مدرسة
    await expect(
      principalACaller.platform.grantDelegation({
        schoolId: schoolAId,
        delegateUserId: teacherA.id,
        scopeType: "platform",
        delegatedPermissions: { students: ["view"] },
      }),
    ).rejects.toThrow();

    // تفويض مقيد سليم داخل نفس المدرسة
    const del = await principalACaller.platform.grantDelegation({
      schoolId: schoolAId,
      delegateUserId: teacherA.id,
      scopeType: "department",
      scopeRef: "قسم العلوم",
      delegatedPermissions: { user_management: ["view"], reports: ["view", "export"] },
      reason: "تكليف مؤقت لمراجعة بيانات القسم",
      expiresInDays: 7,
    });
    expect(del.id).toBeTruthy();

    const list = await principalACaller.platform.listDelegations({ schoolId: schoolAId });
    expect(list.some((d) => d.id === del.id && d.active)).toBe(true);

    // إلغاء التفويض فوراً
    await principalACaller.platform.revokeDelegation({ delegationId: del.id });
    const afterRevoke = await principalACaller.platform.listDelegations({ schoolId: schoolAId });
    expect(afterRevoke.find((d) => d.id === del.id)?.active).toBe(false);
  });

  it("completes full TOTP MFA enrollment, login enforcement, recovery code single-use, and disable flow", async () => {
    const ownerCaller = makeCaller(ownerUser);

    const beforeStatus = await ownerCaller.platform.mfaStatus();
    expect(beforeStatus.mfaEnabled).toBe(false);
    expect(beforeStatus.isSensitiveRole).toBe(true);

    // بدء التفعيل
    const setup = await ownerCaller.platform.beginMfaEnrollment();
    expect(setup.secret.length).toBeGreaterThanOrEqual(24);
    expect(setup.otpAuthUri).toContain("otpauth://totp/");

    // رفض رمز خاطئ
    await expect(ownerCaller.platform.confirmMfaEnrollment({ code: "111111" })).rejects.toThrow();

    // تأكيد التفعيل برمز TOTP صحيح
    const validCode = generateTotpCode(setup.secret);
    const confirmed = await ownerCaller.platform.confirmMfaEnrollment({ code: validCode });
    expect(confirmed.enabled).toBe(true);
    expect(confirmed.recoveryCodes.length).toBe(6);

    // التحقق من سلوك تسجيل الدخول مع MFA
    expect((await verifyUserLoginMfa(ownerUser.id)).status).toBe("required");
    expect((await verifyUserLoginMfa(ownerUser.id, "999999")).status).toBe("invalid");
    expect((await verifyUserLoginMfa(ownerUser.id, generateTotpCode(setup.secret))).status).toBe("verified");

    // استخدام رمز استعادة لمرة واحدة فقط ثم رفض تكراره
    const firstRecovery = confirmed.recoveryCodes[0];
    expect((await verifyUserLoginMfa(ownerUser.id, firstRecovery)).status).toBe("verified");
    expect((await verifyUserLoginMfa(ownerUser.id, firstRecovery)).status).toBe("invalid");

    // إيقاف MFA برمز استعادة ثانٍ
    await ownerCaller.platform.disableMfa({ code: confirmed.recoveryCodes[1] });
    const afterDisable = await ownerCaller.platform.mfaStatus();
    expect(afterDisable.mfaEnabled).toBe(false);
  });
});
