import { z } from "zod";
import { safeUrlString } from "./_core/safe-url";
import { getLiveKitConfig, mintLiveKitAccessToken } from "./_core/livekit-token";
import { protectedProcedure, router } from "./_core/trpc";
import { issueLiveWsTicket } from "./live-classroom-broker";
import { ensureNotificationUser } from "./notifications-db";
import {
  appendWhiteboardOpByUserId,
  closeLivePoll,
  createLivePoll,
  createLiveSession,
  endLiveSession,
  getLiveRoomState,
  getWebRtcIceServers,
  grantStudentMicByUserId,
  listLiveSessionsForStudent,
  listLiveSessionsForTeacher,
  recordAttendanceHeartbeatByUserId,
  sendLiveChatMessageByUserId,
  setHandRaisedByUserId,
  setStudentWhiteboardPermissionByUserId,
  shareSessionFile,
  startLiveSession,
  switchOrAddWhiteboardPageByUserId,
  syncSessionFilePageByUserId,
  toggleLiveChatByUserId,
  updateRecordingStateByUserId,
  verifySessionAccess,
  voteLivePoll,
} from "./live-classroom-db";
import {
  cancelLiveSession,
  createHomeworkFromLiveSession,
  generatePostClassAiSummary,
  getAdminLiveOverview,
  getLiveSessionReport,
  listLiveSessionsForParent,
  updateLiveSessionPolicy,
} from "./live-classroom-enterprise-db";

const uuid = z.string().uuid();

const wbOpTypeEnum = z.enum([
  "stroke",
  "highlighter",
  "line",
  "rect",
  "circle",
  "triangle",
  "arrow",
  "text",
  "equation",
  "image",
  "move_element",
  "erase_partial",
  "clear_page",
  "undo",
  "redo",
]);

export const liveClassroomRouter = router({
  listForTeacher: protectedProcedure.query(({ ctx }) => listLiveSessionsForTeacher(ctx.user)),
  listForStudent: protectedProcedure.query(({ ctx }) => listLiveSessionsForStudent(ctx.user)),

  createSession: protectedProcedure
    .input(
      z.object({
        schoolId: uuid,
        classId: uuid,
        subjectId: uuid,
        timetableSlotId: uuid.nullable().optional(),
        lessonRecordId: uuid.nullable().optional(),
        unitNumber: z.string().max(32).optional(),
        lessonNumber: z.string().max(32).optional(),
        lessonTitle: z.string().max(200).optional(),
        title: z.string().trim().min(2).max(200),
        description: z.string().max(1000).optional(),
        scheduledStart: z.string().optional(),
        durationMinutes: z.number().int().min(10).max(240).optional(),
        startNow: z.boolean().optional(),
        allowedStudentIds: z.array(uuid).nullable().optional(),
      }),
    )
    .mutation(({ ctx, input }) => createLiveSession(ctx.user, input)),

  startSession: protectedProcedure
    .input(z.object({ sessionId: uuid }))
    .mutation(({ ctx, input }) => startLiveSession(ctx.user, input)),

  endSession: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        recordingUrl: safeUrlString(1000).nullable().optional(),
        recordingDurationSec: z.number().int().min(0).max(36000).optional(),
      }),
    )
    .mutation(({ ctx, input }) => endLiveSession(ctx.user, input)),

  roomState: protectedProcedure
    .input(z.object({ sessionId: uuid }))
    .query(({ ctx, input }) => getLiveRoomState(ctx.user, input)),

  // إصدار تذكرة WebSocket قصيرة العمر لمرة واحدة (30 ثانية) لحماية الجلسات من سجلات URL (AUD-07)
  issueWsTicket: protectedProcedure
    .input(z.object({ sessionId: uuid }))
    .mutation(async ({ ctx, input }) => {
      const access = await verifySessionAccess(ctx.user, input.sessionId);
      return issueLiveWsTicket(access.userId, access.session.id);
    }),

  // إصدار تذكرة LiveKit SFU موقّعة بصلاحيات الغرفة والدور (AUD-03) مع رجوع تلقائي لـ WebRTC P2P
  issueLiveKitToken: protectedProcedure
    .input(z.object({ sessionId: uuid }))
    .mutation(async ({ ctx, input }) => {
      const access = await verifySessionAccess(ctx.user, input.sessionId);
      const canPublish =
        access.role !== "student" || access.session.studentMicUserId === access.userId;
      const roomName = `masari-session-${access.session.id}`;
      const lk = getLiveKitConfig();
      if (!lk) {
        return {
          transport: "webrtc_p2p" as const,
          livekitUrl: null,
          roomName,
          token: null,
          canPublish,
          iceServers: getWebRtcIceServers(),
        };
      }
      const token = mintLiveKitAccessToken({
        identity: access.userId,
        name: access.userName,
        roomName,
        canPublish,
        canSubscribe: true,
        canPublishData: true,
        metadata: { role: access.role, sessionId: access.session.id },
        apiKey: lk.apiKey,
        apiSecret: lk.apiSecret,
      });
      return {
        transport: "livekit_sfu" as const,
        livekitUrl: lk.publicUrl,
        roomName,
        token,
        canPublish,
        iceServers: getWebRtcIceServers(),
      };
    }),

  appendWhiteboardOp: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        pageIndex: z.number().int().min(0).max(100),
        opId: z.string().min(2).max(64),
        opType: wbOpTypeEnum,
        payload: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return appendWhiteboardOpByUserId(userId, input);
    }),

  changePage: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        action: z.enum(["switch", "add"]),
        pageIndex: z.number().int().min(0).max(100).optional(),
        title: z.string().max(120).optional(),
        backgroundType: z.enum(["blank", "grid", "lined", "image", "pdf_page"]).optional(),
        backgroundUrl: safeUrlString(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return switchOrAddWhiteboardPageByUserId(userId, input);
    }),

  setStudentDraw: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        studentUserId: uuid.nullable(),
        durationMinutes: z.number().int().min(1).max(120).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return setStudentWhiteboardPermissionByUserId(userId, input);
    }),

  grantStudentMic: protectedProcedure
    .input(z.object({ sessionId: uuid, studentUserId: uuid.nullable() }))
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return grantStudentMicByUserId(userId, input);
    }),

  sendMessage: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        kind: z.enum(["chat", "question"]).default("chat"),
        body: z.string().trim().min(1).max(1500),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return sendLiveChatMessageByUserId(userId, input);
    }),

  toggleChat: protectedProcedure
    .input(z.object({ sessionId: uuid, enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return toggleLiveChatByUserId(userId, input);
    }),

  raiseHand: protectedProcedure
    .input(z.object({ sessionId: uuid, raised: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return setHandRaisedByUserId(userId, input);
    }),

  heartbeat: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        engaged: z.boolean(),
        deltaSeconds: z.number().int().min(1).max(60).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return recordAttendanceHeartbeatByUserId(userId, input);
    }),

  createPoll: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        question: z.string().trim().min(2).max(400),
        options: z.array(z.string().trim().min(1).max(160)).min(2).max(6),
        correctOptionIndex: z.number().int().min(0).max(5).nullable().optional(),
      }),
    )
    .mutation(({ ctx, input }) => createLivePoll(ctx.user, input)),

  votePoll: protectedProcedure
    .input(z.object({ sessionId: uuid, pollId: uuid, optionIndex: z.number().int().min(0).max(5) }))
    .mutation(({ ctx, input }) => voteLivePoll(ctx.user, input)),

  closePoll: protectedProcedure
    .input(z.object({ sessionId: uuid, pollId: uuid }))
    .mutation(({ ctx, input }) => closeLivePoll(ctx.user, input)),

  shareFile: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        title: z.string().trim().min(1).max(200),
        fileType: z.enum(["pdf", "image", "presentation"]),
        fileUrl: safeUrlString(2000).min(1),
        pageCount: z.number().int().min(1).max(500).optional(),
        setAsBoardPage: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) => shareSessionFile(ctx.user, input)),

  syncFilePage: protectedProcedure
    .input(z.object({ sessionId: uuid, fileId: uuid, currentPage: z.number().int().min(1).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return syncSessionFilePageByUserId(userId, input);
    }),

  updateRecording: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        consent: z.boolean(),
        status: z.enum(["none", "recording", "available"]),
        recordingUrl: safeUrlString(2000).nullable().optional(),
        durationSec: z.number().int().min(0).max(36000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = await ensureNotificationUser(ctx.user);
      return updateRecordingStateByUserId(userId, input);
    }),

  cancelSession: protectedProcedure
    .input(z.object({ sessionId: uuid, reason: z.string().max(400).optional() }))
    .mutation(({ ctx, input }) => cancelLiveSession(ctx.user, input)),

  adminOverview: protectedProcedure
    .input(z.object({ schoolId: uuid.optional() }).optional())
    .query(({ ctx, input }) => getAdminLiveOverview(ctx.user, input)),

  updatePolicy: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        recordingAllowed: z.boolean().optional(),
        studentInteractionAllowed: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) => updateLiveSessionPolicy(ctx.user, input)),

  sessionReport: protectedProcedure
    .input(z.object({ sessionId: uuid }))
    .query(({ ctx, input }) => getLiveSessionReport(ctx.user, input)),

  listForParent: protectedProcedure
    .input(z.object({ studentId: uuid.optional() }).optional())
    .query(({ ctx, input }) => listLiveSessionsForParent(ctx.user, input)),

  generateAiSummary: protectedProcedure
    .input(z.object({ sessionId: uuid }))
    .mutation(({ ctx, input }) => generatePostClassAiSummary(ctx.user, input)),

  createHomeworkFromSession: protectedProcedure
    .input(
      z.object({
        sessionId: uuid,
        title: z.string().trim().min(2).max(200),
        description: z.string().max(2000).optional(),
        executionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        durationMinutes: z.number().int().min(10).max(240).optional(),
        priority: z.enum(["عالية", "متوسطة", "منخفضة"]).optional(),
        publishStatus: z.enum(["draft", "published"]).optional(),
      }),
    )
    .mutation(({ ctx, input }) => createHomeworkFromLiveSession(ctx.user, input)),
});
