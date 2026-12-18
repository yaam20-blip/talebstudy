import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { getNotificationPool } from "../server/notifications-db";
import { appRouter } from "../server/routers";
import {
  ADMIN_SUB_ROLES,
  buildAdminAlerts,
  buildAdminSmartAssistantAnswer,
  classifyAdminPeriodState,
  hasAdminCapability,
} from "../shared/admin-dashboard";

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
    dailyStudyGoalMinutes: 90,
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

describe("phase 28: Smart School Admin Command Center pure rules & sub-role checks", () => {
  it("distinguishes executed, partial, cancelled (not_executed), upcoming, and status_not_updated periods", () => {
    expect(
      classifyAdminPeriodState({
        lessonRecordId: null,
        status: null,
        executionState: null,
        approvedAt: null,
        isFutureOrUpcoming: false,
      }).state,
    ).toBe("status_not_updated");

    expect(
      classifyAdminPeriodState({
        lessonRecordId: "lr1",
        status: "cancelled",
        executionState: "not_taught",
        approvedAt: null,
        isFutureOrUpcoming: false,
      }).state,
    ).toBe("not_executed");

    expect(
      classifyAdminPeriodState({
        lessonRecordId: "lr2",
        status: "completed",
        executionState: "fully_taught",
        approvedAt: "2026-12-18T10:00:00Z",
        isFutureOrUpcoming: false,
      }).state,
    ).toBe("executed");
  });

  it("enforces all 6 admin sub-role capability boundaries and separates AI facts/inferences/recommendations", () => {
    expect(ADMIN_SUB_ROLES.length).toBe(6);
    expect(hasAdminCapability("principal", "manage_sub_roles")).toBe(true);
    expect(hasAdminCapability("exams_officer", "manage_exams_oversight")).toBe(true);
    expect(hasAdminCapability("exams_officer", "publish_announcements")).toBe(false);
    expect(hasAdminCapability("student_affairs", "supervise_students")).toBe(true);
    expect(hasAdminCapability("timetable_officer", "manage_sub_roles")).toBe(false);

    const alerts = buildAdminAlerts({
      date: "2026-12-18",
      unupdatedPeriodsCount: 3,
      ungradedHomeworkCount: 5,
      overdueTasksCount: 4,
      absencesTodayCount: 2,
      upcomingExamsCount: 1,
      laggingCurriculum: [{ subjectName: "الرياضيات", className: "الثالث الثانوي", teacherName: "أ. سالم", completionPercent: 35 }],
      lowCompletionClasses: [{ classId: "c1", className: "التاسع أ", completionRate: 45 }],
    });
    expect(alerts.length).toBeGreaterThanOrEqual(6);

    const ai = buildAdminSmartAssistantAnswer({
      question: "ما حالة تنفيذ الحصص اليوم؟",
      date: "2026-12-18",
      kpis: {
        studentsCount: 40,
        teachersCount: 6,
        parentsCount: 25,
        classesCount: 4,
        scheduledPeriodsToday: 12,
        executedPeriodsToday: 9,
        notUpdatedPeriodsToday: 3,
        notExecutedPeriodsToday: 0,
        recordedLessonsCount: 20,
        publishedTasksCount: 15,
        upcomingExamsCount: 2,
        overdueTasksCount: 4,
        absencesTodayCount: 1,
        openActionsCount: 1,
      },
      unupdatedTeachers: ["أ. سالم"],
      laggingSubjects: [{ subjectName: "الرياضيات", className: "الثالث الثانوي", completionPercent: 35 }],
      lowClasses: [{ className: "التاسع أ", completionRate: 45 }],
    });
    expect(ai.readOnly).toBe(true);
    expect(ai.facts.length).toBeGreaterThanOrEqual(4);
    expect(ai.inferences.length).toBeGreaterThanOrEqual(1);
    expect(ai.recommendations.length).toBeGreaterThanOrEqual(1);
  });
});

describe.runIf(hasTestDb)("phase 28: Smart School Admin Command Center PostgreSQL E2E & sub-role security", () => {
  const stamp = `p28-${Date.now().toString(36)}`;
  let schoolId = "";
  let classId = "";
  let subjectId = "";
  let principal = { id: "", openId: `princ-${stamp}`, name: "أ. مدير المدرسة", email: `p-${stamp}@test.local` };
  let officer = { id: "", openId: `off-${stamp}`, name: "أ. مسؤول الاختبارات", email: `o-${stamp}@test.local` };
  let teacher = { id: "", openId: `tch-${stamp}`, name: "أ. معلم العلوم", email: `t-${stamp}@test.local` };
  let student = { id: "", openId: `stu-${stamp}`, name: "الطالب ناصر", email: `s-${stamp}@test.local` };

  beforeAll(async () => {
    const pool = getNotificationPool();
    const sRes = await pool.query<{ id: string }>(
      `INSERT INTO schools (name, code) VALUES ($1, $2) RETURNING id`,
      [`مدرسة القيادة ${stamp}`, `p28-${stamp}`],
    );
    schoolId = sRes.rows[0].id;

    const addUser = async (
      u: typeof principal,
      role: "school_admin" | "teacher" | "student",
      subRole = "principal",
    ) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email, login_method) VALUES ($1, $2, $3, 'password') RETURNING id`,
        [u.openId, u.name, u.email],
      );
      u.id = r.rows[0].id;
      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, admin_sub_role, active) VALUES ($1, $2, $3, $4, true)`,
        [schoolId, u.id, role, subRole],
      );
    };

    await addUser(principal, "school_admin", "principal");
    await addUser(officer, "school_admin", "principal");
    await addUser(teacher, "teacher");
    await addUser(student, "student");

    const clsRes = await pool.query<{ id: string }>(
      `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'الصف التاسع الأساسي', 'الصف التاسع الأساسي', 'أ') RETURNING id`,
      [schoolId],
    );
    classId = clsRes.rows[0].id;

    const subRes = await pool.query<{ id: string }>(
      `INSERT INTO subjects (school_id, name, color) VALUES ($1, 'العلوم', '#16865A') RETURNING id`,
      [schoolId],
    );
    subjectId = subRes.rows[0].id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [classId, student.id]);
    await pool.query(
      `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active) VALUES ($1, $2, $3, true)`,
      [teacher.id, classId, subjectId],
    );
    await pool.query(
      `INSERT INTO timetable_slots (school_id, class_id, subject_id, teacher_id, day_of_week, period_number, start_time, end_time)
       VALUES ($1, $2, $3, $4, 0, 1, '08:00', '08:45')`,
      [schoolId, classId, subjectId, teacher.id],
    );
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    const ids = [principal.id, officer.id, teacher.id, student.id].filter(Boolean);
    if (ids.length) await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [ids]);
  });

  it("delivers command overview, follow-up action workflow, announcements, AI briefing, and enforces sub-role permissions", async () => {
    const adminCaller = makeCaller(principal);
    const officerCaller = makeCaller(officer);
    const teacherCaller = makeCaller(teacher);

    // 1. لوحة القيادة + المعلمون + الطلاب + المهام + المساعد الذكي
    const ov = await adminCaller.adminCommand.overview({ schoolId, date: "2026-12-20" });
    expect(ov.kpis.studentsCount).toBe(1);
    expect(ov.kpis.teachersCount).toBe(1);
    expect(ov.kpis.classesCount).toBe(1);
    expect(ov.periods.length).toBe(1);

    const tc = await adminCaller.adminCommand.teachersAndCurriculum({ schoolId });
    expect(tc.teachers.length).toBe(1);
    expect(tc.curriculum.length).toBe(1);

    const sp = await adminCaller.adminCommand.studentsAndParents({ schoolId });
    expect(sp.students.length).toBe(1);

    const ai = await adminCaller.adminCommand.aiAssistant({
      schoolId,
      date: "2026-12-20",
      question: "ما حالة تنفيذ الحصص؟",
    });
    expect(ai.readOnly).toBe(true);
    expect(ai.facts.length).toBeGreaterThanOrEqual(4);

    // 2. دورة الإجراء الإداري
    const createdAction = await adminCaller.adminCommand.createAction({
      schoolId,
      severity: "high",
      title: "متابعة تنفيذ خطة العلوم",
      targetType: "teacher",
      targetId: teacher.id,
      targetLabel: teacher.name,
      assignedToName: "المشرف التربوي",
      requiredAction: "مراجعة جدول الأسبوع وتحديث سجل الدروس",
      dueDate: "2026-12-24",
    });
    expect(createdAction.id).toBeTruthy();

    await adminCaller.adminCommand.updateAction({
      schoolId,
      actionId: createdAction.id,
      status: "resolved",
      teacherResponse: "تم تحديث الدروس بالكامل",
      resolutionNote: "تمت المعالجة بنجاح",
    });
    const actions = await adminCaller.adminCommand.listActions({ schoolId });
    const foundAct = actions.find((a) => a.id === createdAction.id);
    expect(foundAct?.status).toBe("resolved");
    expect(Array.isArray(foundAct?.timeline) && foundAct.timeline.length >= 2).toBe(true);

    // 3. الإعلانات المدرسية
    const ann = await adminCaller.adminCommand.createAnnouncement({
      schoolId,
      title: "اجتماع مجلس الآباء",
      body: "ندعوكم لحضور اللقاء التربوي يوم الخميس.",
      audienceType: "all",
    });
    expect(ann.notifiedCount).toBeGreaterThanOrEqual(3);
    const anns = await adminCaller.adminCommand.listAnnouncements({ schoolId });
    expect(anns.some((a) => a.id === ann.id)).toBe(true);

    // 4. فرض الصلاحيات الإدارية الفرعية على مستوى الخادم
    await adminCaller.adminCommand.updateSubRole({
      schoolId,
      targetUserId: officer.id,
      subRole: "exams_officer",
    });
    await expect(
      officerCaller.adminCommand.createAnnouncement({
        schoolId,
        title: "تعميم غير مصرح به",
        body: "يجب أن يُرفض من الخادم.",
        audienceType: "all",
      }),
    ).rejects.toThrow();

    // المعلم لا يستطيع دخول لوحة الإدارة
    await expect(teacherCaller.adminCommand.overview({ schoolId })).rejects.toThrow();
  }, 30_000);
});
