import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type { LiveWsClientMessage, WhiteboardOpRecord } from "../shared/live-classroom";
import { sdk } from "./_core/sdk";
import { parseLiveWsClientMessage } from "./live-classroom-ws-schema";
import { isLoopbackApiHost, trustedExpoWebOrigins } from "./_core/cors";
import { acceptWebSocketUpgrade, attachWebSocketPath, rejectUpgrade } from "./_core/ws-server";
import {
  broadcastToLiveRoom,
  consumeLiveWsTicket,
  getOrCreateLiveRoom,
  isUserConnectedToLiveRoom,
  nextLiveRoomSeq,
  removePeerFromLiveRoom,
  schedulePresenceBroadcast,
  sendToUserInLiveRoom,
  syncLiveRoomMemoryState,
} from "./live-classroom-broker";
import {
  broadcastPresenceSnapshot,
  grantStudentMicByUserId,
  markParticipantDisconnected,
  persistWhiteboardOpFast,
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

const MAX_WS_MSGS_PER_SEC = 60;

export function attachLiveClassroomWebSocket(server: Server) {
  attachWebSocketPath(server, "/ws/live-classroom", async (req: IncomingMessage, socket: Duplex) => {
    const parsedUrl = new URL(req.url ?? "/ws/live-classroom", "http://localhost");
    const sessionId = parsedUrl.searchParams.get("sessionId")?.trim() ?? "";
    const ticketParam = parsedUrl.searchParams.get("ticket")?.trim();
    const tokenParam = parsedUrl.searchParams.get("token")?.trim();

    if (!sessionId) {
      rejectUpgrade(socket, 400, "Missing sessionId");
      return;
    }

    let userId: string | null = null;

    // حماية CSWSH: عند المصادقة بالكوكي (بدون تذكرة) نرفض أي Origin غير موثوق.
    const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : "";
    if (!ticketParam && !tokenParam && originHeader) {
      let originHost = "";
      let originHostname = "";
      try {
        const parsedOrigin = new URL(originHeader);
        originHost = parsedOrigin.host;
        originHostname = parsedOrigin.hostname;
      } catch {
        rejectUpgrade(socket, 403, "Invalid origin");
        return;
      }
      const requestHost = String(req.headers.host ?? "");
      const requestHostname = requestHost.split(":")[0];
      const trusted =
        originHost === requestHost ||
        trustedExpoWebOrigins().has(originHeader) ||
        (isLoopbackApiHost(requestHostname) && isLoopbackApiHost(originHostname));
      if (!trusted) {
        rejectUpgrade(socket, 403, "Untrusted origin");
        return;
      }
    }

    // 1) المسار الآمن المفضّل (AUD-07): تذكرة لمرة واحدة صالحة 30 ثانية (لا تعرض JWT في سجلات الوكيل)
    if (ticketParam) {
      userId = consumeLiveWsTicket(ticketParam, sessionId);
      if (!userId) {
        rejectUpgrade(socket, 401, "Invalid or expired ticket");
        return;
      }
    } else {
      // 2) مصادقة Cookie (متصفح الويب) أو Authorization Bearer (التطبيق/الاختبارات)
      const authReq = {
        headers: {
          ...req.headers,
          ...(tokenParam && !req.headers.authorization ? { authorization: `Bearer ${tokenParam}` } : {}),
        },
      } as never;
      try {
        const authUser = await sdk.authenticateRequest(authReq);
        userId = await ensureNotificationUser(authUser);
      } catch {
        rejectUpgrade(socket, 401, "Unauthorized");
        return;
      }
    }

    let access;
    try {
      access = await verifySessionAccessByUserId(userId, sessionId);
    } catch {
      rejectUpgrade(socket, 403, "Forbidden");
      return;
    }

    const conn = acceptWebSocketUpgrade(req, socket);
    if (!conn) return;

    const connId = randomUUID();
    const room = getOrCreateLiveRoom(sessionId);
    syncLiveRoomMemoryState(sessionId, {
      teacherId: access.session.teacherId,
      studentDrawUserId: access.session.studentDrawUserId,
      studentDrawExpiresAtMs: access.session.studentDrawExpiresAt
        ? access.session.studentDrawExpiresAt.getTime()
        : null,
      studentMicUserId: access.session.studentMicUserId,
      chatEnabled: access.session.chatEnabled,
    });

    const peer = {
      connId,
      userId: access.userId,
      name: access.userName,
      role: access.role,
      conn,
      joinedAtMs: Date.now(),
      lastHeartbeatMs: Date.now(),
      msgWindowStartMs: Date.now(),
      msgCountInWindow: 0,
    };
    room.peers.set(connId, peer);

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

    conn.onMessage((rawText) => {
      // حد معدل الرسائل لكل مقبس (AUD-11): 60 رسالة/ثانية لمنع إغراق السبورة
      const nowMs = Date.now();
      if (nowMs - peer.msgWindowStartMs >= 1000) {
        peer.msgWindowStartMs = nowMs;
        peer.msgCountInWindow = 1;
      } else {
        peer.msgCountInWindow += 1;
        if (peer.msgCountInWindow > MAX_WS_MSGS_PER_SEC) {
          conn.sendJson({ type: "error", code: "RATE_LIMITED", message: "تم تجاوز الحد المسموح للرسائل في الثانية." });
          return;
        }
      }

      let msg: LiveWsClientMessage;
      try {
        const validated = parseLiveWsClientMessage(JSON.parse(rawText));
        if (!validated) {
          conn.sendJson({ type: "error", code: "BAD_MESSAGE", message: "رسالة غير صالحة أو بصيغة غير مدعومة." });
          return;
        }
        msg = validated;
      } catch {
        conn.sendJson({ type: "error", code: "BAD_JSON", message: "رسالة غير صالحة." });
        return;
      }

      // مؤشر الليزر اللحظي للمعلم (Ephemeral — بدون كتابة في قاعدة البيانات لضمان زمن استجابة < 3ms)
      if (msg.type === "wb.pointer") {
        if (peer.role !== "student") {
          broadcastToLiveRoom(sessionId, {
            type: "wb.pointer",
            x: Math.max(0, Math.min(1000, Number(msg.x) || 0)),
            y: Math.max(0, Math.min(600, Number(msg.y) || 0)),
            active: Boolean(msg.active),
            senderName: peer.name,
          });
        }
        return;
      }

      // المسار فائق السرعة لعمليات السبورة (AUD-04): فحص الصلاحية من ذاكرة الغرفة وبث فوري < 5ms ثم حفظ متزامن في DB
      if (msg.type === "wb.op") {
        const allowedDraw =
          peer.role !== "student" ||
          (room.studentDrawUserId === peer.userId &&
            (!room.studentDrawExpiresAtMs || room.studentDrawExpiresAtMs > nowMs));
        if (!allowedDraw) {
          conn.sendJson({
            type: "error",
            code: "FORBIDDEN",
            message: "السبورة للعرض فقط — لا يمكنك الكتابة عليها إلا بإذن المعلم.",
          });
          return;
        }
        const seq = nextLiveRoomSeq(room);
        const fastOp: WhiteboardOpRecord = {
          seq,
          opId: msg.opId,
          pageIndex: msg.pageIndex,
          actorUserId: peer.userId,
          opType: msg.opType,
          payload: msg.payload ?? {},
          createdAt: new Date(nowMs).toISOString(),
        };
        broadcastToLiveRoom(sessionId, { type: "wb.op", op: fastOp });
        void persistWhiteboardOpFast({
          sessionId,
          pageIndex: msg.pageIndex,
          actorUserId: peer.userId,
          actorRole: peer.role,
          opId: msg.opId,
          opType: msg.opType,
          payload: msg.payload ?? {},
        }).catch(() => undefined);
        return;
      }

      void (async () => {
        try {
          switch (msg.type) {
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
            case "wb.grant_draw": {
              const res = await setStudentWhiteboardPermissionByUserId(access.userId, {
                sessionId,
                studentUserId: msg.studentUserId,
                durationMinutes: msg.durationMinutes,
              });
              syncLiveRoomMemoryState(sessionId, {
                studentDrawUserId: res.studentDrawUserId,
                studentDrawExpiresAtMs: res.studentDrawExpiresAt ? Date.parse(res.studentDrawExpiresAt) : null,
              });
              break;
            }
            case "presence.heartbeat":
              peer.lastHeartbeatMs = Date.now();
              await recordAttendanceHeartbeatByUserId(access.userId, {
                sessionId,
                engaged: Boolean(msg.engaged),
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
              syncLiveRoomMemoryState(sessionId, { chatEnabled: Boolean(msg.enabled) });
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
            case "rtc.offer": {
              // تشديد إشارات WebRTC (AUD-11): فقط المعلم/الإدارة أو الطالب المصرح له بالميكروفون، وداخل نفس الغرفة فقط
              const canInitiateOffer =
                access.role !== "student" || room.studentMicUserId === access.userId;
              if (!canInitiateOffer || !isUserConnectedToLiveRoom(sessionId, msg.targetUserId)) {
                conn.sendJson({ type: "error", code: "RTC_FORBIDDEN", message: "غير مصرح ببدء إشارة بث لهذا المستهدف." });
                return;
              }
              sendToUserInLiveRoom(sessionId, msg.targetUserId, {
                type: "rtc.offer",
                fromUserId: access.userId,
                fromRole: access.role,
                sdp: msg.sdp,
              });
              break;
            }
            case "rtc.answer":
              if (!isUserConnectedToLiveRoom(sessionId, msg.targetUserId)) return;
              sendToUserInLiveRoom(sessionId, msg.targetUserId, {
                type: "rtc.answer",
                fromUserId: access.userId,
                sdp: msg.sdp,
              });
              break;
            case "rtc.ice":
              if (!isUserConnectedToLiveRoom(sessionId, msg.targetUserId)) return;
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
              syncLiveRoomMemoryState(sessionId, { studentMicUserId: msg.studentUserId });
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

    // ترحيب ومزامنة فورية غير معطِّلة للاتصالات المتزامنة
    conn.sendJson({
      type: "room.welcome",
      sessionId,
      selfUserId: access.userId,
      selfRole: access.role,
      activePageIndex: access.session.activePageIndex,
      pageCount: access.session.pageCount,
      chatEnabled: room.chatEnabled,
      studentDrawUserId: room.studentDrawUserId,
      studentMicUserId: room.studentMicUserId,
      recordingStatus: access.session.recordingStatus,
      participants: [],
      mediaState: room.mediaState,
    });

    // تحديث الحضور بالخلفية مع احتساب مرات إعادة الاتصال وتسجيل حدث الدخول
    void getNotificationPool()
      .query<{ reconnected: boolean }>(
        `INSERT INTO live_session_attendance (session_id, user_id, role, joined_at, last_heartbeat_at, connection_state, reconnect_count)
         VALUES ($1, $2, $3, now(), now(), 'connected', 0)
         ON CONFLICT (session_id, user_id) DO UPDATE SET
           reconnect_count = CASE
             WHEN live_session_attendance.connection_state = 'disconnected'
             THEN live_session_attendance.reconnect_count + 1
             ELSE live_session_attendance.reconnect_count
           END,
           connection_state = 'connected',
           left_at = NULL
         RETURNING (reconnect_count > 0) AS reconnected`,
        [sessionId, access.userId, access.role],
      )
      .then((res) => {
        const reconnected = Boolean(res.rows[0]?.reconnected);
        void getNotificationPool()
          .query(
            `INSERT INTO live_session_events (session_id, actor_user_id, event_type, payload)
             VALUES ($1, $2, $3, $4::jsonb)`,
            [
              sessionId,
              access.userId,
              reconnected ? "participant_reconnected" : "participant_joined",
              JSON.stringify({ role: access.role, name: access.userName }),
            ],
          )
          .catch(() => undefined);
        schedulePresenceBroadcast(sessionId, () => broadcastPresenceSnapshot(sessionId), 350);
      })
      .catch(() => undefined);

    if (access.role === "student" && (room.mediaState.cameraOn || room.mediaState.micOn || room.mediaState.screenSharing)) {
      sendToUserInLiveRoom(sessionId, access.session.teacherId, {
        type: "rtc.request_stream",
        fromUserId: access.userId,
      });
    }
  });
}
