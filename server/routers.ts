import {
  getSessionCookieName,
  getSessionCookieOptions,
} from "./_core/cookies";
import { sdk } from "./_core/sdk";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { deleteUserAccount } from "./db";
import { notificationRouter } from "./notification-router";
import { rolesRouter } from "./roles-router";
import { schoolRouter } from "./school-router";
import { membershipRouter } from "./membership-router";
import { tasksRouter } from "./tasks-router";
import { teacherRouter } from "./teacher-router";
import { auditRouter } from "./audit-router";
import { learningRouter } from "./learning-router";
import { examsRouter } from "./exams-router";
import { attendanceRouter } from "./attendance-router";
import { analyticsRouter } from "./analytics-router";
import { libraryRouter } from "./library-router";
import { aiTutorRouter } from "./ai-tutor-router";
import { adminCommandRouter } from "./admin-command-router";
import { userManagementRouter } from "./user-management-router";
import { platformGovernanceRouter } from "./platform-governance-router";
import { liveClassroomRouter } from "./live-classroom-router";

export const appRouter = router({
  // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  notifications: notificationRouter,
  roles: rolesRouter,
  school: schoolRouter,
  memberships: membershipRouter,
  tasks: tasksRouter,
  teacher: teacherRouter,
  audit: auditRouter,
  learning: learningRouter,
  exams: examsRouter,
  attendance: attendanceRouter,
  analytics: analyticsRouter,
  library: libraryRouter,
  aiTutor: aiTutorRouter,
  adminCommand: adminCommandRouter,
  userManagement: userManagementRouter,
  platform: platformGovernanceRouter,
  liveClassroom: liveClassroomRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      await sdk.revokeRequestSession(ctx.req).catch(() => undefined);
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(getSessionCookieName(ctx.req), {
        ...cookieOptions,
        maxAge: -1,
      });
      return {
        success: true,
      } as const;
    }),
    deleteAccount: protectedProcedure.mutation(async ({ ctx }) => {
      await sdk.revokeRequestSession(ctx.req).catch(() => undefined);
      const result = await deleteUserAccount(ctx.user.openId);
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(getSessionCookieName(ctx.req), {
        ...cookieOptions,
        maxAge: -1,
      });
      return result;
    }),
  }),
});

export type AppRouter = typeof appRouter;
