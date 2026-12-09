import { TRPCError } from "@trpc/server";
import { writeAuditLog } from "./audit-db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import type { RoleMembership } from "./roles-db";

export type SchoolUser = { openId: string; name?: string | null; email?: string | null };

type SchoolAdminMembership = Pick<RoleMembership, "membershipId" | "schoolId" | "schoolName">;

async function findSchoolAdminMembership(user: SchoolUser, schoolId: string): Promise<SchoolAdminMembership> {
  const appUserId = await ensureNotificationUser(user);
  const result = await getNotificationPool().query<SchoolAdminMembership>(
    `SELECT sm.id AS "membershipId", sm.school_id AS "schoolId", s.name AS "schoolName"
     FROM school_memberships sm
     JOIN schools s ON s.id = sm.school_id
     WHERE sm.user_id = $1 AND sm.school_id = $2 AND sm.role = 'school_admin' AND sm.active = true
     LIMIT 1`,
    [appUserId, schoolId],
  );
  const membership = result.rows[0];
  if (!membership) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إدارة هذه المدرسة." });
  return membership;
}

export async function listManagedSchools(user: SchoolUser) {
  const appUserId = await ensureNotificationUser(user);
  const result = await getNotificationPool().query(
    `SELECT s.id, s.name, s.code, s.timezone,
       (SELECT count(*)::int FROM classes c WHERE c.school_id = s.id) AS "classCount",
       (SELECT count(*)::int FROM subjects sub WHERE sub.school_id = s.id AND sub.active = true) AS "subjectCount"
     FROM school_memberships sm
     JOIN schools s ON s.id = sm.school_id
     WHERE sm.user_id = $1 AND sm.role = 'school_admin' AND sm.active = true
     ORDER BY s.name`,
    [appUserId],
  );
  return result.rows;
}

export async function listSchoolClasses(user: SchoolUser, schoolId: string) {
  await findSchoolAdminMembership(user, schoolId);
  const result = await getNotificationPool().query(
    `SELECT c.id, c.name, c.grade, c.section, c.semester, c.academic_year AS "academicYear",
       count(cm.student_id)::int AS "studentCount"
     FROM classes c
     LEFT JOIN class_members cm ON cm.class_id = c.id
     WHERE c.school_id = $1
     GROUP BY c.id
     ORDER BY c.grade NULLS LAST, c.section NULLS LAST, c.name`,
    [schoolId],
  );
  return result.rows;
}

export async function createSchoolClass(
  user: SchoolUser,
  input: { schoolId: string; name: string; grade?: string; section?: string; semester?: string; academicYear?: string },
) {
  await findSchoolAdminMembership(user, input.schoolId);
  let result;
  try {
    result = await getNotificationPool().query(
      `INSERT INTO classes (school_id, name, grade, section, semester, academic_year)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, grade, section, semester, academic_year AS "academicYear"`,
      [
        input.schoolId,
        input.name.trim(),
        input.grade?.trim() || null,
        input.section?.trim() || null,
        input.semester?.trim() || null,
        input.academicYear?.trim() || null,
      ],
    );
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      throw new TRPCError({ code: "CONFLICT", message: "يوجد صف بهذا الاسم في المدرسة بالفعل." });
    }
    throw error;
  }
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "class.create",
    targetType: "class",
    targetId: result.rows[0]?.id as string | undefined,
    after: result.rows[0],
  });
  return result.rows[0];
}

export async function listSchoolSubjects(user: SchoolUser, schoolId: string) {
  await findSchoolAdminMembership(user, schoolId);
  const result = await getNotificationPool().query(
    `SELECT id, name, color, active FROM subjects WHERE school_id = $1 ORDER BY active DESC, name`,
    [schoolId],
  );
  return result.rows;
}

export async function createSchoolSubject(user: SchoolUser, input: { schoolId: string; name: string; color?: string }) {
  await findSchoolAdminMembership(user, input.schoolId);
  let result;
  try {
    result = await getNotificationPool().query(
      `INSERT INTO subjects (school_id, name, color) VALUES ($1, $2, $3)
       RETURNING id, name, color, active`,
      [input.schoolId, input.name.trim(), input.color?.trim() || "#1D5FAF"],
    );
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      throw new TRPCError({ code: "CONFLICT", message: "توجد مادة بهذا الاسم في المدرسة بالفعل." });
    }
    throw error;
  }
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "subject.create",
    targetType: "subject",
    targetId: result.rows[0]?.id as string | undefined,
    after: result.rows[0],
  });
  return result.rows[0];
}

export async function archiveSchoolSubject(user: SchoolUser, input: { schoolId: string; subjectId: string; active: boolean }) {
  await findSchoolAdminMembership(user, input.schoolId);
  const result = await getNotificationPool().query(
    `UPDATE subjects SET active = $3 WHERE id = $1 AND school_id = $2 RETURNING id, name, color, active`,
    [input.subjectId, input.schoolId, input.active],
  );
  if (!result.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "المادة غير موجودة في هذه المدرسة." });
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    action: "subject.setActive",
    targetType: "subject",
    targetId: input.subjectId,
    after: { active: input.active },
  });
  return result.rows[0];
}
