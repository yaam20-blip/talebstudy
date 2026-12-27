import { createSchool } from "../server/school-db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { scrubPiiForAi } from "../server/ai-tutor-provider";
import { getNotificationPool } from "../server/notifications-db";
import { appRouter } from "../server/routers";
import {
  AI_TUTOR_SERVICES,
  computeNextFlashcardReviewAt,
  gradeAiQuizSubmission,
  type AiQuizQuestionFull,
} from "../shared/ai-tutor";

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
    dailyStudyGoalMinutes: 120,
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

describe("phase 25: AI Tutor privacy scrubbing, spaced flashcards & quiz grading unit checks", () => {
  it("defines all 10 AI Tutor services including mastery_loop and scrubs PII before AI calls", () => {
    expect(AI_TUTOR_SERVICES.length).toBe(10);
    expect(AI_TUTOR_SERVICES.some((s) => s.id === "mastery_loop")).toBe(true);
    expect(AI_TUTOR_SERVICES.some((s) => s.id === "explain")).toBe(true);
    expect(AI_TUTOR_SERVICES.some((s) => s.id === "flashcards")).toBe(true);

    const scrubbed = scrubPiiForAi("تواصل معي على student@masari.edu أو 0551234567 بخصوص قوانين نيوتن");
    expect(scrubbed).not.toContain("student@masari.edu");
    expect(scrubbed).not.toContain("0551234567");
    expect(scrubbed).toContain("قوانين نيوتن");
  });

  it("schedules spaced-repetition flashcard review intervals accurately by mastery level", () => {
    const now = 1_700_000_000_000;
    const unfam = computeNextFlashcardReviewAt("unfamiliar", 0, now).getTime() - now;
    const rev = computeNextFlashcardReviewAt("review", 0, now).getTime() - now;
    const known1 = computeNextFlashcardReviewAt("known", 0, now).getTime() - now;
    const known3 = computeNextFlashcardReviewAt("known", 3, now).getTime() - now;

    expect(unfam).toBe(10 * 60_000);
    expect(rev).toBe(24 * 3600_000);
    expect(known1).toBe(3 * 24 * 3600_000);
    expect(known3).toBe(14 * 24 * 3600_000);
  });

  it("grades interactive AI quiz submissions and flags weak points without premature mastery", () => {
    const qs: AiQuizQuestionFull[] = [
      {
        id: "q1",
        questionType: "true_false",
        topicLabel: "القانون الأول لنيوتن",
        prompt: "يبقى الجسم الساكن ساكناً ما لم تؤثر فيه قوة محصلة.",
        options: ["صح", "خطأ"],
        correctAnswer: "صح",
        explanation: "هذا نص قانون القصور الذاتي.",
      },
      {
        id: "q2",
        questionType: "mcq",
        topicLabel: "القانون الثاني لنيوتن",
        prompt: "وحدة قياس القوة هي:",
        options: ["النيوتن", "الجول"],
        correctAnswer: "النيوتن",
        explanation: "القوة تُقاس بالنيوتن.",
      },
    ];

    const half = gradeAiQuizSubmission(qs, { q1: "صح", q2: "الجول" });
    expect(half.percent).toBe(50);
    expect(half.mastered).toBe(false);
    expect(half.weakPoints).toEqual(["القانون الثاني لنيوتن"]);

    const full = gradeAiQuizSubmission(qs, { q1: "صح", q2: "النيوتن" });
    expect(full.percent).toBe(100);
    expect(full.mastered).toBe(true);
    expect(full.weakPoints).toEqual([]);
  });
});

describe.skipIf(!hasTestDb)(
  "phase 25: AI Tutor PostgreSQL E2E (curriculum RAG, session isolation, flashcards, mastery loop & weakness report)",
  () => {
    const stamp = Date.now();
    const admin = { id: "", openId: `p25-admin-${stamp}`, name: "مدير P25", email: `p25-a-${stamp}@test.local` };
    const teacher = { id: "", openId: `p25-teacher-${stamp}`, name: "معلم P25", email: `p25-t-${stamp}@test.local` };
    const student1 = { id: "", openId: `p25-s1-${stamp}`, name: "طالب 1 P25", email: `p25-s1-${stamp}@test.local` };
    const student2 = { id: "", openId: `p25-s2-${stamp}`, name: "طالب 2 P25", email: `p25-s2-${stamp}@test.local` };

    let schoolId = "";
    const lessonDate = new Date().toISOString().slice(0, 10);
    const lessonDow = new Date(`${lessonDate}T12:00:00Z`).getUTCDay();

    beforeAll(async () => {
      const pool = getNotificationPool();
      for (const u of [admin, teacher, student1, student2]) {
        const res = await pool.query<{ id: string }>(
          `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
          [u.openId, u.name, u.email],
        );
        u.id = res.rows[0].id;
      }
    });

    afterAll(async () => {
      const pool = getNotificationPool();
      if (schoolId) await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
      await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
        [admin.openId, teacher.openId, student1.openId, student2.openId],
      ]);
    });

    it("grounds explanations in approved lessons, isolates sessions & flashcards, and completes a mastery loop", async () => {
      const pool = getNotificationPool();
      const adminCaller = makeCaller(admin);
      const teacherCaller = makeCaller(teacher);
      const s1Caller = makeCaller(student1);
      const s2Caller = makeCaller(student2);

      const school = await createSchool(admin, {
        name: `مدرسة المعلم الذكي ${stamp}`,
        code: `p25-${stamp}`,
      });
      schoolId = school.id;

      const cls = await adminCaller.school.createClass({
        schoolId,
        name: "الصف الثالث الثانوي - الشعبة أ",
        grade: "الصف الثالث الثانوي",
        section: "أ",
      });
      const physics = await adminCaller.school.createSubject({
        schoolId,
        name: "الفيزياء",
        color: "#0369A1",
      });

      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active)
         VALUES ($1, $2, 'teacher'::app_role, true), ($1, $3, 'student'::app_role, true), ($1, $4, 'student'::app_role, true)`,
        [schoolId, teacher.id, student1.id, student2.id],
      );
      await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [cls.id, student1.id]);
      await pool.query(
        `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active) VALUES ($1, $2, $3, true)`,
        [teacher.id, cls.id, physics.id],
      );

      const slot = await adminCaller.learning.upsertTimetableSlot({
        schoolId,
        classId: cls.id,
        subjectId: physics.id,
        teacherOpenId: teacher.openId,
        dayOfWeek: lessonDow,
        periodNumber: 1,
        startTime: "08:00",
        endTime: "08:45",
      });

      const lesson = await teacherCaller.learning.recordAndApproveLesson({
        slotId: slot.id,
        lessonDate,
        unitNumber: "2",
        unitName: "الديناميكا",
        lessonNumber: "1",
        lessonTitle: "قوانين الحركة لنيوتن",
        lessonTopic: "القانون الثاني لنيوتن والقصور الذاتي",
        pagesRef: "ص 42 - 47",
        keyPoints: ["القصور الذاتي", "F = m * a", "الفعل ورد الفعل"],
        approve: true,
        autoApproveActivities: true,
      });

      // 1. سياق المعلم الذكي يرى الدرس المعتمد والمادة
      const ctx = await s1Caller.aiTutor.context();
      expect(ctx.lessons.some((l) => l.id === lesson.lessonRecordId)).toBe(true);

      // 2. شرح الدرس مع الاستشهاد بالمصدر المعتمد + عزل الجلسة ضد student2
      const reply1 = await s1Caller.aiTutor.ask({
        service: "explain",
        level: "simple",
        subjectId: physics.id,
        lessonRecordId: lesson.lessonRecordId,
        message: "اشرح لي درس قوانين الحركة ببساطة",
      });
      expect(reply1.sessionId).toBeTruthy();
      expect(reply1.citations.some((c) => c.includes("الفيزياء") && c.includes("قوانين الحركة لنيوتن"))).toBe(true);
      expect(reply1.assistantMessage.content).toContain("القصور الذاتي");

      await expect(s2Caller.aiTutor.sessionMessages({ sessionId: reply1.sessionId })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });

      // 3. توليد بطاقات تعليمية وتقييمها مع عزل student2
      const genCards = await s1Caller.aiTutor.generateFlashcards({
        subjectId: physics.id,
        lessonRecordId: lesson.lessonRecordId,
      });
      expect(genCards.createdCount).toBeGreaterThanOrEqual(2);

      const firstCardId = genCards.cards[0].id;
      await expect(
        s2Caller.aiTutor.rateFlashcard({ cardId: firstCardId, mastery: "known" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const rated = await s1Caller.aiTutor.rateFlashcard({ cardId: firstCardId, mastery: "unfamiliar" });
      expect(rated.mastery).toBe("unfamiliar");
      expect(rated.reviewCount).toBe(1);

      // 4. دورة «اختبرني حتى أتقن الدرس»: الأسئلة بلا إجابات قبل التسليم ← محاولة 1 ← محاولة 2
      const quiz1 = await s1Caller.aiTutor.generateQuiz({
        subjectId: physics.id,
        lessonRecordId: lesson.lessonRecordId,
        mode: "mastery_loop",
        questionCount: 3,
      });
      expect(quiz1.questions.length).toBe(3);
      expect((quiz1.questions[0] as Record<string, unknown>).correctAnswer).toBeUndefined();

      const attempt1 = await s1Caller.aiTutor.submitQuiz({
        quizToken: quiz1.quizToken,
        answers: Object.fromEntries(quiz1.questions.map((q) => [q.id, "إجابة خاطئة"])),
      });
      expect(attempt1.attemptNumber).toBe(1);
      expect(attempt1.mastered).toBe(false);
      expect(attempt1.weakPoints.length).toBeGreaterThanOrEqual(1);

      // المحاولة 2 بالتركيز على نقاط الضعف والإجابة الصحيحة
      const quiz2 = await s1Caller.aiTutor.generateQuiz({
        subjectId: physics.id,
        lessonRecordId: lesson.lessonRecordId,
        mode: "mastery_loop",
        questionCount: 2,
        focusTopics: attempt1.weakPoints,
      });
      const attempt2 = await s1Caller.aiTutor.submitQuiz({
        quizToken: quiz2.quizToken,
        answers: Object.fromEntries(
          quiz2.questions.map((q) => [q.id, q.options?.[0] ?? "القصور الذاتي"]),
        ),
      });
      expect(attempt2.attemptNumber).toBe(2);
      expect(attempt2.history.length).toBe(2);

      // 5. تقرير نقاط الضعف يعمل من البيانات الفعلية
      const report = await s1Caller.aiTutor.weaknessReport();
      expect(report.totalEvaluatedAttempts).toBeGreaterThanOrEqual(2);
    }, 60_000);
  },
);
