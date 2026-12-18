import { z } from "zod";
import { HOMEWORK_CATEGORIES, LESSON_STATUSES } from "../shared/learning";
import { protectedProcedure, router, schoolAdminProcedure, teacherProcedure } from "./_core/trpc";
import {
  addTeacherFeedback,
  applyStudentReschedule,
  clearStudentReschedule,
  deleteTimetableSlot,
  getParentDashboard,
  getSchedulePreferences,
  getSmartDailyStudyPlan,
  getStudentDashboardSummary,
  getTeacherTaskTracking,
  getTodayTimetable,
  listLessonReviewActivities,
  listSchoolTimetable,
  recordAndApproveLesson,
  recordStudySession,
  setDailyStudyGoal,
  setReviewActivityApproval,
  suggestStudentReschedule,
  updateSchedulePreferences,
  upsertTimetableSlot,
} from "./learning-db";

const uuid = z.string().uuid();
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "الوقت يجب أن يكون بصيغة HH:MM");
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ يجب أن يكون بصيغة YYYY-MM-DD");

const SAFE_INTERNAL_UPLOAD_PATH =
  /^\/api\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const safeAttachmentUrl = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (value) => {
      if (!value) return true;
      if (SAFE_INTERNAL_UPLOAD_PATH.test(value)) return true;
      try {
        const parsed = new URL(value);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "رابط المرفق يجب أن يبدأ بـ https:// أو http:// أو يكون مرفقًا مرفوعًا." },
  )
  .optional()
  .nullable();

export const learningRouter = router({
  /* إدارة الجداول (الإدارة) */
  listSchoolTimetable: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        classId: uuid.optional(),
        dayOfWeek: z.number().int().min(0).max(6).optional(),
      }),
    )
    .query(({ ctx, input }) => listSchoolTimetable(ctx.user, input)),

  upsertTimetableSlot: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        classId: uuid,
        subjectId: uuid,
        teacherOpenId: z.string().trim().min(2).max(128),
        dayOfWeek: z.number().int().min(0).max(6),
        periodNumber: z.number().int().min(1).max(12),
        startTime: hhmm,
        endTime: hhmm,
        room: z.string().trim().max(64).optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => upsertTimetableSlot(ctx.user, input)),

  deleteTimetableSlot: schoolAdminProcedure
    .input(z.object({ schoolId: uuid, slotId: uuid }))
    .mutation(({ ctx, input }) => deleteTimetableSlot(ctx.user, input)),

  /* جدول الحصص اليومي حسب الدور */
  todayTimetable: protectedProcedure
    .input(
      z
        .object({
          date: dateStr.optional(),
          dayOfWeek: z.number().int().min(0).max(6).optional(),
          schoolId: uuid.optional(),
          asRole: z.enum(["teacher", "student", "parent", "school_admin"]).optional(),
          studentId: uuid.optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => getTodayTimetable(ctx.user, input)),

  /* تسجيل الدرس واعتماده -> إنشاء المهمة المنزلية + الأنشطة + المراجعة التراكمية */
  recordAndApproveLesson: teacherProcedure
    .input(
      z.object({
        slotId: uuid,
        lessonDate: dateStr.optional(),
        status: z.enum(LESSON_STATUSES).optional(),
        unitNumber: z.string().trim().max(32).optional().nullable(),
        unitName: z.string().trim().max(160).optional().nullable(),
        lessonNumber: z.string().trim().max(32).optional().nullable(),
        lessonTitle: z.string().trim().min(2).max(200),
        lessonTopic: z.string().trim().min(2).max(400),
        pagesRef: z.string().trim().max(120).optional().nullable(),
        keyPoints: z.array(z.string().trim().min(1).max(200)).max(12).optional(),
        homeworkInstructions: z.string().trim().max(2000).optional().nullable(),
        homeworkCategory: z.enum(HOMEWORK_CATEGORIES).optional(),
        homeworkPriority: z.enum(["عالية", "متوسطة", "منخفضة"]).optional(),
        homeworkEstimatedMinutes: z.number().int().min(5).max(600).optional(),
        homeworkDueAt: z.coerce.date().optional().nullable(),
        executionState: z.enum(["not_taught", "partially_taught", "fully_taught", "needs_continuation"]).optional(),
        teacherNotes: z.string().trim().max(2000).optional().nullable(),
        attachmentUrl: safeAttachmentUrl,
        approve: z.boolean(),
        autoApproveActivities: z.boolean().optional(),
        enableCumulativeReview: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) => recordAndApproveLesson(ctx.user, input)),

  /* أنشطة المراجعة المرتبطة بموضوع الدرس */
  reviewActivities: protectedProcedure
    .input(z.object({ lessonRecordId: uuid }))
    .query(({ ctx, input }) => listLessonReviewActivities(ctx.user, input)),

  setReviewActivityApproval: teacherProcedure
    .input(
      z.object({
        activityId: uuid,
        approved: z.boolean(),
        prompt: z.string().trim().min(2).max(600).optional(),
        answer: z.string().trim().min(1).max(1000).optional(),
      }),
    )
    .mutation(({ ctx, input }) => setReviewActivityApproval(ctx.user, input)),

  /* مؤقت المذاكرة وملخص لوحة الطالب */
  recordStudySession: protectedProcedure
    .input(
      z.object({
        taskId: uuid,
        startedAt: z.coerce.date(),
        endedAt: z.coerce.date().optional(),
        durationSeconds: z.number().int().min(0).max(12 * 3600),
        markCompleted: z.boolean(),
        attachmentUrl: safeAttachmentUrl,
      }),
    )
    .mutation(({ ctx, input }) => recordStudySession(ctx.user, input)),

  setDailyStudyGoal: protectedProcedure
    .input(z.object({ dailyGoalMinutes: z.number().int().min(10).max(600) }))
    .mutation(({ ctx, input }) => setDailyStudyGoal(ctx.user, input.dailyGoalMinutes)),

  studentSummary: protectedProcedure.query(({ ctx }) => getStudentDashboardSummary(ctx.user)),

  /* متابعة المعلم والتغذية الراجعة */
  teacherTaskTracking: teacherProcedure
    .input(z.object({ taskId: uuid }))
    .query(({ ctx, input }) => getTeacherTaskTracking(ctx.user, input)),

  addTeacherFeedback: teacherProcedure
    .input(
      z.object({
        taskId: uuid,
        studentId: uuid,
        feedback: z.string().trim().min(2).max(1000),
        score: z.number().min(0).max(1000).optional().nullable(),
        returnForRevision: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) => addTeacherFeedback(ctx.user, input)),

  /* لوحة متابعة ولي الأمر */
  parentDashboard: protectedProcedure
    .input(z.object({ date: dateStr.optional() }).optional())
    .query(({ ctx, input }) => getParentDashboard(ctx.user, input)),

  /* محرك الجدولة اليومية الذكية وتفضيلات روتين الطالب */
  getSchedulePreferences: protectedProcedure.query(({ ctx }) => getSchedulePreferences(ctx.user)),

  updateSchedulePreferences: protectedProcedure
    .input(
      z.object({
        schoolEndTime: hhmm.optional(),
        lunchRestMinutes: z.number().int().min(0).max(180).optional(),
        sleepTime: hhmm.optional(),
        eveningBreakStart: hhmm.optional(),
        eveningBreakMinutes: z.number().int().min(0).max(120).optional(),
        maxSessionMinutes: z.number().int().min(20).max(60).optional(),
        shortBreakMinutes: z.number().int().min(5).max(30).optional(),
        maxDailyStudyMinutes: z.number().int().min(30).max(360).optional(),
      }),
    )
    .mutation(({ ctx, input }) => updateSchedulePreferences(ctx.user, input)),

  dailyStudyPlan: protectedProcedure
    .input(
      z
        .object({
          date: dateStr.optional(),
          studentId: uuid.optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => getSmartDailyStudyPlan(ctx.user, input)),

  /* إعادة الجدولة الشخصية الآمنة للطالب (منفصلة عن مواعيد المعلم الرسمية) */
  suggestReschedule: protectedProcedure
    .input(z.object({ taskId: uuid }))
    .query(({ ctx, input }) => suggestStudentReschedule(ctx.user, input)),

  applyReschedule: protectedProcedure
    .input(
      z.object({
        taskId: uuid,
        plannedDate: dateStr,
        plannedStartTime: hhmm,
        plannedEndTime: hhmm,
        status: z.enum(["rescheduled", "deferred"]).optional(),
        reason: z.string().trim().max(300).optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => applyStudentReschedule(ctx.user, input)),

  clearReschedule: protectedProcedure
    .input(z.object({ taskId: uuid }))
    .mutation(({ ctx, input }) => clearStudentReschedule(ctx.user, input)),
});
