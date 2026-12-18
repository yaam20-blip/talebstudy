import { describe, expect, it } from "vitest";

import type { CalendarTaskItem } from "../shared/student-calendar";
import {
  buildPeriodProgressReport,
  buildPositiveMotivationSummary,
  groupSubjectUnitsAndLessons,
} from "../shared/student-progress";

const TODAY = "2026-12-18";

const TASKS: CalendarTaskItem[] = [
  {
    id: "u1-l1-a",
    subjectId: "physics",
    title: "مراجعة قوانين الحركة",
    type: "درس",
    unitNumber: "1",
    unitName: "الميكانيكا",
    lessonNumber: "1",
    lessonTitle: "قوانين نيوتن",
    day: "اليوم",
    dueDate: "2026-12-18",
    duration: 30,
    minutesSpent: 28,
    priority: "عالية",
    status: "completed",
  },
  {
    id: "u1-l1-b",
    subjectId: "physics",
    title: "واجب قوانين نيوتن",
    type: "واجب",
    unitNumber: "1",
    unitName: "الميكانيكا",
    lessonNumber: "1",
    lessonTitle: "قوانين نيوتن",
    day: "اليوم",
    dueDate: "2026-12-17",
    duration: 25,
    minutesSpent: 22,
    priority: "عالية",
    status: "completed",
  },
  {
    id: "u1-l2-a",
    subjectId: "physics",
    title: "حل مسائل الاحتكاك",
    type: "واجب",
    unitNumber: "1",
    unitName: "الميكانيكا",
    lessonNumber: "2",
    lessonTitle: "قوة الاحتكاك",
    day: "اليوم",
    dueDate: "2026-12-18",
    duration: 30,
    minutesSpent: 0,
    priority: "متوسطة",
    status: "not_started",
  },
  {
    id: "math-overdue",
    subjectId: "math",
    title: "واجب الاشتقاق",
    type: "واجب",
    unitNumber: "2",
    lessonNumber: "3",
    lessonTitle: "قواعد الاشتقاق",
    day: "اليوم",
    dueDate: "2026-12-15",
    duration: 35,
    minutesSpent: 0,
    priority: "عالية",
    status: "not_started",
    isOverdue: true,
  },
  {
    id: "prev-week-done",
    subjectId: "arabic",
    title: "تلخيص النص الأدبي",
    type: "واجب",
    day: "اليوم",
    dueDate: "2026-12-10",
    duration: 20,
    minutesSpent: 20,
    priority: "منخفضة",
    status: "completed",
  },
  {
    id: "two-days-ago-done",
    subjectId: "arabic",
    title: "مراجعة القواعد",
    type: "درس",
    day: "اليوم",
    dueDate: "2026-12-16",
    duration: 20,
    minutesSpent: 20,
    priority: "متوسطة",
    status: "completed",
  },
];

const SUB_NAMES: Record<string, string> = {
  physics: "الفيزياء",
  math: "الرياضيات",
  arabic: "اللغة العربية",
};

describe("phase 24C: Subject Units/Lessons Grouping, Multi-Period Progress Reports & Positive Motivation", () => {
  it("groups a subject's tasks hierarchically by unit and lesson with studied status and counts", () => {
    const physicsTasks = TASKS.filter((t) => t.subjectId === "physics");
    const units = groupSubjectUnitsAndLessons(physicsTasks);

    expect(units).toHaveLength(1);
    expect(units[0].unitLabel).toBe("الوحدة 1: الميكانيكا");
    expect(units[0].completedCount).toBe(2);
    expect(units[0].totalCount).toBe(3);

    expect(units[0].lessons).toHaveLength(2);
    const l1 = units[0].lessons.find((l) => l.lessonNumber === "1");
    const l2 = units[0].lessons.find((l) => l.lessonNumber === "2");
    expect(l1?.studied).toBe(true);
    expect(l1?.minutesSpent).toBe(50);
    expect(l1?.homeworkCount).toBe(1);
    expect(l2?.studied).toBe(false);
  });

  it("computes daily, weekly, and monthly progress reports with week-over-week comparison and subject commitment ranking", () => {
    const weekly = buildPeriodProgressReport(TASKS, "weekly", TODAY, (id) => SUB_NAMES[id] ?? id);
    expect(weekly.chartBars).toHaveLength(7);
    expect(weekly.weekComparison.currentWeekCompleted).toBe(3); // Dec 16, 17, 18
    expect(weekly.weekComparison.previousWeekCompleted).toBe(1); // Dec 10
    expect(weekly.weekComparison.delta).toBe(2);
    expect(weekly.mostCommittedSubjects.some((s) => s.subjectId === "arabic")).toBe(true);
    expect(weekly.needsAttentionSubjects.some((s) => s.subjectId === "math")).toBe(true);

    const monthly = buildPeriodProgressReport(TASKS, "monthly", TODAY, (id) => SUB_NAMES[id] ?? id);
    expect(monthly.chartBars).toHaveLength(4);
    expect(monthly.completedTasks).toBe(4);

    const daily = buildPeriodProgressReport(TASKS, "daily", TODAY, (id) => SUB_NAMES[id] ?? id);
    expect(daily.completedTasks).toBe(1);
    expect(daily.overdueTasks).toBe(1);
  });

  it("computes positive non-punitive motivation points (capped daily), gentle streak with grace day, and badges", () => {
    const motivation = buildPositiveMotivationSummary(TASKS, TODAY);
    expect(motivation.points).toBeGreaterThan(0);
    expect(motivation.gentleStreakDays).toBeGreaterThanOrEqual(3); // Dec 16, 17, 18
    expect(motivation.badges.find((b) => b.id === "first-step")?.earned).toBe(true);
    expect(motivation.badges.find((b) => b.id === "consistent-streak")?.earned).toBe(true);

    // التحقق من السقف اليومي للنقاط (+80 نقطة في اليوم كحد أقصى لمنع تشجيع الإرهاق)
    const manySameDayTasks: CalendarTaskItem[] = Array.from({ length: 12 }, (_, idx) => ({
      id: `bulk-${idx}`,
      subjectId: "math",
      title: `مهمة ${idx}`,
      type: "واجب",
      day: "اليوم",
      dueDate: TODAY,
      duration: 20,
      priority: "متوسطة",
      status: "completed",
    }));
    const capped = buildPositiveMotivationSummary(manySameDayTasks, TODAY);
    expect(capped.points).toBe(80);
  });
});
