import { createSchool } from "../server/school-db";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { appRouter } from "../server/routers";
import { getNotificationPool } from "../server/notifications-db";
import { buildSchoolReportCsv } from "../shared/csv-export";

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

describe("phase 22: Google Play submission kit & staging seed safety checks", () => {
  const rootDir = path.resolve(__dirname, "..");

  it("includes a complete Google Play submission kit covering listing, data safety, account deletion, and review instructions", () => {
    const kitPath = path.join(rootDir, "docs", "google-play-submission-kit.md");
    expect(fs.existsSync(kitPath)).toBe(true);
    const content = fs.readFileSync(kitPath, "utf8");

    expect(content).toContain("app.talebstudy.mobile");
    expect(content).toContain("Data Safety");
    expect(content).toContain("POST_NOTIFICATIONS");
    expect(content).toContain("/privacy");
    expect(content).toContain("حذف الحساب");
    expect(content).toContain("EXPO_PUBLIC_API_BASE_URL");
    expect(content).toContain("FCM V1");
    expect(content).toContain("Masari");
  });

  it("enforces explicit confirmation and non-production DB guards in staging showcase seed script", () => {
    const seedPath = path.join(rootDir, "scripts", "seed-staging-showcase.ts");
    expect(fs.existsSync(seedPath)).toBe(true);
    const content = fs.readFileSync(seedPath, "utf8");

    expect(content).toContain("SEED_STAGING_CONFIRM");
    expect(content).toMatch(/staging|test|dev|local/i);
    expect(content).toContain("masari-sec3-sci");
  });
});

describe.skipIf(!hasTestDb)(
  "phase 22: full 5-role educational cycle E2E via tRPC (Admin → Teacher → Students → Parent → Analytics CSV)",
  () => {
    const stamp = Date.now();
    const admin = {
      id: "",
      openId: `p22-admin-${stamp}`,
      name: "مدير الثانوية النموذجية",
      email: `p22-admin-${stamp}@masari.test`,
    };
    const teacher = {
      id: "",
      openId: `p22-teacher-${stamp}`,
      name: "أ. فيصل المعلم",
      email: `p22-teacher-${stamp}@masari.test`,
    };
    const student1 = {
      id: "",
      openId: `p22-s1-${stamp}`,
      name: "سلمان الأحمد",
      email: `p22-s1-${stamp}@masari.test`,
    };
    const student2 = {
      id: "",
      openId: `p22-s2-${stamp}`,
      name: "عمر الحربي",
      email: `p22-s2-${stamp}@masari.test`,
    };
    const parent = {
      id: "",
      openId: `p22-parent-${stamp}`,
      name: "أبو سلمان",
      email: `p22-parent-${stamp}@masari.test`,
    };
    const outsider = {
      id: "",
      openId: `p22-outsider-${stamp}`,
      name: "ولي أمر من مدرسة أخرى",
      email: `p22-out-${stamp}@masari.test`,
    };

    let schoolId = "";
    const lessonDate = new Date().toISOString().slice(0, 10);
    const lessonDayOfWeek = new Date(`${lessonDate}T12:00:00Z`).getUTCDay();

    beforeAll(async () => {
      const pool = getNotificationPool();
      for (const u of [admin, teacher, student1, student2, parent, outsider]) {
        const res = await pool.query<{ id: string }>(
          `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
          [u.openId, u.name, u.email],
        );
        u.id = res.rows[0].id;
      }
    });

    afterAll(async () => {
      const pool = getNotificationPool();
      if (schoolId) {
        await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
      }
      await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
        [admin.openId, teacher.openId, student1.openId, student2.openId, parent.openId, outsider.openId],
      ]);
    });

    it("executes the full Masari Edu educational loop end-to-end with strict role & tenant isolation", async () => {
      const pool = getNotificationPool();
      const adminCaller = makeCaller(admin);
      const teacherCaller = makeCaller(teacher);
      const s1Caller = makeCaller(student1);
      const s2Caller = makeCaller(student2);
      const parentCaller = makeCaller(parent);
      const outsiderCaller = makeCaller(outsider);

      // 1. إدارة المدرسة تنشئ المدرسة والفصل والمادتين وتصدر أكواد دعوة رسمية
      const school = await createSchool(admin, {
        name: `=ثانوية مساري النموذجية ${stamp}`,
        code: `p22-e2e-${stamp}`,
      });
      schoolId = school.id;

      const cls = await adminCaller.school.createClass({
        schoolId,
        name: "الصف الثالث الثانوي – علمي أ",
        grade: "3",
        section: "أ",
      });
      const physics = await adminCaller.school.createSubject({
        schoolId,
        name: "الفيزياء",
        color: "#1D5FAF",
      });
      const math = await adminCaller.school.createSubject({
        schoolId,
        name: "الرياضيات",
        color: "#16865A",
      });

      const teacherInvite = await adminCaller.school.createInviteCode({
        schoolId,
        role: "teacher",
        maxUses: 5,
      });
      const studentInvite = await adminCaller.school.createInviteCode({
        schoolId,
        role: "student",
        classId: cls.id,
        maxUses: 30,
      });
      const parentInvite = await adminCaller.school.createInviteCode({
        schoolId,
        role: "parent",
        maxUses: 10,
      });

      await teacherCaller.school.redeemInviteCode({ code: teacherInvite.code });
      await s1Caller.school.redeemInviteCode({ code: studentInvite.code });
      await s2Caller.school.redeemInviteCode({ code: studentInvite.code });
      await parentCaller.school.redeemInviteCode({ code: parentInvite.code });

      await pool.query(
        `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active)
         VALUES ($1, $2, $3, true), ($1, $2, $4, true)`,
        [teacher.id, cls.id, physics.id, math.id],
      );
      await pool.query(
        `INSERT INTO parent_student_links (parent_id, student_id)
         VALUES ($1, $2), ($1, $3)`,
        [parent.id, student1.id, student2.id],
      );

      // 2. الإدارة تضيف حصة في جدول اليوم المدرسي
      const slot = await adminCaller.learning.upsertTimetableSlot({
        schoolId,
        classId: cls.id,
        subjectId: physics.id,
        teacherOpenId: teacher.openId,
        dayOfWeek: lessonDayOfWeek,
        periodNumber: 1,
        startTime: "08:00",
        endTime: "08:45",
        room: "مختبر الفيزياء 1",
      });
      expect(slot.id).toBeTruthy();

      // 3. المعلم يعتمد الدرس → يولّد واجباً + مراجعة متباعدة + يضيف مرجعاً في مكتبتي + سؤالاً في بنك الأسئلة
      const lesson = await teacherCaller.learning.recordAndApproveLesson({
        slotId: slot.id,
        lessonDate,
        lessonTitle: "قوانين الحركة لنيوتن",
        lessonTopic: "تطبيقات القانون الثاني لنيوتن وحساب التسارع",
        pagesRef: "ص 42 - 47",
        keyPoints: ["F = m * a", "القصور الذاتي", "الفعل ورد الفعل"],
        homeworkInstructions: "حل المسائل 1 إلى 5 من كتاب الفيزياء.",
        homeworkCategory: "واجب مدرسي",
        homeworkPriority: "عالية",
        homeworkEstimatedMinutes: 35,
        approve: true,
        autoApproveActivities: true,
        enableCumulativeReview: true,
      });
      expect(lesson.lessonRecordId).toBeTruthy();
      expect(lesson.primaryTaskId).toBeTruthy();
      expect(lesson.cumulativeTaskIds.length).toBe(4);

      const libItem = await teacherCaller.library.create({
        schoolId,
        subjectId: physics.id,
        classId: cls.id,
        title: "ملخص قوانين نيوتن المصور",
        resourceType: "summary",
        description: "ورقة تلخيص سريعة للقوانين والوحدات.",
        externalUrl: "https://example.org/newton-summary",
      });
      expect(libItem.id).toBeTruthy();

      const bankMcq = await teacherCaller.exams.bankCreate({
        schoolId,
        subjectId: physics.id,
        topicLabel: "القانون الثاني لنيوتن",
        difficulty: "medium",
        questionType: "mcq",
        prompt: "إذا أثرت قوة مقدارها 20N على جسم كتلته 4kg فإن تسارعه يساوي:",
        options: ["5 m/s²", "10 m/s²", "80 m/s²"],
        correctAnswer: "5 m/s²",
        points: 4,
      });
      expect(bankMcq.id).toBeTruthy();

      // 4. المعلم يرصد الحضور: سلمان حاضر، عمر غائب مع مهمة تعويضية وتنبيه لولي الأمر
      const attendanceRes = await teacherCaller.attendance.recordSlot({
        slotId: slot.id,
        lessonDate,
        createMakeupTasks: true,
        records: [
          { studentId: student1.id, status: "present" },
          { studentId: student2.id, status: "absent", note: "غياب بعذر طبي" },
        ],
      });
      expect(attendanceRes.savedCount).toBe(2);
      expect(attendanceRes.makeupTasksCreated).toBe(1);

      // 5. الطالب الأول يعرض خطته اليومية الذكية ومكتبته ويسجل جلسة مذاكرة مكتملة
      const plan = await s1Caller.learning.dailyStudyPlan({ date: lessonDate });
      expect(plan.blocks.length).toBeGreaterThanOrEqual(1);

      const s1Library = await s1Caller.library.list({ schoolId, subjectId: physics.id });
      expect(s1Library.some((r) => r.id === libItem.id)).toBe(true);

      const sessionRes = await s1Caller.learning.recordStudySession({
        taskId: lesson.primaryTaskId!,
        startedAt: new Date(Date.now() - 30 * 60_000),
        endedAt: new Date(),
        durationSeconds: 30 * 60,
        markCompleted: true,
      });
      expect(sessionRes).toBeTruthy();

      // 6. المعلم يضيف تغذية راجعة، ثم ينشر اختباراً أسبوعياً (من البنك + سؤال مقالي) واختباراً تشخيصياً
      await teacherCaller.learning.addTeacherFeedback({
        taskId: lesson.primaryTaskId!,
        studentId: student1.id,
        feedback: "ممتاز يا سلمان، تطبيقك لقانون نيوتن الثاني دقيق جدًا.",
      });

      const weeklyExam = await teacherCaller.exams.create({
        schoolId,
        classId: cls.id,
        subjectId: physics.id,
        title: "الاختبار الأسبوعي الأول — الفيزياء",
        examKind: "weekly",
        lessonRecordIds: [lesson.lessonRecordId],
        bankQuestionIds: [bankMcq.id],
        durationMinutes: 20,
        passPercent: 60,
        customQuestions: [
          {
            lessonRecordId: lesson.lessonRecordId,
            topicLabel: "تفسير فيزيائي",
            questionType: "essay",
            prompt: "فسّر اندفاع الراكب للأمام عند توقف السيارة فجأة.",
            points: 6,
          },
        ],
      });

      const diagnosticExam = await teacherCaller.exams.create({
        schoolId,
        classId: cls.id,
        subjectId: math.id,
        title: "اختبار تشخيصي — أساسيات التفاضل",
        examKind: "diagnostic",
        lessonRecordIds: [],
        durationMinutes: 15,
        customQuestions: [
          {
            topicLabel: "المشتقات",
            questionType: "true_false",
            prompt: "مشتقة x² هي 2x.",
            correctAnswer: "صح",
            points: 5,
          },
        ],
      });
      expect(diagnosticExam.examId).toBeTruthy();

      // 7. الطالب الأول يبدأ الاختبار الأسبوعي ويسلمه، والمعلم يصحح السؤال المقالي مع احترام السقف الأعلى
      const examDetails = await s1Caller.exams.details({ examId: weeklyExam.examId });
      const mcqQ = examDetails.questions.find((q) => q.prompt.includes("20N"));
      const essayQ = examDetails.questions.find((q) => q.questionType === "essay");
      expect(mcqQ).toBeTruthy();
      expect(essayQ).toBeTruthy();
      expect(examDetails.questions.length).toBeGreaterThanOrEqual(3);

      const subjectiveMax = examDetails.questions
        .filter((q) => q.questionType !== "mcq" && q.questionType !== "true_false")
        .reduce((sum, q) => sum + q.points, 0);

      const started = await s1Caller.exams.startAttempt({ examId: weeklyExam.examId });
      expect(started.attemptId).toBeTruthy();

      const submitted = await s1Caller.exams.submitAttempt({
        examId: weeklyExam.examId,
        answers: {
          [mcqQ!.id]: "5 m/s²",
          [essayQ!.id]: "بسبب القصور الذاتي يحاول الجسم الحفاظ على حالته الحركية.",
        },
      });
      expect(submitted.attemptId).toBeTruthy();
      expect(submitted.autoScore).toBeGreaterThanOrEqual(4);
      expect(submitted.status).toBe("submitted");

      // حماية سقف الدرجة المقالية
      await expect(
        teacherCaller.exams.gradeAttempt({
          attemptId: submitted.attemptId,
          manualScore: subjectiveMax + 3,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      const graded = await teacherCaller.exams.gradeAttempt({
        attemptId: submitted.attemptId,
        manualScore: 5,
        teacherNote: "إجابة واضحة ومختصرة.",
      });
      expect(graded.totalScore).toBe(submitted.autoScore + 5);
      expect(graded.percent).toBeGreaterThan(0);

      // 8. ولي الأمر يرى الطفلين معاً بدقة + عزل كامل ضد مستخدم من خارج المدرسة
      const pDash = await parentCaller.learning.parentDashboard({ date: lessonDate });
      expect(pDash.children.length).toBe(2);

      const child1 = pDash.children.find((c) => c.studentId === student1.id);
      const child2 = pDash.children.find((c) => c.studentId === student2.id);
      expect(child1).toBeTruthy();
      expect(child2).toBeTruthy();
      expect(child1!.studiedMinutesToday).toBeGreaterThanOrEqual(30);
      expect(child2!.attendanceSummary.recentAbsences).toBeGreaterThanOrEqual(1);

      const outsiderDash = await outsiderCaller.learning.parentDashboard({ date: lessonDate });
      expect(outsiderDash.children.length).toBe(0);
      await expect(
        outsiderCaller.analytics.schoolReport({ schoolId, days: 30 }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // 9. الإدارة تستعرض التقرير التنفيذي وتصدّره إلى CSV آمن (UTF-8 BOM + حماية Formula Injection)
      const report = await adminCaller.analytics.schoolReport({ schoolId, days: 30 });
      expect(report.overview.studentsCount).toBe(2);
      expect(report.overview.approvedLessonsCount).toBeGreaterThanOrEqual(1);
      expect(report.overview.avgExamPercent).toBe(graded.percent);
      expect(report.overview.attendanceRate).toBe(50);

      const csv = buildSchoolReportCsv(report);
      expect(csv.startsWith("\uFEFF")).toBe(true);
      expect(csv).toContain(`'=ثانوية مساري النموذجية ${stamp}`);
      expect(csv).toContain("الصف الثالث الثانوي – علمي أ");
    }, 60_000);
  },
);
