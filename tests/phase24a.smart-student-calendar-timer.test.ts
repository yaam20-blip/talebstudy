import { describe, expect, it } from "vitest";

import {
  DEFAULT_STUDENT_TASK_FILTERS,
  buildMonthCalendarGrid,
  buildWeekStrip,
  computeDaySummaryMetrics,
  computeRestoredElapsedSeconds,
  filterTasksForDate,
  formatArabicGregorianDate,
  formatArabicHijriDate,
  selectTasksForDate,
  shiftDateKey,
  type CalendarTaskItem,
} from "../shared/student-calendar";

const TODAY = "2026-12-18";

const SAMPLE_TASKS: CalendarTaskItem[] = [
  {
    id: "t-yesterday-overdue",
    subjectId: "math",
    title: "حل مسائل الاشتقاق المتأخرة",
    type: "واجب",
    category: "واجب مدرسي",
    lessonTitle: "قواعد الاشتقاق",
    day: "اليوم",
    dueDate: "2026-12-17",
    duration: 40,
    minutesSpent: 10,
    priority: "عالية",
    status: "not_started",
    isOverdue: true,
  },
  {
    id: "t-today-inprogress",
    subjectId: "physics",
    title: "مراجعة قوانين الحركة",
    type: "درس",
    category: "مراجعة درس",
    lessonTitle: "قوانين نيوتن",
    day: "اليوم",
    dueDate: "2026-12-18",
    duration: 30,
    minutesSpent: 15,
    priority: "عالية",
    status: "in_progress",
  },
  {
    id: "t-today-done",
    subjectId: "chemistry",
    title: "حل أسئلة الروابط الكيميائية",
    type: "واجب",
    category: "واجب مدرسي",
    lessonTitle: "الرابطة التساهمية",
    day: "اليوم",
    dueDate: "2026-12-18",
    duration: 25,
    minutesSpent: 25,
    priority: "متوسطة",
    status: "completed",
  },
  {
    id: "t-tomorrow-exam",
    subjectId: "physics",
    title: "الاختبار الأسبوعي الأول",
    type: "امتحان",
    category: "استعداد لاختبار",
    lessonTitle: "مراجعة الميكانيكا",
    day: "غدًا",
    dueDate: "2026-12-19",
    duration: 45,
    minutesSpent: 0,
    priority: "عالية",
    status: "not_started",
  },
  {
    id: "t-past-completed-day",
    subjectId: "arabic",
    title: "تلخيص النص الأدبي",
    type: "واجب",
    category: "واجب مدرسي",
    day: "اليوم",
    dueDate: "2026-12-15",
    duration: 20,
    minutesSpent: 20,
    priority: "منخفضة",
    status: "completed",
  },
];

const SUBJECT_NAMES: Record<string, string> = {
  math: "الرياضيات",
  physics: "الفيزياء",
  chemistry: "الكيمياء",
  arabic: "اللغة العربية",
};

describe("phase 24A: Smart Student Calendar, Date Filtering, Day Summary & Persistent Timer", () => {
  it("shifts dates across boundaries and formats Gregorian & Hijri Arabic dates", () => {
    expect(shiftDateKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDateKey("2026-01-01", -1)).toBe("2025-12-31");
    expect(formatArabicGregorianDate(TODAY).length).toBeGreaterThan(5);
    expect(typeof formatArabicHijriDate(TODAY)).toBe("string");
  });

  it("builds week strip and monthly calendar grid with accurate task counts, exam dots, overdue alerts, and completed-day badges", () => {
    const week = buildWeekStrip(TODAY, SAMPLE_TASKS, TODAY);
    expect(week).toHaveLength(7);
    const todayCell = week.find((d) => d.dateKey === TODAY);
    const tomorrowCell = week.find((d) => d.dateKey === "2026-12-19");
    const pastDoneCell = week.find((d) => d.dateKey === "2026-12-15");
    const overdueCell = week.find((d) => d.dateKey === "2026-12-17");

    expect(todayCell?.isToday).toBe(true);
    expect(todayCell?.totalCount).toBe(2);
    expect(todayCell?.completedCount).toBe(1);
    expect(todayCell?.isAllCompleted).toBe(false);

    expect(tomorrowCell?.hasExam).toBe(true);
    expect(tomorrowCell?.totalCount).toBe(1);

    expect(pastDoneCell?.isAllCompleted).toBe(true);
    expect(overdueCell?.overdueCount).toBe(1);

    const grid = buildMonthCalendarGrid(2026, 11, SAMPLE_TASKS, TODAY);
    expect(grid.length % 7).toBe(0);
    const dec19 = grid.find((c) => c?.dateKey === "2026-12-19");
    const dec15 = grid.find((c) => c?.dateKey === "2026-12-15");
    expect(dec19?.hasExam).toBe(true);
    expect(dec15?.isAllCompleted).toBe(true);
  });

  it("filters tasks strictly by selected date, status, subject, priority, type, and Arabic text search", () => {
    // اليوم يعرض مهام اليوم + المتأخرة تلقائياً
    const todayBase = selectTasksForDate(SAMPLE_TASKS, TODAY, TODAY, true);
    expect(todayBase.map((t) => t.id).sort()).toEqual([
      "t-today-done",
      "t-today-inprogress",
      "t-yesterday-overdue",
    ]);

    // تاريخ قادم يعرض مهامه فقط
    const tomorrowOnly = filterTasksForDate(SAMPLE_TASKS, "2026-12-19", TODAY, DEFAULT_STUDENT_TASK_FILTERS);
    expect(tomorrowOnly.map((t) => t.id)).toEqual(["t-tomorrow-exam"]);

    // تصفية حسب الحالة: متأخرة / قيد التنفيذ / مكتملة / قادمة
    expect(
      filterTasksForDate(SAMPLE_TASKS, TODAY, TODAY, { ...DEFAULT_STUDENT_TASK_FILTERS, status: "overdue" }).map((t) => t.id),
    ).toEqual(["t-yesterday-overdue"]);
    expect(
      filterTasksForDate(SAMPLE_TASKS, TODAY, TODAY, { ...DEFAULT_STUDENT_TASK_FILTERS, status: "in_progress" }).map((t) => t.id),
    ).toEqual(["t-today-inprogress"]);
    expect(
      filterTasksForDate(SAMPLE_TASKS, TODAY, TODAY, { ...DEFAULT_STUDENT_TASK_FILTERS, status: "completed" }).map((t) => t.id),
    ).toEqual(["t-today-done"]);
    expect(
      filterTasksForDate(SAMPLE_TASKS, "2026-12-19", TODAY, { ...DEFAULT_STUDENT_TASK_FILTERS, status: "upcoming" }).map((t) => t.id),
    ).toEqual(["t-tomorrow-exam"]);

    // تصفية بالمادة والبحث باسم الدرس أو المادة
    expect(
      filterTasksForDate(
        SAMPLE_TASKS,
        TODAY,
        TODAY,
        { ...DEFAULT_STUDENT_TASK_FILTERS, subjectId: "physics" },
        (id) => SUBJECT_NAMES[id] ?? "",
      ).map((t) => t.id),
    ).toEqual(["t-today-inprogress"]);

    expect(
      filterTasksForDate(
        SAMPLE_TASKS,
        TODAY,
        TODAY,
        { ...DEFAULT_STUDENT_TASK_FILTERS, search: "نيوتن" },
        (id) => SUBJECT_NAMES[id] ?? "",
      ).map((t) => t.id),
    ).toEqual(["t-today-inprogress"]);
  });

  it("computes real live day summary metrics accurately without mock values", () => {
    const todayList = selectTasksForDate(SAMPLE_TASKS, TODAY, TODAY, true);
    const metrics = computeDaySummaryMetrics(todayList, TODAY);

    expect(metrics.totalCount).toBe(3);
    expect(metrics.completedCount).toBe(1);
    expect(metrics.inProgressCount).toBe(1);
    expect(metrics.remainingCount).toBe(2);
    expect(metrics.overdueCount).toBe(1);
    expect(metrics.completionPercent).toBe(33);
    expect(metrics.totalLoggedMinutes).toBe(50); // 10 + 15 + 25
    expect(metrics.remainingScheduledMinutes).toBe(45); // (40-10) + (30-15)

    const emptyMetrics = computeDaySummaryMetrics([], TODAY);
    expect(emptyMetrics.totalCount).toBe(0);
    expect(emptyMetrics.completionPercent).toBe(0);
    expect(emptyMetrics.remainingScheduledMinutes).toBe(0);
  });

  it("recovers paused and running persisted timer elapsed seconds accurately across reload", () => {
    // مؤقت متوقف مؤقتاً
    expect(
      computeRestoredElapsedSeconds(
        {
          taskId: "t1",
          running: false,
          accumulatedSeconds: 420,
          resumedAtMs: 1_000_000,
          sessionStartedAtIso: "2026-12-18T08:00:00.000Z",
        },
        1_500_000,
      ),
    ).toBe(420);

    // مؤقت يعمل أثناء إغلاق الصفحة (مضت 90 ثانية)
    expect(
      computeRestoredElapsedSeconds(
        {
          taskId: "t1",
          running: true,
          accumulatedSeconds: 300,
          resumedAtMs: 1_000_000,
          sessionStartedAtIso: "2026-12-18T08:00:00.000Z",
        },
        1_090_000,
      ),
    ).toBe(390);

    // سقف أمان 12 ساعة
    expect(
      computeRestoredElapsedSeconds(
        {
          taskId: "t1",
          running: true,
          accumulatedSeconds: 100,
          resumedAtMs: 1_000_000,
          sessionStartedAtIso: null,
        },
        1_000_000 + 20 * 3600 * 1000,
      ),
    ).toBe(12 * 3600);
  });
});
