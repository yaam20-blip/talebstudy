/**
 * محرك إعادة الجدولة الآمنة ومنع التعارض ومساعد الطالب الذكي (Phase 24B).
 * يعتمد كلياً على البيانات الفعلية للطالب (المهام، التفضيلات، الجدول المدرسي)،
 * ولا يعدّل أبداً الموعد الرسمي الذي حدده المعلم.
 */

import {
  DEFAULT_STUDY_ROUTINE,
  formatMinutesArabic12h,
  hhmmToMinutes,
  minutesToHHMM,
  type StudyRoutinePreferences,
} from "./smart-scheduler";
import {
  getTaskDateKey,
  isTaskOverdueOnDate,
  shiftDateKey,
  type CalendarTaskItem,
} from "./student-calendar";

export type BusyTimeInterval = {
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  label?: string;
};

export type RescheduleSuggestion = {
  taskId: string;
  plannedDate: string; // YYYY-MM-DD
  plannedStartTime: string; // HH:MM
  plannedEndTime: string; // HH:MM
  startLabel: string;
  endLabel: string;
  dayLabel: string;
  durationMinutes: number;
  reason: string;
};

export type AssistantRecommendationKind =
  | "reschedule_overdue"
  | "start_next_task"
  | "exam_alert"
  | "spaced_review"
  | "daily_summary";

export type AssistantRecommendation = {
  id: string;
  kind: AssistantRecommendationKind;
  priority: "high" | "medium" | "low";
  title: string;
  body: string;
  taskId?: string;
  actionLabel?: string;
  suggestion?: RescheduleSuggestion;
};

export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function relativeArabicDayLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return "اليوم";
  if (dateKey === shiftDateKey(todayKey, 1)) return "غدًا";
  if (dateKey === shiftDateKey(todayKey, 2)) return "بعد غد";
  return dateKey;
}

/**
 * يبحث عن أقرب نافذة زمنية خالية من التعارض للمذاكرة المنزلية خلال الأيام القادمة:
 * - تبدأ بعد انتهاء المدرسة + استراحة الغداء.
 * - لا تتداخل مع استراحة المساء/الصلاة أو وقت النوم.
 * - لا تتداخل مع أي حصة أو مهمة أخرى مجدولة في نفس التاريخ.
 */
export function findConflictFreeSlot(input: {
  taskId: string;
  durationMinutes: number;
  todayKey: string;
  preferences?: Partial<StudyRoutinePreferences>;
  busyIntervals?: BusyTimeInterval[];
  minStartMinuteToday?: number;
  searchDays?: number;
}): RescheduleSuggestion | null {
  const prefs: StudyRoutinePreferences = {
    ...DEFAULT_STUDY_ROUTINE,
    ...(input.preferences ?? {}),
  };
  const duration = Math.max(15, Math.min(prefs.maxSessionMinutes, Math.round(input.durationMinutes || 30)));
  const studyStartBase = hhmmToMinutes(prefs.schoolEndTime) + prefs.lunchRestMinutes;
  const sleepMin = Math.max(studyStartBase + 30, hhmmToMinutes(prefs.sleepTime));
  const eveningStart = hhmmToMinutes(prefs.eveningBreakStart);
  const eveningEnd = eveningStart + prefs.eveningBreakMinutes;
  const searchDays = Math.max(1, Math.min(7, input.searchDays ?? 4));
  const busyByDate = new Map<string, { start: number; end: number }[]>();

  for (const item of input.busyIntervals ?? []) {
    const start = hhmmToMinutes(item.startTime);
    const end = hhmmToMinutes(item.endTime);
    if (end <= start) continue;
    const list = busyByDate.get(item.date) ?? [];
    list.push({ start, end });
    busyByDate.set(item.date, list);
  }

  for (let offset = 0; offset < searchDays; offset += 1) {
    const candidateDate = shiftDateKey(input.todayKey, offset);
    const busy = (busyByDate.get(candidateDate) ?? []).slice();

    // استراحة المساء/الصلاة تُعدّ فترة محجوزة لا يجوز التداخل معها.
    if (prefs.eveningBreakMinutes > 0 && eveningEnd > eveningStart) {
      busy.push({ start: eveningStart, end: eveningEnd });
    }
    busy.sort((a, b) => a.start - b.start);

    let cursor = studyStartBase;
    if (offset === 0 && typeof input.minStartMinuteToday === "number") {
      // تقريب لأقرب 5 دقائق قادمة
      const rounded = Math.ceil(input.minStartMinuteToday / 5) * 5;
      cursor = Math.max(cursor, rounded);
    }

    while (cursor + duration <= sleepMin) {
      const conflict = busy.find((b) => intervalsOverlap(cursor, cursor + duration, b.start, b.end));
      if (!conflict) {
        const startTime = minutesToHHMM(cursor);
        const endTime = minutesToHHMM(cursor + duration);
        const dayLabel = relativeArabicDayLabel(candidateDate, input.todayKey);
        return {
          taskId: input.taskId,
          plannedDate: candidateDate,
          plannedStartTime: startTime,
          plannedEndTime: endTime,
          startLabel: formatMinutesArabic12h(cursor),
          endLabel: formatMinutesArabic12h(cursor + duration),
          dayLabel,
          durationMinutes: duration,
          reason: `موعد مقترح خالٍ من التعارض (${dayLabel} ${formatMinutesArabic12h(cursor)} – ${formatMinutesArabic12h(cursor + duration)}) يراعي أوقات المدرسة والراحة والنوم.`,
        };
      }
      // الانتقال بعد الفترة المتعارضة + استراحة قصيرة إن كانت مهمة مذاكرة
      cursor = conflict.end + prefs.shortBreakMinutes;
    }
  }

  return null;
}

/**
 * يتحقق من أن موعد إعادة الجدولة الذي اختاره الطالب صالح ولا يتعارض مع المدرسة أو النوم أو مهام أخرى.
 */
export function validatePersonalScheduleWindow(input: {
  plannedDate: string;
  plannedStartTime: string;
  plannedEndTime: string;
  preferences?: Partial<StudyRoutinePreferences>;
  otherSchedulesOnDate: { taskId: string; startTime: string; endTime: string }[];
  currentTaskId: string;
}): { ok: true } | { ok: false; message: string } {
  const prefs: StudyRoutinePreferences = {
    ...DEFAULT_STUDY_ROUTINE,
    ...(input.preferences ?? {}),
  };
  const start = hhmmToMinutes(input.plannedStartTime);
  const end = hhmmToMinutes(input.plannedEndTime);
  if (end <= start) {
    return { ok: false, message: "وقت النهاية يجب أن يكون بعد وقت البداية." };
  }
  if (end - start > 180) {
    return { ok: false, message: "المدة الشخصية للمهمة الواحدة لا ينبغي أن تتجاوز 3 ساعات لتجنب الإرهاق." };
  }
  const schoolEnd = hhmmToMinutes(prefs.schoolEndTime);
  const sleepMin = hhmmToMinutes(prefs.sleepTime);
  if (start < schoolEnd) {
    return {
      ok: false,
      message: `الوقت المختار يتعارض مع الدوام المدرسي (ينتهي الدوام ${prefs.schoolEndTime}).`,
    };
  }
  if (end > sleepMin) {
    return {
      ok: false,
      message: `الوقت المختار يتجاوز موعد النوم المحدد (${prefs.sleepTime}).`,
    };
  }

  for (const other of input.otherSchedulesOnDate) {
    if (other.taskId === input.currentTaskId) continue;
    const oStart = hhmmToMinutes(other.startTime);
    const oEnd = hhmmToMinutes(other.endTime);
    if (intervalsOverlap(start, end, oStart, oEnd)) {
      return {
        ok: false,
        message: `الموعد يتعارض مع مهمة أخرى مجدولة في نفس اليوم (${other.startTime} - ${other.endTime}).`,
      };
    }
  }

  return { ok: true };
}

/**
 * يبني توصيات مساعد الطالب الذكي من بيانات الطالب الفعلية فقط (بدون اقتراحات عشوائية).
 */
export function buildSmartStudentRecommendations(input: {
  tasks: CalendarTaskItem[];
  todayKey: string;
  preferences?: Partial<StudyRoutinePreferences>;
  subjectNameById?: (subjectId: string) => string;
  minStartMinuteToday?: number;
}): AssistantRecommendation[] {
  const { tasks, todayKey } = input;
  const recs: AssistantRecommendation[] = [];
  const subName = (id: string) => (input.subjectNameById ? input.subjectNameById(id) : "");

  // تجميع الفترات المشغولة حالياً من المهام التي أعيد جدولتها فعلياً
  const busyIntervals: BusyTimeInterval[] = [];
  for (const t of tasks) {
    if (t.status === "completed") continue;
    if (t.plannedDate && t.plannedStartTime && t.plannedEndTime) {
      busyIntervals.push({
        date: t.plannedDate,
        startTime: t.plannedStartTime,
        endTime: t.plannedEndTime,
        label: t.title,
      });
    }
  }

  // 1. معالجة المهام المتأخرة التي لم يُعد جدولتها بعد
  const overdueTasks = tasks
    .filter((t) => isTaskOverdueOnDate(t, todayKey) && !t.plannedDate)
    .sort((a, b) => (a.priority === "عالية" ? -1 : b.priority === "عالية" ? 1 : 0));

  for (const overdue of overdueTasks.slice(0, 2)) {
    const suggestion = findConflictFreeSlot({
      taskId: overdue.id,
      durationMinutes: overdue.duration,
      todayKey,
      preferences: input.preferences,
      busyIntervals,
      minStartMinuteToday: input.minStartMinuteToday,
    });
    if (suggestion) {
      busyIntervals.push({
        date: suggestion.plannedDate,
        startTime: suggestion.plannedStartTime,
        endTime: suggestion.plannedEndTime,
      });
      const subj = subName(overdue.subjectId);
      recs.push({
        id: `reschedule:${overdue.id}`,
        kind: "reschedule_overdue",
        priority: "high",
        title: `إعادة جدولة مهمة متأخرة: ${overdue.title}`,
        body: `${subj ? `${subj} · ` : ""}${suggestion.reason}`,
        taskId: overdue.id,
        actionLabel: `قبول الموعد (${suggestion.dayLabel} ${suggestion.startLabel})`,
        suggestion,
      });
    }
  }

  // 2. تنبيه اقتراب اختبار خلال 3 أيام
  const examLimitDate = shiftDateKey(todayKey, 3);
  const upcomingExam = tasks.find((t) => {
    if (t.status === "completed") return false;
    if (t.type !== "امتحان" && t.category !== "استعداد لاختبار") return false;
    const key = getTaskDateKey(t, todayKey);
    return key >= todayKey && key <= examLimitDate;
  });
  if (upcomingExam) {
    const key = getTaskDateKey(upcomingExam, todayKey);
    const subj = subName(upcomingExam.subjectId);
    recs.push({
      id: `exam:${upcomingExam.id}`,
      kind: "exam_alert",
      priority: "high",
      title: `اقتراب اختبار: ${upcomingExam.title}`,
      body: `${subj ? `${subj} · ` : ""}الموعد ${relativeArabicDayLabel(key, todayKey)} (${key}). ابدأ جلسة استعداد مركّزة لمدة ${upcomingExam.duration} دقيقة.`,
      taskId: upcomingExam.id,
      actionLabel: "بدء الاستعداد الآن",
    });
  }

  // 3. اقتراح أفضل مهمة تالية للبدء الفوري
  const openNonOverdue = tasks
    .filter((t) => t.status !== "completed" && !isTaskOverdueOnDate(t, todayKey))
    .sort((a, b) => {
      const score = (x: CalendarTaskItem) =>
        (x.status === "in_progress" ? 50 : 0) +
        (getTaskDateKey(x, todayKey) === todayKey ? 40 : 0) +
        (x.priority === "عالية" ? 30 : x.priority === "متوسطة" ? 15 : 5);
      return score(b) - score(a);
    });

  const nextTask = openNonOverdue[0];
  if (nextTask && nextTask.id !== upcomingExam?.id) {
    const subj = subName(nextTask.subjectId);
    recs.push({
      id: `next:${nextTask.id}`,
      kind: "start_next_task",
      priority: "medium",
      title: `المهمة المقترحة الآن: ${nextTask.title}`,
      body: `${subj ? `${subj} · ` : ""}${nextTask.duration} دقيقة${nextTask.lessonTitle ? ` · درس «${nextTask.lessonTitle}»` : ""}. ابدأ بها للحفاظ على إيقاع إنجازك.`,
      taskId: nextTask.id,
      actionLabel: "بدء المهمة في المؤقت",
    });
  }

  // 4. تذكير بالمراجعة المتباعدة إن وُجدت مهام مراجعة متراكمة اليوم
  const spacedTask = tasks.find(
    (t) =>
      t.status !== "completed" &&
      typeof t.reviewCycleDay === "number" &&
      t.reviewCycleDay > 0 &&
      getTaskDateKey(t, todayKey) <= todayKey &&
      t.id !== nextTask?.id,
  );
  if (spacedTask) {
    recs.push({
      id: `review:${spacedTask.id}`,
      kind: "spaced_review",
      priority: "low",
      title: `مراجعة متباعدة لتثبيت الدرس (+${spacedTask.reviewCycleDay} يوم)`,
      body: `«${spacedTask.title}» تحتاج ${spacedTask.duration} دقيقة فقط لتثبيت المعلومات في الذاكرة طويلة المدى.`,
      taskId: spacedTask.id,
      actionLabel: "مراجعة الآن",
    });
  }

  // 5. ملخص وتوجيه توازن الوقت إن لم توجد توصيات عالية
  if (recs.length === 0) {
    const completedToday = tasks.filter(
      (t) => t.status === "completed" && getTaskDateKey(t, todayKey) === todayKey,
    ).length;
    recs.push({
      id: `summary:${todayKey}`,
      kind: "daily_summary",
      priority: "low",
      title: completedToday > 0 ? "يوم منظّم وإنجاز ممتاز" : "يومك هادئ ومنظّم",
      body:
        completedToday > 0
          ? `أنجزت ${completedToday} مهام اليوم ولا توجد مهام متأخرة. خذ قسطاً من الراحة أو راجع ملخصات «مكتبتي».`
          : "لا توجد مهام متأخرة حالياً. يمكنك استعراض دروسك في «موادي» أو التحضير لاختباراتك القادمة.",
    });
  }

  return recs;
}
