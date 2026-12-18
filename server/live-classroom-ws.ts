import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type { LiveWsClientMessage } from "../shared/live-classroom";
import { sdk } from "./_core/sdk";
import { acceptWebSocketUpgrade, attachWebSocketPath, rejectUpgrade } from "./_core/ws-server";
import {
  broadcastToLiveRoom,
  getOrCreateLiveRoom,
  removePeerFromLiveRoom,
  sendToUserInLiveRoom,
} from "./live-classroom-broker";
import {
  appendWhiteboardOpByUserId,
  broadcastPresenceSnapshot,
  grantStudentMicByUserId,
  markParticipantDisconnected,
  recordAttendanceHeartbeatByUserId,
  sendLiveChatMessageByUserId,
  setHandRaisedByUserId,
  setStudentWhiteboardPermissionByUserId,
  switchOrAddWhiteboardPageByUserId,
  syncSessionFilePageByUserId,
  toggleLiveChatByUserId,
  updateRecordingStateByUserId,
  verifySessionAccessByUserId,
} from "./live-classroom-db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

export function attachLiveClassroomWebSocket(server: Server) {
  attachWebSocketPath(server, "/ws/live-classroom", async (req: IncomingMessage, socket: Duplex) => {
    const parsedUrl = new URL(req.url ?? "/ws/live-classroom", "http://localhost");
    const sessionId = parsedUrl.searchParams.get("sessionId")?.trim() ?? "";
    const tokenParam = parsedUrl.searchParams.get("token")?.trim();

    if (!sessionId) {
      rejectUpgrade(socket, 400, "Missing sessionId");
      return;
    }

    // السماح بالمصادقة عبر Cookie (الويب) أو Authorization Bearer / query token (تطبيق الهاتف)
    const authReq = {
      headers: {
        ...req.headers,
        ...(tokenParam && !req.headers.authorization ? { authorization: `Bearer ${tokenParam}` } : {}),
      },
    } as never;

    let authUser;
    try {
      authUser = await sdk.authenticateRequest(authReq);
    } catch {
      rejectUpgrade(socket, 401, "Unauthorized");
      return;
    }

    let userId: string;
    let access;
    try {
      userId = await ensureNotificationUser(authUser);
      access = await verifySessionAccessByUserId(userId, sessionId);
    } catch {
      rejectUpgrade(socket, 403, "Forbidden");
      return;
    }

    const conn = acceptWebSocketUpgrade(req, socket);
    if (!conn) return;

    const connId = randomUUID();
    const room = getOrCreateLiveRoom(sessionId);
    const peer = {
      connId,
      userId: access.userId,
      name: access.userName,
      role: access.role,
      conn,
      joinedAtMs: Date.now(),
      lastHeartbeatMs: Date.now(),
    };
    room.peers.set(connId, peer);

    // Ping دوري كل 25 ثانية لاكتشاف انقطاع الاتصال تلقائياً
    const pingTimer = setInterval(() => {
      if (!conn.isOpen) {
        clearInterval(pingTimer);
        return;
      }
      if (Date.now() - conn.lastPongAt > 65_000) {
        conn.close(1001, "Heartbeat timeout");
        clearInterval(pingTimer);
        return;
      }
      conn.ping();
    }, 25_000);
    pingTimer.unref();

    // تسجيل مستمعي الرسائل والإغلاق فوراً قبل أي استعلام async لتفادي فقدان أي رسالة تصل فور الفتح
    conn.onMessage((rawText) => {
      let msg: LiveWsClientMessage;
      try {
        msg = JSON.parse(rawText) as LiveWsClientMessage;
      } catch {
        conn.sendJson({ type: "error", code: "BAD_JSON", message: "رسالة غير صالحة." });
        return;
      }

      void (async () => {
        try {
          switch (msg.type) {
            case "wb.op":
              await appendWhiteboardOpByUserId(access.userId, {
                sessionId,
                pageIndex: msg.pageIndex,
                opId: msg.opId,
                opType: msg.opType,
                payload: msg.payload,
              });
              break;
            case "wb.page_change":
              await switchOrAddWhiteboardPageByUserId(access.userId, {
                sessionId,
                action: "switch",
                pageIndex: msg.pageIndex,
              });
              break;
            case "wb.add_page":
              await switchOrAddWhiteboardPageByUserId(access.userId, {
                sessionId,
                action: "add",
                title: msg.title,
                backgroundType: msg.backgroundType,
                backgroundUrl: msg.backgroundUrl,
              });
              break;
            case "wb.grant_draw":
              await setStudentWhiteboardPermissionByUserId(access.userId, {
                sessionId,
                studentUserId: msg.studentUserId,
                durationMinutes: msg.durationMinutes,
              });
              break;
            case "presence.heartbeat":
              peer.lastHeartbeatMs = Date.now();
              await recordAttendanceHeartbeatByUserId(access.userId, {
                sessionId,
                engaged: Boolean(msg.engaged),
                deltaSeconds: 15,
              });
              break;
            case "presence.hand_raise":
              await setHandRaisedByUserId(access.userId, {
                sessionId,
                raised: Boolean(msg.raised),
              });
              break;
            case "chat.send":
              await sendLiveChatMessageByUserId(access.userId, {
                sessionId,
                kind: msg.kind,
                body: msg.body,
              });
              break;
            case "chat.toggle":
              await toggleLiveChatByUserId(access.userId, {
                sessionId,
                enabled: Boolean(msg.enabled),
              });
              break;
            case "rtc.media_state":
              if (access.role !== "student") {
                room.mediaState = {
                  cameraOn: Boolean(msg.cameraOn),
                  micOn: Boolean(msg.micOn),
                  screenSharing: Boolean(msg.screenSharing),
                  audioOnly: Boolean(msg.audioOnly),
                };
                broadcastToLiveRoom(sessionId, {
                  type: "rtc.media_state",
                  ...room.mediaState,
                });
              }
              break;
            case "rtc.request_stream":
              sendToUserInLiveRoom(sessionId, access.session.teacherId, {
                type: "rtc.request_stream",
                fromUserId: access.userId,
              });
              break;
            case "rtc.offer":
              sendToUserInLiveRoom(sessionId, msg.targetUserId, {
                type: "rtc.offer",
                fromUserId: access.userId,
                fromRole: access.role,
                sdp: msg.sdp,
              });
              break;
            case "rtc.answer":
              sendToUserInLiveRoom(sessionId, msg.targetUserId, {
                type: "rtc.answer",
                fromUserId: access.userId,
                sdp: msg.sdp,
              });
              break;
            case "rtc.ice":
              sendToUserInLiveRoom(sessionId, msg.targetUserId, {
                type: "rtc.ice",
                fromUserId: access.userId,
                candidate: msg.candidate,
              });
              break;
            case "rtc.grant_mic":
              await grantStudentMicByUserId(access.userId, {
                sessionId,
                studentUserId: msg.studentUserId,
              });
              break;
            case "file.page_sync":
              await syncSessionFilePageByUserId(access.userId, {
                sessionId,
                fileId: msg.fileId,
                currentPage: msg.currentPage,
              });
              break;
            case "recording.state":
              await updateRecordingStateByUserId(access.userId, {
                sessionId,
                status: msg.status,
                consent: Boolean(msg.consent),
              });
              break;
          }
        } catch (err) {
          conn.sendJson({
            type: "error",
            code: "ACTION_REJECTED",
            message: err instanceof Error ? err.message : "تعذر تنفيذ العملية.",
          });
        }
      })();
    });

    conn.onClose(() => {
      clearInterval(pingTimer);
      removePeerFromLiveRoom(sessionId, connId);
      const stillConnected = Array.from(room.peers.values()).some((p) => p.userId === access.userId && p.conn.isOpen);
      if (!stillConnected) {
        void markParticipantDisconnected(sessionId, access.userId).catch(() => undefined);
      }
    });

    // رسالة ترحيب ومزامنة أولية
    conn.sendJson({
      type: "room.welcome",
      sessionId,
      selfUserId: access.userId,
      selfRole: access.role,
      activePageIndex: access.session.activePageIndex,
      pageCount: access.session.pageCount,
      chatEnabled: access.session.chatEnabled,
      studentDrawUserId: access.session.studentDrawUserId,
      studentMicUserId: access.session.studentMicUserId,
      recordingStatus: access.session.recordingStatus,
      participants: [],
      mediaState: room.mediaState,
    });

    // تحديث الحضور إلى متصل وبث قائمة المشاركين
    await getNotificationPool()
      .query(
        `INSERT INTO live_session_attendance (session_id, user_id, role, joined_at, last_heartbeat_at, connection_state)
         VALUES ($1, $2, $3, now(), now(), 'connected')
         ON CONFLICT (session_id, user_id) DO UPDATE SET
           last_heartbeat_at = now(),
           connection_state = 'connected',
           left_at = NULL`,
        [sessionId, access.userId, access.role],
      )
      .catch(() => undefined);

    await broadcastPresenceSnapshot(sessionId).catch(() => undefined);

    if (access.role === "student" && (room.mediaState.cameraOn || room.mediaState.micOn || room.mediaState.screenSharing)) {
      sendToUserInLiveRoom(sessionId, access.session.teacherId, {
        type: "rtc.request_stream",
        fromUserId: access.userId,
      });
    }
  });
}
