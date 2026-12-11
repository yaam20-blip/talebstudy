import { z } from "zod";
import { protectedProcedure, router, teacherProcedure } from "./_core/trpc";
import {
  createWeeklyExam,
  EXAM_QUESTION_TYPES,
  getExamDetails,
  getExamResultsReport,
  gradeExamAttempt,
  listApprovedLessonsForExam,
  listMyExams,
  startExamAttempt,
  submitExamAttempt,
} from "./exams-db";

const uuid = z.string().uuid();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const examsRouter = router({
  approvedLessons: teacherProcedure
    .input(
      z.object({
        schoolId: uuid,
        classId: uuid,
        subjectId: uuid,
        daysBack: z.number().int().min(1).max(60).optional(),
      }),
    )
    .query(({ ctx, input }) => listApprovedLessonsForExam(ctx.user, input)),

  create: teacherProcedure
    .input(
      z.object({
        schoolId: uuid,
        classId: uuid,
        subjectId: uuid,
        title: z.string().trim().min(2).max(200),
        weekStart: dateStr.optional(),
        weekEnd: dateStr.optional(),
        lessonRecordIds: z.array(uuid).min(1).max(30),
        durationMinutes: z.number().int().min(5).max(180).optional(),
        scheduledAt: z.coerce.date().optional().nullable(),
        passPercent: z.number().int().min(1).max(100).optional(),
        customQuestions: z
          .array(
            z.object({
              lessonRecordId: uuid.optional().nullable(),
              topicLabel: z.string().trim().max(180).optional().nullable(),
              questionType: z.enum(EXAM_QUESTION_TYPES),
              prompt: z.string().trim().min(2).max(1000),
              options: z.array(z.string().trim().min(1).max(250)).max(6).optional().nullable(),
              correctAnswer: z.string().trim().max(500).optional().nullable(),
              points: z.number().int().min(1).max(50).optional(),
            }),
          )
          .max(30)
          .optional(),
      }),
    )
    .mutation(({ ctx, input }) => createWeeklyExam(ctx.user, input)),

  list: protectedProcedure
    .input(
      z
        .object({
          asRole: z.enum(["teacher", "student", "parent", "school_admin"]).optional(),
          schoolId: uuid.optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => listMyExams(ctx.user, input)),

  details: protectedProcedure
    .input(z.object({ examId: uuid }))
    .query(({ ctx, input }) => getExamDetails(ctx.user, input.examId)),

  startAttempt: protectedProcedure
    .input(z.object({ examId: uuid }))
    .mutation(({ ctx, input }) => startExamAttempt(ctx.user, input.examId)),

  submitAttempt: protectedProcedure
    .input(
      z.object({
        examId: uuid,
        answers: z.record(z.string(), z.string().max(4000)),
      }),
    )
    .mutation(({ ctx, input }) => submitExamAttempt(ctx.user, input)),

  gradeAttempt: teacherProcedure
    .input(
      z.object({
        attemptId: uuid,
        manualScore: z.number().int().min(0).max(500),
        teacherNote: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(({ ctx, input }) => gradeExamAttempt(ctx.user, input)),

  report: teacherProcedure
    .input(z.object({ examId: uuid }))
    .query(({ ctx, input }) => getExamResultsReport(ctx.user, input.examId)),
});
