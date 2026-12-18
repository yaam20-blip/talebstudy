import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { getNotificationPool } from "../server/notifications-db";
import { appRouter } from "../server/routers";
import {
  assertSchoolActive,
  assertStudentQuotaAvailable,
  checkLoginPlatformAndTenantAccess,
} from "../server/tenant-guards";
import { buildOfficialArabicReportHtml } from "../shared/printable-reports";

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

describe("phase 31: Official Arabic Printable Report HTML unit checks", () => {
  it("renders valid RTL Arabic HTML with KPIs, tables, and XSS escaping", () => {
    const html = buildOfficialArabicReportHtml({
      title: "التقرير الإشرافي <script>alert(1)</script>",
      subtitle: "ملخص الأسبوع الدراسي",
      organizationName: "مدرسة النخبة الثانوية",
      badgeText: "معتمد",
      issuedDate: "2026-12-18",
      kpis: [
        { label: "إجمالي الطلاب", value: 120 },
        { label: "نسبة الإنجاز", value: "92%" },
      ],
      highlights: [{ title: "التوصيات", items: ["استمر في مراجعة الفيزياء"] }],
      tables: [
        {
          title: "نتائج المواد",
          columns: ["المادة", "الدرجة"],
          rows: [["الرياضيات", "95%"]],
        },
      ],
    });

    expect(html).toContain('lang="ar" dir="rtl"');
    expect(html).toContain("مدرسة النخبة الثانوية");
    expect(html).toContain("الرياضيات");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
  });
});

describe.skipIf(!hasTestDb)("phase 31: Runtime Multi-Tenant Quota, Suspension & Maintenance Enforcement E2E", () => {
  const tag = `p31_${randomUUID().slice(0, 8)}`;
  const createdUserIds: string[] = [];
  const createdSchoolIds: string[] = [];

  let ownerUser: { id: string; openId: string; name: string; email: string };
  let principalUser: { id: string; openId: string; name: string; email: string };
  let schoolId = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const ownerRes = await pool.query<{ id: string; open_id: string; name: string; email: string }>(
      `INSERT INTO app_users (open_id, name, email, role, platform_role, account_status)
       VALUES ($1, 'مالك اختبار 31', $2, 'admin', 'system_owner', 'active')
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

    const ownerCaller = makeCaller(ownerUser);
    const created = await ownerCaller.platform.createSchoolWithPrincipal({
      schoolName: `مدرسة الحصة المحدودة ${tag}`,
      schoolCode: `quota-${tag}`,
      planTier: "trial",
      maxStudents: 10,
      principalName: "مدير اختبار 31",
      principalEmail: `principal.${tag}@masari.test`,
    });
    schoolId = created.schoolId;
    createdSchoolIds.push(schoolId);
    createdUserIds.push(created.principalUserId);

    // ضبط السعة القصوى على طالب واحد لاختبار القيد بدقة
    await pool.query(`UPDATE schools SET max_students = 1 WHERE id = $1`, [schoolId]);

    const pRes = await pool.query<{ id: string; open_id: string; name: string; email: string }>(
      `SELECT id, open_id, name, email FROM app_users WHERE id = $1 LIMIT 1`,
      [created.principalUserId],
    );
    principalUser = {
      id: pRes.rows[0].id,
      openId: pRes.rows[0].open_id,
      name: pRes.rows[0].name,
      email: pRes.rows[0].email,
    };
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    // إعادة وضع الصيانة إلى false دائماً بعد الاختبار
    await pool
      .query(
        `UPDATE platform_settings
         SET value = jsonb_set(COALESCE(value, '{}'::jsonb), '{maintenanceMode}', 'false'::jsonb, true)
         WHERE key = 'platform_defaults'`,
      )
      .catch(() => undefined);
    if (createdSchoolIds.length) {
      await pool.query(`DELETE FROM schools WHERE id = ANY($1::uuid[])`, [createdSchoolIds]);
    }
    if (createdUserIds.length) {
      await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
    }
  });

  it("enforces max_students quota on single and bulk student provisioning until upgraded", async () => {
    const principalCaller = makeCaller(principalUser);
    const ownerCaller = makeCaller(ownerUser);

    const stu1 = await principalCaller.userManagement.create({
      schoolId,
      kind: "student",
      name: "الطالب الأول",
      email: `stu1.${tag}@masari.test`,
    });
    createdUserIds.push(stu1.userId);

    // الطالب الثاني يجب أن يُرفض لتجاوز الحد الأقصى (1/1)
    await expect(assertStudentQuotaAvailable(schoolId, 1)).rejects.toThrow();
    await expect(
      principalCaller.userManagement.create({
        schoolId,
        kind: "student",
        name: "الطالب الثاني المرفوض",
        email: `stu2.${tag}@masari.test`,
      }),
    ).rejects.toThrow();

    // ترقية سعة المدرسة عبر مالك النظام تفتح المجال فوراً
    await ownerCaller.platform.updateSchoolGovernance({
      schoolId,
      planTier: "standard",
      maxStudents: 50,
    });
    const stu2 = await principalCaller.userManagement.create({
      schoolId,
      kind: "student",
      name: "الطالب الثاني بعد الترقية",
      email: `stu2.${tag}@masari.test`,
    });
    createdUserIds.push(stu2.userId);
    expect(stu2.userId).toBeTruthy();
  });

  it("blocks suspended school operations and non-platform login while keeping System Owner operational", async () => {
    const ownerCaller = makeCaller(ownerUser);
    const principalCaller = makeCaller(principalUser);

    await ownerCaller.platform.updateSchoolGovernance({ schoolId, status: "suspended" });

    await expect(assertSchoolActive(schoolId)).rejects.toThrow();
    await expect(
      principalCaller.userManagement.create({
        schoolId,
        kind: "teacher",
        name: "معلم أثناء الإيقاف",
        email: `tch.susp.${tag}@masari.test`,
      }),
    ).rejects.toThrow();

    const principalLoginCheck = await checkLoginPlatformAndTenantAccess(principalUser.id);
    expect(principalLoginCheck.allowed).toBe(false);
    if (!principalLoginCheck.allowed) {
      expect(principalLoginCheck.error).toBe("school_suspended");
    }

    // مالك النظام يظل قادراً على الدخول وإعادة التفعيل
    const ownerLoginCheck = await checkLoginPlatformAndTenantAccess(ownerUser.id);
    expect(ownerLoginCheck.allowed).toBe(true);

    await ownerCaller.platform.updateSchoolGovernance({ schoolId, status: "active" });
    const restoredCheck = await checkLoginPlatformAndTenantAccess(principalUser.id);
    expect(restoredCheck.allowed).toBe(true);
  });

  it("enforces global maintenanceMode for school users while exempting System Owner", async () => {
    const ownerCaller = makeCaller(ownerUser);
    try {
      await ownerCaller.platform.updateSettings({ maintenanceMode: true });

      const regularCheck = await checkLoginPlatformAndTenantAccess(principalUser.id);
      expect(regularCheck.allowed).toBe(false);
      if (!regularCheck.allowed) {
        expect(regularCheck.error).toBe("maintenance_mode");
      }

      const ownerCheck = await checkLoginPlatformAndTenantAccess(ownerUser.id);
      expect(ownerCheck.allowed).toBe(true);
    } finally {
      await ownerCaller.platform.updateSettings({ maintenanceMode: false });
    }
  });
});
