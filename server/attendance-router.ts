import { z } from "zod";
import { ATTENDANCE_STATUSES } from "../shared/learning";
import {
  getSlotAttendance,
  getStudentAttendanceSummary,
  recordSlotAttendance,
} from "./attendance-db";
import { protectedProcedure, router, teacherProcedure } from "./_core/trpc";

const uuid = z.string().uuid();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ يجب أن يكون بصيغة YYYY-MM-DD");

export const attendanceRouter = router({
  slotSheet: teacherProcedure
    .input(z.object({ slotId: uuid, lessonDate: dateStr.optional() }))
    .query(({ ctx, input }) => getSlotAttendance(ctx.user, input)),

  recordSlot: teacherProcedure
    .input(
      z.object({
        slotId: uuid,
        lessonDate: dateStr.optional(),
        createMakeupTasks: z.boolean().optional(),
        records: z
          .array(
            z.object({
              studentId: uuid,
              status: z.enum(ATTENDANCE_STATUSES),
              note: z.string().trim().max(300).optional().nullable(),
            }),
          )
          .min(1)
          .max(120),
      }),
    )
    .mutation(({ ctx, input }) => recordSlotAttendance(ctx.user, input)),

  studentSummary: protectedProcedure
    .input(
      z
        .object({
          studentId: uuid.optional(),
          days: z.number().int().min(7).max(90).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => getStudentAttendanceSummary(ctx.user, input)),
});
