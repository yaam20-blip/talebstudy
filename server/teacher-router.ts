import { z } from "zod";
import { router, teacherProcedure } from "./_core/trpc";
import {
  listTeacherClasses,
  listTeacherSchools,
  listTeacherStudents,
  listTeacherSubjects,
} from "./teacher-db";
import {
  checkClassHomeworkLoad,
  convertLessonPrepToExecutedLesson,
  deleteTeacherLessonPrep,
  getTeacherCurriculumAndReports,
  getTeacherSmartDashboard,
  listTeacherLessonPreps,
  runTeacherAiAssistant,
  toggleTeacherTaskPublish,
  upsertTeacherLessonPrep,
} from "./teacher-workspace-db";

const uuid = z.string().uuid();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ يجب أن يكون بصيغة YYYY-MM-DD");
const classInput = z.object({ schoolId: uuid, classId: uuid });

export const teacherRouter = router({
  schools: teacherProcedure.query(({ ctx }) => listTeacherSchools(ctx.user)),
  classes: teacherProcedure
    .input(z.object({ schoolId: uuid }))
    .query(({ ctx, input }) => listTeacherClasses(ctx.user, input.schoolId)),
  subjects: teacherProcedure
    .input(classInput)
    .query(({ ctx, input }) => listTeacherSubjects(ctx.user, input)),
  students: teacherProcedure
    .input(classInput)
    .query(({ ctx, input }) => listTeacherStudents(ctx.user, input)),

  /* لوحة المعلم الذكية + التقويم + الجدول الأسبوعي */
  dashboard: teacherProcedure
    .input(z.object({ date: dateStr.optional(), schoolId: uuid.optional() }).optional())
    .query(({ ctx, input }) => getTeacherSmartDashboard(ctx.user, input)),

  /* التوزيع الذكي للواجبات: فحص حمل الصف في التاريخ المختار */
  checkClassLoad: teacherProcedure
    .input(
      z.object({
        schoolId: uuid,
        classId: uuid,
        targetDate: dateStr,
        estimatedMinutes: z.number().int().min(5).max(600).optional(),
      }),
    )
    .query(({ ctx, input }) => checkClassHomeworkLoad(ctx.user, input)),

  /* نشر مسودة أو إلغاء نشر مهمة */
  toggleTaskPublish: teacherProcedure
    .input(
      z.object({
        taskId: uuid,
        publishStatus: z.enum(["draft", "published", "unpublished"]),
      }),
    )
    .mutation(({ ctx, input }) => toggleTeacherTaskPublish(ctx.user, input)),

  /* دفتر التحضير الإلكتروني + تحويل التحضير إلى درس منفّذ */
  listPreps: teacherProcedure
    .input(
      z
        .object({
          schoolId: uuid.optional(),
          classId: uuid.optional(),
          subjectId: uuid.optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => listTeacherLessonPreps(ctx.user, input)),

  upsertPrep: teacherProcedure
    .input(
      z.object({
        id: uuid.optional(),
        schoolId: uuid,
        classId: uuid,
        subjectId: uuid,
        slotId: uuid.optional().nullable(),
        prepDate: dateStr,
        unitNumber: z.string().trim().max(32).optional().nullable(),
        unitName: z.string().trim().max(160).optional().nullable(),
        lessonNumber: z.string().trim().max(32).optional().nullable(),
        lessonTitle: z.string().trim().min(2).max(200),
        objectives: z.string().max(2000).optional().nullable(),
        warmUp: z.string().max(1500).optional().nullable(),
        teachingAids: z.string().max(1500).optional().nullable(),
        strategies: z.string().max(1500).optional().nullable(),
        explanationSteps: z.string().max(4000).optional().nullable(),
        assessmentQuestions: z.string().max(2000).optional().nullable(),
        homeworkPlan: z.string().max(2000).optional().nullable(),
        attachmentUrl: z.string().trim().max(1000).optional().nullable(),
        status: z.enum(["draft", "ready"]).optional(),
      }),
    )
    .mutation(({ ctx, input }) => upsertTeacherLessonPrep(ctx.user, input)),

  deletePrep: teacherProcedure
    .input(z.object({ prepId: uuid }))
    .mutation(({ ctx, input }) => deleteTeacherLessonPrep(ctx.user, input)),

  convertPrepToLesson: teacherProcedure
    .input(
      z.object({
        prepId: uuid,
        slotId: uuid.optional().nullable(),
        lessonDate: dateStr.optional(),
        executionState: z
          .enum(["not_taught", "partially_taught", "fully_taught", "needs_continuation"])
          .optional(),
        approveHomework: z.boolean().optional(),
        homeworkEstimatedMinutes: z.number().int().min(5).max(300).optional(),
        enableCumulativeReview: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) => convertLessonPrepToExecutedLesson(ctx.user, input)),

  /* متابعة المنهج والتقارير اليومية/الأسبوعية/الشهرية */
  curriculumAndReports: teacherProcedure
    .input(
      z
        .object({
          schoolId: uuid.optional(),
          classId: uuid.optional(),
          subjectId: uuid.optional(),
          period: z.enum(["daily", "weekly", "monthly"]).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => getTeacherCurriculumAndReports(ctx.user, input)),

  /* مساعد المعلم الذكي */
  aiAssist: teacherProcedure
    .input(
      z.object({
        schoolId: uuid,
        classId: uuid,
        subjectId: uuid,
        lessonRecordId: uuid.optional().nullable(),
        lessonTitle: z.string().trim().max(200).optional().nullable(),
        tool: z.enum([
          "suggest_homework",
          "practice_questions",
          "mini_quiz",
          "class_activity",
          "lesson_summary",
          "support_analysis",
          "weekly_report",
        ]),
        customPrompt: z.string().trim().max(1000).optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => runTeacherAiAssistant(ctx.user, input)),
});
