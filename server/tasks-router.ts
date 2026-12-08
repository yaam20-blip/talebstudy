import { z } from "zod";
import { protectedProcedure, router, schoolAdminProcedure, teacherProcedure } from "./_core/trpc";
import { createTask, listTasksForUser, updateTaskProgress } from "./tasks-db";

const uuid = z.string().uuid();
const schoolIdInput = z.object({ schoolId: uuid.optional() });

export const tasksRouter = router({
  myTasks: protectedProcedure.input(schoolIdInput.optional()).query(({ ctx, input }) => listTasksForUser(ctx.user, input?.schoolId)),
  create: teacherProcedure.input(z.object({
    schoolId: uuid,
    classId: uuid.optional(),
    subjectId: uuid.optional(),
    title: z.string().trim().min(2).max(200),
    type: z.enum(["درس", "واجب", "امتحان"]),
    description: z.string().max(2000).optional(),
    dueAt: z.coerce.date().optional(),
    priority: z.enum(["عالية", "متوسطة", "منخفضة"]).optional(),
    studentIds: z.array(z.string().min(2).max(128)).max(500),
  })).mutation(({ ctx, input }) => createTask(ctx.user, input)),
  createAsAdmin: schoolAdminProcedure.input(z.object({
    schoolId: uuid,
    classId: uuid.optional(),
    subjectId: uuid.optional(),
    title: z.string().trim().min(2).max(200),
    type: z.enum(["درس", "واجب", "امتحان"]),
    description: z.string().max(2000).optional(),
    dueAt: z.coerce.date().optional(),
    priority: z.enum(["عالية", "متوسطة", "منخفضة"]).optional(),
    studentIds: z.array(z.string().min(2).max(128)).max(500),
  })).mutation(({ ctx, input }) => createTask(ctx.user, input)),
  updateProgress: protectedProcedure.input(z.object({ taskId: uuid, status: z.enum(["not_started", "in_progress", "completed"]), minutesSpent: z.number().int().min(0).max(24 * 60).optional() })).mutation(({ ctx, input }) => updateTaskProgress(ctx.user, input)),
});
