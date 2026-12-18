import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { getNotificationPool } from "../server/notifications-db";
import { appRouter } from "../server/routers";
import {
  buildStructuredTeacherAiDraft,
  computeCurriculumProgress,
  evaluateClassHomeworkLoad,
  TEACHER_TASK_KINDS,
  validateTeacherTaskDraft,
} from "../shared/teacher-dashboard";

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

describe("phase 26: Smart Teacher Dashboard pure validation, load-balancing & curriculum engine", () => {
  it("enforces strict task validation without misleading defaults and supports all 7 task kinds", () => {
    expect(TEACHER_TASK_KINDS.length).toBe(7);

    const invalid = validateTeacherTaskDraft({
      classId: null,
      subjectId: null,
      title: "",
      executionDate: "",
      startTime: "18:00",
      endTime: "17:00",
      studentCount: 0,
      publishStatus: "published",
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThanOrEqual(5);

    const validDraft = validateTeacherTaskDraft({
      classId: "cls-1",
      subjectId: "sub-1",
      title: "حل مسائل القانون الثاني لنيوتن",
      executionDate: "2026-12-20",
      dueDate: "2026-12-21",
      startTime: "16:00",
      endTime: "16:45",
      estimatedMinutes: 45,
      studentCount: 0,
      publishStatus: "draft",
    });
    expect(validDraft.valid).toBe(true);
  });

  it("detects heavy homework overload and recommends the lightest upcoming date", () => {
    const check = evaluateClassHomeworkLoad("2026-12-20", 40, [
      { date: "2026-12-20", taskCount: 3, totalMinutes: 125 },
      { date: "2026-12-21", taskCount: 2, totalMinutes: 85 },
      { date: "2026-12-22", taskCount: 0, totalMinutes: 0 },
    ]);
    expect(check.overloaded).toBe(true);
    expect(check.severity).toBe("heavy");
    expect(check.suggestedDate).toBe("2026-12-22");
  });

  it("computes curriculum execution progress with pace alerts and grounded AI teacher drafts", () => {
    const progress = computeCurriculumProgress(
      [
        {
          classId: "c1",
          className: "الصف الثالث الثانوي",
          section: "أ",
          subjectId: "s1",
          subjectName: "الفيزياء",
          weeklySlotsCount: 3,
          fullyTaughtCount: 3,
          partiallyTaughtCount: 1,
          needsContinuationCount: 2,
          plannedPrepsCount: 2,
        },
      ],
      4,
    );
    expect(progress[0].paceStatus).toBe("behind");
    expect(progress[0].paceAlert).toContain("الفيزياء");

    const draft = buildStructuredTeacherAiDraft({
      tool: "suggest_homework",
      subjectName: "الفيزياء",
      className: "الثالث الثانوي - أ",
      lessonTitle: "قوانين نيوتن للحركة",
      lessonTopic: "القانون الثاني لنيوتن",
      pagesRef: "ص 30-35",
      keyPoints: ["القوة = الكتلة × التسارع"],
    });
    expect(draft.requiresTeacherReview).toBe(true);
    expect(draft.content).toContain("قوانين نيوتن");
  });
});

describe.runIf(hasTestDb)("phase 26: Smart Teacher Dashboard PostgreSQL E2E workflow & permissions", () => {
  const stamp = `p26-${Date.now().toString(36)}`;
  let schoolId = "";
  let classId = "";
  let subjectId = "";
  let slotId = "";
  let teacherUser = { id: "", openId: `teacher-${stamp}`, name: "أ. سالم المعلم", email: `t-${stamp}@test.local` };
  let outsiderTeacher = { id: "", openId: `outsider-${stamp}`, name: "أ. معلم آخر", email: `o-${stamp}@test.local` };
  let studentUser = { id: "", openId: `student-${stamp}`, name: "الطالب خالد", email: `s-${stamp}@test.local` };

  beforeAll(async () => {
    const pool = getNotificationPool();
    const sRes = await pool.query<{ id: string }>(
      `INSERT INTO schools (name, code) VALUES ($1, $2) RETURNING id`,
      [`مدرسة اختبار المعلم ${stamp}`, `code-${stamp}`],
    );
    schoolId = sRes.rows[0].id;

    const createUser = async (u: typeof teacherUser, role: "teacher" | "student") => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email, login_method) VALUES ($1, $2, $3, 'password') RETURNING id`,
        [u.openId, u.name, u.email],
      );
      u.id = r.rows[0].id;
      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3, true)`,
        [schoolId, u.id, role],
      );
    };

    await createUser(teacherUser, "teacher");
    await createUser(outsiderTeacher, "teacher");
    await createUser(studentUser, "student");

    const clsRes = await pool.query<{ id: string }>(
      `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'الصف الثالث الثانوي', 'الصف الثالث الثانوي', 'أ') RETURNING id`,
      [schoolId],
    );
    classId = clsRes.rows[0].id;

    const subRes = await pool.query<{ id: string }>(
      `INSERT INTO subjects (school_id, name, color) VALUES ($1, 'الفيزياء', '#0369A1') RETURNING id`,
      [schoolId],
    );
    subjectId = subRes.rows[0].id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [classId, studentUser.id]);
    await pool.query(
      `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active) VALUES ($1, $2, $3, true)`,
      [teacherUser.id, classId, subjectId],
    );
    const slotRes = await pool.query<{ id: string }>(
      `INSERT INTO timetable_slots (school_id, class_id, subject_id, teacher_id, day_of_week, period_number, start_time, end_time, room)
       VALUES ($1, $2, $3, $4, 0, 1, '08:00', '08:45', 'قاعة 101') RETURNING id`,
      [schoolId, classId, subjectId, teacherUser.id],
    );
    slotId = slotRes.rows[0].id;
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    }
    const ids = [teacherUser.id, outsiderTeacher.id, studentUser.id].filter(Boolean);
    if (ids.length) {
      await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [ids]);
    }
  });

  it("isolates draft tasks from students until published, then syncs to student calendar and grades submissions", async () => {
    const teacher = makeCaller(teacherUser);
    const student = makeCaller(studentUser);
    const outsider = makeCaller(outsiderTeacher);

    // 1. إنشاء مهمة كمسودة (لا تظهر للطالب)
    const draft = await teacher.tasks.create({
      schoolId,
      classId,
      subjectId,
      title: "واجب قوانين الحركة",
      type: "واجب",
      taskKind: "homework",
      publishStatus: "draft",
      unitNumber: "2",
      lessonNumber: "1",
      lessonTitle: "قوانين نيوتن للحركة",
      executionDate: "2026-12-20",
      startTime: "16:00",
      endTime: "16:40",
      estimatedMinutes: 40,
      maxScore: 10,
      submissionMethod: "photo",
      studentIds: [studentUser.openId],
    });
    expect(draft.publishStatus).toBe("draft");

    const studentBeforePublish = await student.tasks.myTasks({ schoolId, asRole: "student" });
    expect(studentBeforePublish.some((t: { id: string }) => t.id === draft.id)).toBe(false);

    // معلم غير مكلف لا يستطيع نشر مهمة معلم آخر
    await expect(
      outsider.teacher.toggleTaskPublish({ taskId: draft.id, publishStatus: "published" }),
    ).rejects.toThrow();

    // 2. نشر المسودة -> تظهر فوراً للطالب بنفس التاريخ والدرجة
    const published = await teacher.teacher.toggleTaskPublish({
      taskId: draft.id,
      publishStatus: "published",
    });
    expect(published.publishStatus).toBe("published");

    const studentAfterPublish = await student.tasks.myTasks({ schoolId, asRole: "student" });
    const found = studentAfterPublish.find((t: { id: string }) => t.id === draft.id);
    expect(found).toBeDefined();
    expect(found.executionDate).toBe("2026-12-20");
    expect(found.maxScore).toBe(10);

    // 3. الطالب ينجز المهمة -> المعلم يراجعها ويرصد الدرجة ثم يرجعها للمراجعة
    await student.tasks.updateProgress({ taskId: draft.id, status: "completed", minutesSpent: 35 });

    const trackingBefore = await teacher.learning.teacherTaskTracking({ taskId: draft.id });
    expect(trackingBefore.summary.completedCount).toBe(1);
    expect(trackingBefore.summary.completionRate).toBe(100);

    const graded = await teacher.learning.addTeacherFeedback({
      taskId: draft.id,
      studentId: studentUser.id,
      feedback: "إجابة ممتازة، أضف رسم القوى في السؤال الأخير.",
      score: 9.5,
      returnForRevision: true,
    });
    expect(graded.score).toBe(9.5);
    expect(graded.returnedForRevision).toBe(true);

    const trackingAfter = await teacher.learning.teacherTaskTracking({ taskId: draft.id });
    expect(trackingAfter.students[0].status).toBe("in_progress");
    expect(trackingAfter.students[0].score).toBe(9.5);
  }, 30_000);

  it("supports Electronic Lesson Prep Notebook conversion to executed lesson, dashboard KPIs, curriculum & AI helper", async () => {
    const teacher = makeCaller(teacherUser);
    const outsider = makeCaller(outsiderTeacher);

    // 1. حفظ تحضير في دفتر التحضير الإلكتروني
    const createdPrep = await teacher.teacher.upsertPrep({
      schoolId,
      classId,
      subjectId,
      slotId,
      prepDate: "2026-12-20",
      unitNumber: "2",
      unitName: "الميكانيكا",
      lessonNumber: "2",
      lessonTitle: "تطبيقات القانون الثاني لنيوتن",
      objectives: "حساب التسارع\nتحليل القوى المؤثرة على جسم",
      warmUp: "سؤال تمهيدي حول دفع عربة فارغة وممتلئة",
      strategies: "التعلم التعاوني",
      explanationSteps: "شرح العلاقة F = m * a مع مثالين محلولين",
      homeworkPlan: "حل التمارين 1 إلى 4 ص 38",
      status: "ready",
    });
    expect(createdPrep.id).toBeTruthy();

    // معلم آخر لا يرى تحضيرات المعلم الأول
    const outsiderPreps = await outsider.teacher.listPreps({ schoolId });
    expect(outsiderPreps.some((p) => p.id === createdPrep.id)).toBe(false);

    // 2. تحويل التحضير بضغطة واحدة إلى درس منفذ + واجب للطلاب
    const converted = await teacher.teacher.convertPrepToLesson({
      prepId: createdPrep.id,
      slotId,
      executionState: "fully_taught",
      approveHomework: true,
    });
    expect(converted.lessonRecordId).toBeTruthy();
    expect(converted.assignedStudentCount).toBe(1);

    const prepsAfter = await teacher.teacher.listPreps({ schoolId });
    const convertedPrep = prepsAfter.find((p) => p.id === createdPrep.id);
    expect(convertedPrep?.status).toBe("converted");
    expect(convertedPrep?.convertedLessonRecordId).toBe(converted.lessonRecordId);

    // 3. لوحة التحكم + فحص الحمل + المنهج + مساعد المعلم الذكي
    const dash = await teacher.teacher.dashboard({ date: "2026-12-20", schoolId });
    expect(dash.kpis.classesCount).toBe(1);
    expect(dash.kpis.studentsCount).toBe(1);
    expect(dash.kpis.recordedLessonsCount).toBeGreaterThanOrEqual(1);
    expect(dash.weeklySlots.length).toBeGreaterThanOrEqual(1);

    const load = await teacher.teacher.checkClassLoad({
      schoolId,
      classId,
      targetDate: "2026-12-20",
      estimatedMinutes: 30,
    });
    expect(load.existingTaskCount).toBeGreaterThanOrEqual(1);

    const curriculum = await teacher.teacher.curriculumAndReports({ schoolId, period: "weekly" });
    expect(curriculum.curriculum.length).toBe(1);
    expect(curriculum.curriculum[0].fullyTaughtCount).toBeGreaterThanOrEqual(1);

    const aiDraft = await teacher.teacher.aiAssist({
      schoolId,
      classId,
      subjectId,
      lessonRecordId: converted.lessonRecordId,
      tool: "mini_quiz",
    });
    expect(aiDraft.requiresTeacherReview).toBe(true);
    expect(aiDraft.content).toContain("تطبيقات القانون الثاني لنيوتن");

    // عزل الصلاحيات: معلم غير مكلف بالصف يرفض طلبه في مساعد المعلم
    await expect(
      outsider.teacher.aiAssist({ schoolId, classId, subjectId, tool: "suggest_homework" }),
    ).rejects.toThrow();
  }, 30_000);

  it("enforces exam open/close window (0021) and surfaces scheduled exams to teacher & student calendars", async () => {
    const teacher = makeCaller(teacherUser);
    const student = makeCaller(studentUser);
    const now = Date.now();

    // رفض نافذة غير صالحة (إغلاق قبل الفتح)
    await expect(
      teacher.exams.create({
        schoolId,
        classId,
        subjectId,
        title: "اختبار بنافذة خاطئة",
        examKind: "diagnostic",
        lessonRecordIds: [],
        opensAt: new Date(now + 3600_000),
        closesAt: new Date(now + 1800_000),
        customQuestions: [
          { questionType: "true_false", prompt: "سؤال تجريبي", options: ["صح", "خطأ"], correctAnswer: "صح", points: 2 },
        ],
      }),
    ).rejects.toThrow();

    // اختبار لم يفتح بعد -> يمنع الطالب من بدئه
    const futureExam = await teacher.exams.create({
      schoolId,
      classId,
      subjectId,
      title: "اختبار مستقبلي محمي بالوقت",
      examKind: "diagnostic",
      lessonRecordIds: [],
      opensAt: new Date(now + 2 * 3600_000),
      closesAt: new Date(now + 4 * 3600_000),
      customQuestions: [
        { questionType: "true_false", prompt: "سؤال مستقبلي", options: ["صح", "خطأ"], correctAnswer: "صح", points: 2 },
      ],
    });
    await expect(student.exams.startAttempt({ examId: futureExam.examId })).rejects.toThrow();

    // اختبار منتهي الإغلاق -> يمنع الطالب من بدئه
    const closedExam = await teacher.exams.create({
      schoolId,
      classId,
      subjectId,
      title: "اختبار منتهي الإغلاق",
      examKind: "diagnostic",
      lessonRecordIds: [],
      opensAt: new Date(now - 4 * 3600_000),
      closesAt: new Date(now - 3600_000),
      customQuestions: [
        { questionType: "true_false", prompt: "سؤال مغلق", options: ["صح", "خطأ"], correctAnswer: "صح", points: 2 },
      ],
    });
    await expect(student.exams.startAttempt({ examId: closedExam.examId })).rejects.toThrow();

    // اختبار مفتوح الآن -> يسمح للطالب ببدئه ويظهر opensAt وclosesAt في القائمة
    const activeExam = await teacher.exams.create({
      schoolId,
      classId,
      subjectId,
      title: "اختبار مفتوح الآن",
      examKind: "diagnostic",
      lessonRecordIds: [],
      opensAt: new Date(now - 600_000),
      closesAt: new Date(now + 3600_000),
      customQuestions: [
        { questionType: "true_false", prompt: "سؤال متاح", options: ["صح", "خطأ"], correctAnswer: "صح", points: 2 },
      ],
    });
    const started = await student.exams.startAttempt({ examId: activeExam.examId });
    expect(started.attemptId).toBeTruthy();

    const studentExams = await student.exams.list({ asRole: "student", schoolId });
    const listed = studentExams.find((e: { id: string }) => e.id === activeExam.examId);
    expect(listed).toBeDefined();
    expect(listed.opensAt).toBeTruthy();
    expect(listed.closesAt).toBeTruthy();
  }, 30_000);
});
