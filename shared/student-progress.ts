/**
 * محرك تجميع الوحدات والدروس وتقارير التقدم متعدد الفترات (يومي/أسبوعي/شهري)
 * ونظام التحفيز الإيجابي غير العقابي لواجهة الطالب (Phase 24C).
 */

import {
  ARABIC_SHORT_WEEKDAYS,
  dayOfWeekFromDateKey,
  getTaskDateKey,
  isTaskOverdueOnDate,
  shiftDateKey,
  type CalendarTaskItem,
} from "./student-calendar";

export type ProgressPeriod = "daily" | "weekly" | "monthly";

export type SubjectLessonGroup<T extends CalendarTaskItem = CalendarTaskItem> = {
  lessonKey: string;
  lessonNumber: string | null;
  lessonTitle: string;
  studied: boolean;
  completedCount: number;
  totalCount: number;
  homeworkCount: number;
  examCount: number;
  minutesSpent: number;
  tasks: T[];
};

export type SubjectUnitGroup<T extends CalendarTaskItem = CalendarTaskItem> = {
  unitKey: string;
  unitNumber: string | null;
  unitLabel: string;
  completedCount: number;
  totalCount: number;
  lessons: SubjectLessonGroup<T>[];
};

export type ProgressChartBar = {
  key: string;
  label: string;
  ratio: number; // 0..1
  completed: number;
  total: number;
};

export type SubjectCommitmentItem = {
  subjectId: string;
  subjectName: string;
  completed: number;
  total: number;
  overdue: number;
  rate: number;
};

export type PeriodProgressReport = {
  period: ProgressPeriod;
  totalTasks: number;
  completedTasks: number;
  remainingTasks: number;
  overdueTasks: number;
  completionRate: number;
  totalLoggedMinutes: number;
  avgMinutesPerTask: number;
  chartBars: ProgressChartBar[];
  weekComparison: {
    currentWeekCompleted: number;
    previousWeekCompleted: number;
    delta: number;
  };
  mostCommittedSubjects: SubjectCommitmentItem[];
  needsAttentionSubjects: SubjectCommitmentItem[];
};

export type MotivationBadge = {
  id: string;
  title: string;
  description: string;
  icon: "star" | "workspace-premium" | "local-fire-department" | "verified" | "psychology";
  earned: boolean;
};

export type PositiveMotivationSummary = {
  points: number;
  gentleStreakDays: number;
  weeklyCompleted: number;
  weeklyTarget: number;
  weeklyGoalPercent: number;
  badges: MotivationBadge[];
  encouragementMessage: string;
};

/**
 * يجمّع مهام المادة الواحدة هرمياً حسب الوحدات الدراسية ثم الدروس، مع حالة دراسة كل درس.
 */
export function groupSubjectUnitsAndLessons<T extends CalendarTaskItem>(
  subjectTasks: T[],
): SubjectUnitGroup<T>[] {
  const unitMap = new Map<
    string,
    {
      unitNumber: string | null;
      unitLabel: string;
      lessonMap: Map<string, { lessonNumber: string | null; lessonTitle: string; tasks: T[] }>;
    }
  >();

  for (const task of subjectTasks) {
    const uNum = task.unitNumber?.trim() || null;
    const uName = task.unitName?.trim() || null;
    const unitLabel =
      uNum && uName
        ? `الوحدة ${uNum}: ${uName}`
        : uNum
          ? `الوحدة ${uNum}`
          : uName
            ? `الوحدة: ${uName}`
            : "دروس ومهام المادة";
    const unitKey = `${uNum ?? "general"}::${uName ?? "default"}`;

    let unitEntry = unitMap.get(unitKey);
    if (!unitEntry) {
      unitEntry = { unitNumber: uNum, unitLabel, lessonMap: new Map() };
      unitMap.set(unitKey, unitEntry);
    }

    const lNum = task.lessonNumber?.trim() || null;
    const lTitle = task.lessonTitle?.trim() || task.lessonTopic?.trim() || task.title;
    const lessonKey = `${lNum ?? "none"}::${lTitle}`;
    let lessonEntry = unitEntry.lessonMap.get(lessonKey);
    if (!lessonEntry) {
      lessonEntry = { lessonNumber: lNum, lessonTitle: lTitle, tasks: [] };
      unitEntry.lessonMap.set(lessonKey, lessonEntry);
    }
    lessonEntry.tasks.push(task);
  }

  return Array.from(unitMap.entries()).map(([unitKey, u]) => {
    const lessons: SubjectLessonGroup<T>[] = Array.from(u.lessonMap.entries()).map(([lessonKey, l]) => {
      const completedCount = l.tasks.filter((t) => t.status === "completed").length;
      const homeworkCount = l.tasks.filter((t) => t.type === "واجب").length;
      const examCount = l.tasks.filter((t) => t.type === "امتحان").length;
      const minutesSpent = l.tasks.reduce((sum, t) => sum + Math.max(0, t.minutesSpent ?? 0), 0);
      return {
        lessonKey,
        lessonNumber: l.lessonNumber,
        lessonTitle: l.lessonTitle,
        studied: l.tasks.length > 0 && completedCount === l.tasks.length,
        completedCount,
        totalCount: l.tasks.length,
        homeworkCount,
        examCount,
        minutesSpent,
        tasks: l.tasks,
      };
    });

    const totalCount = lessons.reduce((sum, l) => sum + l.totalCount, 0);
    const completedCount = lessons.reduce((sum, l) => sum + l.completedCount, 0);
    return {
      unitKey,
      unitNumber: u.unitNumber,
      unitLabel: u.unitLabel,
      completedCount,
      totalCount,
      lessons,
    };
  });
}

/**
 * يبني تقرير التقدم الدراسي الفعلي لفترة (يومي / أسبوعي / شهري) مع مقارنة الأسابيع وتصنيف المواد.
 */
export function buildPeriodProgressReport(
  tasks: CalendarTaskItem[],
  period: ProgressPeriod,
  todayKey: string,
  subjectNameById: (subjectId: string) => string,
): PeriodProgressReport {
  const windowDays = period === "daily" ? 1 : period === "weekly" ? 7 : 30;
  const startKey = shiftDateKey(todayKey, -(windowDays - 1));

  const periodTasks = tasks.filter((task) => {
    const key = getTaskDateKey(task, todayKey);
    if (period === "daily") return key === todayKey || isTaskOverdueOnDate(task, todayKey);
    return key >= startKey && key <= shiftDateKey(todayKey, 1);
  });

  const completedTasks = periodTasks.filter((t) => t.status === "completed").length;
  const totalTasks = periodTasks.length;
  const remainingTasks = totalTasks - completedTasks;
  const overdueTasks = periodTasks.filter((t) => isTaskOverdueOnDate(t, todayKey)).length;
  const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const totalLoggedMinutes = periodTasks.reduce((sum, t) => sum + Math.max(0, t.minutesSpent ?? 0), 0);
  const completedWithMinutes = periodTasks.filter((t) => t.status === "completed" && (t.minutesSpent ?? 0) > 0);
  const avgMinutesPerTask =
    completedWithMinutes.length > 0
      ? Math.round(
          completedWithMinutes.reduce((s, t) => s + (t.minutesSpent ?? 0), 0) / completedWithMinutes.length,
        )
      : completedTasks > 0
        ? Math.round(
            periodTasks.filter((t) => t.status === "completed").reduce((s, t) => s + t.duration, 0) /
              completedTasks,
          )
        : 0;

  // مقارنة الأسبوع الحالي بالأسبوع السابق (7 أيام مقابل 7 أيام قبلها)
  const curWeekStart = shiftDateKey(todayKey, -6);
  const prevWeekStart = shiftDateKey(todayKey, -13);
  const prevWeekEnd = shiftDateKey(todayKey, -7);
  let currentWeekCompleted = 0;
  let previousWeekCompleted = 0;
  for (const t of tasks) {
    if (t.status !== "completed") continue;
    const key = getTaskDateKey(t, todayKey);
    if (key >= curWeekStart && key <= todayKey) currentWeekCompleted += 1;
    else if (key >= prevWeekStart && key <= prevWeekEnd) previousWeekCompleted += 1;
  }

  // أعمدة الرسم البياني حسب الفترة المختارة
  let chartBars: ProgressChartBar[] = [];
  if (period === "weekly") {
    chartBars = Array.from({ length: 7 }, (_, idx) => {
      const dateKey = shiftDateKey(todayKey, -(6 - idx));
      const dayItems = tasks.filter((t) => getTaskDateKey(t, todayKey) === dateKey);
      const done = dayItems.filter((t) => t.status === "completed").length;
      return {
        key: dateKey,
        label: ARABIC_SHORT_WEEKDAYS[dayOfWeekFromDateKey(dateKey)],
        ratio: dayItems.length > 0 ? done / dayItems.length : 0,
        completed: done,
        total: dayItems.length,
      };
    });
  } else if (period === "monthly") {
    chartBars = Array.from({ length: 4 }, (_, idx) => {
      const bucketEnd = shiftDateKey(todayKey, -(3 - idx) * 7);
      const bucketStart = shiftDateKey(bucketEnd, -6);
      const items = tasks.filter((t) => {
        const k = getTaskDateKey(t, todayKey);
        return k >= bucketStart && k <= bucketEnd;
      });
      const done = items.filter((t) => t.status === "completed").length;
      return {
        key: `${bucketStart}..${bucketEnd}`,
        label: idx === 3 ? "الأسبوع الحالي" : `قبل ${3 - idx} أ`,
        ratio: items.length > 0 ? done / items.length : 0,
        completed: done,
        total: items.length,
      };
    });
  } else {
    // يومي: مقارنة الإنجاز حسب كل مادة اليوم
    const bySub = new Map<string, { total: number; done: number }>();
    for (const t of periodTasks) {
      const cur = bySub.get(t.subjectId) ?? { total: 0, done: 0 };
      cur.total += 1;
      if (t.status === "completed") cur.done += 1;
      bySub.set(t.subjectId, cur);
    }
    chartBars = Array.from(bySub.entries())
      .slice(0, 6)
      .map(([subId, s]) => ({
        key: subId,
        label: subjectNameById(subId).slice(0, 8),
        ratio: s.total > 0 ? s.done / s.total : 0,
        completed: s.done,
        total: s.total,
      }));
  }

  // تصنيف المواد الأكثر التزاماً والتي تحتاج متابعة
  const subStats = new Map<string, { total: number; completed: number; overdue: number }>();
  for (const t of periodTasks) {
    const cur = subStats.get(t.subjectId) ?? { total: 0, completed: 0, overdue: 0 };
    cur.total += 1;
    if (t.status === "completed") cur.completed += 1;
    if (isTaskOverdueOnDate(t, todayKey)) cur.overdue += 1;
    subStats.set(t.subjectId, cur);
  }
  const allSubjects: SubjectCommitmentItem[] = Array.from(subStats.entries()).map(([subjectId, s]) => ({
    subjectId,
    subjectName: subjectNameById(subjectId),
    completed: s.completed,
    total: s.total,
    overdue: s.overdue,
    rate: s.total > 0 ? Math.round((s.completed / s.total) * 100) : 0,
  }));

  const mostCommittedSubjects = allSubjects
    .filter((s) => s.completed > 0)
    .sort((a, b) => b.rate - a.rate || b.completed - a.completed)
    .slice(0, 3);

  const needsAttentionSubjects = allSubjects
    .filter((s) => s.overdue > 0 || s.rate < 65)
    .sort((a, b) => b.overdue - a.overdue || a.rate - b.rate)
    .slice(0, 3);

  return {
    period,
    totalTasks,
    completedTasks,
    remainingTasks,
    overdueTasks,
    completionRate,
    totalLoggedMinutes,
    avgMinutesPerTask,
    chartBars,
    weekComparison: {
      currentWeekCompleted,
      previousWeekCompleted,
      delta: currentWeekCompleted - previousWeekCompleted,
    },
    mostCommittedSubjects,
    needsAttentionSubjects,
  };
}

/**
 * نظام التحفيز الإيجابي غير العقابي:
 * - لا خصم نقاط أبداً على المرض أو الغياب أو الراحة.
 * - سقف يومي للنقاط (+80 نقطة/يوم) لمنع تشجيع السهر أو المذاكرة المفرطة.
 * - سلسلة التزام لطيفة تسمح بيوم راحة دون إحباط الطالب.
 */
export function buildPositiveMotivationSummary(
  tasks: CalendarTaskItem[],
  todayKey: string,
): PositiveMotivationSummary {
  const DAILY_POINTS_CAP = 80;
  const pointsByDate = new Map<string, number>();
  const completedDates = new Set<string>();
  let totalCompleted = 0;
  let completedHomework = 0;
  let completedReviews = 0;

  for (const task of tasks) {
    if (task.status !== "completed") continue;
    totalCompleted += 1;
    if (task.type === "واجب") completedHomework += 1;
    if (task.type === "درس" || task.category === "مراجعة درس") completedReviews += 1;

    const dateKey = getTaskDateKey(task, todayKey);
    completedDates.add(dateKey);
    const earned = 10 + (!task.isOverdue ? 5 : 0);
    const currentDayPoints = pointsByDate.get(dateKey) ?? 0;
    pointsByDate.set(dateKey, Math.min(DAILY_POINTS_CAP, currentDayPoints + earned));
  }

  const points = Array.from(pointsByDate.values()).reduce((sum, v) => sum + v, 0);

  // سلسلة أيام التزام لطيفة (تسمح بيوم راحة/مرض واحد دون كسر السلسلة)
  let gentleStreakDays = 0;
  let graceUsed = false;
  for (let offset = 0; offset < 30; offset += 1) {
    const key = shiftDateKey(todayKey, -offset);
    if (completedDates.has(key)) {
      gentleStreakDays += 1;
    } else if (offset === 0) {
      // اليوم لم ينتهِ بعد؛ لا نكسر السلسلة قبل انتهاء اليوم
      continue;
    } else if (!graceUsed) {
      graceUsed = true;
    } else {
      break;
    }
  }

  const weekStart = shiftDateKey(todayKey, -6);
  const weekTasks = tasks.filter((t) => {
    const k = getTaskDateKey(t, todayKey);
    return k >= weekStart && k <= shiftDateKey(todayKey, 1);
  });
  const weeklyCompleted = weekTasks.filter((t) => t.status === "completed").length;
  const weeklyTarget = Math.max(5, Math.min(20, weekTasks.length || 5));
  const weeklyGoalPercent = Math.min(100, Math.round((weeklyCompleted / weeklyTarget) * 100));

  const badges: MotivationBadge[] = [
    {
      id: "first-step",
      title: "بداية منظّمة",
      description: "أنجزت أول مهمة في خطتك الدراسية",
      icon: "star",
      earned: totalCompleted >= 1,
    },
    {
      id: "homework-hero",
      title: "بطل الواجبات",
      description: "أكملت 3 واجبات منزلية أو أكثر",
      icon: "verified",
      earned: completedHomework >= 3,
    },
    {
      id: "review-master",
      title: "تثبيت ذكي",
      description: "أتممت مراجعتين أو أكثر لتثبيت الدروس",
      icon: "psychology",
      earned: completedReviews >= 2,
    },
    {
      id: "consistent-streak",
      title: "التزام متوازن",
      description: "حافظت على سلسلة التزام 3 أيام مع مراعاة الراحة",
      icon: "local-fire-department",
      earned: gentleStreakDays >= 3,
    },
    {
      id: "weekly-goal",
      title: "هدف الأسبوع",
      description: "حققت 80% أو أكثر من هدفك الأسبوعي",
      icon: "workspace-premium",
      earned: weeklyGoalPercent >= 80 && weeklyCompleted > 0,
    },
  ];

  const encouragementMessage =
    weeklyGoalPercent >= 100
      ? "إنجاز رائع! حققت هدفك الأسبوعي بالكامل — تذكّر أن تأخذ قسطاً كافياً من الراحة والنوم."
      : gentleStreakDays >= 3
        ? `استمر بهذا التوازن الجميل! لديك ${gentleStreakDays} أيام من الالتزام المنظّم.`
        : totalCompleted > 0
          ? "كل خطوة منجزة تصنع فرقاً حقيقياً في فهمك — حافظ على جلسات قصيرة ومنظمة."
          : "ابدأ بمهمة قصيرة اليوم؛ النجاح الدراسي يبدأ بتنظيم خطوة واحدة في وقتها.";

  return {
    points,
    gentleStreakDays,
    weeklyCompleted,
    weeklyTarget,
    weeklyGoalPercent,
    badges,
    encouragementMessage,
  };
}
