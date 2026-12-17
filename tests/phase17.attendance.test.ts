import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  getSlotAttendance,
  getStudentAttendanceSummary,
  recordSlotAttendance,
} from "../server/attendance-db";
import { getParentDashboard, recordAndApproveLesson, upsertTimetableSlot } from "../server/learning-db";
import { getNotificationPool } from "../server/notifications-db";
import { createSchool, createSchoolClass, createSchoolSubject } from "../server/school-db";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

describe.skipIf(!hasTestDb)("phase 17 (Audit Phase D1): daily attendance, parent alerts & makeup tasks (PostgreSQL)", () => {
  const stamp = Date.now();
  const adminUser = { openId: `p17-admin-${stamp}`, name: "مدير P17", email: `p17-a-${stamp}@test.local` };
  const teacherUser = { openId: `p17-teacher-${stamp}`, name: "معلم الفيزياء P17", email: `p17-t-${stamp}@test.local` };
  const otherTeacher = { openId: `p17-other-t-${stamp}`, name: "معلم آخر P17", email: `p17-ot-${stamp}@test.local` };
  const studentPresent = { openId: `p17-sp-${stamp}`, name: "طالب حاضر P17", email: `p17-sp-${stamp}@test.local` };
  const studentAbsent = { openId: `p17-sa-${stamp}`, name: "طالب غائب P17", email: `p17-sa-${stamp}@test.local` };
  const studentOutsider = { openId: `p17-so-${stamp}`, name: "طالب خارج الصف", email: `p17-so-${stamp}@test.local` };
  const parentAbsent = { openId: `p17-pa-${stamp}`, name: "ولي أمر الغائب P17", email: `p17-pa-${stamp}@test.local` };
  const parentUnrelated = { openId: `p17-pu-${stamp}`, name: "ولي أمر غير مرتبط", email: `p17-pu-${stamp}@test.local` };

  let schoolId = "";
  let classId = "";
  let subjectId = "";
  let slotId = "";
  let studentPresentId = "";
  let studentAbsentId = "";
  let studentOutsiderId = "";
  let parentAbsentId = "";

  const lessonDate = new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    const pool = getNotificationPool();
    const school = await createSchool(adminUser, {
      name: "مدرسة الحضور P17",
      code: `p17-school-${stamp}`,
    });
    schoolId = school.id;

    const addUser = async (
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

    await addUser(teacherUser, "teacher");
    await addUser(otherTeacher, "teacher");
    studentPresentId = await addUser(studentPresent, "student");
    studentAbsentId = await addUser(studentAbsent, "student");
    studentOutsiderId = await addUser(studentOutsider, "student");
    parentAbsentId = await addUser(parentAbsent, "parent");
    await addUser(parentUnrelated, "parent");

    const cls = await createSchoolClass(adminUser, { schoolId, name: "ثالث ثانوي علمي أ", grade: "3" });
    classId = cls.id;
    const subj = await createSchoolSubject(adminUser, { schoolId, name: "الفيزياء", color: "#1D5FAF" });
    subjectId = subj.id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2), ($1, $3)`, [
      classId,
      studentPresentId,
      studentAbsentId,
    ]);
    await pool.query(
      `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
       VALUES ($1, $2, 'الأب', true)`,
      [parentAbsentId, studentAbsentId],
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
    slotId = slot.id as string;

    await recordAndApproveLesson(teacherUser, {
      slotId,
      lessonDate,
      lessonTitle: "قوانين نيوتن للحركة",
      lessonTopic: "القانون الثاني لنيوتن",
      pagesRef: "ص 40 - 44",
      approve: true,
      enableCumulativeReview: false,
    });
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    }
    await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
      [
        adminUser.openId,
        teacherUser.openId,
        otherTeacher.openId,
        studentPresent.openId,
        studentAbsent.openId,
        studentOutsider.openId,
        parentAbsent.openId,
        parentUnrelated.openId,
      ],
    ]);
  });

  it("enforces teacher ownership and class membership, queues parent alert, creates idempotent makeup task, and exposes summary to parent", async () => {
    // 1. معلم غير مكلف بالحصة يُرفض
    await expect(getSlotAttendance(otherTeacher, { slotId, lessonDate })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    // 2. طالب خارج الصف يُرفض
    await expect(
      recordSlotAttendance(teacherUser, {
        slotId,
        lessonDate,
        records: [{ studentId: studentOutsiderId, status: "absent" }],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // 3. تسجيل الحضور: طالب حاضر + طالب غائب -> تنبيه ولي الأمر + مهمة تعويضية واحدة
    const firstSave = await recordSlotAttendance(teacherUser, {
      slotId,
      lessonDate,
      createMakeupTasks: true,
      records: [
        { studentId: studentPresentId, status: "present" },
        { studentId: studentAbsentId, status: "absent", note: "غياب بدون عذر" },
      ],
    });
    expect(firstSave.savedCount).toBe(2);
    expect(firstSave.makeupTasksCreated).toBe(1);
    expect(firstSave.parentAlertsQueued).toBe(1);

    // 4. إعادة الحفظ لنفس الحصة واليوم لا تكرّر المهمة التعويضية ولا إشعار ولي الأمر
    const secondSave = await recordSlotAttendance(teacherUser, {
      slotId,
      lessonDate,
      createMakeupTasks: true,
      records: [
        { studentId: studentPresentId, status: "present" },
        { studentId: studentAbsentId, status: "absent", note: "غياب بدون عذر" },
      ],
    });
    expect(secondSave.makeupTasksCreated).toBe(0);
    expect(secondSave.parentAlertsQueued).toBe(0);

    // 5. التحقق من ورقة الحضور والمهمة التعويضية
    const sheet = await getSlotAttendance(teacherUser, { slotId, lessonDate });
    expect(sheet.summary).toMatchObject({ total: 2, present: 1, absent: 1, late: 0, excused: 0, unmarked: 0 });
    const absentRow = sheet.students.find((s) => s.studentId === studentAbsentId);
    expect(absentRow?.makeupTaskId).toBeTruthy();

    // 6. التحقق من وجود إشعار ولي الأمر في طابور Push بحالة queued
    const pool = getNotificationPool();
    const notifRes = await pool.query<{ type: string; status: string; title: string }>(
      `SELECT type, status, title FROM notification_events
       WHERE recipient_id = $1 AND type = 'attendance-alert'`,
      [parentAbsentId],
    );
    expect(notifRes.rows).toHaveLength(1);
    expect(notifRes.rows[0].status).toBe("queued");

    // 7. ملخص الحضور متاح لولي الأمر المرتبط ومرفوض لغير المرتبط
    const summary = await getStudentAttendanceSummary(parentAbsent, { studentId: studentAbsentId, days: 30 });
    expect(summary.absent).toBe(1);
    expect(summary.records[0]?.subjectName).toBe("الفيزياء");

    await expect(
      getStudentAttendanceSummary(parentUnrelated, { studentId: studentAbsentId, days: 30 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // 8. ظهور ملخص الحضور داخل لوحة ولي الأمر المجمّعة
    const dashboard = await getParentDashboard(parentAbsent, { date: lessonDate });
    expect(dashboard.children).toHaveLength(1);
    expect(dashboard.children[0].attendanceSummary.recentAbsences).toBe(1);
    expect(dashboard.children[0].attendanceSummary.todayRecords).toHaveLength(1);
    expect(dashboard.children[0].attendanceSummary.todayRecords[0].status).toBe("absent");
  });
});
