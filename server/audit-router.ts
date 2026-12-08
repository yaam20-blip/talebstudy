import { z } from "zod";

import { schoolAdminProcedure, router } from "./_core/trpc";
import { listAuditLogs } from "./audit-db";

export const auditRouter = router({
  list: schoolAdminProcedure
    .input(
      z.object({
        schoolId: z.string().uuid(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).max(10_000).optional(),
      }),
    )
    .query(({ ctx, input }) => listAuditLogs(ctx.user, input)),
});
