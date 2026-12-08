import "dotenv/config";
import pg from "pg";

/**
 * بيانات تطوير آمنة وقابلة للتكرار.
 * يرفض العمل على قاعدة لا يبدو اسمها بيئة تطوير/اختبار.
 */
const connectionString = process.env.SUPABASE_DATABASE_URL ?? process.env.POSTGRES_DATABASE_URL;
if (!connectionString) {
  throw new Error("SUPABASE_DATABASE_URL or POSTGRES_DATABASE_URL is required");
}
if (process.env.SEED_DEV_CONFIRM !== "YES") {
  throw new Error("Set SEED_DEV_CONFIRM=YES to seed development data.");
}

const databaseName = decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, ""));
if (!/(test|testing|ci|local|dev)/i.test(databaseName)) {
  throw new Error(`Refusing to seed database '${databaseName}'. Its name must contain test, testing, ci, local, or dev.`);
}

const databaseUrl: string = connectionString;
const schoolCode = process.env.SEED_SCHOOL_CODE ?? "demo-school";
const people = {
  admin: process.env.SEED_ADMIN_OPEN_ID ?? "dev-admin",
  teacher: process.env.SEED_TEACHER_OPEN_ID ?? "dev-teacher",
  student: process.env.SEED_STUDENT_OPEN_ID ?? "dev-student",
  parent: process.env.SEED_PARENT_OPEN_ID ?? "dev-parent",
} as const;

async function main() {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 2,
    ssl: databaseUrl.includes("supabase") ? { rejectUnauthorized: false } : undefined,
  });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("CREATE EXTENSION IF NOT EXISTS pgcrypto");

    const users: Record<keyof typeof people, string> = {} as Record<keyof typeof people, string>;
    for (const [role, openId] of Object.entries(people) as [keyof typeof people, string][]) {
      const result = await client.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name) VALUES ($1, $2)
         ON CONFLICT (open_id) DO UPDATE SET updated_at = now()
         RETURNING id`,
        [openId, `مستخدم تجريبي (${role})`],
      );
      users[role] = result.rows[0].id;
    }

    const school = await client.query<{ id: string }>(
      `INSERT INTO schools (name, code, timezone) VALUES ($1, $2, 'Asia/Riyadh')
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      ["مدرسة تجريبية", schoolCode],
    );
    const schoolId = school.rows[0].id;

    for (const [role, userId] of Object.entries(users) as [keyof typeof users, string][]) {
      await client.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active)
         VALUES ($1, $2, $3, true)
         ON CONFLICT (school_id, user_id, role) DO UPDATE SET active = true`,
        [schoolId, userId, role === "admin" ? "school_admin" : role],
      );
    }

    const existingClass = await client.query<{ id: string }>("SELECT id FROM classes WHERE school_id = $1 AND name = $2 LIMIT 1", [schoolId, "الصف السادس"]);
    const classId = existingClass.rows[0]?.id ?? (await client.query<{ id: string }>(
      `INSERT INTO classes (school_id, name, grade, academic_year) VALUES ($1, $2, $3, $4) RETURNING id`,
      [schoolId, "الصف السادس", "6", "2026/2027"],
    )).rows[0].id;

    const existingSubject = await client.query<{ id: string }>("SELECT id FROM subjects WHERE school_id = $1 AND name = $2 LIMIT 1", [schoolId, "الرياضيات"]);
    const subjectId = existingSubject.rows[0]?.id ?? (await client.query<{ id: string }>(
      `INSERT INTO subjects (school_id, name, color) VALUES ($1, $2, $3) RETURNING id`,
      [schoolId, "الرياضيات", "#1D5FAF"],
    )).rows[0].id;

    await client.query(
      `INSERT INTO class_members (class_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [classId, users.student],
    );
    await client.query(
      `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active)
       VALUES ($1, $2, $3, true)
       ON CONFLICT (teacher_id, class_id, subject_id) DO UPDATE SET active = true`,
      [users.teacher, classId, subjectId],
    );
    await client.query(
      `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
       VALUES ($1, $2, 'father', true)
       ON CONFLICT (parent_id, student_id) DO UPDATE SET is_primary = true`,
      [users.parent, users.student],
    );

    const task = await client.query<{ id: string }>(
      `INSERT INTO study_tasks (school_id, class_id, subject_id, created_by, title, type, description, due_at, estimated_minutes, priority)
       VALUES ($1, $2, $3, $4, $5, 'واجب', $6, now() + interval '1 day', 30, 'متوسطة')
       RETURNING id`,
      [schoolId, classId, subjectId, users.teacher, "واجب تجريبي على المعادلات", "حل التمارين من صفحة 12 إلى 18."],
    );
    await client.query(
      `INSERT INTO task_assignments (task_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [task.rows[0].id, users.student],
    );

    await client.query("COMMIT");
    console.log(`[seed] development school '${schoolCode}' is ready`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

void main().catch((error) => {
  console.error("[seed] failed", error);
  process.exitCode = 1;
});
