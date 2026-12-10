export type StudyRoutinePreferences = {
  schoolEndTime: string; // HH:MM (e.g. "13:30")
  lunchRestMinutes: number; // e.g. 60
  sleepTime: string; // HH:MM (e.g. "21:30")
  eveningBreakStart: string; // HH:MM (e.g. "18:00")
  eveningBreakMinutes: number; // e.g. 60
  maxSessionMinutes: number; // <= 60
  shortBreakMinutes: number; // e.g. 15
  maxDailyStudyMinutes: number; // e.g. 225 (3h45m)
};

export const DEFAULT_STUDY_ROUTINE: StudyRoutinePreferences = {
  schoolEndTime: "13:30",
  lunchRestMinutes: 60,
  sleepTime: "21:30",
  eveningBreakStart: "18:00",
  eveningBreakMinutes: 60,
  maxSessionMinutes: 50,
  shortBreakMinutes: 15,
  maxDailyStudyMinutes: 225,
};

export type SchedulableTask = {
  id: string;
  title: string;
  subjectName: string;
  subjectColor: string | null;
  category: string;
  lessonTopic: string | null;
  priority: string;
  estimatedMinutes: number;
  minutesSpent: number;
  dueAt: string | null;
  isOverdue: boolean;
  isTodayLesson: boolean;
  reviewCycleDay: number | null;
  status: "not_started" | "in_progress" | "completed";
};

export type PlannedScheduleBlock = {
  id: string;
  kind: "study" | "short_break" | "evening_break";
  startTime: string; // HH:MM (24h)
  endTime: string; // HH:MM (24h)
  startLabel: string; // 12h Arabic (e.g. "2:30 م")
  endLabel: string;
  durationMinutes: number;
  label: string;
  taskId?: string;
  subjectName?: string;
  subjectColor?: string | null;
  category?: string;
  priority?: string;
  lessonTopic?: string | null;
  partIndex?: number;
  partTotal?: number;
  isOverdue?: boolean;
  isTodayLesson?: boolean;
  reviewCycleDay?: number | null;
  status?: "not_started" | "in_progress" | "completed";
};

export type DeferredTaskItem = {
  taskId: string;
  title: string;
  subjectName: string;
  category: string;
  remainingMinutes: number;
  suggestedDayLabel: string;
  reason: string;
};

export type SmartDailyStudyPlan = {
  date: string;
  preferences: StudyRoutinePreferences;
  studyStartTime: string;
  studyStartLabel: string;
  sleepTimeLabel: string;
  totalPlannedMinutes: number;
  maxDailyStudyMinutes: number;
  scheduledTaskCount: number;
  overloadPrevented: boolean;
  blocks: PlannedScheduleBlock[];
  deferredTasks: DeferredTaskItem[];
};

export function hhmmToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(24 * 60, h * 60 + m));
}

export function minutesToHHMM(totalMinutes: number): string {
  const clamped = ((Math.round(totalMinutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  const h = String(Math.floor(clamped / 60)).padStart(2, "0");
  const m = String(clamped % 60).padStart(2, "0");
  return `${h}:${m}`;
}

export function formatMinutesArabic12h(totalMinutes: number): string {
  const clamped = ((Math.round(totalMinutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  const h24 = Math.floor(clamped / 60);
  const m = String(clamped % 60).padStart(2, "0");
  const period = h24 >= 12 ? "م" : "ص";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${m} ${period}`;
}

function taskUrgencyScore(task: SchedulableTask, targetDate: string): number {
  let score = 0;
  if (task.isOverdue) score += 100;
  if (task.isTodayLesson) score += 75;
  if (task.category === "استعداد لاختبار") score += 65;
  if (task.status === "in_progress") score += 30;
  if (task.priority === "عالية") score += 40;
  else if (task.priority === "متوسطة") score += 20;
  else score += 5;

  if (task.dueAt) {
    const dueDateStr = task.dueAt.slice(0, 10);
    if (dueDateStr <= targetDate) score += 45;
    else {
      const diffMs = Date.parse(`${dueDateStr}T00:00:00Z`) - Date.parse(`${targetDate}T00:00:00Z`);
      const diffDays = Math.round(diffMs / 86_400_000);
      if (diffDays === 1) score += 25;
      else if (diffDays <= 3) score += 10;
    }
  }
  return score;
}

/**
 * محرك الجدولة اليومية الذكية:
 * - يرتب المهام حسب الأولوية (المتأخر ← دروس اليوم المشروحة ← الاختبارات ← الموعد).
 * - يقسّم أي مهمة طويلة إلى جلسات لا تتجاوز maxSessionMinutes (وبحد أقصى صارم 60 دقيقة).
 * - يراعي وقت العودة والغداء والراحة واستراحة المساء/الصلاة وموعد النوم.
 * - يمنع تراكم المهام بتوزيع الفائض تلقائياً إلى الغد/بعد غد بدلاً من إرهاق الطالب.
 */
export function buildSmartDailyPlan(
  tasks: SchedulableTask[],
  prefsInput: Partial<StudyRoutinePreferences> | undefined,
  targetDate: string,
): SmartDailyStudyPlan {
  const prefs: StudyRoutinePreferences = {
    schoolEndTime: prefsInput?.schoolEndTime ?? DEFAULT_STUDY_ROUTINE.schoolEndTime,
    lunchRestMinutes: Math.max(0, Math.min(180, prefsInput?.lunchRestMinutes ?? DEFAULT_STUDY_ROUTINE.lunchRestMinutes)),
    sleepTime: prefsInput?.sleepTime ?? DEFAULT_STUDY_ROUTINE.sleepTime,
    eveningBreakStart: prefsInput?.eveningBreakStart ?? DEFAULT_STUDY_ROUTINE.eveningBreakStart,
    eveningBreakMinutes: Math.max(0, Math.min(120, prefsInput?.eveningBreakMinutes ?? DEFAULT_STUDY_ROUTINE.eveningBreakMinutes)),
    maxSessionMinutes: Math.max(20, Math.min(60, prefsInput?.maxSessionMinutes ?? DEFAULT_STUDY_ROUTINE.maxSessionMinutes)),
    shortBreakMinutes: Math.max(5, Math.min(30, prefsInput?.shortBreakMinutes ?? DEFAULT_STUDY_ROUTINE.shortBreakMinutes)),
    maxDailyStudyMinutes: Math.max(30, Math.min(360, prefsInput?.maxDailyStudyMinutes ?? DEFAULT_STUDY_ROUTINE.maxDailyStudyMinutes)),
  };

  const activeTasks = tasks
    .filter((t) => t.status !== "completed")
    .slice()
    .sort((a, b) => taskUrgencyScore(b, targetDate) - taskUrgencyScore(a, targetDate));

  const studyStartMin = hhmmToMinutes(prefs.schoolEndTime) + prefs.lunchRestMinutes;
  const sleepMin = Math.max(studyStartMin + 30, hhmmToMinutes(prefs.sleepTime));
  const eveningStartMin = hhmmToMinutes(prefs.eveningBreakStart);
  const eveningEndMin = eveningStartMin + prefs.eveningBreakMinutes;

  let cursor = studyStartMin;
  let totalPlannedMinutes = 0;
  let eveningBreakInserted = prefs.eveningBreakMinutes === 0 || eveningStartMin < studyStartMin;
  const blocks: PlannedScheduleBlock[] = [];
  const deferredTasks: DeferredTaskItem[] = [];
  const scheduledTaskIds = new Set<string>();
  let blockSeq = 0;

  const insertEveningBreakIfDue = () => {
    if (eveningBreakInserted) return;
    if (cursor >= eveningStartMin && eveningEndMin <= sleepMin) {
      const start = Math.max(cursor, eveningStartMin);
      const end = start + prefs.eveningBreakMinutes;
      if (end <= sleepMin) {
        blocks.push({
          id: `blk-${blockSeq++}`,
          kind: "evening_break",
          startTime: minutesToHHMM(start),
          endTime: minutesToHHMM(end),
          startLabel: formatMinutesArabic12h(start),
          endLabel: formatMinutesArabic12h(end),
          durationMinutes: prefs.eveningBreakMinutes,
          label: "استراحة وصلاة وعشاء",
        });
        cursor = end;
        eveningBreakInserted = true;
      }
    }
  };

  for (const task of activeTasks) {
    const remaining = Math.max(10, task.estimatedMinutes - Math.min(task.minutesSpent, task.estimatedMinutes - 10));
    const parts: number[] = [];
    let left = remaining;
    while (left > 0) {
      const chunk = Math.min(left, prefs.maxSessionMinutes);
      parts.push(chunk);
      left -= chunk;
    }

    let taskUnscheduledMinutes = 0;
    for (let i = 0; i < parts.length; i += 1) {
      const chunk = parts[i];

      if (totalPlannedMinutes + chunk > prefs.maxDailyStudyMinutes) {
        taskUnscheduledMinutes += parts.slice(i).reduce((sum, v) => sum + v, 0);
        break;
      }

      // إذا كانت الجلسة ستتداخل مع وقت استراحة المساء/الصلاة، أدرج الاستراحة أولاً.
      if (!eveningBreakInserted && cursor < eveningStartMin && cursor + chunk > eveningStartMin) {
        if (eveningStartMin > cursor && eveningEndMin <= sleepMin) {
          blocks.push({
            id: `blk-${blockSeq++}`,
            kind: "evening_break",
            startTime: minutesToHHMM(eveningStartMin),
            endTime: minutesToHHMM(eveningEndMin),
            startLabel: formatMinutesArabic12h(eveningStartMin),
            endLabel: formatMinutesArabic12h(eveningEndMin),
            durationMinutes: prefs.eveningBreakMinutes,
            label: "استراحة وصلاة وعشاء",
          });
          cursor = eveningEndMin;
          eveningBreakInserted = true;
        }
      } else {
        insertEveningBreakIfDue();
      }

      if (cursor + chunk > sleepMin) {
        taskUnscheduledMinutes += parts.slice(i).reduce((sum, v) => sum + v, 0);
        break;
      }

      const start = cursor;
      const end = cursor + chunk;
      blocks.push({
        id: `blk-${blockSeq++}`,
        kind: "study",
        startTime: minutesToHHMM(start),
        endTime: minutesToHHMM(end),
        startLabel: formatMinutesArabic12h(start),
        endLabel: formatMinutesArabic12h(end),
        durationMinutes: chunk,
        label: parts.length > 1 ? `${task.title} (الجزء ${i + 1}/${parts.length})` : task.title,
        taskId: task.id,
        subjectName: task.subjectName,
        subjectColor: task.subjectColor,
        category: task.category,
        priority: task.priority,
        lessonTopic: task.lessonTopic,
        partIndex: i + 1,
        partTotal: parts.length,
        isOverdue: task.isOverdue,
        isTodayLesson: task.isTodayLesson,
        reviewCycleDay: task.reviewCycleDay,
        status: task.status,
      });

      scheduledTaskIds.add(task.id);
      totalPlannedMinutes += chunk;
      cursor = end;

      // أضف استراحة قصيرة بعد الجلسة إذا بقي وقت كافٍ قبل النوم وقبل الحد الأقصى اليومي.
      if (
        totalPlannedMinutes < prefs.maxDailyStudyMinutes &&
        cursor + prefs.shortBreakMinutes + 15 <= sleepMin
      ) {
        if (!eveningBreakInserted && cursor + prefs.shortBreakMinutes >= eveningStartMin) {
          insertEveningBreakIfDue();
        } else {
          const bStart = cursor;
          const bEnd = cursor + prefs.shortBreakMinutes;
          blocks.push({
            id: `blk-${blockSeq++}`,
            kind: "short_break",
            startTime: minutesToHHMM(bStart),
            endTime: minutesToHHMM(bEnd),
            startLabel: formatMinutesArabic12h(bStart),
            endLabel: formatMinutesArabic12h(bEnd),
            durationMinutes: prefs.shortBreakMinutes,
            label: "استراحة قصيرة وتجديد نشاط",
          });
          cursor = bEnd;
        }
      }
    }

    if (taskUnscheduledMinutes > 0) {
      const deferredIdx = deferredTasks.length;
      const dayLabel = deferredIdx < 3 ? "غدًا" : "بعد غد";
      deferredTasks.push({
        taskId: task.id,
        title: task.title,
        subjectName: task.subjectName,
        category: task.category,
        remainingMinutes: taskUnscheduledMinutes,
        suggestedDayLabel: dayLabel,
        reason:
          totalPlannedMinutes >= prefs.maxDailyStudyMinutes
            ? "تم الترحيل تلقائيًا لمنع تكديس المهام وتجاوز الحد الصحي للمذاكرة اليومية"
            : "تم الترحيل تلقائيًا للحفاظ على موعد النوم الصحي",
      });
    }
  }

  // حذف أي استراحة زائدة في نهاية الجدول ليس بعدها جلسة مذاكرة.
  while (blocks.length > 0 && blocks[blocks.length - 1].kind !== "study") {
    blocks.pop();
  }

  return {
    date: targetDate,
    preferences: prefs,
    studyStartTime: minutesToHHMM(studyStartMin),
    studyStartLabel: formatMinutesArabic12h(studyStartMin),
    sleepTimeLabel: formatMinutesArabic12h(sleepMin),
    totalPlannedMinutes,
    maxDailyStudyMinutes: prefs.maxDailyStudyMinutes,
    scheduledTaskCount: scheduledTaskIds.size,
    overloadPrevented: deferredTasks.length > 0,
    blocks,
    deferredTasks,
  };
}
