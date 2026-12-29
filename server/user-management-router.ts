import { z } from "zod";
import { router, schoolScopedProcedure } from "./_core/trpc";
import {
  cloneCustomRole,
  commitBulkUsersImport,
  createManagedUser,
  deleteCustomRole,
  exportSchoolUsersCsv,
  getManagedUserProfile,
  getUserManagementStats,
  listCustomRoles,
  listSchoolUsersDirectory,
  manageParentStudentRelation,
  previewBulkUsersImport,
  resetManagedUserMfa,
  resetManagedUserPassword,
  revokeManagedUserSessions,
  setManagedAccountsStatus,
  transferStudentClass,
  updateManagedUser,
  upsertCustomRole,
} from "./user-management-db";

const uuid = z.string().uuid();
const schoolRoleEnum = z.enum(["student", "teacher", "parent", "school_admin"]);
const accountStatusEnum = z.enum(["active", "suspended", "pending_activation"]);
const rbacActionEnum = z.enum(["view", "create", "edit", "delete", "approve", "export", "manage"]);
const permissionsMatrixSchema = z.record(z.string(), z.array(rbacActionEnum));

export const userManagementRouter = router({
  stats: schoolScopedProcedure("user_management", "view")
    .input(z.object({ schoolId: uuid }))
    .query(({ ctx, input }) => getUserManagementStats(ctx.user, input)),

  list: schoolScopedProcedure("user_management", "view")
    .input(
      z.object({
        schoolId: uuid,
        search: z.string().trim().max(120).optional(),
        role: schoolRoleEnum.optional(),
        status: accountStatusEnum.optional(),
        classId: uuid.optional(),
        sortBy: z.enum(["name", "createdAt", "lastSignedIn"]).optional(),
        sortDir: z.enum(["asc", "desc"]).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).max(10_000).optional(),
      }),
    )
    .query(({ ctx, input }) => listSchoolUsersDirectory(ctx.user, input)),

  profile: schoolScopedProcedure("user_management", "view")
    .input(z.object({ schoolId: uuid, userId: uuid }))
    .query(({ ctx, input }) => getManagedUserProfile(ctx.user, input)),

  create: schoolScopedProcedure("user_management", "create")
    .input(
      z.object({
        schoolId: uuid,
        kind: z.enum([
          "student",
          "teacher",
          "department_head",
          "student_counselor",
          "librarian",
          "parent",
          "principal",
          "vice_principal",
          "academic_supervisor",
          "school_sys_admin",
          "student_affairs",
          "teacher_affairs",
          "exams_officer",
          "reports_officer",
          "supervisor",
          "staff",
        ]),
        extraRoles: z.array(schoolRoleEnum).max(4).optional(),
        name: z.string().trim().min(2).max(160),
        email: z.string().trim().email().max(320),
        openId: z.string().trim().min(2).max(128).optional().nullable(),
        identityNumber: z.string().trim().max(64).optional().nullable(),
        phone: z.string().trim().max(32).optional().nullable(),
        specialization: z.string().trim().max(120).optional().nullable(),
        initialPassword: z.string().min(8).max(128).optional().nullable(),
        mustChangePassword: z.boolean().optional(),
        accountStatus: accountStatusEnum.optional(),
        customRoleId: uuid.optional().nullable(),
        classId: uuid.optional().nullable(),
        subjectId: uuid.optional().nullable(),
        parentUserId: uuid.optional().nullable(),
        relationship: z.string().trim().max(64).optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => createManagedUser(ctx.user, input)),

  update: schoolScopedProcedure("user_management", "edit")
    .input(
      z.object({
        schoolId: uuid,
        userId: uuid,
        name: z.string().trim().min(2).max(160).optional(),
        email: z.string().trim().email().max(320).optional(),
        phone: z.string().trim().max(32).nullable().optional(),
        identityNumber: z.string().trim().max(64).nullable().optional(),
        specialization: z.string().trim().max(120).nullable().optional(),
        roles: z.array(schoolRoleEnum).min(1).max(4).optional(),
        adminSubRole: z
          .enum([
            "principal",
            "vice_principal",
            "supervisor",
            "student_affairs",
            "exams_officer",
            "timetable_officer",
          ])
          .optional(),
        customRoleId: uuid.nullable().optional(),
        mustChangePassword: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) => updateManagedUser(ctx.user, input)),

  setStatus: schoolScopedProcedure("user_management", "edit")
    .input(
      z.object({
        schoolId: uuid,
        userIds: z.array(uuid).min(1).max(100),
        status: accountStatusEnum,
      }),
    )
    .mutation(({ ctx, input }) => setManagedAccountsStatus(ctx.user, input)),

  resetPassword: schoolScopedProcedure("user_management", "manage")
    .input(
      z.object({
        schoolId: uuid,
        userId: uuid,
        newPassword: z.string().min(8).max(128).optional().nullable(),
        forceChangeOnLogin: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) => resetManagedUserPassword(ctx.user, input)),

  resetMfa: schoolScopedProcedure("user_management", "manage")
    .input(z.object({ schoolId: uuid, userId: uuid }))
    .mutation(({ ctx, input }) => resetManagedUserMfa(ctx.user, input)),

  revokeSessions: schoolScopedProcedure("user_management", "manage")
    .input(z.object({ schoolId: uuid, userId: uuid }))
    .mutation(({ ctx, input }) => revokeManagedUserSessions(ctx.user, input)),

  transferStudentClass: schoolScopedProcedure("user_management", "edit")
    .input(z.object({ schoolId: uuid, studentId: uuid, toClassId: uuid }))
    .mutation(({ ctx, input }) => transferStudentClass(ctx.user, input)),

  manageParentRelation: schoolScopedProcedure("user_management", "edit")
    .input(
      z.object({
        schoolId: uuid,
        parentId: uuid,
        studentId: uuid,
        relationship: z.string().trim().max(64).optional().nullable(),
        action: z.enum(["link", "unlink"]),
      }),
    )
    .mutation(({ ctx, input }) => manageParentStudentRelation(ctx.user, input)),

  /* مركز الأدوار والصلاحيات المخصصة */
  listRoles: schoolScopedProcedure("user_management", "view")
    .input(z.object({ schoolId: uuid }))
    .query(({ ctx, input }) => listCustomRoles(ctx.user, input)),

  upsertRole: schoolScopedProcedure("user_management", "manage")
    .input(
      z.object({
        schoolId: uuid,
        roleId: uuid.optional(),
        name: z.string().trim().min(2).max(120),
        description: z.string().max(600).optional().nullable(),
        baseRole: schoolRoleEnum,
        permissions: permissionsMatrixSchema,
      }),
    )
    .mutation(({ ctx, input }) => upsertCustomRole(ctx.user, input)),

  cloneRole: schoolScopedProcedure("user_management", "manage")
    .input(z.object({ schoolId: uuid, sourceRoleId: uuid, newName: z.string().trim().min(2).max(120) }))
    .mutation(({ ctx, input }) => cloneCustomRole(ctx.user, input)),

  deleteRole: schoolScopedProcedure("user_management", "manage")
    .input(z.object({ schoolId: uuid, roleId: uuid }))
    .mutation(({ ctx, input }) => deleteCustomRole(ctx.user, input)),

  /* الاستيراد بالجملة والتصدير */
  previewBulkImport: schoolScopedProcedure("user_management", "create")
    .input(
      z.object({
        schoolId: uuid,
        csvText: z.string().max(500_000),
        defaultRole: z.enum(["student", "teacher", "parent"]),
      }),
    )
    .mutation(({ ctx, input }) => previewBulkUsersImport(ctx.user, input)),

  commitBulkImport: schoolScopedProcedure("user_management", "create")
    .input(
      z.object({
        schoolId: uuid,
        csvText: z.string().max(500_000),
        defaultRole: z.enum(["student", "teacher", "parent"]),
        defaultClassId: uuid.optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => commitBulkUsersImport(ctx.user, input)),

  exportCsv: schoolScopedProcedure("user_management", "export")
    .input(
      z.object({
        schoolId: uuid,
        role: schoolRoleEnum.optional(),
        status: accountStatusEnum.optional(),
        search: z.string().trim().max(120).optional(),
      }),
    )
    .mutation(({ ctx, input }) => exportSchoolUsersCsv(ctx.user, input)),
});
