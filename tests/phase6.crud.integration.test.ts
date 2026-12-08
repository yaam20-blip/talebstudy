import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? process.env.POSTGRES_TEST_DATABASE_URL;
const canRun = Boolean(testDatabaseUrl && process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE");
const fixture = {
  schoolCode: "phase6-test-school",
  adminOpenId: "phase6-admin",
  teacherOpenId: "phase6-teacher",
  studentOpenId: "phase6-student",
  parentOpenId: "phase6-parent",
};

type FixtureIds = { schoolId: string; classId: string; subjectId: string; teacherId: string; studentId: string; parentId: string; teacherMembershipId: string; assignmentId: string };
let pool: pg.Pool;
let ids: FixtureIds;
let createParentLink: typeof import("../server/membership-db").createParentLink;
let deleteParentLink: typeof import("../server/membership-db").deleteParentLink;
let listParentLinks: typeof import("../server/membership-db").listParentLinks;
let setMembershipActive: typeof import("../server/membership-db").setMembershipActive;
let setTeachingAssignmentActive: typeof import("../server/membership-db").setTeachingAssignmentActive;
let upsertTeachingAssignment: typeof import("../server/membership-db").upsertTeachingAssignment;
let createTask: typeof import("../server/tasks-db").createTask;
let updateTaskProgress: typeof import("../server/tasks-db").updateTaskProgress;
const admin = { openId: fixture.adminOpenId, name: "مدير اختبار المرحلة السادسة" };
const teacher = { openId: fixture.teacherOpenId, name: "معلم اختبار المرحلة السادسة" };
const student = { openId: fixture.studentOpenId, name: "طالب اختبار المرحلة السادسة" };

async function fixtureIds() {
  const school = await pool.query<{ id: string }>("SELECT id FROM schools WHERE code = $1", [fixture.schoolCode]);
  if (!school.rows[0]) throw new Error("Run pnpm test:db:phase6 before the integration suite.");
  const users = await pool.query<{ open_id: string; id: string }>("SELECT open_id, id FROM app_users WHERE open_id = ANY($1::text[])", [[fixture.adminOpenId, fixture.teacherOpenId, fixture.studentOpenId, fixture.parentOpenId]]);
  const byOpenId = new Map(users.rows.map((row) => [row.open_id, row.id]));
  const classRow = await pool.query<{ id: string }>("SELECT id FROM classes WHERE school_id = $1 ORDER BY id DESC LIMIT 1", [school.rows[0].id]);
  const subjectRow = await pool.query<{ id: string }>("SELECT id FROM subjects WHERE school_id = $1 ORDER BY id DESC LIMIT 1", [school.rows[0].id]);
  const membership = await pool.query<{ id: string }>("SELECT id FROM school_memberships WHERE school_id = $1 AND user_id = $2 AND role = 'teacher'", [school.rows[0].id, byOpenId.get(fixture.teacherOpenId)]);
  const assignment = await pool.query<{ id: string }>("SELECT id FROM teaching_assignments WHERE teacher_id = $1 AND class_id = $2 AND subject_id = $3", [byOpenId.get(fixture.teacherOpenId), classRow.rows[0]?.id, subjectRow.rows[0]?.id]);
  if (!classRow.rows[0] || !subjectRow.rows[0] || !membership.rows[0] || !assignment.rows[0]) throw new Error("The phase 6 fixtures are incomplete.");
  return { schoolId: school.rows[0].id, classId: classRow.rows[0].id, subjectId: subjectRow.rows[0].id, teacherId: byOpenId.get(fixture.teacherOpenId)!, studentId: byOpenId.get(fixture.studentOpenId)!, parentId: byOpenId.get(fixture.parentOpenId)!, teacherMembershipId: membership.rows[0].id, assignmentId: assignment.rows[0].id };
}

describe.skipIf(!canRun)("phase 6 PostgreSQL CRUD integration", () => {
  beforeAll(async () => {
    process.env.POSTGRES_DATABASE_URL = testDatabaseUrl;
    ({ createParentLink, deleteParentLink, listParentLinks, setMembershipActive, setTeachingAssignmentActive, upsertTeachingAssignment } = await import("../server/membership-db"));
    ({ createTask, updateTaskProgress } = await import("../server/tasks-db"));
    pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 2, ssl: /supabase|neon|render/i.test(testDatabaseUrl ?? "") ? { rejectUnauthorized: false } : undefined });
    ids = await fixtureIds();
  });

  afterAll(async () => {
    if (!pool || !ids) return;
    await pool.query("DELETE FROM study_tasks WHERE school_id = $1", [ids.schoolId]);
    await setTeachingAssignmentActive(admin, { schoolId: ids.schoolId, assignmentId: ids.assignmentId, active: true });
    await setMembershipActive(admin, { schoolId: ids.schoolId, membershipId: ids.teacherMembershipId, active: true });
    await pool.end();
  });

  it("creates, reads, updates and deletes a parent link", async () => {
    const created = await createParentLink(admin, { schoolId: ids.schoolId, parentOpenId: fixture.parentOpenId, studentOpenId: fixture.studentOpenId, relationship: "الأب", isPrimary: true });
    expect(created).toMatchObject({ parentId: ids.parentId, studentId: ids.studentId });
    const listed = await listParentLinks(admin, ids.schoolId);
    expect(listed.some((link) => link.parentId === ids.parentId && link.studentId === ids.studentId)).toBe(true);
    await deleteParentLink(admin, { schoolId: ids.schoolId, parentOpenId: fixture.parentOpenId, studentOpenId: fixture.studentOpenId });
    const afterDelete = await listParentLinks(admin, ids.schoolId);
    expect(afterDelete.some((link) => link.parentId === ids.parentId && link.studentId === ids.studentId)).toBe(false);
    await createParentLink(admin, { schoolId: ids.schoolId, parentOpenId: fixture.parentOpenId, studentOpenId: fixture.studentOpenId, relationship: "الأب", isPrimary: true });
  }, 30_000);

  it("deactivates and reactivates a teacher membership and assignment", async () => {
    await setMembershipActive(admin, { schoolId: ids.schoolId, membershipId: ids.teacherMembershipId, active: false });
    await expect(upsertTeachingAssignment(admin, { schoolId: ids.schoolId, teacherOpenId: fixture.teacherOpenId, classId: ids.classId, subjectId: ids.subjectId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await setMembershipActive(admin, { schoolId: ids.schoolId, membershipId: ids.teacherMembershipId, active: true });
    await setTeachingAssignmentActive(admin, { schoolId: ids.schoolId, assignmentId: ids.assignmentId, active: false });
    await expect(createTask(teacher, { schoolId: ids.schoolId, classId: ids.classId, subjectId: ids.subjectId, title: "اختبار تكامل", type: "واجب", studentIds: [fixture.studentOpenId] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await setTeachingAssignmentActive(admin, { schoolId: ids.schoolId, assignmentId: ids.assignmentId, active: true });
  }, 30_000);

  it("creates a task and upserts student progress", async () => {
    const task = await createTask(teacher, { schoolId: ids.schoolId, classId: ids.classId, subjectId: ids.subjectId, title: "اختبار CRUD", type: "واجب", studentIds: [fixture.studentOpenId] });
    expect(task).toMatchObject({ schoolId: ids.schoolId, classId: ids.classId, subjectId: ids.subjectId });
    const progress = await updateTaskProgress(student, { taskId: task.id, status: "completed", minutesSpent: 25 });
    expect(progress).toMatchObject({ taskId: task.id, studentId: ids.studentId, status: "completed", minutesSpent: 25 });
  });
});
