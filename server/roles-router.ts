import { protectedProcedure, router } from "./_core/trpc";
import { getUserPlatformContext } from "./platform-governance-db";
import { getRoleMemberships, normalizeRole } from "./roles-db";

export const rolesRouter = router({
  profile: protectedProcedure.query(async ({ ctx }) => {
    const [memberships, platformCtx] = await Promise.all([
      getRoleMemberships(ctx.user),
      getUserPlatformContext(ctx.user),
    ]);
    const roles = Array.from(new Set(memberships.map((membership) => normalizeRole(membership.role))));
    return {
      authenticated: true as const,
      roles,
      memberships,
      activeRole: roles[0] ?? null,
      platformRole: platformCtx.platformRole,
      platformCapabilities: platformCtx.capabilities,
      mfaEnabled: platformCtx.mfaEnabled,
    };
  }),
});
