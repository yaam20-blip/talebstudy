import { TRPCError } from "@trpc/server";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

type TeacherUser = { openId: string; name?: string | null; email?: string | null };

async function teacherId(user: TeacherUser) {
  return ensureNotificationUser(user);
}

async function assertTeacherInSchool(user: TeacherUser, schoolId: string) {
  const id = await teacherId(user);
  const result = await getNotificationPool().query(
    `SELECT 1 FROM school_memberships WHERE user_id = $1 AND school_id = $2 AND role = 'teacher' AND active = true LIMIT 1`,
    [id, schoolId],
  );
  if (!result.rows[0]) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك عضوية معلم فعالة في هذه المدرسة." });
  return id;
}

async function assertTeachingAssignment(user: TeacherUser, schoolId: string, classId: string) {
  const id = await assertTeacherInSchool(user, schoolId);
  const result = await getNotificationPool().query(
    `SELECT 1 FROM teaching_assignments ta
     JOIN classes c ON c.id = ta.class_id AND c.school_id = $2
     WHERE ta.teacher_id = $1 AND ta.class_id = $3 AND ta.active = true LIMIT 1`,
    [id, schoolId, classId],
  );
  if (!result.rows[0]) throw new TRPCError({ code: "FORBIDDEN", message: "لا يوجد تكليف نشط لهذا الصف." });
  return id;
}

export async function listTeacherSchools(user: TeacherUser) {
  const id = await teacherId(user);
  const result = await getNotificationPool().query(
    `SELECT s.id, s.name, s.code, s.timezone
     FROM school_memberships sm JOIN schools s ON s.id = sm.school_id
     WHERE sm.user_id = $1 AND sm.role = 'teacher' AND sm.active = true
     ORDER BY s.name`,
    [id],
  );
  return result.rows;
}

export async function listTeacherClasses(user: TeacherUser, schoolId: string) {
  const id = await assertTeacherInSchool(user, schoolId);
  const result = await getNotificationPool().query(
    `SELECT c.id, c.name, c.grade, c.section, c.academic_year AS "academicYear",
            count(DISTINCT cm.student_id)::int AS "studentCount"
     FROM teaching_assignments ta
     JOIN classes c ON c.id = ta.class_id AND c.school_id = $2
     LEFT JOIN class_members cm ON cm.class_id = c.id
     WHERE ta.teacher_id = $1 AND ta.active = true
     GROUP BY c.id ORDER BY c.grade NULLS LAST, c.name`,
    [id, schoolId],
  );
  return result.rows;
}

export async function listTeacherSubjects(user: TeacherUser, input: { schoolId: string; classId: string }) {
  const id = await assertTeachingAssignment(user, input.schoolId, input.classId);
  const result = await getNotificationPool().query(
    `SELECT s.id, s.name, s.color
     FROM teaching_assignments ta JOIN subjects s ON s.id = ta.subject_id
     WHERE ta.teacher_id = $1 AND ta.class_id = $2 AND ta.active = true
       AND s.school_id = $3 AND s.active = true
     ORDER BY s.name`,
    [id, input.classId, input.schoolId],
  );
  return result.rows;
}

export async function listTeacherStudents(user: TeacherUser, input: { schoolId: string; classId: string }) {
  await assertTeachingAssignment(user, input.schoolId, input.classId);
  const result = await getNotificationPool().query(
    `SELECT au.id, au.open_id AS "openId", au.name, au.email
     FROM class_members cm
     JOIN app_users au ON au.id = cm.student_id
     JOIN school_memberships sm ON sm.user_id = au.id AND sm.school_id = $2
       AND sm.role = 'student' AND sm.active = true
     WHERE cm.class_id = $1
     ORDER BY au.name NULLS LAST, au.open_id`,
    [input.classId, input.schoolId],
  );
  return result.rows;
}
