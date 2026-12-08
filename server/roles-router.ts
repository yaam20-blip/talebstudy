import { protectedProcedure, router } from "./_core/trpc";
import { getRoleMemberships, normalizeRole } from "./roles-db";

export const rolesRouter = router({
  profile: protectedProcedure.query(async ({ ctx }) => {
    const memberships = await getRoleMemberships(ctx.user);
    const roles = Array.from(new Set(memberships.map((membership) => normalizeRole(membership.role))));
    return {
      authenticated: true as const,
      roles,
      memberships,
      activeRole: roles[0] ?? null,
    };
  }),
});
