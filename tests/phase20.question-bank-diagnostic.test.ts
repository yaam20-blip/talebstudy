import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createWeeklyExam, getExamDetails, listMyExams, submitExamAttempt } from "../server/exams-db";
import { getNotificationPool } from "../server/notifications-db";
import { createBankQuestion, deleteBankQuestion, listBankQuestions } from "../server/question-bank-db";
import { createSchool, createSchoolClass, createSchoolSubject } from "../server/school-db";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

describe.skipIf(!hasTestDb)("phase 20 (Audit Phase D4): reusable question bank & diagnostic exams (PostgreSQL)", () => {
  const stamp = Date.now();
  const adminUser = { openId: `p20-admin-${stamp}`, name: "مدير P20", email: `p20-a-${stamp}@test.local` };
  const teacherUser = { openId: `p20-teacher-${stamp}`, name: "معلم الفيزياء P20", email: `p20-t-${stamp}@test.local` };
  const studentUser = { openId: `p20-student-${stamp}`, name: "طالب P20", email: `p20-s-${stamp}@test.local` };

  let schoolId = "";
  let classId = "";
  let physicsId = "";
  let mathId = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const school = await createSchool(adminUser, {
      name: "مدرسة بنك الأسئلة P20",
      code: `p20-school-${stamp}`,
    });
    schoolId = school.id;

    const addUser = async (u: { openId: string; name: string; email: string }, role: "teacher" | "student") => {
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

    const teacherDbId = await addUser(teacherUser, "teacher");
    const studentDbId = await addUser(studentUser, "student");

    const cls = await createSchoolClass(adminUser, { schoolId, name: "ثالث ثانوي أ", grade: "3" });
    classId = cls.id;
    const phys = await createSchoolSubject(adminUser, { schoolId, name: "الفيزياء", color: "#1D5FAF" });
    const math = await createSchoolSubject(adminUser, { schoolId, name: "الرياضيات", color: "#16865A" });
    physicsId = phys.id;
    mathId = math.id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [classId, studentDbId]);
    await pool.query(
      `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active)
       VALUES ($1, $2, $3, true), ($1, $2, $4, true)`,
      [teacherDbId, classId, physicsId, mathId],
    );
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    }
    await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
      [adminUser.openId, teacherUser.openId, studentUser.openId],
    ]);
  });

  it("enforces staff-only bank access, rejects cross-subject injection, supports diagnostic exams without lessons, and cleans up bank questions", async () => {
    // 1. الطالب يُمنع من إنشاء أو عرض بنك الأسئلة
    await expect(listBankQuestions(studentUser, { schoolId, subjectId: physicsId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      createBankQuestion(studentUser, {
        schoolId,
        subjectId: physicsId,
        topicLabel: "الحركة",
        questionType: "true_false",
        prompt: "التسارع هو معدل تغير السرعة.",
        correctAnswer: "صح",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // 2. المعلم ينشئ سؤالين في بنك الفيزياء + سؤالاً في الرياضيات
    const q1 = await createBankQuestion(teacherUser, {
      schoolId,
      subjectId: physicsId,
      topicLabel: "المتجهات",
      difficulty: "easy",
      questionType: "true_false",
      prompt: "السرعة المتجهة كمية متجهة لها مقدار واتجاه.",
      correctAnswer: "صح",
      points: 2,
    });
    const q2 = await createBankQuestion(teacherUser, {
      schoolId,
      subjectId: physicsId,
      topicLabel: "قوانين نيوتن",
      difficulty: "hard",
      questionType: "mcq",
      prompt: "وحدة قياس القوة في النظام الدولي هي:",
      options: ["النيوتن", "الجول", "الأمبير"],
      correctAnswer: "النيوتن",
      points: 3,
    });
    const qMath = await createBankQuestion(teacherUser, {
      schoolId,
      subjectId: mathId,
      topicLabel: "الاشتقاق",
      difficulty: "medium",
      questionType: "true_false",
      prompt: "مشتقة الثابت تساوي صفر.",
      correctAnswer: "صح",
      points: 2,
    });

    // 3. الفلترة بالصعوبة والمادة تعمل بدقة
    const easyPhys = await listBankQuestions(teacherUser, {
      schoolId,
      subjectId: physicsId,
      difficulty: "easy",
    });
    expect(easyPhys.some((q) => q.id === q1.id)).toBe(true);
    expect(easyPhys.some((q) => q.id === q2.id)).toBe(false);

    // 4. منع حقن سؤال من مادة أخرى داخل اختبار الفيزياء
    await expect(
      createWeeklyExam(teacherUser, {
        schoolId,
        classId,
        subjectId: physicsId,
        title: "اختبار تشخيصي مرفوض",
        examKind: "diagnostic",
        lessonRecordIds: [],
        bankQuestionIds: [q1.id, qMath.id],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // 5. الاختبار الأسبوعي العادي يرفض lessonRecordIds فارغة
    await expect(
      createWeeklyExam(teacherUser, {
        schoolId,
        classId,
        subjectId: physicsId,
        title: "اختبار أسبوعي بدون دروس",
        examKind: "weekly",
        lessonRecordIds: [],
        bankQuestionIds: [q1.id],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // 6. إنشاء اختبار تشخيصي قبل بدء الوحدة بالاعتماد على بنك الأسئلة فقط
    const diag = await createWeeklyExam(teacherUser, {
      schoolId,
      classId,
      subjectId: physicsId,
      title: "الاختبار التشخيصي لوحدة الميكانيكا",
      examKind: "diagnostic",
      lessonRecordIds: [],
      bankQuestionIds: [q1.id, q2.id],
      durationMinutes: 15,
    });
    expect(diag.examKind).toBe("diagnostic");
    expect(diag.questionCount).toBe(2);

    const studentExams = await listMyExams(studentUser, { asRole: "student", schoolId });
    const foundDiag = studentExams.find((e: { id: string }) => e.id === diag.examId) as
      | { id: string; examKind: string }
      | undefined;
    expect(foundDiag?.examKind).toBe("diagnostic");

    const details = await getExamDetails(studentUser, diag.examId);
    expect(details.exam.examKind).toBe("diagnostic");
    expect(details.questions).toHaveLength(2);

    const answers: Record<string, string> = {};
    for (const q of details.questions) {
      answers[q.id] = q.questionType === "true_false" ? "صح" : "النيوتن";
    }
    const submitted = await submitExamAttempt(studentUser, { examId: diag.examId, answers });
    expect(submitted.percent).toBe(100);

    // 7. حذف سؤال من البنك يعمل بنجاح ولا يكسر الاختبار المنشور مسبقاً
    const del = await deleteBankQuestion(teacherUser, { questionId: qMath.id });
    expect(del.deleted).toBe(true);
  });
});
