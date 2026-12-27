import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "../../shared/const.js";
import type { RbacAction, RbacModule } from "../../shared/user-management";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { ensureNotificationUser } from "../notifications-db";
import { checkSchoolModulePermission } from "../platform-governance-db";
import { getRoleMemberships } from "../roles-db";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async (opts) => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

function roleProcedure(allowedRoles: Array<"teacher" | "school_admin">) {
  return protectedProcedure.use(async ({ ctx, getRawInput, next }) => {
    const memberships = await getRoleMemberships(ctx.user);
    const raw = (await getRawInput().catch(() => undefined)) as { schoolId?: unknown } | undefined;
    const requestedSchoolId = typeof raw?.schoolId === "string" ? raw.schoolId : null;
    const membership = memberships.find(
      (item) =>
        allowedRoles.some((role) => role === item.role) &&
        (!requestedSchoolId || item.schoolId === requestedSchoolId),
    );
    if (!membership) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك الدور المطلوب لتنفيذ هذا الإجراء." });
    }
    return next({ ctx: { ...ctx, membership } });
  });
}

/**
 * حارس صلاحيات مرتبط بـ `input.schoolId` يدعم:
 * 1) أدوار إدارة المدرسة الافتراضية،
 * 2) الأدوار المخصصة (`school_custom_roles`)،
 * 3) التفويضات المقيدة النشطة (`permission_delegations`) للمعلمين ورؤساء الأقسام.
 */
export function schoolScopedProcedure(module: RbacModule, action: RbacAction) {
  return protectedProcedure.use(async ({ ctx, getRawInput, next }) => {
    const raw = (await getRawInput().catch(() => undefined)) as { schoolId?: unknown } | undefined;
    const schoolId = typeof raw?.schoolId === "string" ? raw.schoolId : null;
    if (!schoolId) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "معرّف المدرسة مطلوب لتنفيذ هذه العملية." });
    }
    const actorId = await ensureNotificationUser(ctx.user);
    const allowed = await checkSchoolModulePermission(actorId, schoolId, module, action);
    if (!allowed) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "لا تملك الصلاحية أو التفويض المطلوب لتنفيذ هذا الإجراء في هذه المدرسة.",
      });
    }
    return next({ ctx: { ...ctx, actorId, scopedSchoolId: schoolId } });
  });
}

export const schoolAdminProcedure = roleProcedure(["school_admin"]);
export const teacherProcedure = roleProcedure(["teacher"]);

export const adminProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
