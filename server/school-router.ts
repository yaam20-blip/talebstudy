import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { getUserPlatformContext } from "./platform-governance-db";
import { protectedProcedure, router, schoolAdminProcedure } from "./_core/trpc";
import {
  createSchoolInviteCode,
  listSchoolInviteCodes,
  redeemSchoolInviteCode,
  revokeSchoolInviteCode,
} from "./invite-db";
import {
  archiveSchoolSubject,
  createSchool,
  createSchoolClass,
  createSchoolSubject,
  listManagedSchools,
  listSchoolClasses,
  listSchoolSubjects,
} from "./school-db";
import { getActiveSchoolBranding, updateSchoolBranding } from "./school-branding-db";

const schoolIdInput = z.object({ schoolId: z.string().uuid() });
const classInput = schoolIdInput.extend({
  name: z.string().trim().min(2).max(120),
  grade: z.string().trim().max(64).optional(),
  section: z.string().trim().max(64).optional(),
  semester: z.string().trim().max(64).optional(),
  academicYear: z.string().trim().max(32).optional(),
});
const subjectInput = schoolIdInput.extend({ name: z.string().trim().min(2).max(120), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional() });
const inviteCreateInput = schoolIdInput.extend({
  role: z.enum(["student", "teacher", "parent"]),
  classId: z.string().uuid().optional().nullable(),
  maxUses: z.number().int().min(1).max(1000).optional(),
  expiresInDays: z.number().int().min(1).max(90).optional(),
});

export const schoolRouter = router({
  createSchool: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "اسم المدرسة قصير جدًا.").max(120),
        code: z.string().trim().min(3, "رمز المدرسة يجب أن لا يقل عن 3 أحرف.").max(64),
        timezone: z.string().trim().max(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // إنشاء المدارس مقصور على قيادة المنصة لمنع التسجيل الذاتي المفتوح لإنشاء مدارس والتلاعب ببيانات الآخرين.
      const platform = await getUserPlatformContext(ctx.user);
      if (platform.platformRole !== "system_owner" && platform.platformRole !== "platform_super_admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "إنشاء المدارس مقصور على قيادة المنصة. تواصل مع إدارة المنصة لإضافة مدرستك.",
        });
      }
      return createSchool(ctx.user, input);
    }),
  managedSchools: schoolAdminProcedure.query(({ ctx }) => listManagedSchools(ctx.user)),
  classes: schoolAdminProcedure.input(schoolIdInput).query(({ ctx, input }) => listSchoolClasses(ctx.user, input.schoolId)),
  createClass: schoolAdminProcedure.input(classInput).mutation(({ ctx, input }) => createSchoolClass(ctx.user, input)),
  subjects: schoolAdminProcedure.input(schoolIdInput).query(({ ctx, input }) => listSchoolSubjects(ctx.user, input.schoolId)),
  createSubject: schoolAdminProcedure.input(subjectInput).mutation(({ ctx, input }) => createSchoolSubject(ctx.user, input)),
  setSubjectActive: schoolAdminProcedure.input(schoolIdInput.extend({ subjectId: z.string().uuid(), active: z.boolean() })).mutation(({ ctx, input }) => archiveSchoolSubject(ctx.user, input)),
  inviteCodes: schoolAdminProcedure.input(schoolIdInput).query(({ ctx, input }) => listSchoolInviteCodes(ctx.user, input.schoolId)),
  createInviteCode: schoolAdminProcedure.input(inviteCreateInput).mutation(({ ctx, input }) => createSchoolInviteCode(ctx.user, input)),
  revokeInviteCode: schoolAdminProcedure
    .input(schoolIdInput.extend({ inviteId: z.string().uuid() }))
    .mutation(({ ctx, input }) => revokeSchoolInviteCode(ctx.user, input)),
  redeemInviteCode: protectedProcedure
    .input(z.object({ code: z.string().trim().min(6).max(32) }))
    .mutation(({ ctx, input }) => redeemSchoolInviteCode(ctx.user, input.code)),
  getBranding: protectedProcedure
    .input(z.object({ schoolId: z.string().uuid().optional() }).optional())
    .query(({ ctx, input }) => getActiveSchoolBranding(ctx.user, input?.schoolId)),
  updateBranding: protectedProcedure
    .input(
      z.object({
        schoolId: z.string().uuid(),
        displayName: z.string().trim().max(200).optional().nullable(),
        slogan: z.string().trim().max(280).optional().nullable(),
        primaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().nullable(),
        secondaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().nullable(),
        accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().nullable(),
        logoDataUrl: z.string().max(2_200_000).optional().nullable(),
        clearLogo: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) => updateSchoolBranding(ctx.user, input)),
});
