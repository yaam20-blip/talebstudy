import { randomBytes } from "node:crypto";
import type { LiveParticipantSummary, LiveWsServerMessage } from "../shared/live-classroom";
import type { SimpleWsConnection } from "./_core/ws-server";

export type LiveRoomPeer = {
  connId: string;
  userId: string;
  name: string;
  role: "teacher" | "student" | "admin";
  conn: SimpleWsConnection;
  joinedAtMs: number;
  lastHeartbeatMs: number;
  msgWindowStartMs: number;
  msgCountInWindow: number;
};

export type LiveRoomState = {
  sessionId: string;
  teacherId: string | null;
  studentDrawUserId: string | null;
  studentDrawExpiresAtMs: number | null;
  studentMicUserId: string | null;
  chatEnabled: boolean;
  localSeq: number;
  presenceDebounceTimer: ReturnType<typeof setTimeout> | null;
  peers: Map<string, LiveRoomPeer>; // connId -> peer
  mediaState: {
    cameraOn: boolean;
    micOn: boolean;
    screenSharing: boolean;
    audioOnly: boolean;
  };
};

const rooms = new Map<string, LiveRoomState>();

/* ============================================================================
 * تذاكر WebSocket قصيرة العمر لمرة واحدة (30 ثانية) — لمنع تمرير JWT في روابط URL (AUD-07)
 * ========================================================================== */

type WsTicketRecord = {
  userId: string;
  sessionId: string;
  expiresAtMs: number;
};

const wsTickets = new Map<string, WsTicketRecord>();
const WS_TICKET_TTL_MS = 30_000;

export function issueLiveWsTicket(userId: string, sessionId: string): { ticket: string; expiresInSec: number } {
  const now = Date.now();
  if (wsTickets.size > 2000) {
    for (const [k, v] of wsTickets.entries()) {
      if (v.expiresAtMs <= now) wsTickets.delete(k);
    }
  }
  const ticket = randomBytes(24).toString("base64url");
  wsTickets.set(ticket, { userId, sessionId, expiresAtMs: now + WS_TICKET_TTL_MS });
  return { ticket, expiresInSec: Math.round(WS_TICKET_TTL_MS / 1000) };
}

export function consumeLiveWsTicket(ticket: string, sessionId: string): string | null {
  const rec = wsTickets.get(ticket);
  if (!rec) return null;
  // تُستهلك التذكرة فوراً لمنع إعادة الاستخدام (Single-Use)
  wsTickets.delete(ticket);
  if (rec.expiresAtMs <= Date.now()) return null;
  if (rec.sessionId !== sessionId) return null;
  return rec.userId;
}

export function getOrCreateLiveRoom(sessionId: string): LiveRoomState {
  let room = rooms.get(sessionId);
  if (!room) {
    room = {
      sessionId,
      teacherId: null,
      studentDrawUserId: null,
      studentDrawExpiresAtMs: null,
      studentMicUserId: null,
      chatEnabled: true,
      localSeq: Date.now(),
      presenceDebounceTimer: null,
      peers: new Map(),
      mediaState: {
        cameraOn: false,
        micOn: false,
        screenSharing: false,
        audioOnly: false,
      },
    };
    rooms.set(sessionId, room);
  }
  return room;
}

export function syncLiveRoomMemoryState(
  sessionId: string,
  patch: Partial<{
    teacherId: string;
    studentDrawUserId: string | null;
    studentDrawExpiresAtMs: number | null;
    studentMicUserId: string | null;
    chatEnabled: boolean;
    minSeq: number;
  }>,
) {
  const room = rooms.get(sessionId);
  if (!room) return;
  if (patch.teacherId !== undefined) room.teacherId = patch.teacherId;
  if (patch.studentDrawUserId !== undefined) room.studentDrawUserId = patch.studentDrawUserId;
  if (patch.studentDrawExpiresAtMs !== undefined) room.studentDrawExpiresAtMs = patch.studentDrawExpiresAtMs;
  if (patch.studentMicUserId !== undefined) room.studentMicUserId = patch.studentMicUserId;
  if (patch.chatEnabled !== undefined) room.chatEnabled = patch.chatEnabled;
  if (patch.minSeq !== undefined && Number.isFinite(patch.minSeq) && patch.minSeq > room.localSeq) {
    room.localSeq = patch.minSeq;
  }
}

/**
 * يولّد رقم تسلسل متصاعداً بشكل صارم (Monotonic) لكل عملية سبورة في الغرفة
 * بحيث لا يتصادم أبداً مع أرقام seq المحفوظة سابقاً أو عمليات نفس الميلي-ثانية.
 */
export function nextLiveRoomSeq(room: LiveRoomState): number {
  const now = Date.now();
  room.localSeq = room.localSeq >= now ? room.localSeq + 1 : now;
  return room.localSeq;
}

export function getLiveRoom(sessionId: string): LiveRoomState | undefined {
  return rooms.get(sessionId);
}

export function isUserConnectedToLiveRoom(sessionId: string, userId: string): boolean {
  const room = rooms.get(sessionId);
  if (!room) return false;
  for (const peer of room.peers.values()) {
    if (peer.userId === userId && peer.conn.isOpen) return true;
  }
  return false;
}

export function schedulePresenceBroadcast(sessionId: string, task: () => Promise<void>, delayMs = 350) {
  const room = rooms.get(sessionId);
  if (!room) return;
  if (room.presenceDebounceTimer) return;
  room.presenceDebounceTimer = setTimeout(() => {
    const cur = rooms.get(sessionId);
    if (cur) cur.presenceDebounceTimer = null;
    void task().catch(() => undefined);
  }, delayMs);
  room.presenceDebounceTimer.unref();
}

export function getConnectedUserIds(sessionId: string): Set<string> {
  const room = rooms.get(sessionId);
  const ids = new Set<string>();
  if (!room) return ids;
  for (const peer of room.peers.values()) {
    if (peer.conn.isOpen) ids.add(peer.userId);
  }
  return ids;
}

export function broadcastToLiveRoom(
  sessionId: string,
  message: LiveWsServerMessage,
  excludeConnId?: string,
) {
  const room = rooms.get(sessionId);
  if (!room) return;
  const serialized = JSON.stringify(message);
  for (const [cid, peer] of room.peers.entries()) {
    if (excludeConnId && cid === excludeConnId) continue;
    if (peer.conn.isOpen) {
      peer.conn.sendText(serialized);
    } else {
      room.peers.delete(cid);
    }
  }
  if (room.peers.size === 0) {
    if (room.presenceDebounceTimer) clearTimeout(room.presenceDebounceTimer);
    rooms.delete(sessionId);
  }
}

export function sendToUserInLiveRoom(
  sessionId: string,
  targetUserId: string,
  message: LiveWsServerMessage,
) {
  const room = rooms.get(sessionId);
  if (!room) return;
  const serialized = JSON.stringify(message);
  for (const peer of room.peers.values()) {
    if (peer.userId === targetUserId && peer.conn.isOpen) {
      peer.conn.sendText(serialized);
    }
  }
}

export function removePeerFromLiveRoom(sessionId: string, connId: string) {
  const room = rooms.get(sessionId);
  if (!room) return;
  room.peers.delete(connId);
  if (room.peers.size === 0) {
    if (room.presenceDebounceTimer) clearTimeout(room.presenceDebounceTimer);
    rooms.delete(sessionId);
  }
}

export function getConnectedPeersSummary(sessionId: string): LiveParticipantSummary[] {
  const room = rooms.get(sessionId);
  if (!room) return [];
  const byUser = new Map<string, LiveParticipantSummary>();
  for (const peer of room.peers.values()) {
    if (!peer.conn.isOpen) continue;
    if (!byUser.has(peer.userId)) {
      byUser.set(peer.userId, {
        userId: peer.userId,
        name: peer.name,
        role: peer.role,
        connected: true,
        handRaised: false,
        canDraw: peer.role !== "student" || peer.userId === room.studentDrawUserId,
        canSpeak: peer.role !== "student" || peer.userId === room.studentMicUserId,
        connectedSeconds: Math.max(0, Math.round((Date.now() - peer.joinedAtMs) / 1000)),
        engagedSeconds: 0,
        interactionCount: 0,
      });
    }
  }
  return Array.from(byUser.values());
}
