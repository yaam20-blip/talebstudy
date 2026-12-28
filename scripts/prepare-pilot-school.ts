import "dotenv/config";
import pg from "pg";

/**
 * تجهيز بيانات المدرسة التجريبية (Idempotent — لا يحذف أي بيانات حالية ولا يمس قواعد ERP).
 * يضيف:
 * 1) رموز دعوة نشطة للطلاب والمعلمين وأولياء الأمور (صالحة 30 يوماً).
 * 2) إعلانات ترحيبية وإرشادية للتشغيل التجريبي.
 * 3) تفعيل سياسات الأمان الموصى بها للتشغيل التجريبي في platform_settings.
 */
async function main() {
  const connectionString = process.env.POSTGRES_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("POSTGRES_DATABASE_URL is required");
  }

  const pool = new pg.Pool({ connectionString, max: 2 });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const schoolRes = await client.query<{ id: string; code: string; name: string }>(
      `SELECT id, code, name FROM schools WHERE code = 'masari-sec3-sci' ORDER BY created_at ASC LIMIT 1`,
    );
    const school = schoolRes.rows[0];
    if (!school) {
      throw new Error("Pilot school (masari-sec3-sci) not found in database.");
    }

    const classRes = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM classes WHERE school_id = $1 ORDER BY id ASC LIMIT 1`,
      [school.id],
    );
    const primaryClass = classRes.rows[0] ?? null;

    const adminRes = await client.query<{ id: string; openId: string; email: string | null }>(
      `SELECT au.id, au.open_id AS "openId", au.email
       FROM app_users au
       LEFT JOIN school_memberships sm ON sm.user_id = au.id AND sm.school_id = $1 AND sm.role = 'school_admin'
       WHERE au.platform_role = 'system_owner' OR sm.id IS NOT NULL
       ORDER BY (au.platform_role = 'system_owner') DESC, au.created_at ASC
       LIMIT 1`,
      [school.id],
    );
    const actor = adminRes.rows[0];
    if (!actor) {
      throw new Error("No admin or system_owner user found to author pilot records.");
    }

    const expiresAt = new Date(Date.now() + 30 * 24 * 3600_000);
    const inviteDefs: Array<{ code: string; role: "student" | "teacher" | "parent"; classId: string | null; maxUses: number }> = [
      { code: "PILOT-STD-2026", role: "student", classId: primaryClass?.id ?? null, maxUses: 100 },
      { code: "PILOT-TCH-2026", role: "teacher", classId: null, maxUses: 30 },
      { code: "PILOT-PAR-2026", role: "parent", classId: null, maxUses: 100 },
    ];

    for (const inv of inviteDefs) {
      await client.query(
        `INSERT INTO school_invite_codes (school_id, class_id, role, code, max_uses, expires_at, active, created_by)
         VALUES ($1, $2, $3::app_role, $4, $5, $6, true, $7)
         ON CONFLICT (code) DO UPDATE SET
           active = true,
           max_uses = GREATEST(school_invite_codes.max_uses, EXCLUDED.max_uses),
           expires_at = EXCLUDED.expires_at`,
        [school.id, inv.classId, inv.role, inv.code, inv.maxUses, expiresAt, actor.id],
      );
    }

    const announcements: Array<{ title: string; body: string; audienceType: string; targetClassId: string | null }> = [
      {
        title: "مرحباً بكم في الإطلاق التجريبي لمنصة مساري التعليمي",
        body: "أهلاً بأبنائنا الطلاب وأولياء الأمور والمعلمين في الإطلاق التجريبي الرسمي للمنصة. يمكنكم متابعة الجدول اليومي، والواجبات، والاختبارات الأسبوعية، والفصول المباشرة بسهولة وأمان. لأي ملاحظة تقنية يرجى التواصل مع إدارة المدرسة.",
        audienceType: "all",
        targetClassId: null,
      },
      {
        title: "إرشادات المعلمين للتشغيل التجريبي (الفصول المباشرة والواجبات)",
        body: "يرجى التأكد من اعتماد الدروس اليومية بعد كل حصة ليصل إشعار المراجعة المتباعدة للطلاب تلقائياً، وتجربة السبورة التفاعلية وحفظ الحضور قبل إغلاق الحصة المباشرة.",
        audienceType: "teachers",
        targetClassId: null,
      },
    ];

    for (const ann of announcements) {
      const existingAnn = await client.query<{ id: string }>(
        `SELECT id FROM school_announcements WHERE school_id = $1 AND title = $2 LIMIT 1`,
        [school.id, ann.title],
      );
      if (!existingAnn.rows[0]) {
        await client.query(
          `INSERT INTO school_announcements (school_id, title, body, audience_type, target_class_id, publish_date, expires_at, created_by)
           VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, (CURRENT_DATE + INTERVAL '30 days')::date, $6)`,
          [school.id, ann.title, ann.body, ann.audienceType, ann.targetClassId, actor.id],
        );
      }
    }

    // تفعيل سياسات الأمان الموصى بها للتشغيل التجريبي
    const pilotSecurityPolicy = {
      sessionTimeoutHours: 72,
      enforceStrongPasswords: true,
      requireMfaForSensitiveRoles: true,
    };
    await client.query(
      `INSERT INTO platform_settings (key, value, updated_by, updated_at)
       VALUES ('security_policy', $1::jsonb, $2, now())
       ON CONFLICT (key) DO UPDATE SET
         value = EXCLUDED.value,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()`,
      [JSON.stringify(pilotSecurityPolicy), actor.id],
    );

    await client.query(
      `INSERT INTO audit_logs (school_id, actor_open_id, actor_user_id, action, target_type, target_id, after)
       VALUES ($1::uuid, $2, $3, 'pilot.school_prepared', 'school', $1::text, $4::jsonb)`,
      [
        school.id,
        actor.openId,
        actor.id,
        JSON.stringify({
          schoolCode: school.code,
          inviteCodes: inviteDefs.map((i) => i.code),
          announcementsCount: announcements.length,
          securityPolicy: pilotSecurityPolicy,
        }),
      ],
    );

    await client.query("COMMIT");

    console.log(
      JSON.stringify(
        {
          ok: true,
          school,
          primaryClass,
          inviteCodes: inviteDefs.map((i) => ({ code: i.code, role: i.role, maxUses: i.maxUses })),
          announcementsPrepared: announcements.length,
          securityPolicy: pilotSecurityPolicy,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

void main().catch((err) => {
  console.error("[pilot:prepare] failed:", err);
  process.exit(1);
});
