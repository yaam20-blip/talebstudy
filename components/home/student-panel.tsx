import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from "react-native";
import { SelectDropdown } from "@/components/select-dropdown";
import { SmartCalendarBar } from "@/components/smart-calendar-bar";
import { SmartDailyPlanCard } from "@/components/smart-daily-plan-card";
import { RescheduleTaskModal, SmartStudentAssistantCard } from "@/components/smart-student-assistant";
import {
  StudentEveningWrapUpCard,
  StudentMistakeNotebookCard,
  StudentOfflinePackCard,
  StudentPomodoroModal,
  StudentStreakAndReadinessCard,
} from "@/components/student-focus-widgets";
import {
  TaskDetailAndReviewCard,
  TodayTimetableCard,
  type TimetableSlotView,
} from "@/components/smart-today-panels";
import { DEMO_MODE } from "@/constants/app-mode";
import { loadOfflineStudyPack, saveOfflineStudyPack, type OfflineStudyPack } from "@/lib/offline-study-pack";
import { statusColor, statusLabel, type useStudy } from "@/lib/study-store";
import {
  clearPersistedTimerState,
  computeRestoredElapsedSeconds,
  loadPersistedTimerState,
  savePersistedTimerState,
} from "@/lib/timer-persistence";
import { trpc } from "@/lib/trpc";
import { HOMEWORK_CATEGORIES, formatLessonMetaLabel } from "@/shared/learning";
import {
  computeStudentBadges,
  computeStudyStreak,
  computeUpcomingExamReadiness,
} from "@/shared/student-focus";
import {
  DEFAULT_STUDENT_TASK_FILTERS,
  computeDaySummaryMetrics,
  dayOfWeekFromDateKey,
  filterTasksForDate,
  selectTasksForDate,
  shiftDateKey,
  toLocalDateKey,
  type StudentTaskFilters,
} from "@/shared/student-calendar";
import {
  STATUS_FILTER_OPTIONS,
  StatBox,
  TaskCard,
  fallbackSessionStart,
  formatTimer,
  type TaskViewProps,
} from "./home-shared";
import { ink, muted, navy, neutral, sky, skyText, styles } from "./home-styles";

const emptySubscribe = () => () => {};

export function StudentPanel({ allTasks, subjects, getSubject, toggleTask, logTaskMinutes, rescheduleDemoTask }: TaskViewProps) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { width } = useWindowDimensions();
  const hydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const isWideDesktop = hydrated && width >= 1024;
  const todayKey = useMemo(() => toLocalDateKey(new Date()), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [filters, setFilters] = useState<StudentTaskFilters>(DEFAULT_STUDENT_TASK_FILTERS);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<ReturnType<typeof useStudy>["tasks"][number] | null>(null);
  const [timerTaskId, setTimerTaskId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [sessionStartedAt, setSessionStartedAt] = useState<Date | null>(null);
  const [pomodoroTask, setPomodoroTask] = useState<ReturnType<typeof useStudy>["tasks"][number] | null>(null);
  const [secondaryTab, setSecondaryTab] = useState<"timetable" | "plan" | "mistakes" | "offline">("timetable");
  const [offlinePack, setOfflinePack] = useState<OfflineStudyPack | null>(null);
  const [offlineSaving, setOfflineSaving] = useState(false);
  const [deferBusy, setDeferBusy] = useState(false);
  const [deferMessage, setDeferMessage] = useState<string | null>(null);
  const timerHydratedRef = useRef(false);

  const selectedDayOfWeek = useMemo(() => dayOfWeekFromDateKey(selectedDate), [selectedDate]);
  const isTodaySelected = selectedDate === todayKey;

  const summaryQuery = trpc.learning.studentSummary.useQuery(undefined, { enabled: !DEMO_MODE, retry: false });
  const studentExamsQuery = trpc.exams.list.useQuery(
    { asRole: "student" },
    { enabled: !DEMO_MODE, retry: false },
  );
  const studentLiveQuery = trpc.liveClassroom.listForStudent.useQuery(undefined, {
    enabled: !DEMO_MODE,
    retry: false,
  });
  const weaknessQuery = trpc.aiTutor.weaknessReport.useQuery(undefined, {
    enabled: !DEMO_MODE,
    retry: false,
  });
  const timetableQuery = trpc.learning.todayTimetable.useQuery(
    { date: selectedDate, asRole: "student" },
    { enabled: !DEMO_MODE, retry: false },
  );
  const recordSessionMutation = trpc.learning.recordStudySession.useMutation();
  const setGoalMutation = trpc.learning.setDailyStudyGoal.useMutation();
  const applyRescheduleMutation = trpc.learning.applyReschedule.useMutation();

  // تحميل حقيبة المذاكرة دون اتصال وتحديثها تلقائياً عند توفر المهام.
  useEffect(() => {
    let active = true;
    void loadOfflineStudyPack().then((saved) => {
      if (active && saved) setOfflinePack(saved);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!allTasks.length && !subjects.length) return;
    let active = true;
    void saveOfflineStudyPack({
      dateKey: todayKey,
      tasks: allTasks,
      subjects,
      getSubjectName: (id) => getSubject(id).name,
    }).then((pack) => {
      if (active) setOfflinePack(pack);
    });
    return () => {
      active = false;
    };
  }, [allTasks, getSubject, subjects, todayKey]);

  const refreshOfflinePack = async () => {
    setOfflineSaving(true);
    try {
      const pack = await saveOfflineStudyPack({
        dateKey: todayKey,
        tasks: allTasks,
        subjects,
        getSubjectName: (id) => getSubject(id).name,
      });
      setOfflinePack(pack);
    } finally {
      setOfflineSaving(false);
    }
  };

  // استعادة حالة المؤقت المحفوظة عند تحديث الصفحة أو إعادة فتح التطبيق.
  useEffect(() => {
    let active = true;
    void loadPersistedTimerState().then((saved) => {
      if (!active) return;
      timerHydratedRef.current = true;
      if (!saved) return;
      const restoredSeconds = computeRestoredElapsedSeconds(saved);
      setTimerTaskId(saved.taskId);
      setElapsedSeconds(restoredSeconds);
      setRunning(saved.running);
      setSessionStartedAt(saved.sessionStartedAtIso ? new Date(saved.sessionStartedAtIso) : fallbackSessionStart(restoredSeconds));
    });
    return () => {
      active = false;
    };
  }, []);

  // مزامنة حالة المؤقت مع التخزين المحلي لضمان عدم ضياع وقت المذاكرة.
  const persistTimerSnapshot = (next: {
    taskId: string | null;
    running: boolean;
    accumulatedSeconds: number;
    startedAt: Date | null;
  }) => {
    if (!timerHydratedRef.current) return;
    if (!next.taskId || (!next.running && next.accumulatedSeconds <= 0)) {
      void clearPersistedTimerState();
      return;
    }
    void savePersistedTimerState({
      taskId: next.taskId,
      running: next.running,
      accumulatedSeconds: next.accumulatedSeconds,
      resumedAtMs: next.running ? Date.now() : null,
      sessionStartedAtIso: next.startedAt ? next.startedAt.toISOString() : null,
    });
  };

  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => clearInterval(interval);
  }, [running]);

  const dateTasks = useMemo(
    () => selectTasksForDate(allTasks, selectedDate, todayKey, isTodaySelected),
    [allTasks, isTodaySelected, selectedDate, todayKey],
  );

  const dayMetrics = useMemo(
    () => computeDaySummaryMetrics(dateTasks, todayKey),
    [dateTasks, todayKey],
  );

  const filteredTasks = useMemo(
    () =>
      filterTasksForDate(allTasks, selectedDate, todayKey, filters, (subId) => getSubject(subId).name),
    [allTasks, filters, getSubject, selectedDate, todayKey],
  );

  const openTasks = useMemo(
    () => dateTasks.filter((task) => task.status !== "completed"),
    [dateTasks],
  );

  const activeTimerTask = useMemo(
    () =>
      timerTaskId
        ? allTasks.find((task) => task.id === timerTaskId && task.status !== "completed") ?? null
        : openTasks[0] ?? null,
    [allTasks, openTasks, timerTaskId],
  );

  const activeFilterCount =
    (filters.status !== "all" ? 1 : 0) +
    (filters.subjectId ? 1 : 0) +
    (filters.priority !== "all" ? 1 : 0) +
    (filters.type !== "all" ? 1 : 0) +
    (filters.category !== "الكل" ? 1 : 0) +
    (filters.search.trim() ? 1 : 0);

  const startTaskInTimer = (taskId: string) => {
    const task = allTasks.find((t) => t.id === taskId);
    if (task && task.status === "not_started") {
      logTaskMinutes(task.id, 0, "in_progress");
    }
    const isSameTask = activeTimerTask?.id === taskId;
    const nextElapsed = isSameTask ? elapsedSeconds : 0;
    const nextStart = isSameTask && sessionStartedAt ? sessionStartedAt : new Date();
    setTimerTaskId(taskId);
    setElapsedSeconds(nextElapsed);
    setSessionStartedAt(nextStart);
    setRunning(true);
    persistTimerSnapshot({ taskId, running: true, accumulatedSeconds: nextElapsed, startedAt: nextStart });
  };

  const toggleTimerRunning = () => {
    if (!activeTimerTask) return;
    const nextRunning = !running;
    const nextStart = nextRunning ? (sessionStartedAt ?? new Date()) : sessionStartedAt;
    if (nextRunning && activeTimerTask.status === "not_started") {
      logTaskMinutes(activeTimerTask.id, 0, "in_progress");
    }
    setSessionStartedAt(nextStart);
    setRunning(nextRunning);
    persistTimerSnapshot({
      taskId: activeTimerTask.id,
      running: nextRunning,
      accumulatedSeconds: elapsedSeconds,
      startedAt: nextStart,
    });
  };

  const finishTimer = async (markCompleted: boolean) => {
    if (!activeTimerTask) return;
    const addedMinutes = elapsedSeconds > 0 ? Math.max(1, Math.round(elapsedSeconds / 60)) : 0;
    if (!DEMO_MODE) {
      try {
        await recordSessionMutation.mutateAsync({
          taskId: activeTimerTask.id,
          startedAt: sessionStartedAt ?? fallbackSessionStart(elapsedSeconds),
          durationSeconds: elapsedSeconds,
          markCompleted,
        });
        await Promise.all([
          utils.tasks.myTasks.invalidate(),
          utils.learning.studentSummary.invalidate(),
          utils.learning.dailyStudyPlan.invalidate(),
        ]);
      } catch {
        // نبقي المؤقت محفوظاً محلياً عند انقطاع الشبكة حتى لا يضيع وقت مذاكرة الطالب
        setRunning(false);
        persistTimerSnapshot({
          taskId: activeTimerTask.id,
          running: false,
          accumulatedSeconds: elapsedSeconds,
          startedAt: sessionStartedAt,
        });
        return;
      }
    } else {
      logTaskMinutes(activeTimerTask.id, addedMinutes, markCompleted ? "completed" : "in_progress");
    }
    setRunning(false);
    setElapsedSeconds(0);
    setSessionStartedAt(null);
    void clearPersistedTimerState();
  };

  const completeTaskQuick = async (taskId: string) => {
    const isTimerTarget = activeTimerTask?.id === taskId && elapsedSeconds > 0;
    if (isTimerTarget) {
      await finishTimer(true);
      return;
    }
    if (!DEMO_MODE) {
      try {
        await recordSessionMutation.mutateAsync({
          taskId,
          startedAt: new Date(),
          durationSeconds: 0,
          markCompleted: true,
        });
        await Promise.all([
          utils.tasks.myTasks.invalidate(),
          utils.learning.studentSummary.invalidate(),
          utils.learning.dailyStudyPlan.invalidate(),
        ]);
        return;
      } catch {
        // fallback below
      }
    }
    logTaskMinutes(taskId, 0, "completed");
  };

  const saveAttachment = async (taskId: string, attachmentUrl: string) => {
    if (DEMO_MODE) return;
    await recordSessionMutation.mutateAsync({
      taskId,
      startedAt: new Date(),
      durationSeconds: 0,
      markCompleted: false,
      attachmentUrl,
    });
    await utils.tasks.myTasks.invalidate();
  };

  const summary = summaryQuery.data;
  const displayLoggedMinutes =
    isTodaySelected && summary
      ? Math.max(dayMetrics.totalLoggedMinutes, summary.studiedMinutesToday)
      : dayMetrics.totalLoggedMinutes;

  const studentCalendarItems = useMemo(() => {
    const examMarkers = (studentExamsQuery.data ?? [])
      .map((ex: { id: string; title?: string; scheduledAt?: string | Date | null; opensAt?: string | Date | null; weekEnd?: string | null; attemptStatus?: string | null; durationMinutes?: number }) => {
        const raw = ex.opensAt ?? ex.scheduledAt ?? ex.weekEnd ?? null;
        if (!raw) return null;
        const dateKey = typeof raw === "string" ? raw.slice(0, 10) : toLocalDateKey(new Date(raw));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
        return {
          id: `stu-exam-${ex.id}`,
          subjectId: "exam",
          title: ex.title ?? "اختبار مجدول",
          priority: "عالية" as const,
          type: "امتحان" as const,
          status: ex.attemptStatus === "graded" || ex.attemptStatus === "submitted" ? ("completed" as const) : ("not_started" as const),
          dueDate: dateKey,
          day: dateKey === todayKey ? "اليوم" : dateKey,
          duration: ex.durationMinutes ?? 30,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const liveMarkers = (studentLiveQuery.data ?? []).map((ls) => {
      const dateKey = ls.scheduledStart.slice(0, 10);
      return {
        id: `stu-live-${ls.id}`,
        subjectId: ls.subjectId,
        title: `فصل مباشر: ${ls.title}`,
        priority: "عالية" as const,
        type: "درس" as const,
        status: ls.status === "ended" ? ("completed" as const) : ("not_started" as const),
        dueDate: dateKey,
        day: dateKey === todayKey ? "اليوم" : dateKey,
        duration: ls.durationMinutes,
      };
    });
    return [...allTasks, ...examMarkers, ...liveMarkers];
  }, [allTasks, studentExamsQuery.data, studentLiveQuery.data, todayKey]);

  const selectedDateLiveSessions = useMemo(() => {
    return (studentLiveQuery.data ?? []).filter(
      (ls) => ls.status === "live" || ls.scheduledStart.slice(0, 10) === selectedDate,
    );
  }, [selectedDate, studentLiveQuery.data]);

  const selectedDateExams = useMemo(() => {
    return (studentExamsQuery.data ?? []).filter((ex: { scheduledAt?: string | Date | null; opensAt?: string | Date | null; weekEnd?: string | null }) => {
      const raw = ex.opensAt ?? ex.scheduledAt ?? ex.weekEnd ?? null;
      if (!raw) return false;
      const dateKey = typeof raw === "string" ? raw.slice(0, 10) : toLocalDateKey(new Date(raw));
      return dateKey === selectedDate;
    });
  }, [selectedDate, studentExamsQuery.data]);

  const streak = useMemo(() => computeStudyStreak(allTasks, todayKey), [allTasks, todayKey]);
  const studentBadges = useMemo(
    () =>
      computeStudentBadges({
        streak,
        todayCompletionPercent: dayMetrics.completionPercent,
        studiedMinutesToday: displayLoggedMinutes,
        liveSessionsAttended: (studentLiveQuery.data ?? []).filter((s) => s.status === "ended" || s.status === "live").length,
        masteredLessonsCount: weaknessQuery.data?.masteredLessons.length ?? 0,
      }),
    [dayMetrics.completionPercent, displayLoggedMinutes, streak, studentLiveQuery.data, weaknessQuery.data?.masteredLessons.length],
  );
  const examReadiness = useMemo(
    () =>
      computeUpcomingExamReadiness(
        (studentExamsQuery.data ?? []) as {
          id: string;
          title?: string | null;
          subjectName?: string | null;
          opensAt?: string | Date | null;
          scheduledAt?: string | Date | null;
          weekEnd?: string | null;
          attemptStatus?: string | null;
        }[],
        allTasks,
        (subId) => getSubject(subId).name,
        todayKey,
      ),
    [allTasks, getSubject, studentExamsQuery.data, todayKey],
  );

  const savePomodoroSession = async (taskId: string, focusedSeconds: number, markCompleted: boolean) => {
    const minutes = Math.max(focusedSeconds > 0 ? 1 : 0, Math.round(focusedSeconds / 60));
    if (!DEMO_MODE && (focusedSeconds > 0 || markCompleted)) {
      try {
        await recordSessionMutation.mutateAsync({
          taskId,
          startedAt: new Date(Date.now() - Math.max(focusedSeconds, 60) * 1000),
          durationSeconds: Math.max(focusedSeconds, markCompleted ? 60 : 0),
          markCompleted,
        });
        await Promise.all([
          utils.tasks.myTasks.invalidate(),
          utils.learning.studentSummary.invalidate(),
          utils.learning.dailyStudyPlan.invalidate(),
        ]);
        return;
      } catch {
        // fallback below
      }
    }
    if (minutes > 0 || markCompleted) {
      logTaskMinutes(taskId, minutes, markCompleted ? "completed" : undefined);
    }
  };

  const openTaskInAiTutor = (task: ReturnType<typeof useStudy>["tasks"][number]) => {
    const sub = getSubject(task.subjectId);
    const lessonQ = encodeURIComponent(task.lessonTitle || task.title);
    const subQ = encodeURIComponent(sub.name);
    router.push(`/ai-tutor?service=explain&subjectName=${subQ}&lessonTitle=${lessonQ}` as Href);
  };

  const tomorrowDateKey = useMemo(() => shiftDateKey(todayKey, 1), [todayKey]);

  const handleDeferRemainingToTomorrow = async () => {
    const pendingToday = dateTasks.filter((t) => t.status !== "completed");
    if (!pendingToday.length) return;
    setDeferBusy(true);
    setDeferMessage(null);
    let movedCount = 0;
    try {
      if (DEMO_MODE) {
        pendingToday.forEach((task, idx) => {
          const startHour = Math.min(20, 16 + idx);
          const plannedStartTime = `${String(startHour).padStart(2, "0")}:00`;
          const plannedEndTime = `${String(startHour).padStart(2, "0")}:${String(Math.min(55, task.duration || 30)).padStart(2, "0")}`;
          rescheduleDemoTask({
            taskId: task.id,
            plannedDate: tomorrowDateKey,
            plannedStartTime,
            plannedEndTime,
            status: "deferred",
          });
          movedCount += 1;
        });
      } else {
        for (let idx = 0; idx < pendingToday.length; idx += 1) {
          const task = pendingToday[idx];
          const startHour = Math.min(20, 16 + idx);
          const plannedStartTime = `${String(startHour).padStart(2, "0")}:00`;
          const plannedEndTime = `${String(startHour).padStart(2, "0")}:${String(Math.min(55, Math.max(15, task.duration || 30))).padStart(2, "0")}`;
          try {
            await applyRescheduleMutation.mutateAsync({
              taskId: task.id,
              plannedDate: tomorrowDateKey,
              plannedStartTime,
              plannedEndTime,
              status: "deferred",
              reason: "ترحيل من مراجعة نهاية اليوم",
            });
            movedCount += 1;
          } catch {
            // نكمل ترحيل بقية المهام دون إيقاف العملية
          }
        }
        await Promise.all([
          utils.tasks.myTasks.invalidate(),
          utils.learning.studentSummary.invalidate(),
          utils.learning.dailyStudyPlan.invalidate(),
        ]);
      }
      setDeferMessage(
        movedCount > 0
          ? `تم ترحيل ${movedCount} مهمة بنجاح إلى خطة الغد (${tomorrowDateKey}).`
          : "تعذر ترحيل المهام حالياً، تأكد من الاتصال بالخادم.",
      );
    } finally {
      setDeferBusy(false);
    }
  };

  const summaryAndGoalBlock = (
    <>
      <View style={styles.heroCard}>
        <View style={styles.heroText}>
          <Text style={styles.eyebrow}>
            {isTodaySelected ? "ملخص إنجازك اليوم" : `ملخص مهام تاريخ ${selectedDate}`}
          </Text>
          <Text style={styles.heroTitle}>
            {dayMetrics.totalCount === 0
              ? "لا توجد مهام مجدولة\nفي هذا التاريخ"
              : dayMetrics.completionPercent === 100
                ? "أحسنت! أنجزت\nجميع مهام هذا اليوم"
                : "خطوة منظمة اليوم،\nفرق كبير غدًا"}
          </Text>
          <Text style={styles.heroCaption}>
            مسجّل {displayLoggedMinutes} د · متبقٍ {dayMetrics.remainingScheduledMinutes} د مذاكرة
            {isTodaySelected && summary ? ` · واجبات ${summary.homeworkPercent}%` : ""}
          </Text>
        </View>
        <View style={styles.ring} accessible={false}>
          <Text style={styles.ringNumber}>{dayMetrics.completionPercent}%</Text>
          <Text style={styles.ringLabel}>إنجاز</Text>
        </View>
      </View>
      <View style={styles.progressTrack} accessible={false}>
        <View style={[styles.progressFill, { width: `${dayMetrics.totalCount ? Math.max(dayMetrics.completionPercent, 4) : 0}%` }]} />
      </View>
      <View style={styles.summaryGrid}>
        <View style={styles.summaryPill}>
          <Text style={[styles.summaryPillNum, { color: "#16865A" }]}>{dayMetrics.completedCount}</Text>
          <Text style={styles.summaryPillLabel}>مكتملة</Text>
        </View>
        <View style={styles.summaryPill}>
          <Text style={[styles.summaryPillNum, { color: skyText }]}>{dayMetrics.inProgressCount}</Text>
          <Text style={styles.summaryPillLabel}>قيد التنفيذ</Text>
        </View>
        <View style={styles.summaryPill}>
          <Text style={[styles.summaryPillNum, { color: ink }]}>{dayMetrics.remainingCount}</Text>
          <Text style={styles.summaryPillLabel}>متبقية</Text>
        </View>
        <View style={styles.summaryPill}>
          <Text style={[styles.summaryPillNum, { color: dayMetrics.overdueCount > 0 ? "#B42318" : muted }]}>
            {dayMetrics.overdueCount}
          </Text>
          <Text style={styles.summaryPillLabel}>متأخرة</Text>
        </View>
      </View>

      {summary && isTodaySelected ? (
        <View style={styles.goalCard}>
          <View style={styles.progressMeta}>
            <Text style={styles.timerTitle}>هدف المذاكرة اليومي</Text>
            <Text style={styles.metaText}>
              {summary.studiedMinutesToday} / {summary.dailyStudyGoalMinutes} دقيقة ({summary.goalPercent}%)
            </Text>
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${Math.max(summary.goalPercent, 4)}%`, backgroundColor: "#16865A" }]} />
          </View>
          <View style={styles.goalChipsRow}>
            {[60, 90, 120, 150].map((goal) => (
              <Pressable
                key={goal}
                onPress={() =>
                  setGoalMutation.mutate(
                    { dailyGoalMinutes: goal },
                    { onSuccess: () => void summaryQuery.refetch() },
                  )
                }
                style={[styles.selectorChip, summary.dailyStudyGoalMinutes === goal && styles.selectorChipActive]}
              >
                <Text style={[styles.selectorText, summary.dailyStudyGoalMinutes === goal && styles.selectorTextActive]}>
                  {goal} د
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </>
  );

  const timerAndFocusBlock = activeTimerTask ? (
    <View style={styles.timerCard}>
      <View style={styles.timerHeader}>
        <View style={styles.timerCopy}>
          <Text style={styles.timerTitle}>
            مؤقت المذاكرة {running ? "· يعمل الآن (محفوظ تلقائياً)" : "· جاهز للتركيز"}
          </Text>
          <Text style={styles.timerTaskName} numberOfLines={1}>
            {activeTimerTask.title} · الهدف {activeTimerTask.duration} د
          </Text>
        </View>
        <Text style={styles.timerClock}>{formatTimer(elapsedSeconds)}</Text>
      </View>
      {openTasks.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.timerTasksRow}>
          {openTasks.map((task) => (
            <Pressable
              key={task.id}
              onPress={() => {
                setTimerTaskId(task.id);
                setRunning(false);
                setElapsedSeconds(0);
                setSessionStartedAt(null);
                void clearPersistedTimerState();
              }}
              style={[styles.selectorChip, activeTimerTask.id === task.id && styles.selectorChipActive]}
            >
              <Text style={[styles.selectorText, activeTimerTask.id === task.id && styles.selectorTextActive]}>{task.title}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <View style={styles.timerActions}>
        <Pressable onPress={toggleTimerRunning} style={styles.timerPrimaryBtn} accessibilityRole="button">
          <MaterialIcons name={running ? "pause" : "play-arrow"} size={17} color="#fff" />
          <Text style={styles.timerPrimaryText}>{running ? "إيقاف مؤقت" : elapsedSeconds > 0 ? "استئناف" : "بدء المذاكرة"}</Text>
        </Pressable>
        <Pressable
          onPress={() => setPomodoroTask(activeTimerTask)}
          style={styles.pomodoroLaunchBtn}
          accessibilityRole="button"
        >
          <MaterialIcons name="center-focus-strong" size={16} color={navy} />
          <Text style={styles.pomodoroLaunchText}>وضع التركيز</Text>
        </Pressable>
        {elapsedSeconds > 0 ? (
          <>
            <Pressable onPress={() => void finishTimer(false)} disabled={recordSessionMutation.isPending} style={styles.timerSecondaryBtn} accessibilityRole="button">
              <Text style={styles.timerSecondaryText}>حفظ</Text>
            </Pressable>
            <Pressable onPress={() => void finishTimer(true)} disabled={recordSessionMutation.isPending} style={styles.timerCompleteBtn} accessibilityRole="button">
              <Text style={styles.timerCompleteText}>إنهاء</Text>
            </Pressable>
          </>
        ) : null}
      </View>
    </View>
  ) : null;

  const tasksSectionBlock = (
    <>
      <View style={[styles.sectionHeader, { marginTop: 8 }]}>
        <View>
          <Text style={styles.sectionTitle}>
            {isTodaySelected ? `مهامي اليوم (${dayMetrics.totalCount})` : `مهام ${selectedDate} (${dayMetrics.totalCount})`}
          </Text>
          <Text style={styles.sectionSubtitle}>مرتبطة بالتاريخ المختار والدروس المعتمدة من المعلم</Text>
        </View>
        <View style={styles.countPill} accessible={false}><Text style={styles.countPillText}>{filteredTasks.length}</Text></View>
      </View>

      {/* شريط البحث + التصفية الذكية */}
      <View style={styles.filterBox}>
        <View style={styles.searchRow}>
          <TextInput
            value={filters.search}
            onChangeText={(text) => setFilters((prev) => ({ ...prev, search: text }))}
            placeholder="ابحث عن مهمة أو اسم درس أو مادة..."
            placeholderTextColor={muted}
            style={styles.searchInput}
            textAlign="right"
            accessibilityLabel="البحث عن مهمة أو درس"
          />
          <Pressable
            onPress={() => setShowAdvancedFilters((v) => !v)}
            style={[styles.filterToggleBtn, (showAdvancedFilters || activeFilterCount > 0) && styles.filterToggleBtnActive]}
            accessibilityRole="button"
            accessibilityLabel="تصفية متقدمة حسب المادة والأولوية والنوع"
          >
            <MaterialIcons
              name="filter-list"
              size={18}
              color={showAdvancedFilters || activeFilterCount > 0 ? "#fff" : navy}
            />
            <Text
              style={[
                styles.filterToggleText,
                (showAdvancedFilters || activeFilterCount > 0) && styles.filterToggleTextActive,
              ]}
            >
              {activeFilterCount > 0 ? `تصفية (${activeFilterCount})` : "تصفية"}
            </Text>
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.statusTabsRow}>
          {STATUS_FILTER_OPTIONS.map((opt) => (
            <Pressable
              key={opt.value}
              onPress={() => setFilters((prev) => ({ ...prev, status: opt.value }))}
              style={[styles.selectorChip, filters.status === opt.value && styles.selectorChipActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: filters.status === opt.value }}
            >
              <Text style={[styles.selectorText, filters.status === opt.value && styles.selectorTextActive]}>
                {opt.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        {showAdvancedFilters ? (
          <View style={styles.advancedFilterCard}>
            <SelectDropdown
              label="تصفية حسب المادة الدراسية"
              placeholder="كل المواد الدراسية"
              searchable
              value={filters.subjectId ?? "__all__"}
              onChange={(val) => setFilters((prev) => ({ ...prev, subjectId: val === "__all__" ? null : val }))}
              options={[
                { value: "__all__", label: "كل المواد الدراسية" },
                ...subjects.map((sub) => ({
                  value: sub.id,
                  label: sub.name,
                  color: sub.color,
                })),
              ]}
            />
            <Text style={styles.formLabel}>الأولوية</Text>
            <View style={styles.selectorRow}>
              {(["all", "عالية", "متوسطة", "منخفضة"] as const).map((p) => (
                <Pressable
                  key={p}
                  onPress={() => setFilters((prev) => ({ ...prev, priority: p }))}
                  style={[styles.selectorChip, filters.priority === p && styles.selectorChipActive]}
                >
                  <Text style={[styles.selectorText, filters.priority === p && styles.selectorTextActive]}>
                    {p === "all" ? "الكل" : p}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.formLabel}>نوع المهمة</Text>
            <View style={styles.selectorRow}>
              {(["all", "درس", "واجب", "امتحان"] as const).map((tp) => (
                <Pressable
                  key={tp}
                  onPress={() => setFilters((prev) => ({ ...prev, type: tp }))}
                  style={[styles.selectorChip, filters.type === tp && styles.selectorChipActive]}
                >
                  <Text style={[styles.selectorText, filters.type === tp && styles.selectorTextActive]}>
                    {tp === "all" ? "الكل" : tp}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.formLabel}>التصنيف التعليمي</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.statusTabsRow}>
              {["الكل", ...HOMEWORK_CATEGORIES].map((cat) => (
                <Pressable
                  key={cat}
                  onPress={() => setFilters((prev) => ({ ...prev, category: cat }))}
                  style={[styles.selectorChip, filters.category === cat && styles.selectorChipActive]}
                >
                  <Text style={[styles.selectorText, filters.category === cat && styles.selectorTextActive]}>
                    {cat}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {activeFilterCount > 0 ? (
              <Pressable
                onPress={() => setFilters(DEFAULT_STUDENT_TASK_FILTERS)}
                style={styles.resetFilterBtn}
                accessibilityRole="button"
              >
                <Text style={styles.resetFilterText}>إعادة ضبط جميع الفلاتر</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      <View style={styles.taskList}>
        {filteredTasks.length ? (
          filteredTasks.map((task) => {
            const isExpanded = expandedTaskId === task.id;
            return (
              <View key={task.id}>
                <TaskCard task={task} subject={getSubject(task.subjectId)} onPress={() => toggleTask(task.id)} />
                <View style={styles.taskManageRow}>
                  <Pressable
                    onPress={() => openTaskInAiTutor(task)}
                    style={styles.taskAiBtn}
                    accessibilityRole="button"
                  >
                    <MaterialIcons name="auto-awesome" size={14} color="#7A4F00" />
                    <Text style={styles.taskAiBtnText}>اشرح لي</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setExpandedTaskId(isExpanded ? null : task.id)}
                    style={styles.timerSecondaryBtn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.timerSecondaryText}>
                      {isExpanded ? "إخفاء التفاصيل" : "التفاصيل"}
                    </Text>
                  </Pressable>
                  {task.status !== "completed" ? (
                    <>
                      <Pressable
                        onPress={() => setPomodoroTask(task)}
                        style={styles.pomodoroMiniBtn}
                        accessibilityRole="button"
                      >
                        <Text style={styles.pomodoroMiniText}>تركيز</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setRescheduleTarget(task)}
                        style={styles.timerSecondaryBtn}
                        accessibilityRole="button"
                      >
                        <Text style={styles.timerSecondaryText}>تأجيل</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void completeTaskQuick(task.id)}
                        style={styles.timerCompleteBtn}
                        accessibilityRole="button"
                      >
                        <Text style={styles.timerCompleteText}>إنهاء</Text>
                      </Pressable>
                    </>
                  ) : null}
                </View>
                {isExpanded ? (
                  <TaskDetailAndReviewCard
                    task={task}
                    onSaveAttachment={!DEMO_MODE ? (id, url) => void saveAttachment(id, url) : undefined}
                  />
                ) : null}
              </View>
            );
          })
        ) : (
          <View style={styles.emptyTasksCard}>
            <MaterialIcons name="event-available" size={28} color={skyText} />
            <Text style={styles.emptyTasksTitle}>
              {activeFilterCount > 0
                ? "لا توجد مهام مطابقة للتصفية الحالية"
                : `لا توجد مهام مجدولة في ${selectedDate}`}
            </Text>
            <Text style={styles.emptyTasksSub}>
              {activeFilterCount > 0
                ? "جرّب مسح بعض الفلاتر أو البحث بكلمة أخرى."
                : "اختر تاريخاً آخر من التقويم أو راجع دروسك السابقة."}
            </Text>
            {activeFilterCount > 0 ? (
              <Pressable onPress={() => setFilters(DEFAULT_STUDENT_TASK_FILTERS)} style={styles.timerPrimaryBtn}>
                <Text style={styles.timerPrimaryText}>عرض كل مهام اليوم</Text>
              </Pressable>
            ) : !isTodaySelected ? (
              <Pressable onPress={() => setSelectedDate(todayKey)} style={styles.timerPrimaryBtn}>
                <Text style={styles.timerPrimaryText}>العودة إلى اليوم الحالي</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
    </>
  );

  const secondaryTabsBlock = (
    <View style={styles.secondaryTabsShell}>
      <View style={styles.secondaryTabsBar} accessibilityRole="tablist">
        {(
          [
            { id: "timetable", label: "جدولي المدرسي", icon: "schedule" },
            { id: "plan", label: "خطتي المنزلية", icon: "event-note" },
            { id: "mistakes", label: "دفتر أخطائي", icon: "menu-book" },
            { id: "offline", label: "حقيبتي", icon: "download-for-offline" },
          ] as const
        ).map((tab) => {
          const active = secondaryTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              onPress={() => setSecondaryTab(tab.id)}
              style={[styles.secondaryTabPill, active && styles.secondaryTabPillActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <MaterialIcons name={tab.icon} size={15} color={active ? "#FFFFFF" : navy} />
              <Text style={[styles.secondaryTabText, active && { color: "#FFFFFF" }]}>{tab.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {secondaryTab === "timetable" && !DEMO_MODE ? (
        <TodayTimetableCard
          title={isTodaySelected ? "جدولي المدرسي اليوم" : `جدول الحصص (${selectedDate})`}
          selectedDay={selectedDayOfWeek}
          onSelectDay={(targetDow) => {
            const delta = targetDow - selectedDayOfWeek;
            setSelectedDate(shiftDateKey(selectedDate, delta));
          }}
          slots={(timetableQuery.data?.slots ?? []) as TimetableSlotView[]}
          loading={timetableQuery.isLoading}
        />
      ) : null}

      {secondaryTab === "plan" ? (
        <SmartDailyPlanCard
          compact
          selectedDate={selectedDate}
          onStartTaskTimer={(id) => startTaskInTimer(id)}
        />
      ) : null}

      {secondaryTab === "mistakes" ? (
        <StudentMistakeNotebookCard
          confirmedWeakTopics={weaknessQuery.data?.confirmedWeakTopics ?? []}
          watchTopics={weaknessQuery.data?.watchTopics ?? []}
          masteredCount={weaknessQuery.data?.masteredLessons.length ?? 0}
        />
      ) : null}

      {secondaryTab === "offline" ? (
        <StudentOfflinePackCard
          pack={offlinePack}
          refreshing={offlineSaving}
          onRefresh={() => void refreshOfflinePack()}
        />
      ) : null}
    </View>
  );

  const aiQuickCard = (
    <View style={styles.aiShortcutCard}>
      <View style={styles.aiShortcutHeader}>
        <View style={styles.aiShortcutCopy}>
          <Text style={styles.aiShortcutTitle}>المعلم الذكي AI — معلمك الخصوصي</Text>
          <Text style={styles.aiShortcutSub}>
            اشرح دروسك، ارفع صورة مسألة، أو اختبر نفسك حتى الإتقان.
          </Text>
        </View>
        <View style={styles.aiShortcutIcon} accessible={false}>
          <MaterialIcons name="auto-awesome" size={22} color="#fff" />
        </View>
      </View>
      <View style={styles.aiShortcutBtns}>
        <Pressable
          onPress={() => router.push("/ai-tutor?service=explain" as Href)}
          style={[styles.timerPrimaryBtn, { flex: 1 }]}
          accessibilityRole="button"
        >
          <Text style={styles.timerPrimaryText}>اشرح لي الدرس</Text>
        </Pressable>
        <Pressable
          onPress={() => router.push("/ai-tutor?service=mastery_loop" as Href)}
          style={[styles.timerCompleteBtn, { flex: 1 }]}
          accessibilityRole="button"
        >
          <Text style={styles.timerCompleteText}>اختبرني حتى أتقن</Text>
        </Pressable>
      </View>
    </View>
  );

  return <>
    <SmartCalendarBar
      selectedDate={selectedDate}
      todayKey={todayKey}
      tasks={studentCalendarItems}
      onSelectDate={(nextDate) => {
        setSelectedDate(nextDate);
        setExpandedTaskId(null);
      }}
    />

    {selectedDateLiveSessions.length > 0 ? (
      <Pressable
        onPress={() => router.push("/live" as Href)}
        style={{
          backgroundColor: navy,
          borderWidth: 1,
          borderColor: "#F5C451",
          borderRadius: 14,
          padding: 12,
          marginBottom: 12,
          flexDirection: "row-reverse",
          alignItems: "center",
          gap: 10,
        }}
      >
        <MaterialIcons name="cast-for-education" size={22} color="#F5C451" />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 13, fontWeight: "900", color: "#FFFFFF", textAlign: "right" }}>
            {selectedDateLiveSessions.some((s) => s.status === "live")
              ? `فصل مباشر جارٍ الآن: ${selectedDateLiveSessions.find((s) => s.status === "live")?.title}`
              : `لديك ${selectedDateLiveSessions.length} حصة مباشرة مجدولة في ${selectedDate}`}
          </Text>
          <Text style={{ fontSize: 11, color: "#CFE2FF", textAlign: "right", marginTop: 2 }}>
            اضغط للانضمام إلى الفصل المباشر والسبورة الذكية المتزامنة
          </Text>
        </View>
      </Pressable>
    ) : null}

    {selectedDateExams.length > 0 ? (
      <Pressable
        onPress={() => router.push("/exams" as Href)}
        style={{
          backgroundColor: "#FFF4E5",
          borderWidth: 1,
          borderColor: "#FED7AA",
          borderRadius: 14,
          padding: 12,
          marginBottom: 12,
          flexDirection: "row-reverse",
          alignItems: "center",
          gap: 10,
        }}
      >
        <MaterialIcons name="quiz" size={22} color="#B54708" />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 13, fontWeight: "800", color: "#9A3412", textAlign: "right" }}>
            لديك {selectedDateExams.length} اختبار مجدول في تاريخ {selectedDate}
          </Text>
          <Text style={{ fontSize: 12, color: "#B54708", textAlign: "right", marginTop: 2 }}>
            {selectedDateExams.map((e: { title: string }) => e.title).join(" · ")} — اضغط لفتح الاختبارات
          </Text>
        </View>
      </Pressable>
    ) : null}

    {isWideDesktop ? (
      <View style={styles.desktopSplitGrid}>
        {/* العمود الرئيسي: مهام اليوم فوراً ثم التبويبات المدمجة (الجدول / الخطة / دفتر الأخطاء) */}
        <View style={styles.desktopMainCol}>
          {tasksSectionBlock}
          {secondaryTabsBlock}
        </View>

        {/* العمود المساعد: الإنجاز + المؤقت + مراجعة المساء + سلسلة الالتزام والاختبار القادم + المساعد الذكي */}
        <View style={styles.desktopSideCol}>
          {summaryAndGoalBlock}
          {timerAndFocusBlock}
          {isTodaySelected ? (
            <StudentEveningWrapUpCard
              completedCount={dayMetrics.completedCount}
              remainingCount={openTasks.length}
              studiedMinutesToday={displayLoggedMinutes}
              tomorrowDateKey={tomorrowDateKey}
              busy={deferBusy}
              statusMessage={deferMessage}
              onDeferRemainingToTomorrow={() => void handleDeferRemainingToTomorrow()}
            />
          ) : null}
          <StudentStreakAndReadinessCard
            streak={streak}
            badges={studentBadges}
            examReadiness={examReadiness}
          />
          <SmartStudentAssistantCard
            tasks={allTasks}
            todayKey={todayKey}
            onStartTaskTimer={(id) => startTaskInTimer(id)}
            onJumpToDate={(dateKey) => setSelectedDate(dateKey)}
          />
          {aiQuickCard}
        </View>
      </View>
    ) : (
      <>
        {summaryAndGoalBlock}
        {timerAndFocusBlock}
        {tasksSectionBlock}
        {isTodaySelected ? (
          <StudentEveningWrapUpCard
            completedCount={dayMetrics.completedCount}
            remainingCount={openTasks.length}
            studiedMinutesToday={displayLoggedMinutes}
            tomorrowDateKey={tomorrowDateKey}
            busy={deferBusy}
            statusMessage={deferMessage}
            onDeferRemainingToTomorrow={() => void handleDeferRemainingToTomorrow()}
          />
        ) : null}
        {secondaryTabsBlock}
        <StudentStreakAndReadinessCard
          streak={streak}
          badges={studentBadges}
          examReadiness={examReadiness}
        />
        <SmartStudentAssistantCard
          tasks={allTasks}
          todayKey={todayKey}
          onStartTaskTimer={(id) => startTaskInTimer(id)}
          onJumpToDate={(dateKey) => setSelectedDate(dateKey)}
        />
        {aiQuickCard}
      </>
    )}

    <RescheduleTaskModal
      task={rescheduleTarget}
      allTasks={allTasks}
      todayKey={todayKey}
      onClose={() => setRescheduleTarget(null)}
      onSaved={(plannedDate) => setSelectedDate(plannedDate)}
    />

    {pomodoroTask ? (
      <StudentPomodoroModal
        visible={Boolean(pomodoroTask)}
        taskTitle={pomodoroTask.title}
        subjectName={getSubject(pomodoroTask.subjectId).name}
        onClose={() => setPomodoroTask(null)}
        onCompleteSession={(focusedSec, markCompleted) => {
          void savePomodoroSession(pomodoroTask.id, focusedSec, markCompleted);
        }}
      />
    ) : null}
  </>;
}

