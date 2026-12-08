import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "../../shared/const.js";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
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
  return protectedProcedure.use(async ({ ctx, next }) => {
    const memberships = await getRoleMemberships(ctx.user);
    const membership = memberships.find((item) => allowedRoles.some((role) => role === item.role));
    if (!membership) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك الدور المطلوب لتنفيذ هذا الإجراء." });
    }
    return next({ ctx: { ...ctx, membership } });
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
