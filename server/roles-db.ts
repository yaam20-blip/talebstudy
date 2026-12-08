import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

export type SchoolRole = "teacher" | "student" | "parent" | "school_admin";

export type RoleMembership = {
  membershipId: string;
  schoolId: string;
  schoolName: string;
  role: SchoolRole;
  classId: string | null;
  className: string | null;
  grade: string | null;
};

export async function getRoleMemberships(user: { openId: string; name?: string | null; email?: string | null }) {
  const userId = await ensureNotificationUser(user);
  const result = await getNotificationPool().query<RoleMembership>(
    `SELECT sm.id AS "membershipId", sm.school_id AS "schoolId", s.name AS "schoolName", sm.role,
            c.id AS "classId", c.name AS "className", c.grade
     FROM school_memberships sm
     JOIN schools s ON s.id = sm.school_id
     LEFT JOIN class_members cm ON cm.student_id = sm.user_id AND sm.role = 'student'
     LEFT JOIN classes c ON c.id = cm.class_id AND c.school_id = sm.school_id
     JOIN app_users au ON au.id = sm.user_id
     WHERE au.open_id = $1 AND sm.active = true
     ORDER BY s.name, sm.role`,
    [user.openId],
  );
  return result.rows;
}

export function normalizeRole(role: SchoolRole): "student" | "teacher" | "parent" | "admin" {
  return role === "school_admin" ? "admin" : role;
}
