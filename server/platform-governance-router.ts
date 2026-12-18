import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import {
  beginMfaEnrollment,
  confirmMfaEnrollment,
  createSchoolWithPrincipal,
  disableMfa,
  getMfaStatus,
  getPlatformGovernanceOverview,
  grantPermissionDelegation,
  listPermissionDelegations,
  listPlatformAdmins,
  listPlatformAuditLogs,
  listPlatformSchools,
  listPlatformUsers,
  platformRevokeUserSessions,
  platformSetAccountStatus,
  revokePermissionDelegation,
  updatePlatformSettings,
  updateSchoolGovernance,
  upsertPlatformAdmin,
} from "./platform-governance-db";

const platformRoleSchema = z.enum([
  "system_owner",
  "platform_super_admin",
  "platform_deputy",
  "operations_manager",
  "support_manager",
  "security_officer",
]);

const schoolStatusSchema = z.enum(["active", "suspended", "trial"]);
const schoolPlanSchema = z.enum(["trial", "standard", "pro", "enterprise"]);
const accessScopeSchema = z.enum(["platform", "school", "department", "class"]);
const rbacActionSchema = z.enum(["view", "create", "edit", "delete", "approve", "export", "manage"]);
const rbacMatrixSchema = z.record(z.string(), z.array(rbacActionSchema));

export const platformGovernanceRouter = router({
  overview: protectedProcedure.query(({ ctx }) => getPlatformGovernanceOverview(ctx.user)),

  // إدارة مديري المنصة (مالك النظام)
  listAdmins: protectedProcedure.query(({ ctx }) => listPlatformAdmins(ctx.user)),
  upsertAdmin: protectedProcedure
    .input(
      z.object({
        userId: z.string().uuid().optional(),
        name: z.string().trim().min(2).max(120).optional(),
        email: z.string().trim().email().max(320).optional(),
        phone: z.string().trim().max(32).optional(),
        password: z.string().min(8).max(128).optional(),
        platformRole: platformRoleSchema.nullable(),
      }),
    )
    .mutation(({ ctx, input }) => upsertPlatformAdmin(ctx.user, input)),

  // الإعدادات العامة للمنصة (مالك النظام)
  updateSettings: protectedProcedure
    .input(
      z.object({
        requireMfaForSensitiveRoles: z.boolean().optional(),
        sessionTimeoutHours: z.number().int().min(1).max(720).optional(),
        enforceStrongPasswords: z.boolean().optional(),
        maintenanceMode: z.boolean().optional(),
        defaultPlanTier: schoolPlanSchema.optional(),
        defaultMaxStudents: z.number().int().min(10).max(50000).optional(),
        defaultTrialDays: z.number().int().min(1).max(365).optional(),
        supportEmail: z.string().trim().email().max(320).optional(),
      }),
    )
    .mutation(({ ctx, input }) => updatePlatformSettings(ctx.user, input)),

  // إدارة المدارس المتعددة (Multi-Tenant)
  listSchools: protectedProcedure
    .input(
      z
        .object({
          search: z.string().max(120).optional(),
          status: schoolStatusSchema.optional(),
          planTier: schoolPlanSchema.optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => listPlatformSchools(ctx.user, input)),

  createSchoolWithPrincipal: protectedProcedure
    .input(
      z.object({
        schoolName: z.string().trim().min(2).max(160),
        schoolCode: z.string().trim().min(3).max(64),
        timezone: z.string().trim().max(64).optional(),
        planTier: schoolPlanSchema.optional(),
        status: schoolStatusSchema.optional(),
        maxStudents: z.number().int().min(10).max(50000).optional(),
        subscriptionExpiresAt: z.string().nullable().optional(),
        principalName: z.string().trim().min(2).max(120),
        principalEmail: z.string().trim().email().max(320),
        principalPhone: z.string().trim().max(32).optional(),
        principalPassword: z.string().min(8).max(128).optional(),
      }),
    )
    .mutation(({ ctx, input }) => createSchoolWithPrincipal(ctx.user, input)),

  updateSchoolGovernance: protectedProcedure
    .input(
      z.object({
        schoolId: z.string().uuid(),
        status: schoolStatusSchema.optional(),
        planTier: schoolPlanSchema.optional(),
        maxStudents: z.number().int().min(10).max(50000).optional(),
        subscriptionExpiresAt: z.string().nullable().optional(),
        platformNotes: z.string().max(1000).nullable().optional(),
      }),
    )
    .mutation(({ ctx, input }) => updateSchoolGovernance(ctx.user, input)),

  // الدعم الفني والأمان الشامل
  listUsers: protectedProcedure
    .input(
      z
        .object({
          search: z.string().max(120).optional(),
          accountStatus: z.enum(["all", "active", "suspended", "pending_activation"]).optional(),
          limit: z.number().int().min(1).max(100).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => listPlatformUsers(ctx.user, input)),

  revokeUserSessions: protectedProcedure
    .input(z.object({ targetUserId: z.string().uuid(), reason: z.string().max(300).optional() }))
    .mutation(({ ctx, input }) => platformRevokeUserSessions(ctx.user, input)),

  setAccountStatus: protectedProcedure
    .input(
      z.object({
        targetUserId: z.string().uuid(),
        status: z.enum(["active", "suspended"]),
        reason: z.string().max(300).optional(),
      }),
    )
    .mutation(({ ctx, input }) => platformSetAccountStatus(ctx.user, input)),

  auditLogs: protectedProcedure
    .input(z.object({ schoolId: z.string().uuid().optional(), limit: z.number().int().min(1).max(150).optional() }).optional())
    .query(({ ctx, input }) => listPlatformAuditLogs(ctx.user, input)),

  // تفويض الصلاحيات المقيد (Permission Delegation)
  listDelegations: protectedProcedure
    .input(z.object({ schoolId: z.string().uuid() }))
    .query(({ ctx, input }) => listPermissionDelegations(ctx.user, input)),

  grantDelegation: protectedProcedure
    .input(
      z.object({
        schoolId: z.string().uuid(),
        delegateUserId: z.string().uuid(),
        scopeType: accessScopeSchema,
        scopeRef: z.string().max(120).optional(),
        delegatedPermissions: rbacMatrixSchema,
        reason: z.string().max(400).optional(),
        expiresInDays: z.number().int().min(1).max(365).optional(),
      }),
    )
    .mutation(({ ctx, input }) => grantPermissionDelegation(ctx.user, input)),

  revokeDelegation: protectedProcedure
    .input(z.object({ delegationId: z.string().uuid() }))
    .mutation(({ ctx, input }) => revokePermissionDelegation(ctx.user, input)),

  // المصادقة متعددة العوامل TOTP MFA
  mfaStatus: protectedProcedure.query(({ ctx }) => getMfaStatus(ctx.user)),
  beginMfaEnrollment: protectedProcedure.mutation(({ ctx }) => beginMfaEnrollment(ctx.user)),
  confirmMfaEnrollment: protectedProcedure
    .input(z.object({ code: z.string().trim().min(6).max(16) }))
    .mutation(({ ctx, input }) => confirmMfaEnrollment(ctx.user, input)),
  disableMfa: protectedProcedure
    .input(z.object({ code: z.string().trim().min(6).max(20) }))
    .mutation(({ ctx, input }) => disableMfa(ctx.user, input)),
});
