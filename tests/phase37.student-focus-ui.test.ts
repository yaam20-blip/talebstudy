import { describe, expect, it } from "vitest";
import type { StudyTask } from "../lib/study-store";
import {
  computeStudentBadges,
  computeStudyStreak,
  computeUpcomingExamReadiness,
} from "../shared/student-focus";

function mkTask(partial: Partial<StudyTask> & { id: string; dueDate: string }): StudyTask {
  return {
    id: partial.id,
    subjectId: partial.subjectId ?? "math",
    title: partial.title ?? "مهمة",
    type: partial.type ?? "واجب",
    day: partial.day ?? partial.dueDate,
    dueDate: partial.dueDate,
    time: "16:00",
    duration: 30,
    priority: "متوسطة",
    status: partial.status ?? "not_started",
    minutesSpent: partial.minutesSpent ?? 0,
    lessonTitle: partial.lessonTitle ?? null,
  };
}

describe("phase 37: Student Focus Engine (Streak, Badges, Exam Readiness)", () => {
  it("computes real consecutive study streak and zero-overdue badges accurately", () => {
    const tasks: StudyTask[] = [
      mkTask({ id: "t1", dueDate: "2026-12-20", status: "completed", minutesSpent: 35 }),
      mkTask({ id: "t2", dueDate: "2026-12-19", status: "completed", minutesSpent: 25 }),
      mkTask({ id: "t3", dueDate: "2026-12-18", status: "completed", minutesSpent: 20 }),
      mkTask({ id: "t4", dueDate: "2026-12-16", status: "completed", minutesSpent: 15 }),
    ];

    const streak = computeStudyStreak(tasks, "2026-12-20");
    expect(streak.streakDays).toBe(3);
    expect(streak.activeToday).toBe(true);
    expect(streak.completedTotal).toBe(4);
    expect(streak.overdueCount).toBe(0);

    const badges = computeStudentBadges({
      streak,
      todayCompletionPercent: 100,
      studiedMinutesToday: 35,
      masteredLessonsCount: 1,
      liveSessionsAttended: 1,
    });
    expect(badges.every((b) => b.earned)).toBe(true);
  });

  it("finds nearest upcoming exam within 14 days and computes subject readiness", () => {
    const tasks: StudyTask[] = [
      mkTask({ id: "p1", subjectId: "phys", dueDate: "2026-12-20", status: "completed", lessonTitle: "قوانين الحركة" }),
      mkTask({ id: "p2", subjectId: "phys", dueDate: "2026-12-21", status: "not_started", lessonTitle: "الشغل والطاقة" }),
    ];

    const readiness = computeUpcomingExamReadiness(
      [
        { id: "e1", title: "اختبار الفيزياء الأسبوعي", subjectName: "الفيزياء", opensAt: "2026-12-23T08:00:00Z" },
        { id: "e2", title: "اختبار بعيد", subjectName: "الكيمياء", opensAt: "2026-12-29T08:00:00Z" },
      ],
      tasks,
      (id) => (id === "phys" ? "الفيزياء" : "الكيمياء"),
      "2026-12-20",
    );

    expect(readiness).not.toBeNull();
    expect(readiness?.examId).toBe("e1");
    expect(readiness?.daysRemaining).toBe(3);
    expect(readiness?.readinessPercent).toBe(50);
    expect(readiness?.nextLessonToReview).toBe("الشغل والطاقة");
  });
});
