import { TRPCError } from "@trpc/server";
import { hasAdminCapability, type AdminCapability, type AdminSubRole } from "../../shared/admin-dashboard";
import type { RbacAction, RbacModule } from "../../shared/user-management";
import type { LearningUser } from "../learning-shared";
import { ensureNotificationUser } from "../notifications-db";
import { checkSchoolModulePermission } from "../platform-governance-db";
import { getDbPool } from "./pool";

export const ADMIN_CAPABILITY_TO_RBAC: Record<AdminCapability, [RbacModule, RbacAction]> = {
  view_command_center: ["dashboard", "view"],
  supervise_teachers: ["teachers", "view"],
  supervise_curriculum: ["study_plans", "view"],
  supervise_students: ["students", "view"],
  supervise_parents: ["parents", "view"],
  manage_exams_oversight: ["exams", "manage"],
  manage_timetable_oversight: ["timetables", "manage"],
  manage_actions: ["students", "edit"],
  publish_announcements: ["notifications", "create"],
  manage_sub_roles: ["user_management", "manage"],
};

/**
 * حارس صلاحيات موحد على مستوى المدرسة يدعم:
 * - الدور الإداري الافتراضي في المدرسة
 * - الأدوار المخصصة (school_custom_roles)
 * - التفويضات المقيدة النشطة (permission_delegations)
 */
export async function requireSchoolPermission(
  user: LearningUser,
  schoolId: string,
  module: RbacModule,
  action: RbacAction,
): Promise<{ actorId: string }> {
  const actorId = await ensureNotificationUser(user);
  const allowed = await checkSchoolModulePermission(actorId, schoolId, module, action);
  if (!allowed) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك الصلاحية أو التفويض المطلوب لتنفيذ هذا الإجراء في هذه المدرسة.",
    });
  }
  return { actorId };
}

/**
 * حارس موحد لقدرات لوحة القيادة الإدارية مع دعم الأدوار المخصصة والتفويض المقيد.
 */
export async function requireSchoolAdminCapability(
  user: LearningUser,
  schoolId: string,
  capability: AdminCapability,
): Promise<{ actorId: string; subRole: AdminSubRole }> {
  const actorId = await ensureNotificationUser(user);
  const res = await getDbPool().query<{ adminSubRole: string }>(
    `SELECT COALESCE(admin_sub_role, 'principal') AS "adminSubRole"
     FROM school_memberships
     WHERE user_id = $1 AND school_id = $2 AND role = 'school_admin' AND active = true
     LIMIT 1`,
    [actorId, schoolId],
  );
  const row = res.rows[0];
  if (row) {
    const subRole = (row.adminSubRole || "principal") as AdminSubRole;
    if (hasAdminCapability(subRole, capability)) {
      return { actorId, subRole };
    }
  }
  const [mod, act] = ADMIN_CAPABILITY_TO_RBAC[capability] ?? ["dashboard", "view"];
  const delegatedOrCustomAllowed = await checkSchoolModulePermission(actorId, schoolId, mod, act);
  if (delegatedOrCustomAllowed) {
    return {
      actorId,
      subRole: (row?.adminSubRole || "supervisor") as AdminSubRole,
    };
  }
  throw new TRPCError({
    code: "FORBIDDEN",
    message: row
      ? "صلاحيتك الإدارية الفرعية لا تشمل تنفيذ هذه العملية."
      : "هذه العملية مخصصة لإدارة المدرسة أو أصحاب التفويض المعتمد فقط.",
  });
}

/**
 * يتحقق من أن المستخدم عضو نشط في المدرسة المحددة (وبدور محدد عند الحاجة).
 */
export async function requireSchoolMember(
  user: LearningUser,
  schoolId: string,
  allowedRoles?: Array<"student" | "teacher" | "parent" | "school_admin">,
): Promise<{ actorId: string; role: string }> {
  const actorId = await ensureNotificationUser(user);
  const res = await getDbPool().query<{ role: string }>(
    `SELECT role FROM school_memberships
     WHERE user_id = $1 AND school_id = $2 AND active = true`,
    [actorId, schoolId],
  );
  const match = allowedRoles
    ? res.rows.find((r) => allowedRoles.includes(r.role as "student" | "teacher" | "parent" | "school_admin"))
    : res.rows[0];
  if (!match) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك عضوية فعّالة في هذه المدرسة لتنفيذ هذا الإجراء.",
    });
  }
  return { actorId, role: match.role };
}
