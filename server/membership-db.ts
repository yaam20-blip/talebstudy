import { TRPCError } from "@trpc/server";

import { writeAuditLog } from "./audit-db";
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
  return userId;
}

async function requireSchoolClass(schoolId: string, classId: string) {
  const result = await getNotificationPool().query(`SELECT id, name FROM classes WHERE id = $1 AND school_id = $2 LIMIT 1`, [classId, schoolId]);
  if (!result.rows[0]) throw new TRPCError({ code: "BAD_REQUEST", message: "الصف لا يتبع المدرسة المحددة." });
  return result.rows[0] as { id: string; name: string };
}

export async function listSchoolMembers(
  user: MembershipUser,
  schoolId: string,
  pagination?: { limit?: number; offset?: number },
) {
  await requireSchoolAdmin(user, schoolId);
  const limit = Math.min(Math.max(pagination?.limit ?? 50, 1), 200);
  const offset = Math.max(pagination?.offset ?? 0, 0);
  const result = await getNotificationPool().query(
    `SELECT sm.id AS "membershipId", au.id AS "userId", au.open_id AS "openId", au.name, au.email,
            sm.role, sm.active, sm.created_at AS "createdAt"
     FROM school_memberships sm JOIN app_users au ON au.id = sm.user_id
     WHERE sm.school_id = $1 ORDER BY sm.active DESC, au.name NULLS LAST
     LIMIT $2 OFFSET $3`,
    [schoolId, limit, offset],
  );
  return result.rows;
}

export async function listSchoolStudents(user: MembershipUser, schoolId: string) {
  await requireSchoolAdmin(user, schoolId);
  const result = await getNotificationPool().query(
    `SELECT au.id, au.open_id AS "openId", au.name, au.email
     FROM school_memberships sm
     JOIN app_users au ON au.id = sm.user_id
     WHERE sm.school_id = $1 AND sm.role = 'student' AND sm.active = true
     ORDER BY au.name NULLS LAST, au.open_id`,
    [schoolId],
  );
  return result.rows;
}

export async function listClassMembers(user: MembershipUser, input: { schoolId: string; classId: string }) {
  await requireSchoolAdmin(user, input.schoolId);
  await requireSchoolClass(input.schoolId, input.classId);
  const result = await getNotificationPool().query(
    `SELECT au.id, au.open_id AS "openId", au.name, au.email
     FROM class_members cm
     JOIN classes c ON c.id = cm.class_id AND c.school_id = $2
     JOIN app_users au ON au.id = cm.student_id
     WHERE cm.class_id = $1
     ORDER BY au.name NULLS LAST, au.open_id`,
    [input.classId, input.schoolId],
  );
  return result.rows;
}

async function findActiveStudent(schoolId: string, openId: string) {
  const result = await getNotificationPool().query<{ id: string }>(
    `SELECT au.id FROM app_users au
     JOIN school_memberships sm ON sm.user_id = au.id
     WHERE au.open_id = $1 AND sm.school_id = $2 AND sm.role = 'student' AND sm.active = true
     LIMIT 1`,
    [openId, schoolId],
  );
  return result.rows[0]?.id ?? null;
}

export async function addClassMember(user: MembershipUser, input: { schoolId: string; classId: string; studentOpenId: string }) {
  await requireSchoolAdmin(user, input.schoolId);
  await requireSchoolClass(input.schoolId, input.classId);
  const studentId = await findActiveStudent(input.schoolId, input.studentOpenId);
  if (!studentId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الطالب غير موجود أو ليست له عضوية طالب فعالة في المدرسة." });
  }

  const result = await getNotificationPool().query(
    `INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)
     ON CONFLICT (class_id, student_id) DO NOTHING
     RETURNING class_id AS "classId", student_id AS "studentId"`,
    [input.classId, studentId],
  );

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "class_member.add",
    targetType: "class",
    targetId: input.classId,
    after: { studentOpenId: input.studentOpenId, studentId },
    metadata: { added: Boolean(result.rows[0]) },
  });

  return { classId: input.classId, studentId, added: Boolean(result.rows[0]) };
}

export async function removeClassMember(user: MembershipUser, input: { schoolId: string; classId: string; studentOpenId: string }) {
  await requireSchoolAdmin(user, input.schoolId);
  const result = await getNotificationPool().query(
    `DELETE FROM class_members cm
     USING classes c, app_users au
     WHERE cm.class_id = c.id AND cm.student_id = au.id
       AND c.school_id = $1 AND cm.class_id = $2 AND au.open_id = $3
     RETURNING cm.class_id AS "classId", cm.student_id AS "studentId"`,
    [input.schoolId, input.classId, input.studentOpenId],
  );
  if (!result.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "الطالب ليس عضوًا في هذا الصف." });

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "class_member.remove",
    targetType: "class",
    targetId: input.classId,
    before: { studentOpenId: input.studentOpenId },
  });

  return result.rows[0];
}

export async function importClassMembers(
  user: MembershipUser,
  input: { schoolId: string; classId: string; openIds: string[] },
) {
  await requireSchoolAdmin(user, input.schoolId);
  await requireSchoolClass(input.schoolId, input.classId);
  const openIds = Array.from(new Set(input.openIds.map((value) => value.trim()).filter(Boolean))).slice(0, 500);

  const result = { added: 0, alreadyPresent: 0, rejected: [] as string[] };
  const client = await getNotificationPool().connect();
  try {
    await client.query("BEGIN");
    // استعلام واحد للتحقق من كل الطلاب، عبر نفس الاتصال داخل المعاملة (لا اتصال ثانٍ من المجمع).
    const found = await client.query<{ id: string; openId: string }>(
      `SELECT au.id, au.open_id AS "openId"
       FROM app_users au
       JOIN school_memberships sm ON sm.user_id = au.id
       WHERE au.open_id = ANY($1::text[]) AND sm.school_id = $2 AND sm.role = 'student' AND sm.active = true`,
      [openIds, input.schoolId],
    );
    const idByOpenId = new Map(found.rows.map((row) => [row.openId, row.id]));
    result.rejected = openIds.filter((openId) => !idByOpenId.has(openId));
    const studentIds = Array.from(new Set(idByOpenId.values()));
    if (studentIds.length) {
      const inserted = await client.query(
        `INSERT INTO class_members (class_id, student_id)
         SELECT $1::uuid, UNNEST($2::uuid[])
         ON CONFLICT (class_id, student_id) DO NOTHING
         RETURNING student_id`,
        [input.classId, studentIds],
      );
      result.added = inserted.rows.length;
      result.alreadyPresent = studentIds.length - inserted.rows.length;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "class_member.import",
    targetType: "class",
    targetId: input.classId,
    after: result,
    metadata: { requested: openIds.length },
  });

  return result;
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
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "membership.upsert",
    targetType: "membership",
    targetId: result.rows[0]?.membershipId as string | undefined,
    after: { openId: input.openId, role: input.role, active: true },
  });
  return result.rows[0];
}

export async function setMembershipActive(user: MembershipUser, input: { schoolId: string; membershipId: string; active: boolean }) {
  await requireSchoolAdmin(user, input.schoolId);
  if (!input.active) {
    // منع تعطيل آخر مدير مدرسة نشط حتى لا تُقفل إدارة المدرسة نهائيًا.
    const adminCheck = await getNotificationPool().query<{ isLastAdmin: boolean }>(
      `SELECT (
         EXISTS (
           SELECT 1 FROM school_memberships
           WHERE id = $1 AND school_id = $2 AND role = 'school_admin' AND active = true
         )
         AND (
           SELECT count(*)::int FROM school_memberships
           WHERE school_id = $2 AND role = 'school_admin' AND active = true
         ) <= 1
       ) AS "isLastAdmin"`,
      [input.membershipId, input.schoolId],
    );
    if (adminCheck.rows[0]?.isLastAdmin) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تعطيل آخر مدير نشط للمدرسة." });
    }
  }
  const result = await getNotificationPool().query(
    `UPDATE school_memberships SET active = $3 WHERE id = $1 AND school_id = $2
     RETURNING id AS "membershipId", school_id AS "schoolId", user_id AS "userId", role, active`,
    [input.membershipId, input.schoolId, input.active],
  );
  if (!result.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "العضوية غير موجودة." });
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "membership.setActive",
    targetType: "membership",
    targetId: input.membershipId,
    after: { active: input.active },
  });
  return result.rows[0];
}

export async function listParentLinks(
  user: MembershipUser,
  schoolId: string,
  pagination?: { limit?: number; offset?: number },
) {
  await requireSchoolAdmin(user, schoolId);
  const limit = Math.min(Math.max(pagination?.limit ?? 50, 1), 200);
  const offset = Math.max(pagination?.offset ?? 0, 0);
  const result = await getNotificationPool().query(
    `SELECT psl.parent_id AS "parentId", p.name AS "parentName", p.open_id AS "parentOpenId",
            psl.student_id AS "studentId", st.name AS "studentName", st.open_id AS "studentOpenId",
            psl.relationship, psl.is_primary AS "isPrimary"
     FROM parent_student_links psl
     JOIN app_users p ON p.id = psl.parent_id
     JOIN app_users st ON st.id = psl.student_id
     WHERE EXISTS (SELECT 1 FROM school_memberships sm WHERE sm.school_id = $1 AND sm.user_id = psl.student_id AND sm.role = 'student' AND sm.active = true)
     ORDER BY st.name NULLS LAST, p.name NULLS LAST
     LIMIT $2 OFFSET $3`,
    [schoolId, limit, offset],
  );
  return result.rows;
}

export async function createParentLink(user: MembershipUser, input: { schoolId: string; parentOpenId: string; studentOpenId: string; relationship?: string; isPrimary?: boolean }) {
  await requireSchoolAdmin(user, input.schoolId);
  // التحقق من وجود العضويتين الفعالتين دون إنشاء صفوف وهمية في app_users عند الفشل.
  const members = await getNotificationPool().query<{ parentId: string | null; studentId: string | null }>(
    `SELECT
       (SELECT au.id FROM app_users au JOIN school_memberships sm ON sm.user_id = au.id
        WHERE au.open_id = $2 AND sm.school_id = $1 AND sm.role = 'parent' AND sm.active = true LIMIT 1) AS "parentId",
       (SELECT au.id FROM app_users au JOIN school_memberships sm ON sm.user_id = au.id
        WHERE au.open_id = $3 AND sm.school_id = $1 AND sm.role = 'student' AND sm.active = true LIMIT 1) AS "studentId"`,
    [input.schoolId, input.parentOpenId, input.studentOpenId],
  );
  const parentId = members.rows[0]?.parentId;
  const studentId = members.rows[0]?.studentId;
  if (!parentId || !studentId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "يجب أن تكون عضوية ولي الأمر والطالب فعالة في المدرسة أولًا." });
  }
  const result = await getNotificationPool().query(
    `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (parent_id, student_id) DO UPDATE SET relationship = EXCLUDED.relationship, is_primary = EXCLUDED.is_primary
     RETURNING parent_id AS "parentId", student_id AS "studentId", relationship, is_primary AS "isPrimary"`,
    [parentId, studentId, input.relationship?.trim() || null, input.isPrimary ?? false],
  );
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "parent_link.create",
    targetType: "parent_student_link",
    targetId: `${input.parentOpenId}:${input.studentOpenId}`,
    after: result.rows[0],
  });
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
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "parent_link.delete",
    targetType: "parent_student_link",
    targetId: `${input.parentOpenId}:${input.studentOpenId}`,
    before: { parentOpenId: input.parentOpenId, studentOpenId: input.studentOpenId },
  });
  return result.rows[0];
}

export async function listTeachingAssignments(
  user: MembershipUser,
  schoolId: string,
  pagination?: { limit?: number; offset?: number },
) {
  await requireSchoolAdmin(user, schoolId);
  const limit = Math.min(Math.max(pagination?.limit ?? 50, 1), 200);
  const offset = Math.max(pagination?.offset ?? 0, 0);
  const result = await getNotificationPool().query(
    `SELECT ta.id, ta.teacher_id AS "teacherId", t.name AS "teacherName", t.open_id AS "teacherOpenId",
            ta.class_id AS "classId", c.name AS "className", ta.subject_id AS "subjectId", s.name AS "subjectName", ta.active
     FROM teaching_assignments ta
     JOIN app_users t ON t.id = ta.teacher_id
     JOIN classes c ON c.id = ta.class_id
     JOIN subjects s ON s.id = ta.subject_id
     WHERE c.school_id = $1
     ORDER BY ta.active DESC, t.name NULLS LAST
     LIMIT $2 OFFSET $3`,
    [schoolId, limit, offset],
  );
  return result.rows;
}

export async function upsertTeachingAssignment(user: MembershipUser, input: { schoolId: string; teacherOpenId: string; classId: string; subjectId: string }) {
  await requireSchoolAdmin(user, input.schoolId);
  const teacher = await getNotificationPool().query(`SELECT au.id FROM app_users au JOIN school_memberships sm ON sm.user_id = au.id WHERE au.open_id = $1 AND sm.school_id = $2 AND sm.role = 'teacher' AND sm.active = true LIMIT 1`, [input.teacherOpenId, input.schoolId]);
  if (!teacher.rows[0]) throw new TRPCError({ code: "BAD_REQUEST", message: "المعلم غير موجود أو عضويته غير فعالة." });
  const result = await getNotificationPool().query(`INSERT INTO teaching_assignments (teacher_id, class_id, subject_id) SELECT $1, c.id, s.id FROM classes c CROSS JOIN subjects s WHERE c.id = $2 AND s.id = $3 AND c.school_id = $4 AND s.school_id = $4 ON CONFLICT (teacher_id, class_id, subject_id) DO UPDATE SET active = true RETURNING id, teacher_id AS "teacherId", class_id AS "classId", subject_id AS "subjectId", active`, [teacher.rows[0].id, input.classId, input.subjectId, input.schoolId]);
  if (!result.rows[0]) throw new TRPCError({ code: "BAD_REQUEST", message: "الصف أو المادة لا يتبعان المدرسة." });
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "teaching_assignment.upsert",
    targetType: "teaching_assignment",
    targetId: result.rows[0]?.id as string | undefined,
    after: { teacherOpenId: input.teacherOpenId, classId: input.classId, subjectId: input.subjectId, active: true },
  });
  return result.rows[0];
}

export async function setTeachingAssignmentActive(user: MembershipUser, input: { schoolId: string; assignmentId: string; active: boolean }) {
  await requireSchoolAdmin(user, input.schoolId);
  const result = await getNotificationPool().query(`UPDATE teaching_assignments ta SET active = $3 FROM classes c WHERE ta.id = $1 AND c.id = ta.class_id AND c.school_id = $2 RETURNING ta.id, ta.active`, [input.assignmentId, input.schoolId, input.active]);
  if (!result.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "التكليف غير موجود." });
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "teaching_assignment.setActive",
    targetType: "teaching_assignment",
    targetId: input.assignmentId,
    after: { active: input.active },
  });
  return result.rows[0];
}
