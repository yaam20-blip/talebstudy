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
};

export type LiveRoomState = {
  sessionId: string;
  peers: Map<string, LiveRoomPeer>; // connId -> peer
  mediaState: {
    cameraOn: boolean;
    micOn: boolean;
    screenSharing: boolean;
    audioOnly: boolean;
  };
};

const rooms = new Map<string, LiveRoomState>();

export function getOrCreateLiveRoom(sessionId: string): LiveRoomState {
  let room = rooms.get(sessionId);
  if (!room) {
    room = {
      sessionId,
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

export function getLiveRoom(sessionId: string): LiveRoomState | undefined {
  return rooms.get(sessionId);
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
        canDraw: peer.role !== "student",
        canSpeak: peer.role !== "student",
        connectedSeconds: Math.max(0, Math.round((Date.now() - peer.joinedAtMs) / 1000)),
        engagedSeconds: 0,
        interactionCount: 0,
      });
    }
  }
  return Array.from(byUser.values());
}
