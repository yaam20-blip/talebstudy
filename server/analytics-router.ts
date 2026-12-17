import { z } from "zod";
import { getSchoolExecutiveReport, getStudentAnalyticsReport } from "./analytics-db";
import { protectedProcedure, router, schoolAdminProcedure } from "./_core/trpc";

const uuid = z.string().uuid();

export const analyticsRouter = router({
  schoolReport: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        days: z.number().int().min(7).max(90).optional(),
      }),
    )
    .query(({ ctx, input }) => getSchoolExecutiveReport(ctx.user, input)),

  studentReport: protectedProcedure
    .input(
      z
        .object({
          studentId: uuid.optional(),
          days: z.number().int().min(7).max(90).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => getStudentAnalyticsReport(ctx.user, input)),
});
