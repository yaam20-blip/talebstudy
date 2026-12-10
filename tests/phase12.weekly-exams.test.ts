import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createWeeklyExam,
  getExamDetails,
  getExamResultsReport,
  gradeExamAttempt,
  listApprovedLessonsForExam,
  listMyExams,
  submitExamAttempt,
} from "../server/exams-db";
import { recordAndApproveLesson, upsertTimetableSlot } from "../server/learning-db";
import { getNotificationPool } from "../server/notifications-db";
import { createSchool, createSchoolClass, createSchoolSubject } from "../server/school-db";
import { listTasksForUser } from "../server/tasks-db";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

describe.skipIf(!hasTestDb)("phase 12: weekly exams, auto-grading, error analysis & remedial tasks (PostgreSQL)", () => {
  const stamp = Date.now();
  const adminUser = { openId: `p12-admin-${stamp}`, name: "مدير", email: `p12-admin-${stamp}@test.local` };
  const teacherUser = { openId: `p12-teacher-${stamp}`, name: "أ. فيصل", email: `p12-t-${stamp}@test.local` };
  const studentA = { openId: `p12-student-a-${stamp}`, name: "عمر", email: `p12-sa-${stamp}@test.local` };
  const studentB = { openId: `p12-student-b-${stamp}`, name: "زياد", email: `p12-sb-${stamp}@test.local` };
  const parentA = { openId: `p12-parent-a-${stamp}`, name: "والد عمر", email: `p12-pa-${stamp}@test.local` };

  let schoolId = "";
  let classAId = "";
  let classBId = "";
  let physicsId = "";
  let slotId = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const school = await createSchool(adminUser, {
      name: "ثانوية مساري العلمية",
      code: `p12-school-${stamp}`,
    });
    schoolId = school.id;

    const addRoleUser = async (
      u: { openId: string; name: string; email: string },
      role: "teacher" | "student" | "parent",
    ) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
        [u.openId, u.name, u.email],
      );
      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3::app_role, true)`,
        [schoolId, r.rows[0].id, role],
      );
      return r.rows[0].id;
    };

    await addRoleUser(teacherUser, "teacher");
    const studentADbId = await addRoleUser(studentA, "student");
    const studentBDbId = await addRoleUser(studentB, "student");
    const parentADbId = await addRoleUser(parentA, "parent");

    classAId = (await createSchoolClass(adminUser, { schoolId, name: "ثالث ثانوي أ", section: "أ" })).id;
    classBId = (await createSchoolClass(adminUser, { schoolId, name: "ثالث ثانوي ب", section: "ب" })).id;
    physicsId = (await createSchoolSubject(adminUser, { schoolId, name: "الفيزياء", color: "#1D5FAF" })).id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2), ($3, $4)`, [
      classAId,
      studentADbId,
      classBId,
      studentBDbId,
    ]);
    await pool.query(`INSERT INTO parent_student_links (parent_id, student_id, is_primary) VALUES ($1, $2, true)`, [
      parentADbId,
      studentADbId,
    ]);

    const slot = await upsertTimetableSlot(adminUser, {
      schoolId,
      classId: classAId,
      subjectId: physicsId,
      teacherOpenId: teacherUser.openId,
      dayOfWeek: 0,
      periodNumber: 1,
      startTime: "08:00",
      endTime: "08:45",
    });
    slotId = slot.id;
  }, 20_000);

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
      [adminUser.openId, teacherUser.openId, studentA.openId, studentB.openId, parentA.openId],
    ]);
  });

  it("builds a weekly exam from approved lessons, hides answers pre-submission, auto-grades, creates remedial homework, and grades essay", async () => {
    const lessonDate = new Date().toISOString().slice(0, 10);
    const approved = await recordAndApproveLesson(teacherUser, {
      slotId,
      lessonDate,
      unitName: "الميكانيكا",
      lessonTitle: "قوانين الحركة",
      lessonTopic: "القانون الثاني لنيوتن",
      keyPoints: ["القوة = الكتلة × التسارع", "وحدة النيوتن"],
      approve: true,
      autoApproveActivities: true,
      enableCumulativeReview: false,
    });

    // 1. Teacher fetches approved lessons of the week
    const lessons = await listApprovedLessonsForExam(teacherUser, {
      schoolId,
      classId: classAId,
      subjectId: physicsId,
    });
    expect(lessons.some((l) => l.id === approved.lessonRecordId)).toBe(true);

    // 2. Teacher creates weekly exam from the approved lesson + 1 essay question
    const created = await createWeeklyExam(teacherUser, {
      schoolId,
      classId: classAId,
      subjectId: physicsId,
      title: "الاختبار الأسبوعي الأول — الفيزياء",
      lessonRecordIds: [approved.lessonRecordId],
      durationMinutes: 25,
      customQuestions: [
        {
          lessonRecordId: approved.lessonRecordId,
          questionType: "essay",
          prompt: "فسّر العلاقة بين القوة والتسارع عند ثبات الكتلة.",
          points: 4,
        },
      ],
    });
    expect(created.questionCount).toBeGreaterThanOrEqual(4);
    expect(created.notifiedStudents).toBe(1);

    // 3. Anti-cheating & class isolation checks
    const preDetails = await getExamDetails(studentA, created.examId);
    expect(preDetails.myAttempt).toBeNull();
    expect(preDetails.questions.every((q) => q.correctAnswer === null)).toBe(true);

    await expect(getExamDetails(studentB, created.examId)).rejects.toThrow("صلاحية");
    await expect(submitExamAttempt(studentB, { examId: created.examId, answers: {} })).rejects.toThrow("صف آخر");

    // 4. Student A answers: 1 true_false right ("صح"), 1 mcq wrong ("إجابة خاطئة"), plus essay
    const tfQ = preDetails.questions.find((q) => q.questionType === "true_false")!;
    const mcqQ = preDetails.questions.find((q) => q.questionType === "mcq")!;
    const essayQ = preDetails.questions.find((q) => q.questionType === "essay")!;

    const submitted = await submitExamAttempt(studentA, {
      examId: created.examId,
      answers: {
        [tfQ.id]: "صح",
        [mcqQ.id]: "إجابة خاطئة عمداً",
        [essayQ.id]: "تتناسب القوة طردياً مع التسارع عند ثبات الكتلة.",
      },
    });
    expect(submitted.autoScore).toBe(tfQ.points);
    expect(submitted.status).toBe("submitted"); // essay still needs manual grading
    expect(submitted.weakTopics.length).toBeGreaterThanOrEqual(1);
    expect(submitted.remedialTaskIds.length).toBeGreaterThanOrEqual(1);

    // Duplicate submission rejected
    await expect(submitExamAttempt(studentA, { examId: created.examId, answers: {} })).rejects.toThrow("مسبقاً");

    // 5. Verify automatic remedial homework was assigned ONLY to Student A, NOT Student B
    const studentATasks = await listTasksForUser(studentA, schoolId, "student");
    expect(studentATasks.some((t) => t.id === submitted.remedialTaskIds[0] && t.category === "مهمة علاجية")).toBe(true);
    expect(await listTasksForUser(studentB, schoolId, "student")).toHaveLength(0);

    // 6. Answers are now revealed to Student A after submission
    const postDetails = await getExamDetails(studentA, created.examId);
    expect(postDetails.myAttempt).toBeTruthy();
    expect(postDetails.questions.some((q) => q.correctAnswer !== null)).toBe(true);

    // 7. Teacher inspects class report and grades essay question
    const report = await getExamResultsReport(teacherUser, created.examId);
    expect(report.attemptCount).toBe(1);
    expect(report.mostMissedTopics.length).toBeGreaterThanOrEqual(1);

    const graded = await gradeExamAttempt(teacherUser, {
      attemptId: submitted.attemptId,
      manualScore: 4,
      teacherNote: "تفسير ممتاز للقانون الثاني لنيوتن",
    });
    expect(graded.status).toBe("graded");
    expect(graded.totalScore).toBe(submitted.autoScore + 4);

    // 8. Parent A sees Student A's graded weekly exam score
    const parentExams = await listMyExams(parentA, { asRole: "parent", schoolId });
    expect(parentExams).toHaveLength(1);
    expect(parentExams[0].totalScore).toBe(submitted.autoScore + 4);
    expect(parentExams[0].teacherNote).toContain("ممتاز");
  }, 30_000);
});
