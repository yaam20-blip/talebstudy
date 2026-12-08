import "dotenv/config";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Pool } = pg;
const connectionString = process.env.TEST_DATABASE_URL ?? process.env.POSTGRES_TEST_DATABASE_URL;
const args = new Set(process.argv.slice(2));
const shouldCleanup = args.has("--cleanup");
const skipMigration = args.has("--skip-migration");
const requiredConfirmation = "I_UNDERSTAND_TEST_DATABASE";

if (!connectionString) {
  throw new Error("Set TEST_DATABASE_URL or POSTGRES_TEST_DATABASE_URL to a dedicated test database.");
}
if (process.env.PHASE6_TEST_DATABASE_CONFIRM !== requiredConfirmation) {
  throw new Error(`Refusing to use a database without PHASE6_TEST_DATABASE_CONFIRM=${requiredConfirmation}.`);
}

const parsed = new URL(connectionString);
const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
if (!/(test|testing|ci|local|dev)/i.test(databaseName)) {
  throw new Error(`Refusing database '${databaseName}'. Its name must contain test, testing, ci, local, or dev.`);
}

const pool = new Pool({
  connectionString,
  max: 2,
  ssl: /supabase|neon|render/i.test(connectionString) ? { rejectUnauthorized: false } : undefined,
});

const fixture = {
  schoolCode: "phase6-test-school",
  adminOpenId: "phase6-admin",
  teacherOpenId: "phase6-teacher",
  studentOpenId: "phase6-student",
  parentOpenId: "phase6-parent",
};

async function migrate() {
  const sql = await readFile(new URL("../drizzle/postgres-migrations/0001_notifications_and_roles.sql", import.meta.url), "utf8");
  await pool.query("CREATE EXTENSION IF NOT EXISTS pgcrypto");
  await pool.query(sql);
}

async function idByOpenId(openId: string) {
  const result = await pool.query<{ id: string }>("SELECT id FROM app_users WHERE open_id = $1", [openId]);
  return result.rows[0]?.id;
}

async function seed() {
  const school = await pool.query<{ id: string }>(
    `INSERT INTO schools (name, code) VALUES ('مدرسة اختبار المرحلة السادسة', $1)
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [fixture.schoolCode],
  );
  const schoolId = school.rows[0].id;
  const users = [
    [fixture.adminOpenId, "مدير اختبار المرحلة السادسة", "phase6-admin@example.test"],
    [fixture.teacherOpenId, "معلم اختبار المرحلة السادسة", "phase6-teacher@example.test"],
    [fixture.studentOpenId, "طالب اختبار المرحلة السادسة", "phase6-student@example.test"],
    [fixture.parentOpenId, "ولي أمر اختبار المرحلة السادسة", "phase6-parent@example.test"],
  ];
  for (const [openId, name, email] of users) {
    await pool.query(
      `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3)
       ON CONFLICT (open_id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email`,
      [openId, name, email],
    );
  }
  const adminId = await idByOpenId(fixture.adminOpenId);
  const teacherId = await idByOpenId(fixture.teacherOpenId);
  const studentId = await idByOpenId(fixture.studentOpenId);
  const parentId = await idByOpenId(fixture.parentOpenId);
  if (!adminId || !teacherId || !studentId || !parentId) throw new Error("Fixture user creation failed");

  for (const [userId, role] of [[adminId, "school_admin"], [teacherId, "teacher"], [studentId, "student"], [parentId, "parent"]]) {
    await pool.query(
      `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3, true)
       ON CONFLICT (school_id, user_id, role) DO UPDATE SET active = true`,
      [schoolId, userId, role],
    );
  }
  const classResult = await pool.query<{ id: string }>(
    `INSERT INTO classes (school_id, name, grade, academic_year) VALUES ($1, 'السادس أ - اختبار', 'السادس', '2026-2027') RETURNING id`,
    [schoolId],
  );
  const classId = classResult.rows[0].id;
  const subjectResult = await pool.query<{ id: string }>(
    `INSERT INTO subjects (school_id, name, color) VALUES ($1, 'الرياضيات - اختبار', '#1D5FAF') RETURNING id`,
    [schoolId],
  );
  const subjectId = subjectResult.rows[0].id;
  await pool.query("INSERT INTO class_members (class_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [classId, studentId]);
  await pool.query("INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary) VALUES ($1, $2, 'الأب', true) ON CONFLICT DO NOTHING", [parentId, studentId]);
  await pool.query("INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active) VALUES ($1, $2, $3, true) ON CONFLICT (teacher_id, class_id, subject_id) DO UPDATE SET active = true", [teacherId, classId, subjectId]);

  console.log(JSON.stringify({ schoolId, classId, subjectId, adminOpenId: fixture.adminOpenId, teacherOpenId: fixture.teacherOpenId, studentOpenId: fixture.studentOpenId, parentOpenId: fixture.parentOpenId }, null, 2));
}

async function cleanup() {
  await pool.query("DELETE FROM schools WHERE code = $1", [fixture.schoolCode]);
  await pool.query("DELETE FROM app_users WHERE open_id LIKE 'phase6-%'");
  console.log("Phase 6 test fixtures deleted.");
}

async function main() {
  try {
    if (!skipMigration) await migrate();
    if (shouldCleanup) await cleanup();
    else {
      await cleanup();
      await seed();
    }
  } finally {
    await pool.end();
  }
}

void main().catch((error) => {
  console.error("[Phase 6 test database] failed", error);
  process.exitCode = 1;
});
