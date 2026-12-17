import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  classifyAchievementLevel,
  getSchoolExecutiveReport,
  getStudentAnalyticsReport,
} from "../server/analytics-db";
import { recordSlotAttendance } from "../server/attendance-db";
import { createWeeklyExam, submitExamAttempt } from "../server/exams-db";
import { recordAndApproveLesson, recordStudySession, upsertTimetableSlot } from "../server/learning-db";
import { getNotificationPool } from "../server/notifications-db";
import { createSchool, createSchoolClass, createSchoolSubject } from "../server/school-db";
import { buildSchoolReportCsv, escapeCsvCell } from "../shared/csv-export";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

describe("phase 18 (Audit Phase D2): CSV export safety & achievement classification", () => {
  it("neutralizes Excel formula injection and emits UTF-8 BOM Arabic CSV", () => {
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell("+123")).toBe("'+123");
    expect(escapeCsvCell("-5")).toBe("'-5");
    expect(escapeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell('نص, "مقتبس"')).toBe('"نص, ""مقتبس"""');

    expect(classifyAchievementLevel(95)).toBe("ممتاز");
    expect(classifyAchievementLevel(82)).toBe("جيد جدًا");
    expect(classifyAchievementLevel(73)).toBe("جيد");
    expect(classifyAchievementLevel(60)).toBe("يحتاج إلى تحسين");

    const csv = buildSchoolReportCsv({
      schoolName: "مدرسة النجاح",
      days: 30,
      generatedAt: "2026-12-17T20:00:00Z",
      overview: {
        studentsCount: 12,
        teachersCount: 4,
        classesCount: 2,
        approvedLessonsCount: 18,
        taskCompletionRate: 85,
        avgExamPercent: 88,
        attendanceRate: 96,
      },
      classes: [
        { className: "ثالث ثانوي أ", studentsCount: 6, completionRate: 90, avgExamPercent: 91, attendanceRate: 98, overdueTasks: 0 },
      ],
      teachers: [
        { teacherName: "أ. خالد", scheduledSlots: 5, lessonsRecorded: 5, lessonsApproved: 5, examsPublished: 2 },
      ],
      atRiskStudents: [
        { studentName: "=طالب", className: "ثالث ثانوي أ", overdueTasks: 2, absences: 1, avgExamPercent: 62, completionRate: 40 },
      ],
    });
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("مدرسة النجاح");
    expect(csv).toContain("'=طالب");
  });
});

describe.skipIf(!hasTestDb)("phase 18 (Audit Phase D2): school executive report & student analytics (PostgreSQL)", () => {
  const stamp = Date.now();
  const adminUser = { openId: `p18-admin-${stamp}`, name: "مدير P18", email: `p18-a-${stamp}@test.local` };
  const teacherUser = { openId: `p18-teacher-${stamp}`, name: "معلم الكيمياء P18", email: `p18-t-${stamp}@test.local` };
  const studentUser = { openId: `p18-student-${stamp}`, name: "طالب متفوق P18", email: `p18-s-${stamp}@test.local` };
  const parentUser = { openId: `p18-parent-${stamp}`, name: "ولي أمر P18", email: `p18-p-${stamp}@test.local` };
  const outsiderUser = { openId: `p18-out-${stamp}`, name: "غريب P18", email: `p18-o-${stamp}@test.local` };

  let schoolId = "";
  let classId = "";
  let subjectId = "";
  let studentDbId = "";
  let parentDbId = "";
  let expectedExamPercent = 0;
  const lessonDate = new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    const pool = getNotificationPool();
    const school = await createSchool(adminUser, { name: "مدرسة التقارير P18", code: `p18-school-${stamp}` });
    schoolId = school.id;

    const addUser = async (
      u: { openId: string; name: string; email: string },
      role?: "teacher" | "student" | "parent",
    ) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
        [u.openId, u.name, u.email],
      );
      if (role) {
        await pool.query(
          `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3::app_role, true)`,
          [schoolId, r.rows[0].id, role],
        );
      }
      return r.rows[0].id;
    };

    await addUser(teacherUser, "teacher");
    studentDbId = await addUser(studentUser, "student");
    parentDbId = await addUser(parentUser, "parent");
    await addUser(outsiderUser);

    const cls = await createSchoolClass(adminUser, { schoolId, name: "ثالث ثانوي علمي", grade: "3" });
    classId = cls.id;
    const subj = await createSchoolSubject(adminUser, { schoolId, name: "الكيمياء", color: "#16865A" });
    subjectId = subj.id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [classId, studentDbId]);
    await pool.query(
      `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary) VALUES ($1, $2, 'الأب', true)`,
      [parentDbId, studentDbId],
    );

    const dayOfWeek = new Date(`${lessonDate}T00:00:00Z`).getUTCDay();
    const slot = await upsertTimetableSlot(adminUser, {
      schoolId,
      classId,
      subjectId,
      teacherOpenId: teacherUser.openId,
      dayOfWeek,
      periodNumber: 1,
      startTime: "08:00",
      endTime: "08:45",
    });

    const lesson = await recordAndApproveLesson(teacherUser, {
      slotId: slot.id as string,
      lessonDate,
      lessonTitle: "الروابط الكيميائية",
      lessonTopic: "الرابطة التساهمية",
      approve: true,
      enableCumulativeReview: false,
    });

    await recordStudySession(studentUser, {
      taskId: lesson.primaryTaskId!,
      startedAt: new Date(Date.now() - 35 * 60_000),
      endedAt: new Date(Date.now() - 5 * 60_000),
      durationSeconds: 1800,
      markCompleted: true,
    });

    await recordSlotAttendance(teacherUser, {
      slotId: slot.id as string,
      lessonDate,
      records: [{ studentId: studentDbId, status: "present" }],
    });

    const exam = await createWeeklyExam(teacherUser, {
      schoolId,
      classId,
      subjectId,
      title: "اختبار الكيمياء الأسبوعي P18",
      lessonRecordIds: [lesson.lessonRecordId],
      durationMinutes: 20,
      customQuestions: [
        {
          lessonRecordId: lesson.lessonRecordId,
          topicLabel: "الرابطة التساهمية",
          questionType: "true_false",
          prompt: "الرابطة التساهمية تنتج عن مشاركة الإلكترونات.",
          correctAnswer: "صح",
          points: 5,
        },
      ],
    });

    const qRes = await pool.query<{ id: string; correctAnswer: string | null }>(
      `SELECT id, correct_answer AS "correctAnswer" FROM exam_questions WHERE exam_id = $1`,
      [exam.examId],
    );
    const answers: Record<string, string> = {};
    for (const q of qRes.rows) {
      answers[q.id] = q.correctAnswer ?? "صح";
    }
    const submitted = await submitExamAttempt(studentUser, {
      examId: exam.examId,
      answers,
    });
    expectedExamPercent = submitted.percent;
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    }
    await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
      [adminUser.openId, teacherUser.openId, studentUser.openId, parentUser.openId, outsiderUser.openId],
    ]);
  });

  it("enforces admin/parent access control and aggregates school & student analytics accurately", async () => {
    await expect(getSchoolExecutiveReport(teacherUser, { schoolId, days: 30 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    const schoolReport = await getSchoolExecutiveReport(adminUser, { schoolId, days: 30 });
    expect(schoolReport.overview.studentsCount).toBe(1);
    expect(schoolReport.overview.teachersCount).toBe(1);
    expect(schoolReport.overview.approvedLessonsCount).toBeGreaterThanOrEqual(1);
    expect(schoolReport.overview.taskCompletionRate).toBe(100);
    expect(schoolReport.overview.avgExamPercent).toBe(expectedExamPercent);
    expect(schoolReport.overview.attendanceRate).toBe(100);
    expect(schoolReport.teachers[0]?.lessonsApproved).toBeGreaterThanOrEqual(1);
    expect(schoolReport.classes[0]?.avgExamPercent).toBe(expectedExamPercent);
    expect(schoolReport.subjects[0]?.subjectName).toBe("الكيمياء");

    const studentReport = await getStudentAnalyticsReport(studentUser, { days: 30 });
    expect(studentReport.totalStudyMinutes).toBeGreaterThanOrEqual(30);
    expect(studentReport.avgExamPercent).toBe(expectedExamPercent);
    expect(studentReport.attendanceRate).toBe(100);
    expect(studentReport.subjectBreakdown[0]?.level).toBe(classifyAchievementLevel(expectedExamPercent));

    // ولي الأمر المرتبط يطّلع على تقرير ابنه، بينما الغريب يُرفض
    const parentView = await getStudentAnalyticsReport(parentUser, { studentId: studentDbId, days: 30 });
    expect(parentView.avgExamPercent).toBe(expectedExamPercent);

    await expect(
      getStudentAnalyticsReport(outsiderUser, { studentId: studentDbId, days: 30 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
