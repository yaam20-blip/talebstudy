import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { getNotificationPool } from "../server/notifications-db";
import { appRouter } from "../server/routers";
import {
  buildBulkImportTemplateCsv,
  buildUsersExportCsv,
  hasRbacPermission,
  parseAndValidateBulkUsersCsv,
  RBAC_ACTIONS,
  RBAC_MODULES,
} from "../shared/user-management";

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

describe("phase 29: User Management RBAC matrix & Bulk CSV validation unit checks", () => {
  it("defines 15 RBAC modules x 7 actions and evaluates manage wildcard accurately", () => {
    expect(RBAC_MODULES.length).toBe(15);
    expect(RBAC_ACTIONS.length).toBe(7);

    const matrix = {
      students: ["view", "edit"] as ("view" | "edit")[],
      user_management: ["manage"] as ("manage")[],
    };
    expect(hasRbacPermission(matrix, "students", "view")).toBe(true);
    expect(hasRbacPermission(matrix, "students", "delete")).toBe(false);
    expect(hasRbacPermission(matrix, "user_management", "delete")).toBe(true);
    expect(hasRbacPermission(matrix, "exams", "view")).toBe(false);
  });

  it("validates bulk CSV rows, catches duplicates & invalid emails, and builds UTF-8 BOM Excel CSV", () => {
    const template = buildBulkImportTemplateCsv("student");
    expect(template.startsWith("\uFEFF")).toBe(true);

    const csv = [
      "الاسم الكامل,البريد الإلكتروني,اسم المستخدم,الرقم التعريفي,الهاتف,الصف والشعبة,اسم ولي الأمر,بريد ولي الأمر",
      "أحمد علي,ahmed.new@school.edu,stu.ahmed1,ID-100,0501111111,الصف الثالث الثانوي - أ,علي حسن,ali.parent@school.edu",
      "سارة خالد,ahmed.new@school.edu,stu.sara,ID-101,0502222222,الصف الثالث الثانوي - أ,,",
      "ا,bad-email,stu.bad,ID-102,,,,",
      "عمر سعيد,omar.existing@school.edu,stu.omar,ID-103,,,,",
    ].join("\n");

    const parsed = parseAndValidateBulkUsersCsv(csv, "student", {
      emails: new Set(["omar.existing@school.edu"]),
      openIds: new Set<string>(),
      identityNumbers: new Set<string>(),
    });

    expect(parsed.totalRows).toBe(4);
    expect(parsed.validRows.length).toBe(1);
    expect(parsed.errors.length).toBe(3);

    const exported = buildUsersExportCsv([
      {
        name: "أحمد علي",
        openId: "stu.ahmed1",
        email: "ahmed.new@school.edu",
        identityNumber: "ID-100",
        phone: "0501111111",
        roles: ["student"],
        accountStatus: "active",
        classNames: ["الصف الثالث الثانوي - أ"],
        specialization: null,
        createdAt: "2026-12-18T10:00:00Z",
        lastSignedIn: null,
      },
    ]);
    expect(exported.startsWith("\uFEFF")).toBe(true);
    expect(exported).toContain("أحمد علي");
  });
});

describe.runIf(hasTestDb)("phase 29: Smart User Management, RBAC & Bulk Provisioning PostgreSQL E2E", () => {
  const stamp = `p29-${Date.now().toString(36)}`;
  let schoolId = "";
  let classAId = "";
  let classBId = "";
  let subjectId = "";
  const createdUserIds: string[] = [];
  let principal = { id: "", openId: `princ-${stamp}`, name: "أ. المدير الرئيسي", email: `princ-${stamp}@test.local` };
  let secondAdmin = { id: "", openId: `adm2-${stamp}`, name: "أ. مشرف محدود", email: `adm2-${stamp}@test.local` };

  beforeAll(async () => {
    const pool = getNotificationPool();
    const sRes = await pool.query<{ id: string }>(
      `INSERT INTO schools (name, code) VALUES ($1, $2) RETURNING id`,
      [`مدرسة الهوية ${stamp}`, `p29-${stamp}`],
    );
    schoolId = sRes.rows[0].id;

    const addAdmin = async (u: typeof principal, primary: boolean) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email, login_method, is_primary_principal)
         VALUES ($1, $2, $3, 'password', $4) RETURNING id`,
        [u.openId, u.name, u.email, primary],
      );
      u.id = r.rows[0].id;
      createdUserIds.push(u.id);
      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, admin_sub_role, active)
         VALUES ($1, $2, 'school_admin', 'principal', true)`,
        [schoolId, u.id],
      );
    };

    await addAdmin(principal, true);
    await addAdmin(secondAdmin, false);

    const clsARes = await pool.query<{ id: string }>(
      `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'الصف العاشر - أ', 'الصف الأول الثانوي', 'أ') RETURNING id`,
      [schoolId],
    );
    classAId = clsARes.rows[0].id;

    const clsBRes = await pool.query<{ id: string }>(
      `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'الصف العاشر - ب', 'الصف الأول الثانوي', 'ب') RETURNING id`,
      [schoolId],
    );
    classBId = clsBRes.rows[0].id;

    const subRes = await pool.query<{ id: string }>(
      `INSERT INTO subjects (school_id, name, color) VALUES ($1, 'الرياضيات', '#1D5FAF') RETURNING id`,
      [schoolId],
    );
    subjectId = subRes.rows[0].id;
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) {
      const members = await pool.query<{ userId: string }>(
        `SELECT DISTINCT user_id AS "userId" FROM school_memberships WHERE school_id = $1`,
        [schoolId],
      );
      for (const m of members.rows) createdUserIds.push(m.userId);
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    }
    const uniqueIds = Array.from(new Set(createdUserIds.filter(Boolean)));
    if (uniqueIds.length) {
      await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [uniqueIds]);
    }
  });

  it("creates unified multi-role users, links multiple parents, transfers classes, enforces security & logs audit without secrets", async () => {
    const admin = makeCaller(principal);

    // 1. إنشاء طالب + معلم (بدورين: معلم + وكيل) + ولي أمر
    const stu = await admin.userManagement.create({
      schoolId,
      kind: "student",
      name: "الطالب يوسف",
      email: `yousef-${stamp}@test.local`,
      identityNumber: `NID-S-${stamp}`,
      phone: "0501234567",
      classId: classAId,
    });
    expect(stu.initialPassword.length).toBeGreaterThanOrEqual(8);

    const tch = await admin.userManagement.create({
      schoolId,
      kind: "teacher",
      extraRoles: ["school_admin"],
      name: "أ. خالد المعلم والوكيل",
      email: `khaled-${stamp}@test.local`,
      specialization: "الرياضيات",
      classId: classAId,
      subjectId,
    });
    expect(tch.roles).toContain("teacher");
    expect(tch.roles).toContain("school_admin");

    const par1 = await admin.userManagement.create({
      schoolId,
      kind: "parent",
      name: "والد يوسف",
      email: `dad-${stamp}@test.local`,
    });
    const par2 = await admin.userManagement.create({
      schoolId,
      kind: "parent",
      name: "والدة يوسف",
      email: `mom-${stamp}@test.local`,
    });

    // ربط أكثر من ولي أمر بنفس الطالب
    await admin.userManagement.manageParentRelation({
      schoolId,
      parentId: par1.userId,
      studentId: stu.userId,
      relationship: "أب",
      action: "link",
    });
    await admin.userManagement.manageParentRelation({
      schoolId,
      parentId: par2.userId,
      studentId: stu.userId,
      relationship: "أم",
      action: "link",
    });

    // نقل الطالب من شعبة أ إلى شعبة ب
    await admin.userManagement.transferStudentClass({
      schoolId,
      studentId: stu.userId,
      toClassId: classBId,
    });

    const profile = await admin.userManagement.profile({ schoolId, userId: stu.userId });
    expect(profile.classes[0].classId).toBe(classBId);
    expect(profile.linkedParents.length).toBe(2);

    // إحصائيات وبحث وتصدير
    const stats = await admin.userManagement.stats({ schoolId });
    expect(stats.studentsCount).toBeGreaterThanOrEqual(1);
    expect(stats.teachersCount).toBeGreaterThanOrEqual(1);
    expect(stats.parentsCount).toBeGreaterThanOrEqual(2);

    const searchRes = await admin.userManagement.list({ schoolId, search: `NID-S-${stamp}` });
    expect(searchRes.total).toBe(1);

    // إيقاف + إعادة تفعيل + إعادة تعيين كلمة المرور (مع التأكد من عدم حفظ كلمة المرور في audit_logs)
    await admin.userManagement.setStatus({ schoolId, userIds: [stu.userId], status: "suspended" });
    await admin.userManagement.setStatus({ schoolId, userIds: [stu.userId], status: "active" });
    const resetRes = await admin.userManagement.resetPassword({
      schoolId,
      userId: stu.userId,
      forceChangeOnLogin: true,
    });
    expect(resetRes.temporaryPassword.length).toBeGreaterThanOrEqual(8);

    const auditCheck = await getNotificationPool().query(
      `SELECT after::text AS txt FROM audit_logs WHERE school_id = $1 AND action = 'user.password_reset'`,
      [schoolId],
    );
    expect(auditCheck.rows[0]?.txt).not.toContain(resetRes.temporaryPassword);

    // الأمان: منع تعديل الصلاحيات الذاتية + حماية المدير الرئيسي
    await expect(
      admin.userManagement.update({ schoolId, userId: principal.id, roles: ["teacher"] }),
    ).rejects.toThrow();

    const secondary = makeCaller(secondAdmin);
    await expect(
      secondary.userManagement.setStatus({ schoolId, userIds: [principal.id], status: "suspended" }),
    ).rejects.toThrow();
  }, 30_000);

  it("enforces Custom RBAC roles on server and performs Bulk User Provisioning with automatic parent linking", async () => {
    const admin = makeCaller(principal);
    const secondary = makeCaller(secondAdmin);

    // 1. إنشاء دور مخصص بصلاحية عرض فقط في إدارة المستخدمين وإسناده للمشرف الثاني
    const viewOnlyRole = await admin.userManagement.upsertRole({
      schoolId,
      name: "مراقب عرض فقط",
      description: "عرض قائمة المستخدمين دون إنشاء أو حذف",
      baseRole: "school_admin",
      permissions: { user_management: ["view"], dashboard: ["view"] },
    });
    const cloned = await admin.userManagement.cloneRole({
      schoolId,
      sourceRoleId: viewOnlyRole.id,
      newName: "نسخة مراقب",
    });
    expect(cloned.id).toBeTruthy();

    await admin.userManagement.update({
      schoolId,
      userId: secondAdmin.id,
      customRoleId: viewOnlyRole.id,
    });

    // الدور قيد الاستخدام لا يمكن حذفه
    await expect(admin.userManagement.deleteRole({ schoolId, roleId: viewOnlyRole.id })).rejects.toThrow();
    // النسخة غير المستخدمة يمكن حذفها
    await admin.userManagement.deleteRole({ schoolId, roleId: cloned.id });

    // التحقق من فرض RBAC على الخادم: المشرف ذو دور "عرض فقط" يمكنه العرض لكنه يُمنع من الإنشاء
    const allowedList = await secondary.userManagement.list({ schoolId });
    expect(allowedList.total).toBeGreaterThanOrEqual(2);
    await expect(
      secondary.userManagement.create({
        schoolId,
        kind: "student",
        name: "طالب محظور إنشاؤه",
        email: `blocked-${stamp}@test.local`,
      }),
    ).rejects.toThrow();

    // 2. إنشاء الطلاب بالجملة + ربط ولي الأمر تلقائياً + رفض الصف غير الصالح
    const bulkCsv = [
      "الاسم الكامل,البريد الإلكتروني,اسم المستخدم,الرقم التعريفي,الهاتف,الصف والشعبة,اسم ولي الأمر,بريد ولي الأمر,هاتف ولي الأمر,صلة القرابة",
      `سلمان فهد,salman-${stamp}@test.local,salman.${stamp},B-${stamp}-1,0551111111,الصف العاشر - أ,فهد سلمان,fahad-par-${stamp}@test.local,0559999999,أب`,
      `صف ناقص,not-an-email,bad.${stamp},B-${stamp}-2,,,,,,`,
    ].join("\n");

    const preview = await admin.userManagement.previewBulkImport({
      schoolId,
      csvText: bulkCsv,
      defaultRole: "student",
    });
    expect(preview.validRows.length).toBe(1);
    expect(preview.errors.length).toBe(1);

    const committed = await admin.userManagement.commitBulkImport({
      schoolId,
      csvText: bulkCsv,
      defaultRole: "student",
      defaultClassId: classAId,
    });
    expect(committed.createdCount).toBe(1);
    expect(committed.createdParentsCount).toBe(1);
    expect(committed.errorCount).toBe(1);
    expect(committed.created[0].initialPassword.length).toBeGreaterThanOrEqual(8);

    const exported = await admin.userManagement.exportCsv({ schoolId });
    expect(exported.csv).toContain("سلمان فهد");
  }, 30_000);
});
