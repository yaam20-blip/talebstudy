import type { Request } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hashPassword } from "../server/_core/password";
import { sdk } from "../server/_core/sdk";
import {
  consumePasswordResetToken,
  createLocalUser,
  createPasswordResetToken,
  deleteUserAccount,
  getLocalUserByEmail,
  updateLocalUserPassword,
} from "../server/db";
import { createWeeklyExam } from "../server/exams-db";
import { getParentDashboard, recordAndApproveLesson, upsertTimetableSlot } from "../server/learning-db";
import {
  claimDueNotificationEvents,
  enqueueDueNotificationEvents,
  getNotificationPool,
} from "../server/notifications-db";
import { createSchool, createSchoolClass, createSchoolSubject } from "../server/school-db";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

function bearerReq(token: string): Request {
  return {
    headers: { authorization: `Bearer ${token}` },
    protocol: "https",
    secure: true,
    hostname: "localhost",
  } as unknown as Request;
}

describe.skipIf(!hasTestDb)("phase 14 (Audit P0): account deletion safety, global session revocation & queued push notifications", () => {
  const stamp = Date.now();
  const adminUser = { openId: `p14-admin-${stamp}`, name: "مدير P14", email: `p14-admin-${stamp}@test.local` };
  const teacherLessons = { openId: `p14-tl-${stamp}`, name: "معلم حصص", email: `p14-tl-${stamp}@test.local` };
  const teacherExams = { openId: `p14-te-${stamp}`, name: "معلم اختبارات", email: `p14-te-${stamp}@test.local` };
  const studentUser = { openId: `p14-stu-${stamp}`, name: "طالب P14", email: `p14-stu-${stamp}@test.local` };
  const parentUser = { openId: `p14-par-${stamp}`, name: "ولي أمر P14", email: `p14-par-${stamp}@test.local` };
  const authEmail = `p14-auth-${stamp}@test.local`;

  let schoolId = "";
  let classId = "";
  let subjectId = "";
  let studentDbId = "";
  let parentDbId = "";
  let teacherLessonsDbId = "";
  let teacherExamsDbId = "";
  let authUserId = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const school = await createSchool(adminUser, {
      name: "مدرسة تدقيق P14",
      code: `p14-school-${stamp}`,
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

    teacherLessonsDbId = await addRoleUser(teacherLessons, "teacher");
    teacherExamsDbId = await addRoleUser(teacherExams, "teacher");
    studentDbId = await addRoleUser(studentUser, "student");
    parentDbId = await addRoleUser(parentUser, "parent");

    classId = (await createSchoolClass(adminUser, { schoolId, name: "أول ثانوي P14", section: "أ" })).id;
    subjectId = (await createSchoolSubject(adminUser, { schoolId, name: "الرياضيات P14", color: "#1D5FAF" })).id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [classId, studentDbId]);
    await pool.query(`INSERT INTO parent_student_links (parent_id, student_id) VALUES ($1, $2)`, [parentDbId, studentDbId]);
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM weekly_exams WHERE school_id = $1`, [schoolId]);
      await pool.query(`DELETE FROM study_tasks WHERE school_id = $1`, [schoolId]);
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    }
    const userIds = [teacherLessonsDbId, teacherExamsDbId, studentDbId, parentDbId, authUserId].filter(Boolean);
    if (userIds.length) {
      await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [userIds]);
    }
    await pool.query(`DELETE FROM app_users WHERE open_id = $1`, [adminUser.openId]);
  });

  it("P0-2: invalidates sessions across all devices on password change and password reset", async () => {
    const initialHash = await hashPassword("InitialPass123!");
    const created = await createLocalUser({
      name: "مستخدم الجلسات",
      email: authEmail,
      passwordHash: initialHash,
    });
    authUserId = created.id;

    // Two devices logged in simultaneously
    const tokenDeviceA = await sdk.createSessionToken(created.openId, { name: created.name ?? "" });
    const tokenDeviceB = await sdk.createSessionToken(created.openId, { name: created.name ?? "" });

    await expect(sdk.authenticateRequest(bearerReq(tokenDeviceA))).resolves.toMatchObject({ openId: created.openId });
    await expect(sdk.authenticateRequest(bearerReq(tokenDeviceB))).resolves.toMatchObject({ openId: created.openId });

    // Device B changes password -> invalidates Device A and old Device B
    const newHash = await hashPassword("ChangedPass456!");
    const invalidatedAt = await updateLocalUserPassword(created.openId, newHash);
    const freshTokenB = await sdk.createSessionToken(created.openId, {
      name: created.name ?? "",
      issuedAtMs: Math.max(Date.now(), invalidatedAt.getTime() + 1),
    });

    await expect(sdk.authenticateRequest(bearerReq(tokenDeviceA))).rejects.toThrow("invalidated");
    await expect(sdk.authenticateRequest(bearerReq(tokenDeviceB))).rejects.toThrow("invalidated");
    await expect(sdk.authenticateRequest(bearerReq(freshTokenB))).resolves.toMatchObject({ openId: created.openId });

    // Password reset -> invalidates freshTokenB too!
    const { code } = await createPasswordResetToken(created.id);
    const resetHash = await hashPassword("ResetPass789!");
    const resetResult = await consumePasswordResetToken({
      email: authEmail,
      code,
      newPasswordHash: resetHash,
    });
    expect(resetResult.ok).toBe(true);
    await expect(sdk.authenticateRequest(bearerReq(freshTokenB))).rejects.toThrow("invalidated");

    // Subsequent login works cleanly
    const afterResetUser = await getLocalUserByEmail(authEmail);
    expect(afterResetUser?.sessionValidAfter).toBeTruthy();
    const postResetToken = await sdk.createSessionToken(created.openId, {
      name: created.name ?? "",
      issuedAtMs: Math.max(Date.now(), new Date(afterResetUser!.sessionValidAfter!).getTime() + 1),
    });
    await expect(sdk.authenticateRequest(bearerReq(postResetToken))).resolves.toMatchObject({ openId: created.openId });
  }, 20_000);

  it("P0-3: queues lesson-homework, weekly-exam, and proactive parent-overdue-alert for push delivery without read side-effects", async () => {
    const pool = getNotificationPool();
    const lessonDate = "2026-12-10";

    const slot = await upsertTimetableSlot(adminUser, {
      schoolId,
      classId,
      subjectId,
      teacherOpenId: teacherLessons.openId,
      dayOfWeek: 4,
      periodNumber: 1,
      startTime: "08:00",
      endTime: "08:45",
    });

    // Approve lesson with an overdue dueAt so we can also test proactive parent overdue alerts!
    const approved = await recordAndApproveLesson(teacherLessons, {
      slotId: slot.id,
      lessonDate,
      lessonTitle: "المتتابعات",
      lessonTopic: "المتتابعة الحسابية",
      homeworkDueAt: new Date(Date.now() - 2 * 60 * 60_000),
      approve: true,
      enableCumulativeReview: false,
    });

    const hwNotif = await pool.query<{ status: string; scheduled_for: Date | null }>(
      `SELECT status::text, scheduled_for FROM notification_events
       WHERE recipient_id = $1 AND type = 'lesson-homework' AND dedupe_key = $2`,
      [studentDbId, `lesson-hw:${approved.lessonRecordId}:${studentDbId}`],
    );
    expect(hwNotif.rows[0]?.status).toBe("queued");
    expect(hwNotif.rows[0]?.scheduled_for).toBeTruthy();

    // Assign teacherExams to the same class+subject and create a weekly exam (no study_tasks authored by teacherExams!)
    await pool.query(
      `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active)
       VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING`,
      [teacherExamsDbId, classId, subjectId],
    );
    const exam = await createWeeklyExam(teacherExams, {
      schoolId,
      classId,
      subjectId,
      title: "اختبار المتتابعات",
      lessonRecordIds: [approved.lessonRecordId],
    });
    const examNotif = await pool.query<{ status: string; scheduled_for: Date | null }>(
      `SELECT status::text, scheduled_for FROM notification_events
       WHERE recipient_id = $1 AND type = 'weekly-exam' AND dedupe_key = $2`,
      [studentDbId, `weekly-exam:${exam.examId}:${studentDbId}`],
    );
    expect(examNotif.rows[0]?.status).toBe("queued");
    expect(examNotif.rows[0]?.scheduled_for).toBeTruthy();

    // Calling getParentDashboard must NOT write parent-overdue-alert as a side effect
    const parentDash = await getParentDashboard(parentUser, { date: lessonDate });
    expect(parentDash.children[0]?.overdueTasksCount).toBeGreaterThanOrEqual(1);
    const beforeEnqueue = await pool.query(
      `SELECT id FROM notification_events WHERE recipient_id = $1 AND type = 'parent-overdue-alert'`,
      [parentDbId],
    );
    expect(beforeEnqueue.rows).toHaveLength(0);

    // Calling enqueueDueNotificationEvents MUST proactively enqueue parent-overdue-alert as 'queued'
    await enqueueDueNotificationEvents();
    const afterEnqueue = await pool.query<{ id: string; status: string }>(
      `SELECT id, status::text FROM notification_events WHERE recipient_id = $1 AND type = 'parent-overdue-alert'`,
      [parentDbId],
    );
    expect(afterEnqueue.rows).toHaveLength(1);
    expect(afterEnqueue.rows[0].status).toBe("queued");

    // Verify claimDueNotificationEvents actually claims our queued events
    const claimed = await claimDueNotificationEvents(100);
    const claimedIds = new Set(claimed.map((e) => e.id));
    expect(claimedIds.has(afterEnqueue.rows[0].id)).toBe(true);
  }, 20_000);

  it("P0-1: anonymizes teacher with weekly_exams (no FK crash) and preserves timetable/lessons on account deletion", async () => {
    const pool = getNotificationPool();

    // teacherExams authored ONLY a weekly_exam (ZERO study_tasks) -> must NOT throw FK 23503!
    const resExamTeacher = await deleteUserAccount(teacherExams.openId);
    expect(resExamTeacher).toEqual({ deleted: true, mode: "anonymized" });

    const examStillExists = await pool.query(`SELECT id FROM weekly_exams WHERE created_by = $1`, [teacherExamsDbId]);
    expect(examStillExists.rows.length).toBeGreaterThanOrEqual(1);

    const anonymizedExamTeacher = await pool.query<{ name: string; email: string | null; session_valid_after: Date | null }>(
      `SELECT name, email, session_valid_after FROM app_users WHERE id = $1`,
      [teacherExamsDbId],
    );
    expect(anonymizedExamTeacher.rows[0]?.name).toBe("حساب محذوف");
    expect(anonymizedExamTeacher.rows[0]?.email).toBeNull();
    expect(anonymizedExamTeacher.rows[0]?.session_valid_after).toBeTruthy();

    // teacherLessons authored timetable_slots + lesson_records -> must anonymize and preserve slots/lessons!
    const resLessonTeacher = await deleteUserAccount(teacherLessons.openId);
    expect(resLessonTeacher).toEqual({ deleted: true, mode: "anonymized" });

    const slotsPreserved = await pool.query(`SELECT id FROM timetable_slots WHERE teacher_id = $1`, [teacherLessonsDbId]);
    expect(slotsPreserved.rows.length).toBeGreaterThanOrEqual(1);
    const lessonsPreserved = await pool.query(`SELECT id FROM lesson_records WHERE teacher_id = $1`, [teacherLessonsDbId]);
    expect(lessonsPreserved.rows.length).toBeGreaterThanOrEqual(1);
  }, 20_000);
});
