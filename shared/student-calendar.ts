/**
 * محرك التقويم الذكي وتصفية المهام وحساب ملخص اليوم لواجهة الطالب (Phase 24A).
 * دوال نقية خالية من البيانات الوهمية؛ تعتمد كلياً على المهام الفعلية للطالب.
 */

export type CalendarTaskItem = {
  id: string;
  subjectId: string;
  title: string;
  type: "درس" | "واجب" | "امتحان";
  category?: string;
  lessonTitle?: string | null;
  lessonTopic?: string | null;
  unitNumber?: string | null;
  unitName?: string | null;
  lessonNumber?: string | null;
  day: string;
  dueDate?: string | null;
  duration: number;
  minutesSpent?: number;
  priority: "عالية" | "متوسطة" | "منخفضة";
  status: "not_started" | "in_progress" | "completed";
  isOverdue?: boolean;
  reviewCycleDay?: number | null;
  plannedDate?: string | null;
  plannedStartTime?: string | null;
  plannedEndTime?: string | null;
  rescheduleStatus?: "rescheduled" | "deferred" | null;
};

export type StudentTaskStatusFilter = "all" | "upcoming" | "in_progress" | "completed" | "overdue" | "deferred";

export type StudentTaskFilters = {
  status: StudentTaskStatusFilter;
  subjectId: string | null;
  priority: "all" | "عالية" | "متوسطة" | "منخفضة";
  type: "all" | "درس" | "واجب" | "امتحان";
  category: string; // "الكل" أو تصنيف محدد
  search: string;
};

export const DEFAULT_STUDENT_TASK_FILTERS: StudentTaskFilters = {
  status: "all",
  subjectId: null,
  priority: "all",
  type: "all",
  category: "الكل",
  search: "",
};

export type CalendarDaySummary = {
  dateKey: string;
  dayNumber: number;
  dayOfWeek: number;
  weekdayShort: string;
  isToday: boolean;
  totalCount: number;
  completedCount: number;
  overdueCount: number;
  hasExam: boolean;
  hasHomework: boolean;
  isAllCompleted: boolean;
};

export type DayDashboardMetrics = {
  totalCount: number;
  completedCount: number;
  inProgressCount: number;
  remainingCount: number;
  overdueCount: number;
  completionPercent: number;
  totalLoggedMinutes: number;
  remainingScheduledMinutes: number;
};

export const ARABIC_SHORT_WEEKDAYS = ["أحد", "إثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"] as const;

export function toLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseDateKey(dateKey: string): { year: number; monthIndex: number; day: number } {
  const [yStr, mStr, dStr] = dateKey.split("-");
  const year = Number(yStr) || 2026;
  const monthIndex = Math.max(0, Math.min(11, (Number(mStr) || 1) - 1));
  const day = Math.max(1, Math.min(31, Number(dStr) || 1));
  return { year, monthIndex, day };
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const { year, monthIndex, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, monthIndex, day + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function dayOfWeekFromDateKey(dateKey: string): number {
  const { year, monthIndex, day } = parseDateKey(dateKey);
  return new Date(Date.UTC(year, monthIndex, day, 12, 0, 0)).getUTCDay();
}

export function formatArabicGregorianDate(dateKey: string): string {
  const { year, monthIndex, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, monthIndex, day, 12, 0, 0));
  try {
    return new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(dt);
  } catch {
    return dateKey;
  }
}

export function formatArabicHijriDate(dateKey: string): string {
  const { year, monthIndex, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, monthIndex, day, 12, 0, 0));
  try {
    return new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(dt);
  } catch {
    try {
      return new Intl.DateTimeFormat("ar-SA-u-ca-islamic", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(dt);
    } catch {
      return "";
    }
  }
}

export function formatArabicMonthYear(year: number, monthIndex: number): string {
  const dt = new Date(Date.UTC(year, monthIndex, 15, 12, 0, 0));
  try {
    return new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(dt);
  } catch {
    return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  }
}

export function getTaskDateKey(
  task: Pick<CalendarTaskItem, "dueDate" | "day" | "plannedDate">,
  todayKey: string,
): string {
  if (task.plannedDate && /^\d{4}-\d{2}-\d{2}$/.test(task.plannedDate)) return task.plannedDate;
  if (task.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(task.dueDate)) return task.dueDate;
  if (task.day === "غدًا" || task.day === "غدا") return shiftDateKey(todayKey, 1);
  return todayKey;
}

function summarizeTasksByDate(tasks: CalendarTaskItem[], todayKey: string) {
  const map = new Map<
    string,
    { total: number; completed: number; overdue: number; hasExam: boolean; hasHomework: boolean }
  >();
  for (const task of tasks) {
    const key = getTaskDateKey(task, todayKey);
    const cur = map.get(key) ?? { total: 0, completed: 0, overdue: 0, hasExam: false, hasHomework: false };
    cur.total += 1;
    if (task.status === "completed") cur.completed += 1;
    const overdue = Boolean(task.isOverdue || (key < todayKey && task.status !== "completed"));
    if (overdue) cur.overdue += 1;
    if (task.type === "امتحان" || task.category === "استعداد لاختبار") cur.hasExam = true;
    if (task.type === "واجب" || task.category === "واجب مدرسي") cur.hasHomework = true;
    map.set(key, cur);
  }
  return map;
}

function makeDaySummary(
  dateKey: string,
  todayKey: string,
  statsMap: ReturnType<typeof summarizeTasksByDate>,
): CalendarDaySummary {
  const { day } = parseDateKey(dateKey);
  const dow = dayOfWeekFromDateKey(dateKey);
  const stats = statsMap.get(dateKey);
  const totalCount = stats?.total ?? 0;
  const completedCount = stats?.completed ?? 0;
  return {
    dateKey,
    dayNumber: day,
    dayOfWeek: dow,
    weekdayShort: ARABIC_SHORT_WEEKDAYS[dow],
    isToday: dateKey === todayKey,
    totalCount,
    completedCount,
    overdueCount: stats?.overdue ?? 0,
    hasExam: Boolean(stats?.hasExam),
    hasHomework: Boolean(stats?.hasHomework),
    isAllCompleted: totalCount > 0 && completedCount === totalCount,
  };
}

/** يبني شريط الأسبوع الكامل (الأحد → السبت) الذي يقع فيه التاريخ المختار. */
export function buildWeekStrip(
  selectedDate: string,
  tasks: CalendarTaskItem[],
  todayKey: string,
): CalendarDaySummary[] {
  const statsMap = summarizeTasksByDate(tasks, todayKey);
  const dow = dayOfWeekFromDateKey(selectedDate);
  const sundayKey = shiftDateKey(selectedDate, -dow);
  return Array.from({ length: 7 }, (_, idx) => {
    const key = shiftDateKey(sundayKey, idx);
    return makeDaySummary(key, todayKey, statsMap);
  });
}

/** يبني شبكة التقويم الشهري (بدايتها الأحد) مع مؤشرات المهام والاختبارات والإنجاز لكل يوم. */
export function buildMonthCalendarGrid(
  year: number,
  monthIndex: number,
  tasks: CalendarTaskItem[],
  todayKey: string,
): (CalendarDaySummary | null)[] {
  const statsMap = summarizeTasksByDate(tasks, todayKey);
  const firstDow = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0, 12, 0, 0)).getUTCDate();

  const cells: (CalendarDaySummary | null)[] = [];
  for (let i = 0; i < firstDow; i += 1) cells.push(null);

  const monthStr = String(monthIndex + 1).padStart(2, "0");
  for (let d = 1; d <= daysInMonth; d += 1) {
    const key = `${year}-${monthStr}-${String(d).padStart(2, "0")}`;
    cells.push(makeDaySummary(key, todayKey, statsMap));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function isTaskOverdueOnDate(task: CalendarTaskItem, todayKey: string): boolean {
  if (task.status === "completed") return false;
  if (task.isOverdue) return true;
  const key = getTaskDateKey(task, todayKey);
  return key < todayKey;
}

/**
 * يستخرج مهام التاريخ المختار:
 * - في أي تاريخ: يعرض المهام المجدولة لذلك التاريخ بالضبط.
 * - في اليوم الحالي (أو عند اختيار فلتر «المتأخرة»): يُبرز أيضاً المهام المتأخرة غير المكتملة حتى لا تغيب عن الطالب.
 */
export function selectTasksForDate<T extends CalendarTaskItem>(
  tasks: T[],
  selectedDate: string,
  todayKey: string,
  includeOverdueBacklog = selectedDate === todayKey,
): T[] {
  return tasks.filter((task) => {
    const key = getTaskDateKey(task, todayKey);
    if (key === selectedDate) return true;
    if (includeOverdueBacklog && isTaskOverdueOnDate(task, todayKey)) return true;
    return false;
  });
}

export function filterTasksForDate<T extends CalendarTaskItem>(
  tasks: T[],
  selectedDate: string,
  todayKey: string,
  filters: StudentTaskFilters,
  subjectNameById?: (subjectId: string) => string,
): T[] {
  const base =
    filters.status === "overdue"
      ? tasks.filter((t) => isTaskOverdueOnDate(t, todayKey))
      : filters.status === "deferred"
        ? tasks.filter((t) => t.status !== "completed" && Boolean(t.plannedDate || t.rescheduleStatus))
        : selectTasksForDate(tasks, selectedDate, todayKey, selectedDate === todayKey);

  const searchNorm = filters.search.trim().toLowerCase();

  return base.filter((task) => {
    const overdue = isTaskOverdueOnDate(task, todayKey);

    if (filters.status === "completed" && task.status !== "completed") return false;
    if (filters.status === "in_progress" && task.status !== "in_progress") return false;
    if (filters.status === "upcoming" && (task.status !== "not_started" || overdue)) return false;
    if (filters.status === "overdue" && !overdue) return false;
    if (filters.status === "deferred" && (task.status === "completed" || !(task.plannedDate || task.rescheduleStatus))) {
      return false;
    }

    if (filters.subjectId && task.subjectId !== filters.subjectId) return false;
    if (filters.priority !== "all" && task.priority !== filters.priority) return false;
    if (filters.type !== "all" && task.type !== filters.type) return false;
    if (filters.category !== "الكل" && (task.category ?? "واجب مدرسي") !== filters.category) return false;

    if (searchNorm) {
      const subjectName = subjectNameById ? subjectNameById(task.subjectId) : "";
      const haystack = [
        task.title,
        task.lessonTitle ?? "",
        task.lessonTopic ?? "",
        task.unitName ?? "",
        subjectName,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(searchNorm)) return false;
    }

    return true;
  });
}

export function computeDaySummaryMetrics(
  dateTasks: CalendarTaskItem[],
  todayKey: string,
): DayDashboardMetrics {
  let completedCount = 0;
  let inProgressCount = 0;
  let overdueCount = 0;
  let totalLoggedMinutes = 0;
  let remainingScheduledMinutes = 0;

  for (const task of dateTasks) {
    totalLoggedMinutes += Math.max(0, task.minutesSpent ?? 0);
    if (task.status === "completed") {
      completedCount += 1;
    } else {
      if (task.status === "in_progress") inProgressCount += 1;
      if (isTaskOverdueOnDate(task, todayKey)) overdueCount += 1;
      const spent = Math.max(0, task.minutesSpent ?? 0);
      remainingScheduledMinutes += Math.max(0, task.duration - spent);
    }
  }

  const totalCount = dateTasks.length;
  const remainingCount = totalCount - completedCount;
  const completionPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  return {
    totalCount,
    completedCount,
    inProgressCount,
    remainingCount,
    overdueCount,
    completionPercent,
    totalLoggedMinutes,
    remainingScheduledMinutes,
  };
}

export const MAX_STUDY_SESSION_SECONDS = 12 * 3600;

export type PersistedTimerState = {
  taskId: string;
  running: boolean;
  accumulatedSeconds: number;
  resumedAtMs: number | null;
  sessionStartedAtIso: string | null;
};

export function computeRestoredElapsedSeconds(
  state: PersistedTimerState,
  nowMs: number = Date.now(),
): number {
  const base = Math.max(0, Math.floor(state.accumulatedSeconds || 0));
  if (!state.running || !state.resumedAtMs) {
    return Math.min(MAX_STUDY_SESSION_SECONDS, base);
  }
  const delta = Math.max(0, Math.floor((nowMs - state.resumedAtMs) / 1000));
  return Math.min(MAX_STUDY_SESSION_SECONDS, base + delta);
}
