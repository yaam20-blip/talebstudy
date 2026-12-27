import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { sdk } from "../server/_core/sdk";
import { attachLiveClassroomWebSocket } from "../server/live-classroom-ws";
import { getNotificationPool } from "../server/notifications-db";
import { appRouter } from "../server/routers";
import {
  computeEffectiveSessionStatus,
  computeWhiteboardElements,
  pointsToSvgPath,
  type WhiteboardOpRecord,
} from "../shared/live-classroom";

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

describe("phase 32: Interactive Whiteboard Vector Reducer unit checks", () => {
  it("applies strokes, shapes, equations, move, partial erase, undo, redo, and clear deterministically", () => {
    const ops: WhiteboardOpRecord[] = [
      {
        seq: 1,
        opId: "op1",
        pageIndex: 0,
        actorUserId: "t1",
        opType: "stroke",
        payload: { points: [[10, 10], [100, 120]], color: "#0D2747", strokeWidth: 4 },
        createdAt: "2026-12-18T10:00:00Z",
      },
      {
        seq: 2,
        opId: "op2",
        pageIndex: 0,
        actorUserId: "t1",
        opType: "rect",
        payload: { x1: 50, y1: 50, x2: 200, y2: 180, color: "#1D5FAF", strokeWidth: 4 },
        createdAt: "2026-12-18T10:00:01Z",
      },
      {
        seq: 3,
        opId: "op3",
        pageIndex: 0,
        actorUserId: "t1",
        opType: "move_element",
        payload: { targetOpId: "op2", dx: 20, dy: 30 },
        createdAt: "2026-12-18T10:00:02Z",
      },
      {
        seq: 4,
        opId: "op4",
        pageIndex: 0,
        actorUserId: "t1",
        opType: "equation",
        payload: { x1: 300, y1: 200, text: "F = m · a" },
        createdAt: "2026-12-18T10:00:03Z",
      },
      {
        seq: 5,
        opId: "op5",
        pageIndex: 0,
        actorUserId: "t1",
        opType: "undo",
        payload: {},
        createdAt: "2026-12-18T10:00:04Z",
      },
      {
        seq: 6,
        opId: "op6",
        pageIndex: 0,
        actorUserId: "t1",
        opType: "redo",
        payload: {},
        createdAt: "2026-12-18T10:00:05Z",
      },
      {
        seq: 7,
        opId: "op7",
        pageIndex: 0,
        actorUserId: "t1",
        opType: "erase_partial",
        payload: { targetOpId: "op1" },
        createdAt: "2026-12-18T10:00:06Z",
      },
    ];

    const rendered = computeWhiteboardElements(ops, 0);
    expect(rendered.length).toBe(2);
    expect(rendered[0].opId).toBe("op2");
    expect(rendered[0].x1).toBe(70);
    expect(rendered[0].y1).toBe(80);
    expect(rendered[1].opId).toBe("op4");
    expect(rendered[1].text).toBe("F = m · a");
    expect(pointsToSvgPath([[10, 20], [30, 40]])).toBe("M 10.0 20.0 L 30.0 40.0");

    expect(
      computeEffectiveSessionStatus("scheduled", new Date(Date.now() + 5 * 60_000).toISOString()),
    ).toBe("starting_soon");
  });
});

describe.skipIf(!hasTestDb)("phase 32: Live Virtual Classroom, Whiteboard Sync, WebRTC Signaling & Isolation E2E", () => {
  const tag = `p32_${randomUUID().slice(0, 8)}`;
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
      [`مدرسة الفصول المباشرة ${tag}`, `live-${tag}`],
    );
    schoolId = sRes.rows[0].id;

    const cARes = await pool.query<{ id: string }>(
      `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'الصف الثالث الثانوي - أ', 'الثالث الثانوي', 'أ') RETURNING id`,
      [schoolId],
    );
    classAId = cARes.rows[0].id;

    const cBRes = await pool.query<{ id: string }>(
      `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'الصف الثالث الثانوي - ب', 'الثالث الثانوي', 'ب') RETURNING id`,
      [schoolId],
    );
    classBId = cBRes.rows[0].id;

    const subRes = await pool.query<{ id: string }>(
      `INSERT INTO subjects (school_id, name, color) VALUES ($1, 'الفيزياء', '#1D5FAF') RETURNING id`,
      [schoolId],
    );
    subjectId = subRes.rows[0].id;

    const mkUser = async (prefix: string, name: string, role: "teacher" | "student", classId?: string) => {
      const u = await pool.query<{ id: string; open_id: string; name: string; email: string }>(
        `INSERT INTO app_users (open_id, name, email, role, account_status)
         VALUES ($1, $2, $3, 'user', 'active') RETURNING id, open_id, name, email`,
        [`${prefix}_${tag}`, name, `${prefix}.${tag}@masari.test`],
      );
      const row = u.rows[0];
      createdUserIds.push(row.id);
      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3::app_role, true)`,
        [schoolId, row.id, role],
      );
      if (classId) {
        await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [classId, row.id]);
      }
      return { id: row.id, openId: row.open_id, name: row.name, email: row.email };
    };

    teacher = await mkUser("tch", "أ. خالد المعلم", "teacher");
    studentA = await mkUser("stuA", "الطالب المصرح أ", "student", classAId);
    studentB = await mkUser("stuB", "طالب الشعبة ب", "student", classBId);
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    if (createdUserIds.length) await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
  });

  it("creates live session, isolates classes strictly, enforces draw permissions, polls, files, consent recording, and attendance", async () => {
    const tCaller = makeCaller(teacher);
    const aCaller = makeCaller(studentA);
    const bCaller = makeCaller(studentB);

    // 1. المعلم ينشئ حصة مباشرة لشعبة أ
    const created = await tCaller.liveClassroom.createSession({
      schoolId,
      classId: classAId,
      subjectId,
      unitNumber: "2",
      lessonNumber: "1",
      lessonTitle: "قوانين الحركة",
      title: "حصة مباشرة: تطبيقات قانون نيوتن الثاني",
      durationMinutes: 45,
      startNow: true,
    });
    sessionId = created.sessionId;
    expect(created.status).toBe("live");
    expect(created.notifiedStudents).toBe(1);

    // 2. الطالب أ يرى الحصة، والطالب ب من شعبة أخرى لا يراها وممنوع من دخولها
    const aList = await aCaller.liveClassroom.listForStudent();
    expect(aList.some((s) => s.id === sessionId)).toBe(true);

    const bList = await bCaller.liveClassroom.listForStudent();
    expect(bList.some((s) => s.id === sessionId)).toBe(false);
    await expect(bCaller.liveClassroom.roomState({ sessionId })).rejects.toThrow();

    // 3. الطالب أ ممنوع من الرسم قبل إذن المعلم
    await expect(
      aCaller.liveClassroom.appendWhiteboardOp({
        sessionId,
        pageIndex: 0,
        opId: "unauth-stu-op",
        opType: "stroke",
        payload: { points: [[10, 10], [20, 20]] },
      }),
    ).rejects.toThrow();

    // 4. المعلم يرسم ويضيف صفحة ويشارك ملف PDF
    await tCaller.liveClassroom.appendWhiteboardOp({
      sessionId,
      pageIndex: 0,
      opId: "teacher-stroke-1",
      opType: "stroke",
      payload: { points: [[20, 20], [180, 120]], color: "#0D2747", strokeWidth: 4 },
    });
    await tCaller.liveClassroom.shareFile({
      sessionId,
      title: "ورقة عمل الفيزياء PDF",
      fileType: "pdf",
      fileUrl: "/api/uploads/11111111-1111-4111-8111-111111111111",
      pageCount: 4,
      setAsBoardPage: true,
    });

    // 5. المعلم يمنح الطالب أ إذن الكتابة مؤقتاً ثم يسحبه
    await tCaller.liveClassroom.setStudentDraw({
      sessionId,
      studentUserId: studentA.id,
      durationMinutes: 5,
    });
    const stuOp = await aCaller.liveClassroom.appendWhiteboardOp({
      sessionId,
      pageIndex: 0,
      opId: "auth-stu-op",
      opType: "equation",
      payload: { x1: 200, y1: 150, text: "a = F / m" },
    });
    expect(stuOp.opId).toBe("auth-stu-op");

    await tCaller.liveClassroom.setStudentDraw({ sessionId, studentUserId: null });
    await expect(
      aCaller.liveClassroom.appendWhiteboardOp({
        sessionId,
        pageIndex: 0,
        opId: "revoked-stu-op",
        opType: "stroke",
        payload: { points: [[5, 5], [15, 15]] },
      }),
    ).rejects.toThrow();

    // 6. تفاعل: سؤال + رفع يد + استطلاع + حضور فعلي
    await aCaller.liveClassroom.sendMessage({ sessionId, kind: "question", body: "هل التسارع متجه؟" });
    await aCaller.liveClassroom.raiseHand({ sessionId, raised: true });
    await aCaller.liveClassroom.heartbeat({ sessionId, engaged: true, deltaSeconds: 30 });

    const poll = await tCaller.liveClassroom.createPoll({
      sessionId,
      question: "وحدة قياس القوة هي:",
      options: ["نيوتن", "جول", "واط"],
      correctOptionIndex: 0,
    });
    await aCaller.liveClassroom.votePoll({ sessionId, pollId: poll.pollId, optionIndex: 0 });
    await tCaller.liveClassroom.closePoll({ sessionId, pollId: poll.pollId });

    // 7. التحقق من اشتراط موافقة التسجيل قبل البدء
    await expect(
      tCaller.liveClassroom.updateRecording({ sessionId, consent: false, status: "recording" }),
    ).rejects.toThrow();
    await tCaller.liveClassroom.updateRecording({ sessionId, consent: true, status: "recording" });

    // 8. فحص الحالة المتزامنة الكاملة لدى الطالب
    const stateForA = await aCaller.liveClassroom.roomState({ sessionId });
    expect(stateForA.ops.length).toBeGreaterThanOrEqual(2);
    expect(stateForA.pages.length).toBeGreaterThanOrEqual(2);
    expect(stateForA.files.length).toBe(1);
    expect(stateForA.messages.some((m) => m.body === "هل التسارع متجه؟")).toBe(true);
    expect(stateForA.polls[0]?.totalVotes).toBe(1);
    const stuAtt = stateForA.participants.find((p) => p.userId === studentA.id);
    expect(stuAtt?.engagedSeconds).toBeGreaterThanOrEqual(30);
    expect(stuAtt?.interactionCount).toBeGreaterThanOrEqual(3);
  });

  it("synchronizes real-time whiteboard ops & WebRTC signaling live between Teacher and Student WebSockets", async () => {
    const httpServer = createServer();
    attachLiveClassroomWebSocket(httpServer);

    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = httpServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    const teacherToken = await sdk.createSessionToken(teacher.openId, { name: teacher.name, expiresInMs: 60_000 });
    const studentAToken = await sdk.createSessionToken(studentA.openId, { name: studentA.name, expiresInMs: 60_000 });
    const studentBToken = await sdk.createSessionToken(studentB.openId, { name: studentB.name, expiresInMs: 60_000 });

    const connectWs = (token: string) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/live-classroom?sessionId=${sessionId}&token=${encodeURIComponent(token)}`);
        ws.addEventListener("open", () => resolve(ws));
        ws.addEventListener("error", (err) => reject(err));
      });

    // رفض اتصال WebSocket من طالب الشعبة الأخرى ب!
    await expect(connectWs(studentBToken)).rejects.toBeDefined();

    const wsTeacher = await connectWs(teacherToken);
    const wsStudentA = await connectWs(studentAToken);

    try {
      const studentReceived = new Promise<any>((resolve) => {
        wsStudentA.addEventListener("message", (ev) => {
          const parsed = JSON.parse(String(ev.data));
          if (parsed.type === "wb.op" && parsed.op?.opId === "ws-live-stroke") {
            resolve(parsed);
          }
        });
      });

      const rtcOfferReceived = new Promise<any>((resolve) => {
        wsStudentA.addEventListener("message", (ev) => {
          const parsed = JSON.parse(String(ev.data));
          if (parsed.type === "rtc.offer") {
            resolve(parsed);
          }
        });
      });

      wsTeacher.send(
        JSON.stringify({
          type: "wb.op",
          pageIndex: 0,
          opId: "ws-live-stroke",
          opType: "arrow",
          payload: { x1: 100, y1: 100, x2: 300, y2: 200, color: "#B42318", strokeWidth: 5 },
        }),
      );

      wsTeacher.send(
        JSON.stringify({
          type: "rtc.offer",
          targetUserId: studentA.id,
          sdp: { type: "offer", sdp: "v=0-test-offer" },
        }),
      );

      const [wbMsg, rtcMsg] = await Promise.all([studentReceived, rtcOfferReceived]);
      expect(wbMsg.op.opType).toBe("arrow");
      expect(rtcMsg.fromUserId).toBe(teacher.id);
      expect(rtcMsg.sdp.type).toBe("offer");
    } finally {
      wsTeacher.close();
      wsStudentA.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }

    // إنهاء الحصة وحفظ السبورة
    const tCaller = makeCaller(teacher);
    const ended = await tCaller.liveClassroom.endSession({
      sessionId,
      recordingUrl: `/api/live-recordings/${sessionId}/stream`,
      recordingDurationSec: 120,
    });
    expect(ended.status).toBe("ended");
  });
});
