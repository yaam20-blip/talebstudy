import express from "express";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { sdk } from "../server/_core/sdk";
import { attachLiveClassroomWebSocket } from "../server/live-classroom-ws";
import { detectRecordingMime, registerLiveRecordingsRoutes } from "../server/live-recordings-route";
import { getNotificationPool } from "../server/notifications-db";
import { appRouter } from "../server/routers";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

function makeCaller(user: { id: string; openId: string; name: string; email: string }) {
  const now = new Date();
  const fullUser: User = {
    id: user.id,
    openId: user.openId,
    name: user.name,
    email: user.email,
    loginMethod: "password",
    role: "user",
    avatarUrl: null,
    dailyStudyGoalMinutes: 90,
    sessionValidAfter: null,
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  };
  return appRouter.createCaller({
    req: { headers: {}, protocol: "http", hostname: "localhost" } as never,
    res: { clearCookie: () => undefined } as never,
    user: fullUser,
  });
}

describe("phase 33: Recording magic-byte detection unit checks", () => {
  it("accepts valid WebM EBML and MP4 ftyp headers and rejects spoofed files", () => {
    const webmBuf = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(32, 1)]);
    expect(detectRecordingMime(webmBuf)).toEqual({ mime: "video/webm", ext: "webm" });

    const mp4Buf = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(16)]);
    expect(detectRecordingMime(mp4Buf)).toEqual({ mime: "video/mp4", ext: "mp4" });

    expect(detectRecordingMime(Buffer.from("<script>alert(1)</script>"))).toBeNull();
  });
});

describe.skipIf(!hasTestDb)("phase 33: Audit Batch 1 Hardening E2E (Recordings, Tickets, Heartbeat Clamp, RTC Guard)", () => {
  const tag = `p33_${randomUUID().slice(0, 8)}`;
  let schoolId = "";
  let classAId = "";
  let classBId = "";
  let subjectId = "";
  let sessionId = "";
  const createdUserIds: string[] = [];

  let teacher: { id: string; openId: string; name: string; email: string };
  let studentA: { id: string; openId: string; name: string; email: string };
  let studentB: { id: string; openId: string; name: string; email: string };

  beforeAll(async () => {
    const pool = getNotificationPool();
    const sRes = await pool.query<{ id: string }>(
      `INSERT INTO schools (name, code) VALUES ($1, $2) RETURNING id`,
      [`مدرسة التدقيق 33 ${tag}`, `aud33-${tag}`],
    );
    schoolId = sRes.rows[0].id;

    classAId = (
      await pool.query<{ id: string }>(
        `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'ثالث ثانوي - أ', 'الثالث الثانوي', 'أ') RETURNING id`,
        [schoolId],
      )
    ).rows[0].id;
    classBId = (
      await pool.query<{ id: string }>(
        `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'ثالث ثانوي - ب', 'الثالث الثانوي', 'ب') RETURNING id`,
        [schoolId],
      )
    ).rows[0].id;
    subjectId = (
      await pool.query<{ id: string }>(
        `INSERT INTO subjects (school_id, name, color) VALUES ($1, 'الكيمياء', '#0D2747') RETURNING id`,
        [schoolId],
      )
    ).rows[0].id;

    const mkUser = async (prefix: string, name: string, role: "teacher" | "student", classId?: string) => {
      const u = (
        await pool.query<{ id: string; open_id: string; name: string; email: string }>(
          `INSERT INTO app_users (open_id, name, email, role, account_status)
           VALUES ($1, $2, $3, 'user', 'active') RETURNING id, open_id, name, email`,
          [`${prefix}_${tag}`, name, `${prefix}.${tag}@masari.test`],
        )
      ).rows[0];
      createdUserIds.push(u.id);
      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3::app_role, true)`,
        [schoolId, u.id, role],
      );
      if (classId) {
        await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [classId, u.id]);
      }
      return { id: u.id, openId: u.open_id, name: u.name, email: u.email };
    };

    teacher = await mkUser("tch", "أ. نواف", "teacher");
    studentA = await mkUser("stuA", "طالب أ", "student", classAId);
    studentB = await mkUser("stuB", "طالب ب", "student", classBId);

    const created = await makeCaller(teacher).liveClassroom.createSession({
      schoolId,
      classId: classAId,
      subjectId,
      title: "حصة اختبار التدقيق الأمني",
      startNow: true,
    });
    sessionId = created.sessionId;
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    if (createdUserIds.length) await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
  });

  it("AUD-01: uploads authenticated WebM recording, blocks spoofed & blob: URLs, streams with Range to Class A only, and deletes cleanly", async () => {
    const tCaller = makeCaller(teacher);

    // رفض رابط blob: المحلي في tRPC
    await expect(
      tCaller.liveClassroom.updateRecording({
        sessionId,
        consent: true,
        status: "available",
        recordingUrl: "blob:http://localhost:8081/fake-local-id",
      }),
    ).rejects.toThrow();

    await tCaller.liveClassroom.updateRecording({ sessionId, consent: true, status: "recording" });

    const app = express();
    registerLiveRecordingsRoutes(app);
    const server = createServer(app);
    await new Promise<void>((res) => server.listen(0, "127.0.0.1", () => res()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    const tTok = await sdk.createSessionToken(teacher.openId, { name: teacher.name, expiresInMs: 60_000 });
    const aTok = await sdk.createSessionToken(studentA.openId, { name: studentA.name, expiresInMs: 60_000 });
    const bTok = await sdk.createSessionToken(studentB.openId, { name: studentB.name, expiresInMs: 60_000 });

    try {
      // رفض ملف مزيف (MIME spoofing)
      const spoofRes = await fetch(`http://127.0.0.1:${port}/api/live-recordings/${sessionId}`, {
        method: "POST",
        headers: { "content-type": "video/webm", authorization: `Bearer ${tTok}` },
        body: Buffer.from("not-a-valid-webm-file-at-all"),
      });
      expect(spoofRes.status).toBe(400);

      // رفع تسجيل WebM صالح
      const validWebm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from("masari-recording-payload-data-0123456789")]);
      const upRes = await fetch(`http://127.0.0.1:${port}/api/live-recordings/${sessionId}`, {
        method: "POST",
        headers: {
          "content-type": "video/webm",
          "x-recording-duration-sec": "95",
          authorization: `Bearer ${tTok}`,
        },
        body: validWebm,
      });
      expect(upRes.status).toBe(201);
      const upJson = (await upRes.json()) as { recordingUrl: string };
      expect(upJson.recordingUrl).toBe(`/api/live-recordings/${sessionId}/stream`);

      // الطالب أ المصرح له يشغّل التسجيل مع دعم Range (206 Partial Content)
      const rangeRes = await fetch(`http://127.0.0.1:${port}${upJson.recordingUrl}`, {
        headers: { authorization: `Bearer ${aTok}`, range: "bytes=0-9" },
      });
      expect(rangeRes.status).toBe(206);
      expect((await rangeRes.arrayBuffer()).byteLength).toBe(10);

      // الطالب ب من شعبة أخرى ممنوع (403)
      const unauthRes = await fetch(`http://127.0.0.1:${port}${upJson.recordingUrl}`, {
        headers: { authorization: `Bearer ${bTok}` },
      });
      expect(unauthRes.status).toBe(403);

      // حذف التسجيل من المعلم
      const delRes = await fetch(`http://127.0.0.1:${port}/api/live-recordings/${sessionId}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${tTok}` },
      });
      expect(delRes.status).toBe(200);
    } finally {
      await new Promise<void>((res) => server.close(() => res()));
    }
  });

  it("AUD-05: prevents client heartbeat spam from inflating attendance duration", async () => {
    const aCaller = makeCaller(studentA);
    // 5 نبضات متلاحقة خلال أقل من ثانية لا يجوز أن تضخم الحضور لأكثر من 30 ثانية
    for (let i = 0; i < 5; i++) {
      await aCaller.liveClassroom.heartbeat({ sessionId, engaged: true, deltaSeconds: 30 });
    }
    const state = await aCaller.liveClassroom.roomState({ sessionId });
    const att = state.participants.find((p) => p.userId === studentA.id);
    expect(att?.connectedSeconds).toBeLessThanOrEqual(32);
    expect(att?.engagedSeconds).toBeLessThanOrEqual(32);
  });

  it("AUD-07 + AUD-11: enforces single-use 30s WS tickets and blocks unauthorized student rtc.offer", async () => {
    const server = createServer();
    attachLiveClassroomWebSocket(server);
    await new Promise<void>((res) => server.listen(0, "127.0.0.1", () => res()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const { ticket } = await makeCaller(studentA).liveClassroom.issueWsTicket({ sessionId });
      const connectWithTicket = (tk: string) =>
        new Promise<WebSocket>((resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/live-classroom?sessionId=${sessionId}&ticket=${encodeURIComponent(tk)}`);
          ws.addEventListener("open", () => resolve(ws));
          ws.addEventListener("error", (e) => reject(e));
        });

      const wsA = await connectWithTicket(ticket);
      // إعادة استخدام نفس التذكرة مرفوضة فوراً (Single-Use)
      await expect(connectWithTicket(ticket)).rejects.toBeDefined();

      // الطالب بدون إذن ميكروفون يُمنع من إرسال rtc.offer
      const errMsg = new Promise<any>((resolve) => {
        wsA.addEventListener("message", (ev) => {
          const parsed = JSON.parse(String(ev.data));
          if (parsed.type === "error" && parsed.code === "RTC_FORBIDDEN") resolve(parsed);
        });
      });
      wsA.send(JSON.stringify({ type: "rtc.offer", targetUserId: teacher.id, sdp: { type: "offer" } }));
      const gotErr = await errMsg;
      expect(gotErr.code).toBe("RTC_FORBIDDEN");
      wsA.close();
    } finally {
      await new Promise<void>((res) => server.close(() => res()));
    }
  });
});
