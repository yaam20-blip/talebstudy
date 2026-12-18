import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { applyPostgresMigrations } from "../scripts/postgres-migrations";
import { mintLiveKitAccessToken, verifyLiveKitAccessToken } from "../server/_core/livekit-token";
import { getWebRtcIceServers } from "../server/live-classroom-db";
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

describe("phase 35: Audit Batch 3 (AUD-03 LiveKit SFU/TURN + AUD-08 AI Tutor DB Persistence & Vision)", () => {
  const tag = `p35_${randomUUID().slice(0, 8)}`;
  const createdUserIds: string[] = [];
  let schoolId = "";

  beforeAll(async () => {
    if (!hasTestDb) return;
    await applyPostgresMigrations(getNotificationPool());
  });

  afterAll(async () => {
    if (!hasTestDb) return;
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]).catch(() => undefined);
    }
    if (createdUserIds.length) {
      await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [createdUserIds]).catch(() => undefined);
    }
  });

  it("AUD-03 (unit): mints & verifies spec-compliant LiveKit SFU HS256 JWT and supports TURN env config", () => {
    const apiKey = "lk-test-key";
    const apiSecret = "lk-test-secret-strong-2026-masari";
    const token = mintLiveKitAccessToken({
      identity: "teacher-42",
      name: "أ. سالم",
      roomName: "masari-session-abc",
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      metadata: { role: "teacher" },
      apiKey,
      apiSecret,
    });

    const verified = verifyLiveKitAccessToken(token, apiSecret);
    expect(verified).not.toBeNull();
    expect(verified?.iss).toBe(apiKey);
    expect(verified?.sub).toBe("teacher-42");
    expect(verified?.video.room).toBe("masari-session-abc");
    expect(verified?.video.roomJoin).toBe(true);
    expect(verified?.video.canPublish).toBe(true);

    // توقيع غير صحيح يُرفض
    expect(verifyLiveKitAccessToken(token, "wrong-secret")).toBeNull();

    // التحقق من دعم متغيرات TURN
    const prevTurn = process.env.WEBRTC_TURN_URL;
    const prevUser = process.env.WEBRTC_TURN_USERNAME;
    const prevCred = process.env.WEBRTC_TURN_CREDENTIAL;
    try {
      process.env.WEBRTC_TURN_URL = "turn:turn.masari.edu:3478";
      process.env.WEBRTC_TURN_USERNAME = "masari";
      process.env.WEBRTC_TURN_CREDENTIAL = "turn-pass";
      const servers = getWebRtcIceServers();
      expect(servers.some((s) => s.urls === "turn:turn.masari.edu:3478" && s.username === "masari")).toBe(true);
    } finally {
      if (prevTurn === undefined) delete process.env.WEBRTC_TURN_URL;
      else process.env.WEBRTC_TURN_URL = prevTurn;
      if (prevUser === undefined) delete process.env.WEBRTC_TURN_USERNAME;
      else process.env.WEBRTC_TURN_USERNAME = prevUser;
      if (prevCred === undefined) delete process.env.WEBRTC_TURN_CREDENTIAL;
      else process.env.WEBRTC_TURN_CREDENTIAL = prevCred;
    }
  });

  it.skipIf(!hasTestDb)(
    "AUD-08 (PostgreSQL): persists AI active quizzes in DB, prevents double-submit & cross-student hijack, tracks usage logs & Vision image input",
    async () => {
      const pool = getNotificationPool();
      const mkUser = async (roleKey: string, name: string) => {
        const openId = `p35-${roleKey}-${tag}`;
        const email = `${openId}@test.edu`;
        const r = await pool.query<{ id: string }>(
          `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
          [openId, name, email],
        );
        createdUserIds.push(r.rows[0].id);
        return { id: r.rows[0].id, openId, name, email };
      };

      const stuA = await mkUser("stuA", "طالب أ");
      const stuB = await mkUser("stuB", "طالب ب");
      const studentA = makeCaller(stuA);
      const studentB = makeCaller(stuB);

      // 1) طلب مع صورة سؤال (PNG 1x1) والتحقق من تسجيل الاستهلاك في ai_tutor_usage_logs
      const tinyPngBase64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      const askRes = await studentA.aiTutor.ask({
        service: "practice",
        subjectName: "الرياضيات",
        lessonTitle: "المعادلات التربيعية",
        message: "اشرح حل هذه المسألة",
        imageBase64: tinyPngBase64,
        imageMimeType: "image/png",
      });
      expect(askRes.userMessage.content).toContain("صورة مرفقة");
      expect(askRes.assistantMessage.content.length).toBeGreaterThan(20);

      const ctxRes = await studentA.aiTutor.context();
      expect(ctxRes.quotaSummary.usedToday).toBeGreaterThanOrEqual(1);
      expect(ctxRes.quotaSummary.usedLastHour).toBeGreaterThanOrEqual(1);

      const usageCheck = await pool.query<{ has_image: boolean; estimated_tokens: number }>(
        `SELECT has_image, estimated_tokens FROM ai_tutor_usage_logs
         WHERE student_id = $1
         ORDER BY created_at DESC LIMIT 1`,
        [stuA.id],
      );
      expect(usageCheck.rows[0]?.has_image).toBe(true);
      expect(usageCheck.rows[0]?.estimated_tokens).toBeGreaterThan(200);

      // 2) توليد اختبار وحفظه في ai_active_quizzes (وليس في الذاكرة)
      const quiz = await studentA.aiTutor.generateQuiz({
        subjectName: "الفيزياء",
        lessonTitle: "قوانين نيوتن",
        mode: "quiz",
        questionCount: 2,
      });
      expect(quiz.questions.length).toBe(2);

      const dbQuizRow = await pool.query<{ token: string; consumed_at: Date | null }>(
        `SELECT token, consumed_at FROM ai_active_quizzes WHERE token = $1`,
        [quiz.quizToken],
      );
      expect(dbQuizRow.rows[0]?.token).toBe(quiz.quizToken);
      expect(dbQuizRow.rows[0]?.consumed_at).toBeNull();

      // منع طالب آخر من تسليم اختبار لا يملكه
      await expect(
        studentB.aiTutor.submitQuiz({
          quizToken: quiz.quizToken,
          answers: {},
        }),
      ).rejects.toThrow();

      // تسليم الطالب المالك ينجح أول مرة ويُستهلك ذرياً
      const answers: Record<string, string> = {};
      for (const q of quiz.questions) {
        answers[q.id] = q.options?.[0] ?? "صح";
      }
      const subRes = await studentA.aiTutor.submitQuiz({
        quizToken: quiz.quizToken,
        answers,
      });
      expect(subRes.totalQuestions).toBe(2);

      // محاولة التسليم مرة ثانية تُرفض (Single-use atomic consume)
      await expect(
        studentA.aiTutor.submitQuiz({
          quizToken: quiz.quizToken,
          answers,
        }),
      ).rejects.toThrow();
    },
  );

  it.skipIf(!hasTestDb)(
    "AUD-03 (PostgreSQL E2E): enforces teacher vs student publish permissions on issueLiveKitToken & isolates classes",
    async () => {
      const pool = getNotificationPool();
      const sRes = await pool.query<{ id: string }>(
        `INSERT INTO schools (name, code) VALUES ($1, $2) RETURNING id`,
        [`مدرسة SFU ${tag}`, `sfu-${tag}`],
      );
      schoolId = sRes.rows[0].id;

      const cARes = await pool.query<{ id: string }>(
        `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'الأول الثانوي - أ', 'الأول الثانوي', 'أ') RETURNING id`,
        [schoolId],
      );
      const cBRes = await pool.query<{ id: string }>(
        `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'الأول الثانوي - ب', 'الأول الثانوي', 'ب') RETURNING id`,
        [schoolId],
      );
      const subRes = await pool.query<{ id: string }>(
        `INSERT INTO subjects (school_id, name, color) VALUES ($1, 'الفيزياء', '#0D2747') RETURNING id`,
        [schoolId],
      );

      const mkUser = async (roleKey: string, name: string, memberRole: "teacher" | "student") => {
        const openId = `p35-${roleKey}-${tag}`;
        const email = `${openId}@test.edu`;
        const r = await pool.query<{ id: string }>(
          `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
          [openId, name, email],
        );
        createdUserIds.push(r.rows[0].id);
        await pool.query(
          `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3, true)`,
          [schoolId, r.rows[0].id, memberRole],
        );
        return { id: r.rows[0].id, openId, name, email };
      };

      const tch = await mkUser("tch", "معلم SFU", "teacher");
      const stuA = await mkUser("sfuA", "طالب شعبة أ", "student");
      const stuB = await mkUser("sfuB", "طالب شعبة ب", "student");

      await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [cARes.rows[0].id, stuA.id]);
      await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [cBRes.rows[0].id, stuB.id]);

      const teacher = makeCaller(tch);
      const studentA = makeCaller(stuA);
      const studentB = makeCaller(stuB);

      const session = await teacher.liveClassroom.createSession({
        schoolId,
        classId: cARes.rows[0].id,
        subjectId: subRes.rows[0].id,
        title: "حصة SFU تجريبية",
        startNow: true,
      });

      const prevKey = process.env.LIVEKIT_API_KEY;
      const prevSec = process.env.LIVEKIT_API_SECRET;
      const prevUrl = process.env.LIVEKIT_PUBLIC_URL;
      try {
        process.env.LIVEKIT_API_KEY = "lk-key-test";
        process.env.LIVEKIT_API_SECRET = "lk-secret-test-2026-strong";
        process.env.LIVEKIT_PUBLIC_URL = "ws://localhost:8081/livekit";

        const tTok = await teacher.liveClassroom.issueLiveKitToken({ sessionId: session.sessionId });
        expect(tTok.transport).toBe("livekit_sfu");
        expect(tTok.canPublish).toBe(true);
        expect(tTok.token).toBeTruthy();
        const tPayload = verifyLiveKitAccessToken(tTok.token!, "lk-secret-test-2026-strong");
        expect(tPayload?.video.canPublish).toBe(true);
        expect(tPayload?.video.room).toBe(`masari-session-${session.sessionId}`);

        // الطالب في الشعبة أ يشترك فقط بدون نشر حتى يُمنح الميكروفون
        const sTok = await studentA.liveClassroom.issueLiveKitToken({ sessionId: session.sessionId });
        expect(sTok.transport).toBe("livekit_sfu");
        expect(sTok.canPublish).toBe(false);
        const sPayload = verifyLiveKitAccessToken(sTok.token!, "lk-secret-test-2026-strong");
        expect(sPayload?.video.canPublish).toBe(false);
        expect(sPayload?.video.canSubscribe).toBe(true);

        // طالب الشعبة ب ممنوع من إصدار تذكرة SFU
        await expect(
          studentB.liveClassroom.issueLiveKitToken({ sessionId: session.sessionId }),
        ).rejects.toThrow();
      } finally {
        if (prevKey === undefined) delete process.env.LIVEKIT_API_KEY;
        else process.env.LIVEKIT_API_KEY = prevKey;
        if (prevSec === undefined) delete process.env.LIVEKIT_API_SECRET;
        else process.env.LIVEKIT_API_SECRET = prevSec;
        if (prevUrl === undefined) delete process.env.LIVEKIT_PUBLIC_URL;
        else process.env.LIVEKIT_PUBLIC_URL = prevUrl;
      }
    },
  );
});
