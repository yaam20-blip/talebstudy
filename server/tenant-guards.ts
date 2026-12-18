import { TRPCError } from "@trpc/server";
import { getNotificationPool } from "./notifications-db";

export type SchoolRuntimeState = {
  id: string;
  name: string;
  status: string;
  planTier: string;
  maxStudents: number;
  subscriptionExpiresAt: Date | null;
};

/**
 * يتحقق على مستوى الخادم من أن المدرسة نشطة وليست موقوفة إدارياً من قِبل إدارة المنصة.
 */
export async function assertSchoolActive(schoolId: string): Promise<SchoolRuntimeState> {
  const res = await getNotificationPool().query<SchoolRuntimeState>(
    `SELECT id,
            name,
            COALESCE(status, 'active') AS status,
            COALESCE(plan_tier, 'standard') AS "planTier",
            COALESCE(max_students, 500)::int AS "maxStudents",
            subscription_expires_at AS "subscriptionExpiresAt"
     FROM schools
     WHERE id = $1
     LIMIT 1`,
    [schoolId],
  );
  const school = res.rows[0];
  if (!school) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المدرسة المطلوبة غير موجودة." });
  }
  if (school.status === "suspended") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `تم إيقاف اشتراك مدرسة «${school.name}» مؤقتاً من قِبل إدارة المنصة. يرجى التواصل مع الدعم الفني لإعادة التفعيل.`,
    });
  }
  return school;
}

/**
 * يتحقق على مستوى الخادم من عدم تجاوز المدرسة للحد الأقصى المسموح به من الطلاب حسب الباقة (max_students).
 */
export async function assertStudentQuotaAvailable(
  schoolId: string,
  additionalStudents = 1,
): Promise<{ currentStudents: number; maxStudents: number; remaining: number }> {
  const school = await assertSchoolActive(schoolId);
  const cntRes = await getNotificationPool().query<{ cnt: number }>(
    `SELECT count(DISTINCT user_id)::int AS cnt
     FROM school_memberships
     WHERE school_id = $1 AND role = 'student' AND active = true`,
    [schoolId],
  );
  const currentStudents = cntRes.rows[0]?.cnt ?? 0;
  const maxStudents = Math.max(school.maxStudents || 500, 1);
  if (currentStudents + additionalStudents > maxStudents) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `تجاوزت مدرسة «${school.name}» الحد الأقصى للطلاب في باقتها الحالية (${currentStudents}/${maxStudents}). يرجى ترقية الباقة عبر إدارة المنصة.`,
    });
  }
  return {
    currentStudents,
    maxStudents,
    remaining: Math.max(0, maxStudents - currentStudents),
  };
}

/**
 * يتحقق أثناء تسجيل الدخول من:
 * 1) وضع الصيانة الشامل للمنصة (يُستثنى منه قيادة المنصة Level 1 فقط).
 * 2) إيقاف جميع المدارس المرتبط بها المستخدم (إذا كان مستخدماً مدرسياً فقط وليس من قيادة المنصة).
 */
export async function checkLoginPlatformAndTenantAccess(userId: string): Promise<
  | { allowed: true }
  | { allowed: false; error: "maintenance_mode" | "school_suspended"; message: string }
> {
  const pool = getNotificationPool();
  const [userRes, settingsRes] = await Promise.all([
    pool.query<{ platformRole: string | null }>(
      `SELECT platform_role AS "platformRole" FROM app_users WHERE id = $1 LIMIT 1`,
      [userId],
    ),
    pool.query<{ value: { maintenanceMode?: boolean } }>(
      `SELECT value FROM platform_settings WHERE key = 'platform_defaults' LIMIT 1`,
    ),
  ]);

  const isPlatformStaff = Boolean(userRes.rows[0]?.platformRole);
  if (isPlatformStaff) {
    return { allowed: true };
  }

  if (settingsRes.rows[0]?.value?.maintenanceMode === true) {
    return {
      allowed: false,
      error: "maintenance_mode",
      message: "المنصة حالياً في وضع الصيانة الوقائية. يرجى المحاولة لاحقاً.",
    };
  }

  const schoolsRes = await pool.query<{ totalSchools: number; activeSchools: number }>(
    `SELECT count(DISTINCT s.id)::int AS "totalSchools",
            count(DISTINCT s.id) FILTER (WHERE COALESCE(s.status, 'active') <> 'suspended')::int AS "activeSchools"
     FROM school_memberships sm
     JOIN schools s ON s.id = sm.school_id
     WHERE sm.user_id = $1 AND sm.active = true`,
    [userId],
  );
  const row = schoolsRes.rows[0];
  if (row && row.totalSchools > 0 && row.activeSchools === 0) {
    return {
      allowed: false,
      error: "school_suspended",
      message: "تم إيقاف حساب مدرستك مؤقتاً من قِبل إدارة المنصة. يرجى مراجعة إدارة المدرسة أو الدعم الفني.",
    };
  }

  return { allowed: true };
}
