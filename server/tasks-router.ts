import { z } from "zod";
import { protectedProcedure, router, schoolAdminProcedure, teacherProcedure } from "./_core/trpc";
import { createTask, deleteTask, listTasksForUser, updateTask, updateTaskProgress } from "./tasks-db";

const uuid = z.string().uuid();
const listTasksInput = z.object({
  schoolId: uuid.optional(),
  asRole: z.enum(["teacher", "student", "parent", "school_admin"]).optional(),
  limit: z.number().int().min(1).max(200).optional(),
  offset: z.number().int().min(0).max(10_000).optional(),
});

const taskInput = z.object({
  schoolId: uuid,
  classId: uuid.optional(),
  subjectId: uuid.optional(),
  title: z.string().trim().min(2).max(200),
  type: z.enum(["درس", "واجب", "امتحان"]),
  description: z.string().max(2000).optional(),
  unitNumber: z.string().trim().max(32).optional().nullable(),
  unitName: z.string().trim().max(160).optional().nullable(),
  lessonNumber: z.string().trim().max(32).optional().nullable(),
  lessonTitle: z.string().trim().max(200).optional().nullable(),
  dueAt: z.coerce.date().optional(),
  estimatedMinutes: z.number().int().min(5).max(600).optional(),
  priority: z.enum(["عالية", "متوسطة", "منخفضة"]).optional(),
  studentIds: z.array(z.string().min(2).max(128)).min(1).max(500),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const tasksRouter = router({
  myTasks: protectedProcedure.input(listTasksInput.optional()).query(({ ctx, input }) =>
    listTasksForUser(ctx.user, input?.schoolId, input?.asRole, { limit: input?.limit, offset: input?.offset }),
  ),
  create: teacherProcedure.input(taskInput).mutation(({ ctx, input }) => createTask(ctx.user, input)),
  createAsAdmin: schoolAdminProcedure.input(taskInput).mutation(({ ctx, input }) => createTask(ctx.user, input)),
  updateProgress: protectedProcedure.input(z.object({
    taskId: uuid,
    status: z.enum(["not_started", "in_progress", "completed"]),
    minutesSpent: z.number().int().min(0).max(24 * 60).optional(),
  })).mutation(({ ctx, input }) => updateTaskProgress(ctx.user, input)),
  update: protectedProcedure.input(z.object({
    taskId: uuid,
    title: z.string().trim().min(2).max(200).optional(),
    type: z.enum(["درس", "واجب", "امتحان"]).optional(),
    description: z.string().max(2000).nullable().optional(),
    unitNumber: z.string().trim().max(32).nullable().optional(),
    unitName: z.string().trim().max(160).nullable().optional(),
    lessonNumber: z.string().trim().max(32).nullable().optional(),
    lessonTitle: z.string().trim().max(200).nullable().optional(),
    dueAt: z.coerce.date().nullable().optional(),
    estimatedMinutes: z.number().int().min(5).max(600).optional(),
    priority: z.enum(["عالية", "متوسطة", "منخفضة"]).optional(),
  })).mutation(({ ctx, input }) => updateTask(ctx.user, input)),
  delete: protectedProcedure.input(z.object({ taskId: uuid })).mutation(({ ctx, input }) => deleteTask(ctx.user, input)),
});
