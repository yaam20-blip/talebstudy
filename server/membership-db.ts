import { TRPCError } from "@trpc/server";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import type { SchoolRole } from "./roles-db";

export type MembershipUser = { openId: string; name?: string | null; email?: string | null };

async function requireSchoolAdmin(user: MembershipUser, schoolId: string) {
  const userId = await ensureNotificationUser(user);
  const result = await getNotificationPool().query(
    `SELECT sm.id FROM school_memberships sm
     WHERE sm.user_id = $1 AND sm.school_id = $2 AND sm.role = 'school_admin' AND sm.active = true LIMIT 1`,
    [userId, schoolId],
  );
  if (!result.rows[0]) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إدارة عضويات هذه المدرسة." });
}

export async function listSchoolMembers(user: MembershipUser, schoolId: string) {
  await requireSchoolAdmin(user, schoolId);
  const result = await getNotificationPool().query(
    `SELECT sm.id AS "membershipId", au.id AS "userId", au.open_id AS "openId", au.name, au.email,
            sm.role, sm.active, sm.created_at AS "createdAt"
     FROM school_memberships sm JOIN app_users au ON au.id = sm.user_id
     WHERE sm.school_id = $1 ORDER BY sm.active DESC, au.name NULLS LAST`,
    [schoolId],
  );
  return result.rows;
}

export async function upsertSchoolMembership(user: MembershipUser, input: { schoolId: string; openId: string; name?: string; email?: string; role: SchoolRole }) {
  await requireSchoolAdmin(user, input.schoolId);
  const targetId = await ensureNotificationUser({ openId: input.openId, name: input.name, email: input.email });
  const result = await getNotificationPool().query(
    `INSERT INTO school_memberships (school_id, user_id, role, active)
     VALUES ($1, $2, $3, true)
     ON CONFLICT (school_id, user_id, role) DO UPDATE SET active = true
     RETURNING id AS "membershipId", school_id AS "schoolId", user_id AS "userId", role, active`,
    [input.schoolId, targetId, input.role],
  );
  return result.rows[0];
}

export async function setMembershipActive(user: MembershipUser, input: { schoolId: string; membershipId: string; active: boolean }) {
  await requireSchoolAdmin(user, input.schoolId);
  const result = await getNotificationPool().query(
    `UPDATE school_memberships SET active = $3 WHERE id = $1 AND school_id = $2
     RETURNING id AS "membershipId", school_id AS "schoolId", user_id AS "userId", role, active`,
    [input.membershipId, input.schoolId, input.active],
  );
  if (!result.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "العضوية غير موجودة." });
  return result.rows[0];
}

export async function listParentLinks(user: MembershipUser, schoolId: string) {
  await requireSchoolAdmin(user, schoolId);
  const result = await getNotificationPool().query(
    `SELECT psl.parent_id AS "parentId", p.name AS "parentName", p.open_id AS "parentOpenId",
            psl.student_id AS "studentId", st.name AS "studentName", st.open_id AS "studentOpenId",
            psl.relationship, psl.is_primary AS "isPrimary"
     FROM parent_student_links psl
     JOIN app_users p ON p.id = psl.parent_id
     JOIN app_users st ON st.id = psl.student_id
     WHERE EXISTS (SELECT 1 FROM school_memberships sm WHERE sm.school_id = $1 AND sm.user_id = psl.student_id AND sm.role = 'student' AND sm.active = true)
     ORDER BY st.name NULLS LAST, p.name NULLS LAST`,
    [schoolId],
  );
  return result.rows;
}

export async function createParentLink(user: MembershipUser, input: { schoolId: string; parentOpenId: string; studentOpenId: string; relationship?: string; isPrimary?: boolean }) {
  await requireSchoolAdmin(user, input.schoolId);
  const parentId = await ensureNotificationUser({ openId: input.parentOpenId });
  const studentId = await ensureNotificationUser({ openId: input.studentOpenId });
  const school = await getNotificationPool().query(
    `SELECT
       EXISTS (SELECT 1 FROM school_memberships WHERE school_id = $1 AND user_id = $2 AND role = 'parent' AND active = true) AS "parentAllowed",
       EXISTS (SELECT 1 FROM school_memberships WHERE school_id = $1 AND user_id = $3 AND role = 'student' AND active = true) AS "studentAllowed"`,
    [input.schoolId, parentId, studentId],
  );
  if (!school.rows[0]?.parentAllowed || !school.rows[0]?.studentAllowed) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "يجب أن تكون عضوية ولي الأمر والطالب فعالة في المدرسة أولًا." });
  }
  const result = await getNotificationPool().query(
    `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (parent_id, student_id) DO UPDATE SET relationship = EXCLUDED.relationship, is_primary = EXCLUDED.is_primary
     RETURNING parent_id AS "parentId", student_id AS "studentId", relationship, is_primary AS "isPrimary"`,
    [parentId, studentId, input.relationship?.trim() || null, input.isPrimary ?? false],
  );
  return result.rows[0];
}

export async function deleteParentLink(user: MembershipUser, input: { schoolId: string; parentOpenId: string; studentOpenId: string }) {
  await requireSchoolAdmin(user, input.schoolId);
  const result = await getNotificationPool().query(
    `DELETE FROM parent_student_links psl
     USING app_users p, app_users st
     WHERE psl.parent_id = p.id AND psl.student_id = st.id AND p.open_id = $2 AND st.open_id = $3
       AND EXISTS (SELECT 1 FROM school_memberships sm WHERE sm.school_id = $1 AND sm.user_id = st.id AND sm.role = 'student' AND sm.active = true)
     RETURNING psl.parent_id AS "parentId", psl.student_id AS "studentId"`,
    [input.schoolId, input.parentOpenId, input.studentOpenId],
  );
  if (!result.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "الرابط غير موجود." });
  return result.rows[0];
}

export async function listTeachingAssignments(user: MembershipUser, schoolId: string) {
  await requireSchoolAdmin(user, schoolId);
  const result = await getNotificationPool().query(`SELECT ta.id, ta.teacher_id AS "teacherId", t.name AS "teacherName", ta.class_id AS "classId", c.name AS "className", ta.subject_id AS "subjectId", s.name AS "subjectName", ta.active FROM teaching_assignments ta JOIN app_users t ON t.id = ta.teacher_id JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id WHERE c.school_id = $1 ORDER BY ta.active DESC, t.name NULLS LAST`, [schoolId]);
  return result.rows;
}

export async function upsertTeachingAssignment(user: MembershipUser, input: { schoolId: string; teacherOpenId: string; classId: string; subjectId: string }) {
  await requireSchoolAdmin(user, input.schoolId);
  const teacher = await getNotificationPool().query(`SELECT au.id FROM app_users au JOIN school_memberships sm ON sm.user_id = au.id WHERE au.open_id = $1 AND sm.school_id = $2 AND sm.role = 'teacher' AND sm.active = true LIMIT 1`, [input.teacherOpenId, input.schoolId]);
  if (!teacher.rows[0]) throw new TRPCError({ code: "BAD_REQUEST", message: "المعلم غير موجود أو عضويته غير فعالة." });
  const result = await getNotificationPool().query(`INSERT INTO teaching_assignments (teacher_id, class_id, subject_id) SELECT $1, c.id, s.id FROM classes c CROSS JOIN subjects s WHERE c.id = $2 AND s.id = $3 AND c.school_id = $4 AND s.school_id = $4 ON CONFLICT (teacher_id, class_id, subject_id) DO UPDATE SET active = true RETURNING id, teacher_id AS "teacherId", class_id AS "classId", subject_id AS "subjectId", active`, [teacher.rows[0].id, input.classId, input.subjectId, input.schoolId]);
  if (!result.rows[0]) throw new TRPCError({ code: "BAD_REQUEST", message: "الصف أو المادة لا يتبعان المدرسة." });
  return result.rows[0];
}

export async function setTeachingAssignmentActive(user: MembershipUser, input: { schoolId: string; assignmentId: string; active: boolean }) {
  await requireSchoolAdmin(user, input.schoolId);
  const result = await getNotificationPool().query(`UPDATE teaching_assignments ta SET active = $3 FROM classes c WHERE ta.id = $1 AND c.id = ta.class_id AND c.school_id = $2 RETURNING ta.id, ta.active`, [input.assignmentId, input.schoolId, input.active]);
  if (!result.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "التكليف غير موجود." });
  return result.rows[0];
}
