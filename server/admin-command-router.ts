import { z } from "zod";
import { router, schoolAdminProcedure } from "./_core/trpc";
import {
  askAdminSmartAssistant,
  createAdminFollowUpAction,
  createSchoolAnnouncement,
  getAdminCommandOverview,
  getAdminStudentsAndParents,
  getAdminTasksAndExamsHub,
  getAdminTeachersAndCurriculum,
  listAdminFollowUpActions,
  listSchoolAnnouncements,
  updateAdminFollowUpAction,
  updateAdminSubRole,
} from "./admin-command-db";

const uuid = z.string().uuid();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ بصيغة YYYY-MM-DD");

export const adminCommandRouter = router({
  overview: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        date: dateStr.optional(),
        classId: uuid.optional(),
        subjectId: uuid.optional(),
        teacherId: uuid.optional(),
      }),
    )
    .query(({ ctx, input }) => getAdminCommandOverview(ctx.user, input)),

  teachersAndCurriculum: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        classId: uuid.optional(),
        subjectId: uuid.optional(),
        teacherId: uuid.optional(),
      }),
    )
    .query(({ ctx, input }) => getAdminTeachersAndCurriculum(ctx.user, input)),

  studentsAndParents: schoolAdminProcedure
    .input(z.object({ schoolId: uuid, classId: uuid.optional() }))
    .query(({ ctx, input }) => getAdminStudentsAndParents(ctx.user, input)),

  tasksAndExams: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        date: dateStr.optional(),
        classId: uuid.optional(),
        subjectId: uuid.optional(),
        teacherId: uuid.optional(),
      }),
    )
    .query(({ ctx, input }) => getAdminTasksAndExamsHub(ctx.user, input)),

  listActions: schoolAdminProcedure
    .input(z.object({ schoolId: uuid }))
    .query(({ ctx, input }) => listAdminFollowUpActions(ctx.user, input)),

  createAction: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        alertType: z.string().trim().max(48).optional(),
        severity: z.enum(["low", "medium", "high", "critical"]).optional(),
        title: z.string().trim().min(2).max(220),
        description: z.string().max(2000).optional().nullable(),
        targetType: z.enum(["school", "teacher", "class", "student", "subject", "timetable"]).optional(),
        targetId: uuid.optional().nullable(),
        targetLabel: z.string().trim().max(180).optional().nullable(),
        assignedToName: z.string().trim().max(160).optional().nullable(),
        requiredAction: z.string().max(1500).optional().nullable(),
        dueDate: dateStr.optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => createAdminFollowUpAction(ctx.user, input)),

  updateAction: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        actionId: uuid,
        status: z.enum(["open", "in_progress", "resolved", "closed"]).optional(),
        teacherResponse: z.string().max(2000).optional().nullable(),
        resolutionNote: z.string().max(2000).optional().nullable(),
        assignedToName: z.string().trim().max(160).optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => updateAdminFollowUpAction(ctx.user, input)),

  listAnnouncements: schoolAdminProcedure
    .input(z.object({ schoolId: uuid }))
    .query(({ ctx, input }) => listSchoolAnnouncements(ctx.user, input)),

  createAnnouncement: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        title: z.string().trim().min(2).max(220),
        body: z.string().trim().min(2).max(4000),
        audienceType: z.enum(["all", "class", "teachers", "parents", "students"]),
        targetClassId: uuid.optional().nullable(),
        publishDate: dateStr.optional().nullable(),
        expiresAt: dateStr.optional().nullable(),
        attachmentUrl: z.string().trim().max(1000).optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => createSchoolAnnouncement(ctx.user, input)),

  updateSubRole: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        targetUserId: uuid,
        subRole: z.enum([
          "principal",
          "vice_principal",
          "supervisor",
          "student_affairs",
          "exams_officer",
          "timetable_officer",
        ]),
      }),
    )
    .mutation(({ ctx, input }) => updateAdminSubRole(ctx.user, input)),

  aiAssistant: schoolAdminProcedure
    .input(
      z.object({
        schoolId: uuid,
        date: dateStr.optional(),
        question: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(({ ctx, input }) => askAdminSmartAssistant(ctx.user, input)),
});
