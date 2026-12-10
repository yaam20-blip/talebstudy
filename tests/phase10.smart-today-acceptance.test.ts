import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildLessonReviewActivities, HOMEWORK_CATEGORIES } from "../shared/learning";
import {
  addTeacherFeedback,
  getParentDashboard,
  getStudentDashboardSummary,
  getTeacherTaskTracking,
  getTodayTimetable,
  listLessonReviewActivities,
  listSchoolTimetable,
  recordAndApproveLesson,
  recordStudySession,
  setDailyStudyGoal,
  upsertTimetableSlot,
} from "../server/learning-db";
import { getNotificationPool } from "../server/notifications-db";
import { createSchool, createSchoolClass, createSchoolSubject } from "../server/school-db";
import { listTasksForUser } from "../server/tasks-db";

describe("phase 10: lesson-specific review activity generator", () => {
  it("generates lesson-specific activities tied directly to lesson title, topic, and key points", () => {
    const activities = buildLessonReviewActivities({
      subjectName: "العلوم",
      lessonTitle: "الجهاز الهضمي",
      lessonTopic: "الأجزاء الرئيسية للجهاز الهضمي",
      unitName: "أجهزة جسم الإنسان",
      pagesRef: "42-46",
      keyPoints: ["المريء", "المعدة", "الأمعاء الدقيقة"],
    });

    expect(HOMEWORK_CATEGORIES).toHaveLength(8);
    expect(activities.length).toBeGreaterThanOrEqual(7);
    const types = new Set(activities.map((a) => a.activityType));
    expect(types.has("summary")).toBe(true);
    expect(types.has("flashcard")).toBe(true);
    expect(types.has("true_false")).toBe(true);
    expect(types.has("mcq")).toBe(true);
    expect(types.has("fill_blank")).toBe(true);
    expect(types.has("short_answer")).toBe(true);
    expect(types.has("mini_quiz")).toBe(true);
    expect(activities.every((a) => a.prompt.includes("الجهاز الهضمي"))).toBe(true);
  });
});

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

describe.skipIf(!hasTestDb)("phase 10: 12-step end-to-end Smart Today & Timetable acceptance (PostgreSQL)", () => {
  const stamp = Date.now();
  const schoolCode = `phase10-school-${stamp}`;
  const adminUser = { openId: `p10-admin-${stamp}`, name: "مدير المدرسة", email: `p10-admin-${stamp}@test.local` };
  const teacherUser = { openId: `p10-teacher-${stamp}`, name: "أ. نورة معلمة العلوم", email: `p10-teacher-${stamp}@test.local` };
  const studentA = { openId: `p10-student-a-${stamp}`, name: "خالد طالب شعبة أ", email: `p10-sta-${stamp}@test.local` };
  const studentB = { openId: `p10-student-b-${stamp}`, name: "سعيد طالب شعبة ب", email: `p10-stb-${stamp}@test.local` };
  const parentA = { openId: `p10-parent-a-${stamp}`, name: "والد خالد", email: `p10-pa-${stamp}@test.local` };
  const parentB = { openId: `p10-parent-b-${stamp}`, name: "والد سعيد", email: `p10-pb-${stamp}@test.local` };

  let schoolId = "";
  let classAId = "";
  let classBId = "";
  let scienceSubjectId = "";
  let studentADbId = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const createdSchool = await createSchool(adminUser, {
      name: "مدرسة المستقبل الذكية",
      code: schoolCode,
      timezone: "Asia/Riyadh",
    });
    schoolId = createdSchool.id;

    const createUserWithRole = async (
      u: { openId: string; name: string; email: string },
      role: "school_admin" | "teacher" | "student" | "parent",
    ) => {
      const uRes = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
        [u.openId, u.name, u.email],
      );
      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3::app_role, true)`,
        [schoolId, uRes.rows[0].id, role],
      );
      return uRes.rows[0].id;
    };

    await createUserWithRole(teacherUser, "teacher");
    studentADbId = await createUserWithRole(studentA, "student");
    const studentBDbId = await createUserWithRole(studentB, "student");
    const parentADbId = await createUserWithRole(parentA, "parent");
    const parentBDbId = await createUserWithRole(parentB, "parent");

    const clsA = await createSchoolClass(adminUser, {
      schoolId,
      name: "الخامس أ",
      grade: "الخامس الابتدائي",
      section: "أ",
      semester: "الفصل الأول",
      academicYear: "2026-2027",
    });
    classAId = clsA.id;

    const clsB = await createSchoolClass(adminUser, {
      schoolId,
      name: "الخامس ب",
      grade: "الخامس الابتدائي",
      section: "ب",
      semester: "الفصل الأول",
      academicYear: "2026-2027",
    });
    classBId = clsB.id;

    const sci = await createSchoolSubject(adminUser, { schoolId, name: "العلوم", color: "#16865A" });
    scienceSubjectId = sci.id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2), ($3, $4)`, [
      classAId,
      studentADbId,
      classBId,
      studentBDbId,
    ]);
    await pool.query(
      `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary) VALUES ($1, $2, 'الأب', true), ($3, $4, 'الأب', true)`,
      [parentADbId, studentADbId, parentBDbId, studentBDbId],
    );
  }, 20_000);

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    }
    await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
      [adminUser.openId, teacherUser.openId, studentA.openId, studentB.openId, parentA.openId, parentB.openId],
    ]);
  });

  it("executes the full 12-step Timetable -> Lesson Approval -> Auto-Homework -> Study Timer -> Teacher & Parent tracking flow with strict class isolation", async () => {
    const lessonDate = "2026-12-13"; // Sunday (dayOfWeek = 0)
    const dayOfWeek = 0;

    // 1. Admin creates timetable slot for Science in Class A (Section أ)
    const slot = await upsertTimetableSlot(adminUser, {
      schoolId,
      classId: classAId,
      subjectId: scienceSubjectId,
      teacherOpenId: teacherUser.openId,
      dayOfWeek,
      periodNumber: 2,
      startTime: "08:45",
      endTime: "09:30",
      room: "مختبر العلوم 1",
    });
    expect(slot.id).toBeTruthy();

    const adminTimetable = await listSchoolTimetable(adminUser, { schoolId, dayOfWeek });
    expect(adminTimetable.some((s) => s.id === slot.id)).toBe(true);

    // Crucial Rule: Mere existence of timetable slot MUST NOT create homework!
    expect(await listTasksForUser(studentA, schoolId, "student")).toHaveLength(0);

    // 2. Teacher opens their daily timetable and sees Science Period 2
    const teacherSchedule = await getTodayTimetable(teacherUser, { date: lessonDate, asRole: "teacher" });
    expect(teacherSchedule.slots).toHaveLength(1);
    expect(teacherSchedule.slots[0].subjectName).toBe("العلوم");
    expect(teacherSchedule.slots[0].section).toBe("أ");

    // 3. Teacher saves DRAFT first (approve: false) -> still ZERO tasks created!
    const draft = await recordAndApproveLesson(teacherUser, {
      slotId: slot.id,
      lessonDate,
      unitName: "أجهزة جسم الإنسان",
      lessonTitle: "الجهاز الهضمي",
      lessonTopic: "الأجزاء الرئيسية للجهاز الهضمي",
      pagesRef: "ص 42 - 46",
      keyPoints: ["المريء", "المعدة", "الأمعاء الدقيقة"],
      approve: false,
    });
    expect(draft.approved).toBe(false);
    expect(draft.primaryTaskId).toBeNull();
    expect(await listTasksForUser(studentA, schoolId, "student")).toHaveLength(0);

    // 4 & 5. Teacher APPROVES lesson -> auto-creates 1 primary homework + 2 cumulative reviews (+3/+7d) + review activities
    const approved = await recordAndApproveLesson(teacherUser, {
      slotId: slot.id,
      lessonDate,
      unitName: "أجهزة جسم الإنسان",
      lessonTitle: "الجهاز الهضمي",
      lessonTopic: "الأجزاء الرئيسية للجهاز الهضمي",
      pagesRef: "ص 42 - 46",
      keyPoints: ["المريء", "المعدة", "الأمعاء الدقيقة"],
      homeworkCategory: "مراجعة درس",
      homeworkPriority: "عالية",
      homeworkEstimatedMinutes: 35,
      homeworkInstructions: "مراجعة درس الجهاز الهضمي وحفظ المصطلحات والإجابة عن أسئلة المراجعة.",
      approve: true,
      autoApproveActivities: true,
      enableCumulativeReview: true,
    });
    expect(approved.approved).toBe(true);
    expect(approved.primaryTaskId).toBeTruthy();
    expect(approved.assignedStudentCount).toBe(1); // ONLY Student A in Class A!
    expect(approved.reviewActivityCount).toBeGreaterThanOrEqual(7);
    expect(approved.cumulativeTaskIds).toHaveLength(4); // +1, +3, +7, +14 days spaced repetition!

    // Rule #4 Idempotency: Re-approving the same lesson updates it and NEVER creates duplicate tasks!
    const reApproved = await recordAndApproveLesson(teacherUser, {
      slotId: slot.id,
      lessonDate,
      unitName: "أجهزة جسم الإنسان",
      lessonTitle: "الجهاز الهضمي",
      lessonTopic: "الأجزاء الرئيسية ووظيفة كل عضو في الجهاز الهضمي",
      pagesRef: "ص 42 - 47",
      homeworkCategory: "مراجعة درس",
      homeworkPriority: "عالية",
      homeworkEstimatedMinutes: 35,
      approve: true,
      enableCumulativeReview: true,
    });
    expect(reApproved.primaryTaskId).toBe(approved.primaryTaskId);

    // 6, 7 & 8. Student A sees the timetable + 5 tasks (1 primary + 4 spaced-repetition +1/+3/+7/+14); Student B (Class B) sees ZERO!
    const studentASchedule = await getTodayTimetable(studentA, { date: lessonDate, asRole: "student" });
    expect(studentASchedule.slots).toHaveLength(1);
    expect(studentASchedule.slots[0].lessonTitle).toBe("الجهاز الهضمي");
    expect(studentASchedule.slots[0].approvedAt).toBeTruthy();

    const studentATasks = await listTasksForUser(studentA, schoolId, "student");
    expect(studentATasks).toHaveLength(5);
    expect(
      studentATasks
        .map((t) => t.reviewCycleDay)
        .filter((d): d is number => typeof d === "number")
        .sort((a, b) => a - b),
    ).toEqual([1, 3, 7, 14]);
    const primaryTask = studentATasks.find((t) => t.id === approved.primaryTaskId);
    expect(primaryTask).toBeTruthy();
    expect(primaryTask.lessonTopic).toBe("الأجزاء الرئيسية ووظيفة كل عضو في الجهاز الهضمي");
    expect(primaryTask.category).toBe("مراجعة درس");

    // Student A can read approved lesson review activities
    const studentActivities = await listLessonReviewActivities(studentA, { lessonRecordId: approved.lessonRecordId });
    expect(studentActivities.length).toBeGreaterThanOrEqual(7);

    // Strict Isolation: Student B (Class B) sees 0 slots, 0 tasks, and is FORBIDDEN from Class A review activities!
    const studentBSchedule = await getTodayTimetable(studentB, { date: lessonDate, asRole: "student" });
    expect(studentBSchedule.slots).toHaveLength(0);
    expect(await listTasksForUser(studentB, schoolId, "student")).toHaveLength(0);
    await expect(
      listLessonReviewActivities(studentB, { lessonRecordId: approved.lessonRecordId }),
    ).rejects.toThrow("صلاحية");

    // 9 & 10. Student A sets daily goal, runs Study Timer session (25 mins), attaches answer, and completes the homework
    const goalRes = await setDailyStudyGoal(studentA, 100);
    expect(goalRes.dailyStudyGoalMinutes).toBe(100);

    const sessionRes = await recordStudySession(studentA, {
      taskId: approved.primaryTaskId!,
      startedAt: new Date(Date.now() - 25 * 60_000),
      durationSeconds: 25 * 60,
      markCompleted: true,
      attachmentUrl: "https://example.com/digestive-notes.jpg",
    });
    expect(sessionRes.addedMinutes).toBe(25);
    expect(sessionRes.progress.status).toBe("completed");
    expect(sessionRes.progress.minutesSpent).toBe(25);

    const summary = await getStudentDashboardSummary(studentA);
    expect(summary.completedTasks).toBe(1);
    expect(summary.studiedMinutesToday).toBe(25);
    expect(summary.dailyStudyGoalMinutes).toBe(100);
    expect(summary.goalPercent).toBe(25);
    expect(summary.classInfo?.section).toBe("أ");

    // 11. Parent A watches Student A's progress & today's lessons; Parent B cannot see Student A
    const parentADash = await getParentDashboard(parentA, { date: lessonDate });
    expect(parentADash.children).toHaveLength(1);
    expect(parentADash.children[0].completedTasks).toBe(1);
    expect(parentADash.children[0].todayLessons[0].lessonTitle).toBe("الجهاز الهضمي");

    const parentBDash = await getParentDashboard(parentB, { date: lessonDate });
    expect(parentBDash.children).toHaveLength(1);
    expect(parentBDash.children[0].totalTasks).toBe(0);
    expect(parentBDash.children[0].todayLessons).toHaveLength(0);

    // 12. Teacher tracks Student A's completion & study time and sends feedback
    const tracking = await getTeacherTaskTracking(teacherUser, { taskId: approved.primaryTaskId! });
    expect(tracking.summary.completedCount).toBe(1);
    expect(tracking.summary.totalStudyMinutes).toBe(25);
    expect(tracking.students[0].studentId).toBe(studentADbId);
    expect(tracking.students[0].attachmentUrl).toBe("https://example.com/digestive-notes.jpg");

    const fb = await addTeacherFeedback(teacherUser, {
      taskId: approved.primaryTaskId!,
      studentId: studentADbId,
      feedback: "أحسنت يا خالد، ملخص الجهاز الهضمي ممتاز ومرتب!",
    });
    expect(fb.teacherFeedback).toContain("أحسنت يا خالد");
  }, 30_000);
});
