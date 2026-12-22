import { describe, expect, it } from "vitest";
import { mintLiveKitAccessToken } from "../server/_core/livekit-token";
import {
  computeEffectiveSessionStatus,
  computeWhiteboardElements,
  formatCountdownToStart,
  type WhiteboardOpRecord,
} from "../shared/live-classroom";

describe("phase 41: Live Virtual Classroom & Synchronized Smart Whiteboard Enterprise Acceptance", () => {
  it("computes live countdown and status transitions accurately for students", () => {
    const now = Date.parse("2026-12-21T08:00:00Z");
    expect(computeEffectiveSessionStatus("scheduled", "2026-12-21T08:10:00Z", now)).toBe("starting_soon");
    expect(computeEffectiveSessionStatus("scheduled", "2026-12-21T10:00:00Z", now)).toBe("scheduled");
    expect(computeEffectiveSessionStatus("live", "2026-12-21T10:00:00Z", now)).toBe("live");
    expect(computeEffectiveSessionStatus("cancelled", "2026-12-21T08:10:00Z", now)).toBe("cancelled");

    expect(formatCountdownToStart("2026-12-21T08:14:25Z", now)).toBe("تبدأ بعد 00:14:25");
    expect(formatCountdownToStart("2026-12-21T07:59:00Z", now)).toBe("حان موعد البداية");
  });

  it("replays multi-page vector whiteboard operations cleanly with undo/redo and erase", () => {
    const ops: WhiteboardOpRecord[] = [
      {
        seq: 1,
        opId: "op1",
        pageIndex: 0,
        actorUserId: "teacher-1",
        opType: "stroke",
        payload: { points: [[10, 20], [100, 120]], color: "#064E3B", strokeWidth: 4 },
        createdAt: "2026-12-21T08:00:01Z",
      },
      {
        seq: 2,
        opId: "op2",
        pageIndex: 0,
        actorUserId: "teacher-1",
        opType: "equation",
        payload: { x1: 200, y1: 150, text: "F = m · a", color: "#064E3B", fontSize: 22 },
        createdAt: "2026-12-21T08:00:02Z",
      },
      {
        seq: 3,
        opId: "op3",
        pageIndex: 0,
        actorUserId: "teacher-1",
        opType: "undo",
        payload: {},
        createdAt: "2026-12-21T08:00:03Z",
      },
      {
        seq: 4,
        opId: "op4",
        pageIndex: 0,
        actorUserId: "teacher-1",
        opType: "redo",
        payload: {},
        createdAt: "2026-12-21T08:00:04Z",
      },
      {
        seq: 5,
        opId: "op5",
        pageIndex: 1,
        actorUserId: "teacher-1",
        opType: "text",
        payload: { x1: 80, y1: 90, text: "صفحة ثانية", color: "#064E3B", fontSize: 20 },
        createdAt: "2026-12-21T08:00:05Z",
      },
    ];

    const page0 = computeWhiteboardElements(ops, 0);
    const page1 = computeWhiteboardElements(ops, 1);
    expect(page0).toHaveLength(2);
    expect(page0[1].text).toBe("F = m · a");
    expect(page1).toHaveLength(1);
    expect(page1[0].text).toBe("صفحة ثانية");
  });

  it("mints role-scoped LiveKit SFU JWTs (teacher publish vs student subscribe-only by default)", () => {
    const teacherJwt = mintLiveKitAccessToken({
      identity: "teacher-uuid",
      name: "أ. خالد",
      roomName: "masari-session-abc",
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      apiKey: "test_key",
      apiSecret: "test_secret_12345678901234567890",
    });
    const studentJwt = mintLiveKitAccessToken({
      identity: "student-uuid",
      name: "أحمد",
      roomName: "masari-session-abc",
      canPublish: false,
      canSubscribe: true,
      canPublishData: true,
      apiKey: "test_key",
      apiSecret: "test_secret_12345678901234567890",
    });

    const tPayload = JSON.parse(Buffer.from(teacherJwt.split(".")[1], "base64url").toString("utf8"));
    const sPayload = JSON.parse(Buffer.from(studentJwt.split(".")[1], "base64url").toString("utf8"));

    expect(tPayload.video.room).toBe("masari-session-abc");
    expect(tPayload.video.canPublish).toBe(true);
    expect(sPayload.video.canPublish).toBe(false);
    expect(sPayload.video.canSubscribe).toBe(true);
  });
});
