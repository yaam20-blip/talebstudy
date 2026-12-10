import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildSmartDailyPlan, type SchedulableTask } from "../shared/smart-scheduler";
import {
  getSchedulePreferences,
  getSmartDailyStudyPlan,
  updateSchedulePreferences,
} from "../server/learning-db";
import { getNotificationPool } from "../server/notifications-db";

function makeTask(overrides: Partial<SchedulableTask> & { id: string; title: string }): SchedulableTask {
  return {
    subjectName: "الرياضيات",
    subjectColor: "#1D5FAF",
    category: "مراجعة درس",
    lessonTopic: null,
    priority: "متوسطة",
    estimatedMinutes: 30,
    minutesSpent: 0,
    dueAt: "2026-12-13T20:00:00.000Z",
    isOverdue: false,
    isTodayLesson: false,
    reviewCycleDay: null,
    status: "not_started",
    ...overrides,
  };
}

describe("phase 11: smart adaptive daily scheduler (unit)", () => {
  it("prioritizes overdue and today's classroom lessons, splits >maxSession tasks, inserts evening break, and respects sleep time", () => {
    const tasks: SchedulableTask[] = [
      makeTask({ id: "t-low", title: "قراءة حرة", priority: "منخفضة", estimatedMinutes: 30 }),
      makeTask({ id: "t-overdue", title: "واجب متأخر", isOverdue: true, priority: "عالية", estimatedMinutes: 40 }),
      makeTask({ id: "t-today-long", title: "الاشتقاق — الرياضيات", isTodayLesson: true, estimatedMinutes: 90 }),
      makeTask({ id: "t-physics", title: "قوانين الحركة — الفيزياء", isTodayLesson: true, estimatedMinutes: 60 }),
    ];

    const plan = buildSmartDailyPlan(
      tasks,
      {
        schoolEndTime: "13:30",
        lunchRestMinutes: 60, // starts 14:30
        eveningBreakStart: "17:00",
        eveningBreakMinutes: 60,
        sleepTime: "21:00",
        maxSessionMinutes: 50,
        shortBreakMinutes: 15,
        maxDailyStudyMinutes: 240,
      },
      "2026-12-13",
    );

    const studyBlocks = plan.blocks.filter((b) => b.kind === "study");
    expect(plan.studyStartTime).toBe("14:30");
    // First block must be overdue task
    expect(studyBlocks[0].taskId).toBe("t-overdue");
    // No study session may ever exceed maxSessionMinutes (50 <= 60)
    expect(studyBlocks.every((b) => b.durationMinutes <= 50)).toBe(true);
    // 90-minute task must be split into 2 parts (50 + 40)
    const splitParts = studyBlocks.filter((b) => b.taskId === "t-today-long");
    expect(splitParts).toHaveLength(2);
    expect(splitParts.map((p) => p.durationMinutes)).toEqual([50, 40]);
    // Evening break inserted
    expect(plan.blocks.some((b) => b.kind === "evening_break")).toBe(true);
    // All blocks finish before sleep time 21:00
    expect(plan.blocks.every((b) => b.endTime <= "21:00")).toBe(true);
  });

  it("prevents task overload by deferring overflow tasks to next days instead of exceeding daily limit", () => {
    const tasks: SchedulableTask[] = Array.from({ length: 8 }, (_, idx) =>
      makeTask({
        id: `heavy-${idx}`,
        title: `مهمة ثقيلة ${idx + 1}`,
        estimatedMinutes: 45,
        priority: idx < 2 ? "عالية" : "متوسطة",
      }),
    );

    const plan = buildSmartDailyPlan(
      tasks,
      {
        schoolEndTime: "14:00",
        lunchRestMinutes: 30,
        sleepTime: "21:30",
        maxSessionMinutes: 45,
        shortBreakMinutes: 15,
        maxDailyStudyMinutes: 90,
      },
      "2026-12-13",
    );

    expect(plan.totalPlannedMinutes).toBeLessThanOrEqual(90);
    expect(plan.overloadPrevented).toBe(true);
    expect(plan.deferredTasks.length).toBeGreaterThanOrEqual(6);
    expect(plan.deferredTasks[0].suggestedDayLabel).toBe("غدًا");
  });
});

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

describe.skipIf(!hasTestDb)("phase 11: schedule preferences & smart daily plan (PostgreSQL)", () => {
  const stamp = Date.now();
  const student = { openId: `p11-student-${stamp}`, name: "طالب الجدول الذكي", email: `p11-st-${stamp}@test.local` };
  const stranger = { openId: `p11-stranger-${stamp}`, name: "مستخدم غير مرتبط", email: `p11-x-${stamp}@test.local` };
  let studentDbId = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const sRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
      [student.openId, student.name, student.email],
    );
    studentDbId = sRes.rows[0].id;
    await pool.query(`INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3)`, [
      stranger.openId,
      stranger.name,
      stranger.email,
    ]);
  });

  afterAll(async () => {
    await getNotificationPool().query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
      [student.openId, stranger.openId],
    ]);
  });

  it("persists student routine preferences, generates daily study plan, and blocks unrelated users", async () => {
    const updated = await updateSchedulePreferences(student, {
      schoolEndTime: "14:00",
      lunchRestMinutes: 45,
      sleepTime: "22:00",
      eveningBreakStart: "18:30",
      eveningBreakMinutes: 45,
      maxSessionMinutes: 45,
      shortBreakMinutes: 10,
      maxDailyStudyMinutes: 180,
    });
    expect(updated.schoolEndTime).toBe("14:00");
    expect(updated.maxSessionMinutes).toBe(45);

    const fetched = await getSchedulePreferences(student);
    expect(fetched.sleepTime).toBe("22:00");
    expect(fetched.maxDailyStudyMinutes).toBe(180);

    const plan = await getSmartDailyStudyPlan(student, { date: "2026-12-13" });
    expect(plan.studyStartTime).toBe("14:45");
    expect(plan.maxDailyStudyMinutes).toBe(180);

    await expect(
      getSmartDailyStudyPlan(stranger, { date: "2026-12-13", studentId: studentDbId }),
    ).rejects.toThrow("صلاحية");
  }, 20_000);
});
