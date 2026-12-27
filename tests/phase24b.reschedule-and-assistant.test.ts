import { createSchool } from "../server/school-db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { appRouter } from "../server/routers";
import { getNotificationPool } from "../server/notifications-db";
import {
  buildSmartStudentRecommendations,
  findConflictFreeSlot,
  validatePersonalScheduleWindow,
} from "../shared/smart-assistant";
import type { CalendarTaskItem } from "../shared/student-calendar";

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

describe("phase 24B: conflict-free rescheduler & Smart Student Assistant engine", () => {
  const todayKey = "2026-12-18";

  it("finds conflict-free slots respecting school end, evening break, existing slots, and sleep time", () => {
    const slot = findConflictFreeSlot({
      taskId: "t1",
      durationMinutes: 40,
      todayKey,
      preferences: {
        schoolEndTime: "13:30",
        lunchRestMinutes: 60, // study starts 14:30
        eveningBreakStart: "18:00",
        eveningBreakMinutes: 60, // 18:00 - 19:00 blocked
        sleepTime: "21:30",
        shortBreakMinutes: 15,
        maxSessionMinutes: 50,
      },
      busyIntervals: [
        { date: todayKey, startTime: "14:30", endTime: "17:45" }, // blocks afternoon before evening break
      ],
    });

    expect(slot).toBeTruthy();
    expect(slot!.plannedDate).toBe(todayKey);
    // يتخطى استراحة المساء 18:00-19:00 + 15 دقيقة استراحة → يبدأ 19:15
    expect(slot!.plannedStartTime).toBe("19:15");
    expect(slot!.plannedEndTime).toBe("19:55");
  });

  it("rejects personal schedules colliding with school hours, sleep time, or another scheduled task", () => {
    const schoolConflict = validatePersonalScheduleWindow({
      plannedDate: todayKey,
      plannedStartTime: "11:00",
      plannedEndTime: "11:45",
      preferences: { schoolEndTime: "13:30", sleepTime: "21:30" },
      otherSchedulesOnDate: [],
      currentTaskId: "t1",
    });
    expect(schoolConflict.ok).toBe(false);

    const sleepConflict = validatePersonalScheduleWindow({
      plannedDate: todayKey,
      plannedStartTime: "21:15",
      plannedEndTime: "22:00",
      preferences: { schoolEndTime: "13:30", sleepTime: "21:30" },
      otherSchedulesOnDate: [],
      currentTaskId: "t1",
    });
    expect(sleepConflict.ok).toBe(false);

    const taskConflict = validatePersonalScheduleWindow({
      plannedDate: todayKey,
      plannedStartTime: "16:15",
      plannedEndTime: "16:55",
      preferences: { schoolEndTime: "13:30", sleepTime: "21:30" },
      otherSchedulesOnDate: [{ taskId: "t2", startTime: "16:00", endTime: "16:30" }],
      currentTaskId: "t1",
    });
    expect(taskConflict.ok).toBe(false);

    const clean = validatePersonalScheduleWindow({
      plannedDate: todayKey,
      plannedStartTime: "16:45",
      plannedEndTime: "17:30",
      preferences: { schoolEndTime: "13:30", sleepTime: "21:30" },
      otherSchedulesOnDate: [{ taskId: "t2", startTime: "16:00", endTime: "16:30" }],
      currentTaskId: "t1",
    });
    expect(clean.ok).toBe(true);
  });

  it("builds actionable real-data recommendations (overdue rescue, exam alert, next task, spaced review)", () => {
    const tasks: CalendarTaskItem[] = [
      {
        id: "overdue-1",
        subjectId: "math",
        title: "واجب الاشتقاق",
        type: "واجب",
        day: "اليوم",
        dueDate: "2026-12-16",
        duration: 30,
        priority: "عالية",
        status: "not_started",
        isOverdue: true,
      },
      {
        id: "exam-1",
        subjectId: "physics",
        title: "اختبار الفيزياء الأسبوعي",
        type: "امتحان",
        category: "استعداد لاختبار",
        day: "غدًا",
        dueDate: "2026-12-19",
        duration: 45,
        priority: "عالية",
        status: "not_started",
      },
      {
        id: "today-1",
        subjectId: "chemistry",
        title: "مراجعة الروابط",
        type: "درس",
        day: "اليوم",
        dueDate: todayKey,
        duration: 25,
        priority: "متوسطة",
        status: "in_progress",
      },
      {
        id: "review-1",
        subjectId: "biology",
        title: "مراجعة متباعدة (+3)",
        type: "درس",
        day: "اليوم",
        dueDate: todayKey,
        duration: 15,
        priority: "متوسطة",
        status: "not_started",
        reviewCycleDay: 3,
      },
    ];

    const recs = buildSmartStudentRecommendations({ tasks, todayKey });
    expect(recs.some((r) => r.kind === "reschedule_overdue" && r.suggestion?.taskId === "overdue-1")).toBe(true);
    expect(recs.some((r) => r.kind === "exam_alert" && r.taskId === "exam-1")).toBe(true);
    expect(recs.some((r) => r.kind === "start_next_task" && r.taskId === "today-1")).toBe(true);
    expect(recs.some((r) => r.kind === "spaced_review" && r.taskId === "review-1")).toBe(true);
  });
});

describe.skipIf(!hasTestDb)(
  "phase 24B: PostgreSQL student_task_schedules separation, conflict protection & tenant isolation",
  () => {
    const stamp = Date.now();
    const admin = { id: "", openId: `p24b-admin-${stamp}`, name: "مدير P24B", email: `p24b-a-${stamp}@test.local` };
    const teacher = { id: "", openId: `p24b-teacher-${stamp}`, name: "معلم P24B", email: `p24b-t-${stamp}@test.local` };
    const student1 = { id: "", openId: `p24b-s1-${stamp}`, name: "طالب 1 P24B", email: `p24b-s1-${stamp}@test.local` };
    const student2 = { id: "", openId: `p24b-s2-${stamp}`, name: "طالب 2 P24B", email: `p24b-s2-${stamp}@test.local` };

    let schoolId = "";

    beforeAll(async () => {
      const pool = getNotificationPool();
      for (const u of [admin, teacher, student1, student2]) {
        const res = await pool.query<{ id: string }>(
          `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
          [u.openId, u.name, u.email],
        );
        u.id = res.rows[0].id;
      }
    });

    afterAll(async () => {
      const pool = getNotificationPool();
      if (schoolId) await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
      await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
        [admin.openId, teacher.openId, student1.openId, student2.openId],
      ]);
    });

    it("preserves teacher official due_at, blocks unauthorized students, prevents time overlap, and exposes plannedDate in myTasks", async () => {
      const pool = getNotificationPool();
      const adminCaller = makeCaller(admin);
      const teacherCaller = makeCaller(teacher);
      const s1Caller = makeCaller(student1);
      const s2Caller = makeCaller(student2);

      const school = await createSchool(admin, {
        name: `مدرسة إعادة الجدولة ${stamp}`,
        code: `p24b-${stamp}`,
      });
      schoolId = school.id;

      const cls = await adminCaller.school.createClass({
        schoolId,
        name: "الصف الثالث الثانوي - الشعبة أ",
        grade: "الصف الثالث الثانوي",
        section: "أ",
      });
      const math = await adminCaller.school.createSubject({ schoolId, name: "الرياضيات", color: "#1D5FAF" });

      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active)
         VALUES ($1, $2, 'teacher'::app_role, true), ($1, $3, 'student'::app_role, true), ($1, $4, 'student'::app_role, true)`,
        [schoolId, teacher.id, student1.id, student2.id],
      );
      await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [cls.id, student1.id]);
      await pool.query(
        `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active) VALUES ($1, $2, $3, true)`,
        [teacher.id, cls.id, math.id],
      );

      const officialDue = new Date("2026-12-16T15:00:00.000Z");
      const task1 = await teacherCaller.tasks.create({
        schoolId,
        classId: cls.id,
        subjectId: math.id,
        title: "واجب التكامل المتأخر",
        type: "واجب",
        dueAt: officialDue,
        estimatedMinutes: 35,
        studentIds: [student1.openId],
      });
      const task2 = await teacherCaller.tasks.create({
        schoolId,
        classId: cls.id,
        subjectId: math.id,
        title: "مراجعة النهايات",
        type: "درس",
        dueAt: officialDue,
        estimatedMinutes: 30,
        studentIds: [student1.openId],
      });

      // 1. طالب آخر غير مسندة له المهمة يُمنع تماماً
      await expect(s2Caller.learning.suggestReschedule({ taskId: task1.id })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        s2Caller.learning.applyReschedule({
          taskId: task1.id,
          plannedDate: "2026-12-20",
          plannedStartTime: "16:00",
          plannedEndTime: "16:35",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // 2. اقتراح موعد خالٍ من التعارض وتطبيقه للطالب 1
      const suggested = await s1Caller.learning.suggestReschedule({ taskId: task1.id });
      expect(suggested.suggestion).toBeTruthy();

      const applied = await s1Caller.learning.applyReschedule({
        taskId: task1.id,
        plannedDate: "2026-12-20",
        plannedStartTime: "16:00",
        plannedEndTime: "16:40",
        status: "deferred",
        reason: "تنظيم المذاكرة الشخصية",
      });
      expect(applied.plannedDate).toBe("2026-12-20");
      expect(applied.status).toBe("deferred");

      // 3. الموعد الرسمي للمعلم في study_tasks.due_at لم يتغير أبداً!
      const rawTask = await pool.query<{ dueAt: Date }>(
        `SELECT due_at AS "dueAt" FROM study_tasks WHERE id = $1`,
        [task1.id],
      );
      expect(rawTask.rows[0].dueAt.toISOString()).toBe(officialDue.toISOString());

      // 4. منع تعارض المواعيد عند محاولة جدولة المهمة الثانية في وقت متداخل
      await expect(
        s1Caller.learning.applyReschedule({
          taskId: task2.id,
          plannedDate: "2026-12-20",
          plannedStartTime: "16:20",
          plannedEndTime: "17:00",
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // 5. myTasks يعرض الموعد الشخصي مع الحفاظ على dueAt الأصلي
      const myTasks = await s1Caller.tasks.myTasks({ schoolId, asRole: "student" });
      const row1 = myTasks.find((t) => t.id === task1.id);
      expect(row1?.plannedDate).toBe("2026-12-20");
      expect(row1?.plannedStartTime).toBe("16:00");
      expect(row1?.rescheduleStatus).toBe("deferred");

      // 6. إلغاء إعادة الجدولة يعيدها فارغة
      await s1Caller.learning.clearReschedule({ taskId: task1.id });
      const afterClear = await s1Caller.tasks.myTasks({ schoolId, asRole: "student" });
      expect(afterClear.find((t) => t.id === task1.id)?.plannedDate).toBeNull();
    }, 45_000);
  },
);
