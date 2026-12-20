import type { StudyTask } from "../lib/study-store";
import { shiftDateKey } from "./student-calendar";

export type StudentBadge = {
  id: string;
  title: string;
  description: string;
  icon: string;
  color: string;
  earned: boolean;
};

export type StudyStreakSummary = {
  streakDays: number;
  activeToday: boolean;
  completedTotal: number;
  overdueCount: number;
};

export type UpcomingExamReadiness = {
  examId: string;
  title: string;
  subjectName: string;
  examDateKey: string;
  daysRemaining: number;
  relatedTasksTotal: number;
  relatedTasksCompleted: number;
  readinessPercent: number;
  nextLessonToReview: string | null;
};

function taskDateKey(task: StudyTask, todayKey: string): string {
  if (task.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(task.dueDate.slice(0, 10))) {
    return task.dueDate.slice(0, 10);
  }
  if (task.day === "اليوم") return todayKey;
  if (task.day === "غدًا" || task.day === "غداً") return shiftDateKey(todayKey, 1);
  return todayKey;
}

/**
 * يحسب سلسلة الالتزام اليومي الفعلية للطالب من المهام المكتملة أو دقائق المذاكرة المسجّلة
 * بدون أي أرقام تجريبية أو وهمية.
 */
export function computeStudyStreak(tasks: StudyTask[], todayKey: string): StudyStreakSummary {
  const activeDates = new Set<string>();
  let completedTotal = 0;
  let overdueCount = 0;

  for (const t of tasks) {
    const dk = taskDateKey(t, todayKey);
    const hasActivity = t.status === "completed" || (t.minutesSpent ?? 0) > 0;
    if (hasActivity) activeDates.add(dk);
    if (t.status === "completed") completedTotal += 1;
    if (t.status !== "completed" && dk < todayKey) overdueCount += 1;
  }

  const activeToday = activeDates.has(todayKey);
  let cursor = activeToday ? todayKey : shiftDateKey(todayKey, -1);
  let streakDays = 0;
  for (let i = 0; i < 60; i += 1) {
    if (activeDates.has(cursor)) {
      streakDays += 1;
      cursor = shiftDateKey(cursor, -1);
    } else {
      break;
    }
  }

  return { streakDays, activeToday, completedTotal, overdueCount };
}

/**
 * يبني شارات إنجاز تربوية إيجابية ذاتية للطالب (دون مقارنات تنافسية محرجة).
 */
export function computeStudentBadges(input: {
  streak: StudyStreakSummary;
  todayCompletionPercent: number;
  studiedMinutesToday: number;
  liveSessionsAttended?: number;
  masteredLessonsCount?: number;
}): StudentBadge[] {
  return [
    {
      id: "zero-overdue",
      title: "منجز بلا تأخير",
      description: "لا توجد مهام متأخرة متراكمة",
      icon: "verified",
      color: "#16865A",
      earned: input.streak.completedTotal > 0 && input.streak.overdueCount === 0,
    },
    {
      id: "streak-3",
      title: "ثبات 3 أيام+",
      description: "التزام متواصل بالمذاكرة",
      icon: "local-fire-department",
      color: "#D97706",
      earned: input.streak.streakDays >= 3,
    },
    {
      id: "today-focus",
      title: "تركيز اليوم",
      description: "إتمام 30+ دقيقة مذاكرة أو 70% من مهام اليوم",
      icon: "timer",
      color: "#1D5FAF",
      earned: input.studiedMinutesToday >= 30 || input.todayCompletionPercent >= 70,
    },
    {
      id: "ai-mastery",
      title: "متقن الدروس",
      description: "اجتياز اختبار إتقان (85%+) مع المعلم الذكي",
      icon: "workspace-premium",
      color: "#7C3AED",
      earned: (input.masteredLessonsCount ?? 0) >= 1,
    },
    {
      id: "live-star",
      title: "حضور تفاعلي",
      description: "المشاركة في الفصول الافتراضية المباشرة",
      icon: "cast-for-education",
      color: "#0F766E",
      earned: (input.liveSessionsAttended ?? 0) >= 1,
    },
  ];
}

/**
 * يستخرج أقرب اختبار قادم خلال 14 يوماً ويحسب مؤشر جاهزية الطالب بناءً على مهام ودروس نفس المادة.
 */
export function computeUpcomingExamReadiness(
  exams: {
    id: string;
    title?: string | null;
    subjectName?: string | null;
    opensAt?: string | Date | null;
    scheduledAt?: string | Date | null;
    weekEnd?: string | null;
    attemptStatus?: string | null;
  }[],
  tasks: StudyTask[],
  getSubjectName: (subjectId: string) => string,
  todayKey: string,
): UpcomingExamReadiness | null {
  const candidates: {
    examId: string;
    title: string;
    subjectName: string;
    examDateKey: string;
    daysRemaining: number;
  }[] = [];

  const todayMs = Date.parse(`${todayKey}T00:00:00Z`);
  for (const ex of exams) {
    if (ex.attemptStatus === "submitted" || ex.attemptStatus === "graded") continue;
    const raw = ex.opensAt ?? ex.scheduledAt ?? ex.weekEnd ?? null;
    if (!raw) continue;
    const dk = typeof raw === "string" ? raw.slice(0, 10) : new Date(raw).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
    const diffDays = Math.round((Date.parse(`${dk}T00:00:00Z`) - todayMs) / 86_400_000);
    if (diffDays < 0 || diffDays > 14) continue;
    candidates.push({
      examId: ex.id,
      title: ex.title?.trim() || "اختبار مجدول",
      subjectName: ex.subjectName?.trim() || "مادة دراسية",
      examDateKey: dk,
      daysRemaining: diffDays,
    });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => a.daysRemaining - b.daysRemaining);
  const nearest = candidates[0];

  const normSub = nearest.subjectName.toLowerCase();
  const related = tasks.filter((t) => getSubjectName(t.subjectId).trim().toLowerCase() === normSub);
  const relatedCompleted = related.filter((t) => t.status === "completed").length;
  const readinessPercent = related.length
    ? Math.round((relatedCompleted / related.length) * 100)
    : 0;
  const nextPending = related.find((t) => t.status !== "completed");

  return {
    ...nearest,
    relatedTasksTotal: related.length,
    relatedTasksCompleted: relatedCompleted,
    readinessPercent,
    nextLessonToReview: nextPending?.lessonTitle || nextPending?.title || null,
  };
}

export type CurriculumUnitNode = {
  unitKey: string;
  unitLabel: string;
  completedTasks: number;
  totalTasks: number;
  percent: number;
  status: "completed" | "in_progress" | "upcoming";
};

export type SubjectCurriculumTrack = {
  subjectId: string;
  subjectName: string;
  subjectColor: string;
  overallPercent: number;
  completedTasks: number;
  totalTasks: number;
  units: CurriculumUnitNode[];
};

/**
 * يبني خريطة تقدم المنهج البصرية لكل مادة على شكل محطات/وحدات متسلسلة من المهام الفعلية للطالب.
 */
export function buildCurriculumProgressMap(
  subjects: { id: string; name: string; color: string }[],
  tasks: StudyTask[],
): SubjectCurriculumTrack[] {
  const tracks: SubjectCurriculumTrack[] = [];

  for (const subject of subjects) {
    const subjectTasks = tasks.filter((t) => t.subjectId === subject.id);
    if (!subjectTasks.length) continue;

    const unitMap = new Map<
      string,
      { unitLabel: string; sortNum: number; completed: number; total: number; hasProgress: boolean }
    >();

    for (const t of subjectTasks) {
      const uNum = t.unitNumber?.trim() || "";
      const uName = t.unitName?.trim() || "";
      const unitKey = `${uNum || "general"}::${uName || "default"}`;
      const unitLabel =
        uNum && uName
          ? `الوحدة ${uNum}: ${uName}`
          : uNum
            ? `الوحدة ${uNum}`
            : uName
              ? `الوحدة: ${uName}`
              : "الدروس العامة";
      const parsedNum = Number.parseInt(uNum, 10);
      const sortNum = Number.isFinite(parsedNum) ? parsedNum : 999;

      const existing = unitMap.get(unitKey) ?? {
        unitLabel,
        sortNum,
        completed: 0,
        total: 0,
        hasProgress: false,
      };
      existing.total += 1;
      if (t.status === "completed") existing.completed += 1;
      if (t.status === "in_progress" || (t.minutesSpent ?? 0) > 0) existing.hasProgress = true;
      unitMap.set(unitKey, existing);
    }

    const units: CurriculumUnitNode[] = Array.from(unitMap.entries())
      .sort((a, b) => a[1].sortNum - b[1].sortNum || a[1].unitLabel.localeCompare(b[1].unitLabel, "ar"))
      .map(([unitKey, entry]) => {
        const percent = entry.total ? Math.round((entry.completed / entry.total) * 100) : 0;
        const status: CurriculumUnitNode["status"] =
          entry.completed >= entry.total && entry.total > 0
            ? "completed"
            : entry.completed > 0 || entry.hasProgress
              ? "in_progress"
              : "upcoming";
        return {
          unitKey,
          unitLabel: entry.unitLabel,
          completedTasks: entry.completed,
          totalTasks: entry.total,
          percent,
          status,
        };
      });

    const completedTasks = subjectTasks.filter((t) => t.status === "completed").length;
    const totalTasks = subjectTasks.length;

    tracks.push({
      subjectId: subject.id,
      subjectName: subject.name,
      subjectColor: subject.color,
      overallPercent: totalTasks ? Math.round((completedTasks / totalTasks) * 100) : 0,
      completedTasks,
      totalTasks,
      units,
    });
  }

  return tracks;
}
