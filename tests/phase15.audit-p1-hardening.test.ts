import type { Request } from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getSessionCookieOptions } from "../server/_core/cookies";
import { trustedExpoWebOrigins } from "../server/_core/cors";
import { isAllowedRedirectUri } from "../server/_core/oauth-state";
import {
  createWeeklyExam,
  getExamDetails,
  gradeExamAttempt,
  startExamAttempt,
  submitExamAttempt,
} from "../server/exams-db";
import { normalizeSafeAttachmentUrl, recordAndApproveLesson, upsertTimetableSlot } from "../server/learning-db";
import { getNotificationPool } from "../server/notifications-db";
import { createSchool, createSchoolClass, createSchoolSubject } from "../server/school-db";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("phase 15 (Audit P1): unit security & configuration hardening", () => {
  it("P1-1: accepts only http/https attachment URLs and rejects javascript:/data:/ftp:/invalid URLs", () => {
    expect(normalizeSafeAttachmentUrl(null)).toBeNull();
    expect(normalizeSafeAttachmentUrl("   ")).toBeNull();
    expect(normalizeSafeAttachmentUrl("https://cdn.talebstudy.com/hw/1.jpg")).toBe("https://cdn.talebstudy.com/hw/1.jpg");
    expect(normalizeSafeAttachmentUrl("http://localhost:8081/file.png")).toBe("http://localhost:8081/file.png");

    expect(() => normalizeSafeAttachmentUrl("javascript:alert(1)")).toThrow("https://");
    expect(() => normalizeSafeAttachmentUrl("data:text/html,<script>alert(1)</script>")).toThrow("https://");
    expect(() => normalizeSafeAttachmentUrl("ftp://files.example.com/a.pdf")).toThrow("https://");
    expect(() => normalizeSafeAttachmentUrl("not a valid url")).toThrow("غير صالحة");
  });

  it("P1-4: accepts owned talebstudy://oauth/callback scheme", () => {
    expect(isAllowedRedirectUri("talebstudy://oauth/callback?code=123", undefined)).toBe(true);
    expect(isAllowedRedirectUri("talebstudy://evil/steal", undefined)).toBe(false);
  });

  it("P1-5: supports configurable SESSION_COOKIE_SAMESITE=lax and comma-separated CORS_ALLOWED_ORIGINS", () => {
    vi.stubEnv("SESSION_COOKIE_SAMESITE", "lax");
    const opts = getSessionCookieOptions({ protocol: "https", secure: true, headers: {} } as Request);
    expect(opts).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });

    vi.stubEnv("CORS_ALLOWED_ORIGINS", "https://app.talebstudy.com, https://www.talebstudy.com, http://localhost:8081, invalid");
    const origins = trustedExpoWebOrigins();
    expect(origins.has("https://app.talebstudy.com")).toBe(true);
    expect(origins.has("https://www.talebstudy.com")).toBe(true);
    expect(origins.has("http://localhost:8081")).toBe(false);
  });
});

describe.skipIf(!hasTestDb)("phase 15 (Audit P1): school quota, exam timer enforcement & subjective grading cap (PostgreSQL)", () => {
  const stamp = Date.now();
  const quotaUser = { openId: `p15-quota-${stamp}`, name: "منشئ مدارس", email: `p15-q-${stamp}@test.local` };
  const adminUser = { openId: `p15-admin-${stamp}`, name: "مدير P15", email: `p15-a-${stamp}@test.local` };
  const teacherUser = { openId: `p15-teacher-${stamp}`, name: "معلم P15", email: `p15-t-${stamp}@test.local` };
  const studentUser = { openId: `p15-student-${stamp}`, name: "طالب P15", email: `p15-s-${stamp}@test.local` };

  const createdSchoolIds: string[] = [];
  let schoolId = "";
  let classId = "";
  let subjectId = "";
  let lessonRecordId = "";
  let teacherDbId = "";
  let studentDbId = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const school = await createSchool(adminUser, {
      name: "مدرسة P15",
      code: `p15-school-${stamp}`,
    });
    schoolId = school.id;
    createdSchoolIds.push(schoolId);

    const addRoleUser = async (
      u: { openId: string; name: string; email: string },
      role: "teacher" | "student",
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

    teacherDbId = await addRoleUser(teacherUser, "teacher");
    studentDbId = await addRoleUser(studentUser, "student");

    classId = (await createSchoolClass(adminUser, { schoolId, name: "ثالث علمي P15", section: "أ" })).id;
    subjectId = (await createSchoolSubject(adminUser, { schoolId, name: "الكيمياء P15", color: "#16865A" })).id;
    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [classId, studentDbId]);

    const slot = await upsertTimetableSlot(adminUser, {
      schoolId,
      classId,
      subjectId,
      teacherOpenId: teacherUser.openId,
      dayOfWeek: 4,
      periodNumber: 2,
      startTime: "09:00",
      endTime: "09:45",
    });

    const approved = await recordAndApproveLesson(teacherUser, {
      slotId: slot.id,
      lessonDate: "2026-12-10",
      lessonTitle: "الروابط الكيميائية",
      lessonTopic: "الرابطة التساهمية والأيونية",
      approve: true,
      enableCumulativeReview: false,
    });
    lessonRecordId = approved.lessonRecordId;
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    for (const sid of createdSchoolIds) {
      await pool.query(`DELETE FROM weekly_exams WHERE school_id = $1`, [sid]);
      await pool.query(`DELETE FROM study_tasks WHERE school_id = $1`, [sid]);
      await pool.query(`DELETE FROM schools WHERE id = $1`, [sid]);
    }
    const openIds = [quotaUser.openId, adminUser.openId, teacherUser.openId, studentUser.openId];
    await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::varchar[])`, [openIds]);
    if (teacherDbId || studentDbId) {
      await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [[teacherDbId, studentDbId].filter(Boolean)]);
    }
  });

  it("P1-2: enforces MAX_SCHOOLS_PER_USER quota on school creation", async () => {
    vi.stubEnv("MAX_SCHOOLS_PER_USER", "2");
    const s1 = await createSchool(quotaUser, { name: "مدرسة 1", code: `p15-q1-${stamp}` });
    createdSchoolIds.push(s1.id);
    const s2 = await createSchool(quotaUser, { name: "مدرسة 2", code: `p15-q2-${stamp}` });
    createdSchoolIds.push(s2.id);

    await expect(
      createSchool(quotaUser, { name: "مدرسة 3", code: `p15-q3-${stamp}` }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  }, 15_000);

  it("P1-3: enforces server exam timer via startExamAttempt, hides answers while in_progress, and caps manualScore to subjectiveMaxScore", async () => {
    const pool = getNotificationPool();
    const created = await createWeeklyExam(teacherUser, {
      schoolId,
      classId,
      subjectId,
      title: "اختبار الروابط P15",
      lessonRecordIds: [lessonRecordId],
      durationMinutes: 15,
      customQuestions: [
        {
          lessonRecordId,
          topicLabel: "الرابطة التساهمية",
          questionType: "essay",
          prompt: "اشرح الفرق بين الرابطة الأيونية والتساهمية.",
          points: 4,
        },
      ],
    });

    // 1. Start attempt -> returns server timer metadata
    const started = await startExamAttempt(studentUser, created.examId);
    expect(started.durationMinutes).toBe(15);
    expect(started.remainingSeconds).toBeGreaterThan(0);

    // 2. While in_progress, answers MUST remain hidden (anti-cheat!)
    const inProgressDetails = await getExamDetails(studentUser, created.examId);
    expect(inProgressDetails.myAttempt?.status).toBe("in_progress");
    expect(inProgressDetails.questions.every((q) => q.correctAnswer === null)).toBe(true);

    // 3. Backdate started_at past duration + grace -> submit MUST be rejected
    await pool.query(
      `UPDATE exam_attempts SET started_at = now() - interval '20 minutes' WHERE id = $1`,
      [started.attemptId],
    );
    await expect(
      submitExamAttempt(studentUser, { examId: created.examId, answers: {} }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // 4. Reset started_at to now -> submit succeeds and updates the existing attempt
    await pool.query(`UPDATE exam_attempts SET started_at = now() WHERE id = $1`, [started.attemptId]);
    const essayQ = inProgressDetails.questions.find((q) => q.questionType === "essay")!;
    const submitted = await submitExamAttempt(studentUser, {
      examId: created.examId,
      answers: { [essayQ.id]: "الأيونية فقد واكتساب والتساهمية مشاركة." },
    });
    expect(submitted.attemptId).toBe(started.attemptId);
    expect(submitted.status).toBe("submitted");

    // 5. Compute exact subjective max score (auto-imported short_answer + our 4-pt essay)
    const subjMaxRes = await pool.query<{ maxSubj: number }>(
      `SELECT COALESCE(SUM(points), 0)::int AS "maxSubj"
       FROM exam_questions
       WHERE exam_id = $1 AND question_type NOT IN ('mcq', 'true_false', 'fill_blank')`,
      [created.examId],
    );
    const maxSubj = subjMaxRes.rows[0].maxSubj;

    // Exceeding subjectiveMaxScore MUST be rejected with BAD_REQUEST
    await expect(
      gradeExamAttempt(teacherUser, {
        attemptId: submitted.attemptId,
        manualScore: maxSubj + 1,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Grading within subjectiveMaxScore succeeds cleanly
    const graded = await gradeExamAttempt(teacherUser, {
      attemptId: submitted.attemptId,
      manualScore: maxSubj,
      teacherNote: "إجابة وافية",
    });
    expect(graded.status).toBe("graded");
    expect(graded.totalScore).toBe(submitted.autoScore + maxSubj);
  }, 20_000);
});
