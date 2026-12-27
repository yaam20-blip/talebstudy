import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";

import { AdminCommandCenter } from "@/components/admin-command-center";
import { SlotAttendancePanel } from "@/components/attendance-panel";
import { ScreenContainer } from "@/components/screen-container";
import { SelectDropdown } from "@/components/select-dropdown";
import { SmartCalendarBar } from "@/components/smart-calendar-bar";
import { SmartDailyPlanCard } from "@/components/smart-daily-plan-card";
import { ParentSmartWorkspace } from "@/components/parent-smart-dashboard";
import { RescheduleTaskModal, SmartStudentAssistantCard } from "@/components/smart-student-assistant";
import { StudyDataStateCard } from "@/components/study-data-state";
import {
  StudentEveningWrapUpCard,
  StudentMistakeNotebookCard,
  StudentOfflinePackCard,
  StudentPomodoroModal,
  StudentStreakAndReadinessCard,
} from "@/components/student-focus-widgets";
import { TeacherSmartDashboard } from "@/components/teacher-smart-dashboard";
import {
  LessonApprovalPanel,
  TaskDetailAndReviewCard,
  TeacherTaskTrackingCard,
  TodayTimetableCard,
  type TimetableSlotView,
} from "@/components/smart-today-panels";
import { DEMO_MODE } from "@/constants/app-mode";
import { scheduleTodayStudyNotifications } from "@/lib/local-notifications";
import { loadOfflineStudyPack, saveOfflineStudyPack, type OfflineStudyPack } from "@/lib/offline-study-pack";
import { statusColor, statusLabel, useStudy, type TaskType, type UserRole } from "@/lib/study-store";
import {
  clearPersistedTimerState,
  computeRestoredElapsedSeconds,
  loadPersistedTimerState,
  savePersistedTimerState,
} from "@/lib/timer-persistence";
import { trpc } from "@/lib/trpc";
import {
  CLASS_SECTIONS,
  HOMEWORK_CATEGORIES,
  SCHOOL_GRADE_LEVELS,
  formatClassDisplayName,
  formatLessonMetaLabel,
} from "@/shared/learning";
import { ROLE_PORTALS } from "@/shared/role-portals";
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
  type StudentTaskStatusFilter,
} from "@/shared/student-calendar";

const navy = "#102A5C";
const sky = "#4F9CF9";
const skyText = "#1D5FAF";
const ink = "#121C2D";
const muted = "#4A586E";
const neutral = "#52657A";
const allRoles: UserRole[] = ["student", "teacher", "parent", "admin"];

const emptySubscribe = () => () => {};

const arabicDateFormatter = new Intl.DateTimeFormat("ar-SA", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export default function HomeScreen() {
  const router = useRouter();
  const { tasks, subjects, role, setRole, getSubject, toggleTask, logTaskMinutes, addTask, rescheduleDemoTask, dataState } = useStudy();
  const [cachedOfflinePack, setCachedOfflinePack] = useState<OfflineStudyPack | null>(null);

  useEffect(() => {
    let active = true;
    void loadOfflineStudyPack().then((pack) => {
      if (active && pack) setCachedOfflinePack(pack);
    });
    return () => {
      active = false;
    };
  }, [dataState]);
  const meQuery = trpc.auth.me.useQuery(undefined, { enabled: !DEMO_MODE, retry: false });
  const roleProfile = trpc.roles.profile.useQuery(undefined, { enabled: !DEMO_MODE && (dataState === "ready" || dataState === "loading"), retry: false });
  const studentSummary = trpc.learning.studentSummary.useQuery(undefined, {
    enabled: !DEMO_MODE && dataState === "ready" && role === "student",
    retry: false,
  });
  const inboxQuery = trpc.notifications.inbox.useQuery(
    { limit: 1, offset: 0 },
    { enabled: !DEMO_MODE && dataState === "ready", retry: false },
  );
  const unreadCount = inboxQuery.data?.unreadCount ?? 0;
  // لا نمنح أدوارًا عند فشل الاستعلام: في الإنتاج تظهر الأدوار المصرح بها فقط.
  const availableRoles = useMemo<UserRole[]>(() => roleProfile.data?.roles ?? (DEMO_MODE ? allRoles : []), [roleProfile.data?.roles]);
  const [newTitle, setNewTitle] = useState("");
  const [newType, setNewType] = useState<TaskType>("درس");
  const [demoSubjectId, setDemoSubjectId] = useState<string>("math");
  const [demoGrade, setDemoGrade] = useState<string>(SCHOOL_GRADE_LEVELS[0].label);
  const [demoSection, setDemoSection] = useState<string>(CLASS_SECTIONS[0]);
  const [unitNumber, setUnitNumber] = useState("");
  const [lessonNumber, setLessonNumber] = useState("");
  const [lessonTitle, setLessonTitle] = useState("");
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationMessage, setNotificationMessage] = useState("فعّلها ليصلك تذكير قبل كل مهمة وملخص مسائي.");
  const todayTasks = tasks.filter((task) => task.day === "اليوم");
  const completed = todayTasks.filter((task) => task.status === "completed").length;
  const progress = todayTasks.length ? Math.round((completed / todayTasks.length) * 100) : 0;
  // useSyncExternalStore يمنع تعارض hydration في التصدير الثابت (React #418) دون setState داخل effect.
  const isClient = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const { todayLabel, greeting } = useMemo(() => {
    if (!isClient) return { todayLabel: "", greeting: "أهلًا بك" };
    const now = new Date();
    const hour = now.getHours();
    return {
      todayLabel: arabicDateFormatter.format(now),
      greeting: hour < 12 ? "صباح الخير" : hour < 17 ? "مساء الخير" : "مساء هادئ",
    };
  }, [isClient]);

  useEffect(() => {
    const activeRole = roleProfile.data?.activeRole;
    if (!activeRole || !availableRoles.length) return;
    if (!availableRoles.includes(role)) {
      setRole(activeRole);
    }
  }, [availableRoles, role, roleProfile.data?.activeRole, setRole]);

  const submitTask = () => {
    const resolvedTitle = newTitle.trim() || lessonTitle.trim();
    if (!resolvedTitle) return;
    addTask({
      title: resolvedTitle,
      type: newType,
      subjectId: demoSubjectId || subjects[0]?.id || "math",
      unitNumber: unitNumber.trim() || null,
      lessonNumber: lessonNumber.trim() || null,
      lessonTitle: lessonTitle.trim() || null,
      classLabel: formatClassDisplayName(demoGrade, demoSection),
    });
    setNewTitle("");
    setUnitNumber("");
    setLessonNumber("");
    setLessonTitle("");
  };

  const enableNotifications = async () => {
    setNotificationBusy(true);
    const result = await scheduleTodayStudyNotifications(tasks);
    setNotificationBusy(false);
    if (result.ok) {
      setNotificationsEnabled(true);
      setNotificationMessage(`تم تفعيل ${result.scheduled} تنبيهات لخطة اليوم.`);
    } else {
      setNotificationMessage(result.message);
    }
  };

  const activePortal = ROLE_PORTALS[role] ?? ROLE_PORTALS.student;
  const isAuthenticatedView = (dataState === "demo" || dataState === "ready") && availableRoles.includes(role);

  return (
    <ScreenContainer safeAreaClassName="bg-[#F2F6FC]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {isAuthenticatedView ? (
          <View style={[styles.headerRow, { backgroundColor: "#FFFFFF", borderRadius: 18, padding: 14, borderWidth: 1, borderColor: "#DCE6F2", borderRightWidth: 4, borderRightColor: activePortal.accent }]}>
            <View style={[styles.avatar, { backgroundColor: activePortal.accent }]} accessible={false}>
              <MaterialIcons name={activePortal.icon as keyof typeof MaterialIcons.glyphMap} size={22} color="#FFFFFF" />
            </View>
            <View style={styles.headerCopy}>
              <Text style={[styles.portalTagLabel, { color: activePortal.accentText }]}>
                {activePortal.portalName}
              </Text>
              <Text style={styles.greeting}>
                {greeting}، {meQuery.data?.name || activePortal.shortName}
              </Text>
              <Text style={styles.date}>
                {role === "student" && studentSummary.data?.classInfo
                  ? `${studentSummary.data.classInfo.className}${studentSummary.data.classInfo.section ? ` (${studentSummary.data.classInfo.section})` : ""} · ${todayLabel}`
                  : `${activePortal.homeSubtitle} · ${todayLabel}`}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Pressable
                onPress={() => router.push("/settings" as Href)}
                style={styles.bell}
                accessibilityRole="button"
                accessibilityLabel="فتح الإعدادات والحساب"
              >
                <MaterialIcons name="settings" size={21} color={navy} />
              </Pressable>
              <Pressable
                onPress={() => router.push("/notifications" as Href)}
                style={styles.bell}
                accessibilityRole="button"
                accessibilityLabel={unreadCount > 0 ? `صندوق الإشعارات، ${unreadCount} غير مقروءة` : "فتح صندوق الإشعارات"}
              >
                <MaterialIcons name={notificationsEnabled || unreadCount > 0 ? "notifications-active" : "notifications-none"} size={23} color={navy} />
                {unreadCount > 0 ? (
                  <View style={styles.bellBadge} accessible={false}>
                    <Text style={styles.bellBadgeText}>{unreadCount > 9 ? "9+" : unreadCount}</Text>
                  </View>
                ) : null}
              </Pressable>
            </View>
          </View>
        ) : null}

        {isAuthenticatedView && availableRoles.length > 1 ? (
          <>
            <Text style={styles.roleCaption}>{DEMO_MODE ? "وضع المعاينة: اختر البوابة المستقلة" : "تبديل البوابة المصرح بها"}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.roleList} accessibilityRole="tablist">
              {availableRoles.map((item) => {
                const p = ROLE_PORTALS[item];
                const active = role === item;
                return (
                  <Pressable
                    key={item}
                    onPress={() => setRole(item)}
                    accessibilityRole="tab"
                    accessibilityLabel={`عرض ${p.portalName}`}
                    accessibilityState={{ selected: active }}
                    accessibilityHint="يبدّل البوابة المعروضة حسب الصلاحية"
                    style={[styles.roleChip, active && { backgroundColor: p.accent, borderColor: p.accent }]}
                  >
                    <Text style={[styles.roleText, active && styles.roleTextActive]}>{p.portalName}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </>
        ) : null}

        {isAuthenticatedView && role === "student" && !notificationsEnabled ? (
          <View style={styles.notificationCard}>
            <View style={styles.notificationIcon}><MaterialIcons name="notifications-none" size={22} color={skyText} /></View>
            <View style={styles.notificationCopy}><Text style={styles.notificationTitle}>التنبيهات اليومية</Text><Text style={styles.notificationText}>{notificationMessage}</Text></View>
            <Pressable disabled={notificationBusy} onPress={enableNotifications} style={styles.notificationButton}><Text style={styles.notificationButtonText}>{notificationBusy ? "جارٍ..." : "تفعيل"}</Text></Pressable>
          </View>
        ) : null}

        <StudyDataStateCard dataState={dataState} />
        {dataState === "error" && cachedOfflinePack ? (
          <StudentOfflinePackCard pack={cachedOfflinePack} isOfflineMode={true} />
        ) : null}
        {dataState === "ready" && !availableRoles.length && (
          <DataStateCard
            title="ابدأ بإعداد مدرستك أو الانضمام برمز دعوة"
            text="حسابك مسجل بنجاح. يمكنك الانضمام إلى مدرستك باستخدام رمز الدعوة أو إنشاء مدرسة جديدة مباشرة من الإعدادات."
            actionLabel="الانتقال إلى الإعدادات لإعداد المدرسة أو إدخال رمز الدعوة"
            onAction={() => router.push("/settings" as Href)}
          />
        )}
        {isAuthenticatedView && <>
        {role === "student" && <StudentPanel allTasks={tasks} subjects={subjects} getSubject={getSubject} toggleTask={toggleTask} logTaskMinutes={logTaskMinutes} rescheduleDemoTask={rescheduleDemoTask} />}
        {role === "teacher" &&
          (!DEMO_MODE ? (
            <TeacherSmartDashboard tasks={tasks} subjects={subjects} getSubject={getSubject} />
          ) : (
            <TeacherPanel
              tasks={tasks}
              subjects={subjects}
              getSubject={getSubject}
              newTitle={newTitle}
              setNewTitle={setNewTitle}
              newType={newType}
              setNewType={setNewType}
              demoSubjectId={demoSubjectId}
              setDemoSubjectId={setDemoSubjectId}
              demoGrade={demoGrade}
              setDemoGrade={setDemoGrade}
              demoSection={demoSection}
              setDemoSection={setDemoSection}
              unitNumber={unitNumber}
              setUnitNumber={setUnitNumber}
              lessonNumber={lessonNumber}
              setLessonNumber={setLessonNumber}
              lessonTitle={lessonTitle}
              setLessonTitle={setLessonTitle}
              submitTask={submitTask}
            />
          ))}
        {role === "parent" && <ParentPanel tasks={tasks} todayTasks={todayTasks} progress={progress} />}
        {role === "admin" && <AdminPanel tasks={tasks} todayTasks={todayTasks} />}
        </>}
      </ScrollView>
    </ScreenContainer>
  );
}

type TaskViewProps = {
  allTasks: ReturnType<typeof useStudy>["tasks"];
  subjects: ReturnType<typeof useStudy>["subjects"];
  getSubject: ReturnType<typeof useStudy>["getSubject"];
  toggleTask: ReturnType<typeof useStudy>["toggleTask"];
  logTaskMinutes: ReturnType<typeof useStudy>["logTaskMinutes"];
  rescheduleDemoTask: ReturnType<typeof useStudy>["rescheduleDemoTask"];
};

const STATUS_FILTER_OPTIONS: { value: StudentTaskStatusFilter; label: string }[] = [
  { value: "all", label: "الكل" },
  { value: "upcoming", label: "قادمة" },
  { value: "in_progress", label: "قيد التنفيذ" },
  { value: "completed", label: "مكتملة" },
  { value: "overdue", label: "متأخرة" },
  { value: "deferred", label: "مؤجلة" },
];

function formatTimer(seconds: number) {
  const hrs = Math.floor(seconds / 3600);
  const mins = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
  const secs = String(seconds % 60).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mins}:${secs}` : `${mins}:${secs}`;
}

function fallbackSessionStart(elapsedSeconds: number) {
  return new Date(Date.now() - elapsedSeconds * 1000);
}

function StudentPanel({ allTasks, subjects, getSubject, toggleTask, logTaskMinutes, rescheduleDemoTask }: TaskViewProps) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { width } = useWindowDimensions();
  const isWideDesktop = width >= 1024;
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

function TeacherPanel({
  tasks,
  subjects,
  getSubject,
  newTitle,
  setNewTitle,
  newType,
  setNewType,
  demoSubjectId,
  setDemoSubjectId,
  demoGrade,
  setDemoGrade,
  demoSection,
  setDemoSection,
  unitNumber,
  setUnitNumber,
  lessonNumber,
  setLessonNumber,
  lessonTitle,
  setLessonTitle,
  submitTask,
}: {
  tasks: ReturnType<typeof useStudy>["tasks"];
  subjects: ReturnType<typeof useStudy>["subjects"];
  getSubject: ReturnType<typeof useStudy>["getSubject"];
  newTitle: string;
  setNewTitle: (value: string) => void;
  newType: TaskType;
  setNewType: (value: TaskType) => void;
  demoSubjectId: string;
  setDemoSubjectId: (value: string) => void;
  demoGrade: string;
  setDemoGrade: (value: string) => void;
  demoSection: string;
  setDemoSection: (value: string) => void;
  unitNumber: string;
  setUnitNumber: (value: string) => void;
  lessonNumber: string;
  setLessonNumber: (value: string) => void;
  lessonTitle: string;
  setLessonTitle: (value: string) => void;
  submitTask: () => void;
}) {
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false });
  const teacherSchools = trpc.teacher.schools.useQuery(undefined, { enabled: Boolean(meQuery.data), retry: false });
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [classId, setClassId] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [cloudMessage, setCloudMessage] = useState("");
  const activeSchoolId = schoolId ?? teacherSchools.data?.[0]?.id ?? null;
  const teacherClasses = trpc.teacher.classes.useQuery({ schoolId: activeSchoolId! }, { enabled: Boolean(meQuery.data && activeSchoolId), retry: false });
  const activeClassId = classId ?? teacherClasses.data?.[0]?.id ?? null;
  const teacherSubjects = trpc.teacher.subjects.useQuery({ schoolId: activeSchoolId!, classId: activeClassId! }, { enabled: Boolean(meQuery.data && activeSchoolId && activeClassId), retry: false });
  const teacherStudents = trpc.teacher.students.useQuery({ schoolId: activeSchoolId!, classId: activeClassId! }, { enabled: Boolean(meQuery.data && activeSchoolId && activeClassId), retry: false });
  const createCloudTask = trpc.tasks.create.useMutation();
  const updateCloudTask = trpc.tasks.update.useMutation();
  const deleteCloudTask = trpc.tasks.delete.useMutation();
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [trackingTaskId, setTrackingTaskId] = useState<string | null>(null);
  const [teacherDay, setTeacherDay] = useState<number>(() => Math.min(4, new Date().getDay()));
  const [selectedSlot, setSelectedSlot] = useState<TimetableSlotView | null>(null);
  const teacherTimetable = trpc.learning.todayTimetable.useQuery(
    { dayOfWeek: teacherDay, asRole: "teacher" },
    { enabled: Boolean(meQuery.data) && !DEMO_MODE, retry: false },
  );
  const utils = trpc.useUtils();
  // مفتاح ثابت لكل محاولة نشر: النقر المزدوج أو إعادة المحاولة لا تنشئ نسخة ثانية.
  const idempotencyKeyRef = useRef<string | null>(null);
  const recent = tasks.slice(-4).reverse();
  const cloudReady = Boolean(meQuery.data);

  const saveTaskEdit = async (taskId: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed.length < 2) return;
    try {
      await updateCloudTask.mutateAsync({ taskId, title: trimmed });
      setEditingTaskId(null);
      setEditingTitle("");
      setCloudMessage("تم تحديث المهمة بنجاح.");
      await utils.tasks.myTasks.invalidate();
    } catch {
      setCloudMessage("تعذر تعديل المهمة.");
    }
  };

  const removeTask = async (taskId: string) => {
    try {
      await deleteCloudTask.mutateAsync({ taskId });
      setCloudMessage("تم حذف المهمة.");
      await utils.tasks.myTasks.invalidate();
    } catch {
      setCloudMessage("تعذر حذف المهمة.");
    }
  };
  const submitCloudTask = async () => {
    const resolvedTitle = newTitle.trim() || lessonTitle.trim();
    if (!activeSchoolId || !activeClassId || !subjectId || !resolvedTitle || !studentIds.length) {
      setCloudMessage("اختر المدرسة والصف والمادة وأدخل اسم الدرس أو العنوان وحدد طالبًا واحدًا على الأقل.");
      return;
    }
    const idempotencyKey = idempotencyKeyRef.current ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    idempotencyKeyRef.current = idempotencyKey;
    try {
      await createCloudTask.mutateAsync({
        schoolId: activeSchoolId,
        classId: activeClassId,
        subjectId,
        title: resolvedTitle,
        type: newType,
        unitNumber: unitNumber.trim() || null,
        lessonNumber: lessonNumber.trim() || null,
        lessonTitle: lessonTitle.trim() || null,
        studentIds,
        idempotencyKey,
      });
      idempotencyKeyRef.current = null;
      await utils.tasks.myTasks.invalidate();
      setNewTitle("");
      setUnitNumber("");
      setLessonNumber("");
      setLessonTitle("");
      setStudentIds([]);
      setCloudMessage("تم نشر المهمة للطلاب المحددين.");
    } catch {
      setCloudMessage("تعذر نشر المهمة. تحقق من تكليفك بالصف والمادة؛ إعادة المحاولة آمنة ولن تكرر المهمة.");
    }
  };
  const toggleStudent = (id: string) => { idempotencyKeyRef.current = null; setStudentIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]); };
  return <>
    <View style={styles.roleHero}>
      <View style={styles.roleHeroIcon} accessible={false}><MaterialIcons accessible={false} name="edit-note" size={28} color="#9CC7FF" /></View>
      <View style={styles.roleHeroCopy}><Text style={styles.roleHeroTitle}>لوحة المعلم الذكية</Text><Text style={styles.roleHeroText}>اختر حصتك اليومية وسجّل الدرس لاعتماد المهمة المنزلية تلقائياً لطلاب الصف.</Text></View>
    </View>
    {cloudReady && !DEMO_MODE ? (
      <>
        <TodayTimetableCard
          title="جدول حصصي اليوم"
          selectedDay={teacherDay}
          onSelectDay={(d) => { setTeacherDay(d); setSelectedSlot(null); }}
          slots={(teacherTimetable.data?.slots ?? []) as TimetableSlotView[]}
          loading={teacherTimetable.isLoading}
          selectedSlotId={selectedSlot?.slotId ?? null}
          onSelectSlot={(slot) => setSelectedSlot(selectedSlot?.slotId === slot.slotId ? null : slot)}
          actionHint="اضغط على الحصة لتسجيل موضوع الدرس واعتماده"
        />
        {selectedSlot ? (
          <>
            <LessonApprovalPanel
              key={`${selectedSlot.slotId}-${selectedSlot.lessonDate}`}
              slot={selectedSlot}
              onSuccess={async () => {
                await Promise.all([teacherTimetable.refetch(), utils.tasks.myTasks.invalidate()]);
              }}
            />
            <SlotAttendancePanel
              key={`att-${selectedSlot.slotId}-${selectedSlot.lessonDate}`}
              slot={selectedSlot}
              onSaved={async () => {
                await utils.tasks.myTasks.invalidate();
              }}
            />
          </>
        ) : null}
      </>
    ) : null}
    <View style={styles.formCard}>
      <Text style={styles.cardTitle}>إضافة مهمة جديدة</Text>
      {cloudReady ? (
        <>
          <Text style={styles.formLabel}>المدرسة</Text>
          <View style={styles.selectorRow}>{teacherSchools.data?.map((school) => <Pressable key={school.id} onPress={() => { idempotencyKeyRef.current = null; setSchoolId(school.id); setClassId(null); setSubjectId(null); setStudentIds([]); }} style={[styles.selectorChip, activeSchoolId === school.id && styles.selectorChipActive]}><Text style={[styles.selectorText, activeSchoolId === school.id && styles.selectorTextActive]}>{school.name}</Text></Pressable>)}</View>
          <SelectDropdown
            label="الصف والشعبة"
            placeholder="اختر الصف والشعبة..."
            searchable
            value={activeClassId}
            onChange={(val) => { idempotencyKeyRef.current = null; setClassId(val); setSubjectId(null); setStudentIds([]); }}
            options={(teacherClasses.data ?? []).map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            emptyText="لا توجد صفوف مكلّف بها بعد."
          />
          <SelectDropdown
            label="المادة الدراسية"
            placeholder="اختر المادة الدراسية من القائمة..."
            searchable
            value={subjectId}
            onChange={(val) => { idempotencyKeyRef.current = null; setSubjectId(val); }}
            options={(teacherSubjects.data ?? []).map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            emptyText="اختر الصف أولاً لعرض المواد الدراسية."
          />
        </>
      ) : (
        <>
          <SelectDropdown
            label="الصف الدراسي (الأول الأساسي – الثالث الثانوي)"
            placeholder="اختر الصف الدراسي..."
            searchable
            value={demoGrade}
            onChange={setDemoGrade}
            options={SCHOOL_GRADE_LEVELS.map((g) => ({
              value: g.label,
              label: g.label,
              subtitle: `المرحلة: ${g.stage}`,
            }))}
          />
          <SelectDropdown
            label="الشعبة (أ – ز)"
            placeholder="اختر الشعبة..."
            value={demoSection}
            onChange={setDemoSection}
            options={CLASS_SECTIONS.map((sec) => ({
              value: sec,
              label: `الشعبة ${sec}`,
            }))}
          />
          <SelectDropdown
            label="المادة الدراسية"
            placeholder="اختر المادة الدراسية من القائمة..."
            searchable
            value={demoSubjectId}
            onChange={setDemoSubjectId}
            options={subjects.map((sub) => ({
              value: sub.id,
              label: sub.name,
              color: sub.color,
            }))}
          />
        </>
      )}

      <View style={styles.unitLessonRow}>
        <TextInput
          value={unitNumber}
          onChangeText={(value) => { idempotencyKeyRef.current = null; setUnitNumber(value); }}
          placeholder="رقم الوحدة (مثال: 1)"
          placeholderTextColor="#52657A"
          style={[styles.input, styles.halfInput]}
          textAlign="right"
          accessibilityLabel="رقم الوحدة"
        />
        <TextInput
          value={lessonNumber}
          onChangeText={(value) => { idempotencyKeyRef.current = null; setLessonNumber(value); }}
          placeholder="رقم الدرس (مثال: 3)"
          placeholderTextColor="#52657A"
          style={[styles.input, styles.halfInput]}
          textAlign="right"
          accessibilityLabel="رقم الدرس"
        />
      </View>
      <TextInput
        value={lessonTitle}
        onChangeText={(value) => { idempotencyKeyRef.current = null; setLessonTitle(value); }}
        placeholder="اسم الدرس (مثال: قوانين الحركة لنيوتن)"
        placeholderTextColor="#52657A"
        style={styles.input}
        textAlign="right"
        accessibilityLabel="اسم الدرس"
      />
      <TextInput
        value={newTitle}
        onChangeText={(value) => { idempotencyKeyRef.current = null; setNewTitle(value); }}
        onSubmitEditing={cloudReady ? () => void submitCloudTask() : submitTask}
        returnKeyType="done"
        placeholder="عنوان المهمة (اختياري إذا كتبت اسم الدرس — مثال: حل تدريبات الدرس)"
        placeholderTextColor="#52657A"
        style={styles.input}
        textAlign="right"
        accessibilityLabel="عنوان المهمة الجديدة"
        accessibilityHint="اكتب عنوان الدرس أو الواجب أو الامتحان ثم اضغط إضافة إلى خطة اليوم"
      />
      <View style={styles.typeRow} accessibilityRole="radiogroup">
        {(["درس", "واجب", "امتحان"] as TaskType[]).map((type) => (
          <Pressable
            key={type}
            onPress={() => { idempotencyKeyRef.current = null; setNewType(type); }}
            accessibilityRole="radio"
            accessibilityLabel={`نوع المهمة: ${type}`}
            accessibilityState={{ selected: newType === type }}
            style={[styles.typeChip, newType === type && styles.typeChipActive]}
          >
            <Text style={[styles.typeText, newType === type && styles.typeTextActive]}>{type}</Text>
          </Pressable>
        ))}
      </View>
      {cloudReady && <>
        <Text style={styles.formLabel}>الطلاب ({studentIds.length} محدد)</Text>
        <View style={styles.studentList}>{teacherStudents.data?.map((item) => <Pressable key={item.id} onPress={() => toggleStudent(item.openId)} style={[styles.studentRow, studentIds.includes(item.openId) && styles.studentRowActive]} accessibilityRole="checkbox" accessibilityState={{ checked: studentIds.includes(item.openId) }}><Text style={styles.studentName}>{item.name || item.openId}</Text><MaterialIcons name={studentIds.includes(item.openId) ? "check-box" : "check-box-outline-blank"} size={20} color={studentIds.includes(item.openId) ? skyText : muted} /></Pressable>)}</View>
        {cloudMessage ? <Text style={styles.formMessage}>{cloudMessage}</Text> : null}
      </>}
      <Pressable
        onPress={cloudReady ? submitCloudTask : submitTask}
        disabled={!(newTitle.trim() || lessonTitle.trim()) || (cloudReady && (!activeSchoolId || !activeClassId || !subjectId || !studentIds.length)) || createCloudTask.isPending}
        accessibilityRole="button"
        accessibilityLabel="إضافة المهمة إلى خطة اليوم"
        accessibilityState={{ disabled: !(newTitle.trim() || lessonTitle.trim()) }}
        style={[styles.primaryButton, !(newTitle.trim() || lessonTitle.trim()) && styles.primaryButtonDisabled]}
      >
        <MaterialIcons accessible={false} name="add" size={19} color="#fff" />
        <Text style={styles.primaryButtonText}>{cloudReady ? (createCloudTask.isPending ? "جارٍ النشر..." : "نشر المهمة للطلاب") : "إضافة إلى خطة اليوم"}</Text>
      </Pressable>
      <Text style={styles.formHint}>{cloudReady ? "اختر الصف والمادة من القوائم المنسدلة وأدخل رقم الوحدة ورقم الدرس واسم الدرس قبل النشر." : `ستُضاف المهمة لـ ${formatClassDisplayName(demoGrade, demoSection)} ومادة ${getSubject(demoSubjectId).name} مباشرة.`}</Text>
    </View>
    <View style={styles.sectionHeader}>
      <View><Text style={styles.sectionTitle}>آخر المهام المضافة</Text><Text style={styles.sectionSubtitle}>أحدث المهام المنشورة لطلابك</Text></View>
    </View>
    <View style={styles.taskList}>
      {recent.map((task) => (
        <View key={task.id}>
          <TaskCard task={task} subject={getSubject(task.subjectId)} />
          {cloudReady ? (
            editingTaskId === task.id ? (
              <View style={styles.inlineEditRow}>
                <TextInput
                  value={editingTitle}
                  onChangeText={setEditingTitle}
                  style={styles.inlineEditInput}
                  textAlign="right"
                  placeholder="عنوان المهمة المعدّل"
                  placeholderTextColor={muted}
                />
                <Pressable onPress={() => void saveTaskEdit(task.id)} disabled={updateCloudTask.isPending} style={styles.timerPrimaryBtn}>
                  <Text style={styles.timerPrimaryText}>حفظ</Text>
                </Pressable>
                <Pressable onPress={() => setEditingTaskId(null)} style={styles.timerSecondaryBtn}>
                  <Text style={styles.timerSecondaryText}>إلغاء</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.taskManageRow}>
                <Pressable
                  onPress={() => setTrackingTaskId(trackingTaskId === task.id ? null : task.id)}
                  style={styles.timerPrimaryBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.timerPrimaryText}>
                    {trackingTaskId === task.id ? "إخفاء المتابعة" : "متابعة الطلاب"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => { setEditingTaskId(task.id); setEditingTitle(task.title); }}
                  style={styles.timerSecondaryBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.timerSecondaryText}>تعديل</Text>
                </Pressable>
                <Pressable
                  onPress={() => void removeTask(task.id)}
                  disabled={deleteCloudTask.isPending}
                  style={styles.deleteTaskBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.deleteTaskText}>حذف</Text>
                </Pressable>
              </View>
            )
          ) : null}
          {cloudReady && trackingTaskId === task.id ? (
            <TeacherTaskTrackingCard taskId={task.id} />
          ) : null}
        </View>
      ))}
    </View>
  </>;
}

function ParentPanel({ tasks, todayTasks, progress }: { tasks: ReturnType<typeof useStudy>["tasks"]; todayTasks: ReturnType<typeof useStudy>["tasks"]; progress: number }) {
  const completed = tasks.filter((task) => task.status === "completed").length;
  const remaining = tasks.length - completed;
  return <>
    {!DEMO_MODE ? (
      <ParentSmartWorkspace />
    ) : (
      <>
        <View style={styles.roleHero}>
          <View style={styles.roleHeroIcon} accessible={false}><MaterialIcons accessible={false} name="family-restroom" size={27} color="#9CC7FF" /></View>
          <View style={styles.roleHeroCopy}><Text style={styles.roleHeroTitle}>متابعة المنزل</Text><Text style={styles.roleHeroText}>تابع جدول الحصص والدروس المشروحة والواجبات المتأخرة لأبنائك.</Text></View>
        </View>
        <View style={styles.parentStats}>
          <StatBox icon="task-alt" label="إنجاز اليوم" value={`${progress}%`} color={skyText} />
          <StatBox icon="check-circle" label="مكتمل هذا الأسبوع" value={`${completed}`} color="#16865A" />
          <StatBox icon="pending-actions" label="متبقٍ" value={`${remaining}`} color="#946200" />
        </View>
        <View style={styles.formCard}>
          <View style={styles.cardHeader}><Text style={styles.cardTitle}>خطة اليوم</Text><Text style={styles.monitorBadge}>متابعة ولي الأمر</Text></View>
          {todayTasks.map((task) => <View key={task.id} style={styles.monitorRow}>
            <View style={[styles.monitorDot, { backgroundColor: statusColor(task.status) }]} accessible={false} />
            <Text style={styles.monitorTitle}>{task.title}</Text>
            <Text style={[styles.monitorStatus, { color: statusColor(task.status) }]}>{statusLabel(task.status)}</Text>
            <Text style={styles.monitorTime}>{task.time}</Text>
          </View>)}
        </View>
      </>
    )}
    <View style={styles.tipCard}>
      <View style={styles.tipIcon} accessible={false}><MaterialIcons accessible={false} name="volunteer-activism" size={22} color="#946200" /></View>
      <View style={styles.tipCopy}><Text style={styles.tipTitle}>اقتراح للمتابعة</Text><Text style={styles.tipText}>اسأل الطالب عن المهمة التالية بدلًا من الانتظار حتى نهاية اليوم.</Text></View>
    </View>
  </>;
}

function AdminPanel({ tasks, todayTasks }: { tasks: ReturnType<typeof useStudy>["tasks"]; todayTasks: ReturnType<typeof useStudy>["tasks"] }) {
  const completed = tasks.filter((task) => task.status === "completed").length;
  const exams = tasks.filter((task) => task.type === "امتحان").length;
  if (!DEMO_MODE) {
    return <AdminCommandCenter />;
  }
  return <>
    <View style={styles.roleHero}>
      <View style={styles.roleHeroIcon} accessible={false}><MaterialIcons accessible={false} name="admin-panel-settings" size={27} color="#9CC7FF" /></View>
      <View style={styles.roleHeroCopy}><Text style={styles.roleHeroTitle}>لوحة إدارة المدرسة</Text><Text style={styles.roleHeroText}>إشراف عام على خطط المعلمين ومتابعة تفاعل الطلاب وأولياء الأمور.</Text></View>
    </View>
    <View style={styles.adminGrid}>
      <StatBox icon="task-alt" label="المهام المنشورة" value={`${tasks.length}`} color="#16865A" />
      <StatBox icon="quiz" label="الامتحانات" value={`${exams}`} color="#946200" />
    </View>
    <View style={styles.formCard}>
      <View style={styles.cardHeader}><Text style={styles.cardTitle}>حالة النظام اليوم</Text><View style={styles.liveBadge}><View style={styles.liveDot} accessible={false} /><Text style={styles.liveText}>مباشر</Text></View></View>
      <View style={styles.adminRow}><Text style={styles.adminValue}>{todayTasks.length}</Text><Text style={styles.adminLabel}>مهام مجدولة اليوم</Text></View>
      <View style={styles.adminRow}><Text style={styles.adminValue}>{completed}</Text><Text style={styles.adminLabel}>إنجازات مسجلة</Text></View>
    </View>
  </>;
}

function DataStateCard({ title, text, actionLabel, onAction, actionDisabled, actionError }: { title: string; text: string; actionLabel?: string; onAction?: () => void; actionDisabled?: boolean; actionError?: string }) {
  return <View style={styles.formCard}>
    <Text style={styles.cardTitle}>{title}</Text>
    <Text style={styles.formHint}>{text}</Text>
    {actionLabel && onAction ? <Pressable disabled={actionDisabled} onPress={onAction} style={[styles.primaryButton, actionDisabled && styles.primaryButtonDisabled]} accessibilityRole="button"><Text style={styles.primaryButtonText}>{actionLabel}</Text></Pressable> : null}
    {actionError ? <Text style={styles.formHint}>{actionError}</Text> : null}
  </View>;
}

function StatBox({ icon, label, value, color }: { icon: keyof typeof MaterialIcons.glyphMap; label: string; value: string; color: string }) {
  return <View style={styles.statBox}>
    <View style={[styles.statIcon, { backgroundColor: `${color}18` }]} accessible={false}><MaterialIcons accessible={false} name={icon} size={19} color={color} /></View>
    <Text style={styles.statValue}>{value}</Text>
    <Text style={styles.statLabel}>{label}</Text>
  </View>;
}

function TaskCard({ task, subject, onPress }: { task: ReturnType<typeof useStudy>["tasks"][number]; subject: ReturnType<typeof useStudy>["subjects"][number]; onPress?: () => void }) {
  const done = task.status === "completed";
  const taskContent = <>
    <View style={[styles.subjectStrip, { backgroundColor: subject.color }]} accessible={false} />
    <View style={styles.taskBody}>
      <View style={styles.taskTopLine}>
        <Text style={[styles.taskTitle, done && styles.doneText]}>{task.title}</Text>
        <View style={[styles.checkCircle, { borderColor: statusColor(task.status), backgroundColor: done ? statusColor(task.status) : "#fff" }]} accessible={false}>
          {done ? <MaterialIcons accessible={false} name="check" size={16} color="#fff" /> : task.status === "in_progress" ? <View style={styles.dot} accessible={false} /> : null}
        </View>
      </View>
      <View style={styles.taskDetails}>
        <Text style={[styles.subjectName, { color: subject.color }]}>{subject.name}</Text>
        <Text style={styles.dotSeparator} accessible={false}>•</Text>
        <Text style={styles.taskInfo}>{task.category ?? task.type} · {task.time}</Text>
        {task.reviewCycleDay ? (
          <Text style={[styles.taskInfo, { color: skyText, fontWeight: "800" }]}> · تراكمية +{task.reviewCycleDay}ي</Text>
        ) : null}
      </View>
      {formatLessonMetaLabel(task) ? (
        <Text style={[styles.taskInfo, { textAlign: "right", marginTop: 3, color: navy, fontWeight: "700" }]} numberOfLines={1}>
          {formatLessonMetaLabel(task)}
          {task.classLabel ? ` · ${task.classLabel}` : ""}
        </Text>
      ) : null}
      {task.lessonTopic ? (
        <Text style={[styles.taskInfo, { textAlign: "right", marginTop: 2 }]} numberOfLines={1}>
          الموضوع: {task.lessonTopic}
        </Text>
      ) : null}
      {task.plannedDate && task.plannedStartTime ? (
        <Text style={[styles.taskInfo, { textAlign: "right", marginTop: 2, color: skyText, fontWeight: "700" }]} numberOfLines={1}>
          موعدك الشخصي: {task.plannedDate} ({task.plannedStartTime}–{task.plannedEndTime}) · {task.rescheduleStatus === "deferred" ? "مؤجلة" : "مُعاد جدولتها"}
        </Text>
      ) : null}
      <View style={styles.taskFooter}>
        <View style={styles.duration} accessible={false}><MaterialIcons accessible={false} name="schedule" size={14} color={muted} /><Text style={styles.durationText}>{task.duration} دقيقة{task.minutesSpent ? ` (مُنجز ${task.minutesSpent} د)` : ""}</Text></View>
        <Text style={[styles.statusText, { color: task.isOverdue ? "#B42318" : statusColor(task.status) }]}>{task.isOverdue ? "متأخرة" : statusLabel(task.status)}</Text>
      </View>
    </View>
  </>;

  if (!onPress) return <View style={styles.taskCard}>{taskContent}</View>;
  return <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={`${task.title}، ${subject.name}، ${task.type}، ${task.time}، الحالة: ${statusLabel(task.status)}`}
    accessibilityHint="اضغط للتبديل بين لم يبدأ وقيد الإنجاز ومكتمل"
    style={({ pressed }) => [styles.taskCard, pressed && styles.pressed]}
  >{taskContent}</Pressable>;
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 32, writingDirection: "rtl" },
  headerRow: { flexDirection: "row", alignItems: "center", marginBottom: 17 },
  headerCopy: { flex: 1, alignItems: "flex-start", marginRight: 11 },
  avatar: { width: 44, height: 44, borderRadius: 15, backgroundColor: "#DCEBFF", alignItems: "center", justifyContent: "center" },
  avatarText: { color: navy, fontWeight: "800", fontSize: 19 },
  portalTagLabel: { fontSize: 11, fontWeight: "900", textAlign: "right", marginBottom: 2 },
  greeting: { color: ink, fontSize: 18, fontWeight: "800", textAlign: "right" },
  date: { color: muted, fontSize: 12, marginTop: 3, textAlign: "right" },
  bell: { width: 42, height: 42, borderRadius: 14, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#E3EDF8", position: "relative" },
  bellBadge: { position: "absolute", top: -4, left: -4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: "#B42318", alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  bellBadgeText: { color: "#fff", fontSize: 10, fontWeight: "900" },
  roleCaption: { color: muted, fontSize: 11, textAlign: "right", marginBottom: 8 },
  roleList: { gap: 7, paddingBottom: 17 },
  roleChip: { paddingHorizontal: 13, paddingVertical: 9, borderRadius: 12, backgroundColor: "#fff", borderWidth: 1, borderColor: "#AEBCCD" },
  roleChipActive: { backgroundColor: navy, borderColor: navy },
  roleText: { color: neutral, fontSize: 11, fontWeight: "800" },
  roleTextActive: { color: "#fff" },
  heroCard: { backgroundColor: navy, borderRadius: 24, padding: 21, flexDirection: "row", alignItems: "center", minHeight: 158, shadowColor: navy, shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  heroText: { flex: 1 },
  eyebrow: { color: "#9CC7FF", fontSize: 12, fontWeight: "700", marginBottom: 8, textAlign: "right" },
  heroTitle: { color: "#fff", fontSize: 23, lineHeight: 31, fontWeight: "800", textAlign: "right" },
  heroCaption: { color: "#C7D7EA", fontSize: 12, marginTop: 13, textAlign: "right" },
  ring: { width: 82, height: 82, borderRadius: 41, borderWidth: 7, borderColor: sky, backgroundColor: "#183B62", alignItems: "center", justifyContent: "center", marginLeft: 16 },
  ringNumber: { color: "#fff", fontWeight: "900", fontSize: 20 },
  ringLabel: { color: "#A5C8EE", fontSize: 10, marginTop: 1 },
  progressTrack: { height: 7, borderRadius: 99, backgroundColor: "#D2DDE9", overflow: "hidden", marginTop: 18 },
  progressFill: { height: 7, borderRadius: 99, backgroundColor: sky },
  progressMeta: { flexDirection: "row", justifyContent: "space-between", marginTop: 8 },
  goalCard: { backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#D7E1EC", padding: 13, marginTop: 12 },
  goalChipsRow: { flexDirection: "row", gap: 6, marginTop: 10 },
  metaText: { color: muted, fontSize: 11 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 28, marginBottom: 14 },
  sectionTitle: { color: ink, fontSize: 20, fontWeight: "900", textAlign: "right" },
  sectionSubtitle: { color: muted, fontSize: 12, marginTop: 3, textAlign: "right" },
  countPill: { minWidth: 30, height: 30, borderRadius: 10, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  countPillText: { color: skyText, fontSize: 13, fontWeight: "800" },
  taskList: { gap: 10 },
  taskCard: { backgroundColor: "#fff", borderRadius: 18, flexDirection: "row", overflow: "hidden", minHeight: 106, borderWidth: 1, borderColor: "#D7E1EC" },
  pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
  unitLessonRow: { flexDirection: "row", gap: 8 },
  halfInput: { flex: 1 },
  summaryGrid: { flexDirection: "row", gap: 8, marginTop: 11 },
  summaryPill: {
    flex: 1,
    backgroundColor: "#fff",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    paddingVertical: 10,
    alignItems: "center",
  },
  summaryPillNum: { fontSize: 16, fontWeight: "900" },
  summaryPillLabel: { color: muted, fontSize: 10, fontWeight: "700", marginTop: 2 },
  filterBox: { marginBottom: 12 },
  searchRow: { flexDirection: "row", gap: 8, alignItems: "center", marginBottom: 9 },
  searchInput: {
    flex: 1,
    height: 44,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    backgroundColor: "#fff",
    paddingHorizontal: 13,
    color: ink,
    fontSize: 13,
  },
  filterToggleBtn: {
    height: 44,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    backgroundColor: "#fff",
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  filterToggleBtnActive: { backgroundColor: navy, borderColor: navy },
  filterToggleText: { color: navy, fontSize: 12, fontWeight: "800" },
  filterToggleTextActive: { color: "#fff" },
  statusTabsRow: { gap: 7, paddingBottom: 6 },
  advancedFilterCard: {
    backgroundColor: "#fff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    padding: 13,
    marginTop: 6,
  },
  resetFilterBtn: {
    marginTop: 10,
    alignSelf: "flex-end",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: "#FFF1F2",
  },
  resetFilterText: { color: "#B42318", fontSize: 11, fontWeight: "800" },
  emptyTasksCard: {
    backgroundColor: "#fff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    padding: 24,
    alignItems: "center",
    gap: 7,
  },
  emptyTasksTitle: { color: ink, fontSize: 14, fontWeight: "900", textAlign: "center" },
  emptyTasksSub: { color: muted, fontSize: 12, textAlign: "center", marginBottom: 4 },
  aiShortcutCard: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#CFE1F8",
  },
  aiShortcutHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  aiShortcutCopy: { flex: 1 },
  aiShortcutTitle: { color: navy, fontSize: 14, fontWeight: "900", textAlign: "right" },
  aiShortcutSub: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  aiShortcutIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: "#102A5C",
    alignItems: "center",
    justifyContent: "center",
  },
  aiShortcutBtns: { flexDirection: "row", gap: 8, marginTop: 11 },
  subjectStrip: { width: 5 },
  taskBody: { flex: 1, paddingHorizontal: 15, paddingVertical: 12 },
  taskTopLine: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" },
  taskTitle: { color: ink, fontSize: 15, fontWeight: "800", flex: 1, textAlign: "right", marginLeft: 10 },
  doneText: { textDecorationLine: "line-through", color: neutral },
  checkCircle: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: sky },
  taskDetails: { flexDirection: "row", alignItems: "center", justifyContent: "flex-start", marginTop: 9 },
  subjectName: { fontSize: 12, fontWeight: "700" },
  dotSeparator: { color: neutral, marginHorizontal: 6 },
  taskInfo: { color: muted, fontSize: 11 },
  taskFooter: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 11 },
  duration: { flexDirection: "row", alignItems: "center", gap: 4 },
  durationText: { color: muted, fontSize: 11 },
  statusText: { fontSize: 11, fontWeight: "800" },
  tipCard: { backgroundColor: "#FFF8E8", borderRadius: 18, padding: 15, marginTop: 20, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: "#E4C977" },
  tipIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: "#FFF0C7", alignItems: "center", justifyContent: "center", marginLeft: 11 },
  tipCopy: { flex: 1 },
  tipTitle: { color: "#7C5A12", fontWeight: "800", fontSize: 13, textAlign: "right" },
  tipText: { color: "#6E551F", fontSize: 12, lineHeight: 18, marginTop: 3, textAlign: "right" },
  roleHero: { backgroundColor: navy, borderRadius: 21, padding: 18, flexDirection: "row", alignItems: "center", marginBottom: 14 },
  roleHeroIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: "#183B62", alignItems: "center", justifyContent: "center", marginLeft: 12 },
  roleHeroCopy: { flex: 1 },
  roleHeroTitle: { color: "#fff", fontSize: 18, fontWeight: "900", textAlign: "right" },
  roleHeroText: { color: "#C7D7EA", fontSize: 11, lineHeight: 17, marginTop: 4, textAlign: "right" },
  formCard: { backgroundColor: "#fff", borderRadius: 19, padding: 16, borderWidth: 1, borderColor: "#D7E1EC", marginBottom: 4 },
  cardTitle: { color: ink, fontSize: 16, fontWeight: "900", textAlign: "right" },
  input: { height: 48, borderWidth: 1, borderColor: "#AEBCCD", borderRadius: 13, paddingHorizontal: 13, marginTop: 13, color: ink, fontSize: 13 },
  typeRow: { flexDirection: "row", gap: 7, marginTop: 10 },
  typeChip: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#C3CFDC" },
  typeChipActive: { backgroundColor: "#EAF3FF", borderColor: skyText },
  typeText: { color: neutral, fontSize: 11, fontWeight: "700" },
  typeTextActive: { color: skyText },
  primaryButton: { backgroundColor: skyText, borderRadius: 13, paddingVertical: 13, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6, marginTop: 13 },
  primaryButtonDisabled: { backgroundColor: neutral },
  primaryButtonText: { color: "#fff", fontSize: 13, fontWeight: "900" },
  formHint: { color: muted, fontSize: 10, lineHeight: 16, marginTop: 9, textAlign: "right" },
  formLabel: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right", marginTop: 13, marginBottom: 7 },
  selectorRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  selectorChip: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#C3CFDC" },
  selectorChipActive: { backgroundColor: "#EAF3FF", borderColor: skyText },
  selectorText: { color: neutral, fontSize: 11, fontWeight: "700", textAlign: "right" },
  selectorTextActive: { color: skyText },
  studentList: { gap: 6 },
  studentRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10, paddingVertical: 9, borderRadius: 10, backgroundColor: "#F8FAFD", borderWidth: 1, borderColor: "#E0E8F2" },
  studentRowActive: { backgroundColor: "#EAF3FF", borderColor: skyText },
  studentName: { color: ink, fontSize: 11, fontWeight: "700", textAlign: "right" },
  formMessage: { color: skyText, fontSize: 11, lineHeight: 17, marginTop: 9, textAlign: "right" },
  parentStats: { flexDirection: "row", gap: 8, marginBottom: 14 },
  statBox: { flex: 1, backgroundColor: "#fff", borderRadius: 16, padding: 11, alignItems: "center", borderWidth: 1, borderColor: "#D7E1EC" },
  statIcon: { width: 33, height: 33, borderRadius: 11, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  statValue: { color: ink, fontSize: 19, fontWeight: "900" },
  statLabel: { color: muted, fontSize: 9, marginTop: 3, textAlign: "center" },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 9 },
  monitorBadge: { color: skyText, fontSize: 10, fontWeight: "800" },
  monitorRow: { flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderTopColor: "#D7E1EC", paddingVertical: 10, gap: 7 },
  monitorDot: { width: 8, height: 8, borderRadius: 4 },
  monitorTitle: { color: ink, fontSize: 11, fontWeight: "700", flex: 1, textAlign: "right" },
  monitorStatus: { fontSize: 10, fontWeight: "800" },
  monitorTime: { color: muted, fontSize: 9 },
  adminGrid: { flexDirection: "row", flexWrap: "wrap", gap: 9, marginBottom: 14 },
  adminRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderTopWidth: 1, borderTopColor: "#D7E1EC", paddingVertical: 12 },
  adminValue: { color: skyText, fontSize: 20, fontWeight: "900" },
  adminLabel: { color: ink, fontSize: 12, fontWeight: "700" },
  liveBadge: { flexDirection: "row", alignItems: "center", gap: 5 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#16865A" },
  liveText: { color: "#16865A", fontSize: 10, fontWeight: "800" },
  notificationCard: { backgroundColor: "#EEF6FF", borderRadius: 17, padding: 12, marginBottom: 4, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: "#D9E9FC" },
  notificationIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: "#DDEEFF", alignItems: "center", justifyContent: "center", marginLeft: 10 },
  notificationCopy: { flex: 1 },
  notificationTitle: { color: ink, fontSize: 13, fontWeight: "900", textAlign: "right" },
  notificationText: { color: muted, fontSize: 10, lineHeight: 15, marginTop: 2, textAlign: "right" },
  notificationButton: { backgroundColor: skyText, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 9, marginRight: 8 },
  notificationButtonText: { color: "#fff", fontSize: 10, fontWeight: "900" },
  timerCard: { backgroundColor: "#fff", borderRadius: 18, padding: 14, marginTop: 14, borderWidth: 1, borderColor: "#D7E1EC" },
  timerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  timerCopy: { flex: 1 },
  timerTitle: { color: skyText, fontSize: 11, fontWeight: "800", textAlign: "right" },
  timerTaskName: { color: ink, fontSize: 14, fontWeight: "900", marginTop: 2, textAlign: "right" },
  timerClock: { color: navy, fontSize: 22, fontWeight: "900", fontVariant: ["tabular-nums"] },
  timerTasksRow: { gap: 7, paddingTop: 10 },
  timerActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  timerPrimaryBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: navy, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  timerPrimaryText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  timerSecondaryBtn: { backgroundColor: "#EAF3FF", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  timerSecondaryText: { color: skyText, fontSize: 11, fontWeight: "800" },
  timerCompleteBtn: { backgroundColor: "#E7F8F0", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  timerCompleteText: { color: "#126844", fontSize: 11, fontWeight: "800" },
  taskManageRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginTop: 6, justifyContent: "flex-end" },
  inlineEditRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 6 },
  inlineEditInput: { flex: 1, height: 38, borderWidth: 1, borderColor: "#AEBCCD", borderRadius: 10, paddingHorizontal: 10, color: ink, fontSize: 12, backgroundColor: "#fff" },
  deleteTaskBtn: { backgroundColor: "#FFF5F5", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: "#F2C6C2" },
  deleteTaskText: { color: "#B42318", fontSize: 11, fontWeight: "800" },
  desktopSplitGrid: { flexDirection: "row", alignItems: "flex-start", gap: 18, marginTop: 6 },
  desktopMainCol: { flex: 1.75, minWidth: 0 },
  desktopSideCol: { flex: 1, minWidth: 310, maxWidth: 390 },
  pomodoroLaunchBtn: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#FFF8E1", borderWidth: 1, borderColor: "#F5C451", borderRadius: 10, paddingHorizontal: 11, paddingVertical: 8 },
  pomodoroLaunchText: { color: navy, fontSize: 11, fontWeight: "900" },
  taskAiBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#FFF8E1", borderWidth: 1, borderColor: "#F5C451", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  taskAiBtnText: { color: "#7A4F00", fontSize: 11, fontWeight: "900" },
  pomodoroMiniBtn: { backgroundColor: "#0D2747", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  pomodoroMiniText: { color: "#F5C451", fontSize: 11, fontWeight: "900" },
  secondaryTabsShell: { marginTop: 18, marginBottom: 12 },
  secondaryTabsBar: { flexDirection: "row", gap: 8, marginBottom: 12, backgroundColor: "#EAF1FA", borderRadius: 14, padding: 5 },
  secondaryTabPill: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 8 },
  secondaryTabPillActive: { backgroundColor: navy },
  secondaryTabText: { color: navy, fontSize: 12, fontWeight: "800" },
});
