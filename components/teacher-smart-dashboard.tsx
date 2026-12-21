import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";

import { SlotAttendancePanel } from "@/components/attendance-panel";
import { SmartCalendarBar } from "@/components/smart-calendar-bar";
import {
  LessonApprovalPanel,
  TeacherTaskTrackingCard,
  type TimetableSlotView,
} from "@/components/smart-today-panels";
import { TeacherCurriculumAndAiPanel } from "@/components/teacher-curriculum-ai";
import { TeacherPrepNotebook } from "@/components/teacher-prep-notebook";
import { TeacherTaskComposer, type TeacherComposerPrefill } from "@/components/teacher-task-composer";
import { DEMO_MODE } from "@/constants/app-mode";
import type { StudyTask, Subject } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import {
  ARABIC_WEEKDAYS,
  LESSON_STATUS_LABELS,
  formatClassDisplayName,
  formatLessonMetaLabel,
} from "@/shared/learning";
import { dayOfWeekFromDateKey, toLocalDateKey } from "@/shared/student-calendar";
import {
  LESSON_EXECUTION_LABEL_MAP,
  PUBLISH_STATUS_LABELS,
  TEACHER_TASK_KIND_MAP,
  type LessonExecutionState,
  type PublishStatus,
  type TeacherTaskKind,
} from "@/shared/teacher-dashboard";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

type WorkspaceTab = "schedule" | "tasks" | "prep" | "curriculum" | "ai";
type TaskFilter = "selected_date" | "all" | "published" | "draft" | "needs_review";

function executionBadgeStyle(state: LessonExecutionState) {
  if (state === "fully_taught") return { bg: "#E7F8F0", fg: green };
  if (state === "partially_taught") return { bg: "#FFF4E5", fg: orange };
  if (state === "needs_continuation") return { bg: "#FFF1F2", fg: red };
  return { bg: "#EEF3F9", fg: muted };
}

export function TeacherSmartDashboard({
  tasks,
  getSubject,
}: {
  tasks: StudyTask[];
  subjects: Subject[];
  getSubject: (id: string) => Subject;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { width } = useWindowDimensions();
  const isWideDesktop = width >= 1024;
  const todayKey = useMemo(() => toLocalDateKey(new Date()), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("schedule");
  const [timetableMode, setTimetableMode] = useState<"daily" | "weekly">("daily");
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [taskFilter, setTaskFilter] = useState<TaskFilter>("all");
  const [trackingTaskId, setTrackingTaskId] = useState<string | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [editingDueDate, setEditingDueDate] = useState("");
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [composerPrefill, setComposerPrefill] = useState<TeacherComposerPrefill | null>(null);

  const meQuery = trpc.auth.me.useQuery(undefined, { enabled: !DEMO_MODE, retry: false });
  const teacherSchools = trpc.teacher.schools.useQuery(undefined, {
    enabled: Boolean(meQuery.data) && !DEMO_MODE,
    retry: false,
  });
  const activeSchoolId = schoolId ?? teacherSchools.data?.[0]?.id ?? null;

  const dashboardQuery = trpc.teacher.dashboard.useQuery(
    { date: selectedDate, schoolId: activeSchoolId ?? undefined },
    { enabled: Boolean(meQuery.data) && !DEMO_MODE, retry: false },
  );
  const teacherLiveQuery = trpc.liveClassroom.listForTeacher.useQuery(undefined, {
    enabled: Boolean(meQuery.data) && !DEMO_MODE,
    retry: false,
  });

  const updateCloudTask = trpc.tasks.update.useMutation();
  const deleteCloudTask = trpc.tasks.delete.useMutation();
  const togglePublishMutation = trpc.teacher.toggleTaskPublish.useMutation();

  const selectedDayOfWeek = useMemo(() => dayOfWeekFromDateKey(selectedDate), [selectedDate]);
  const weeklySlots = useMemo(
    () => (dashboardQuery.data?.weeklySlots ?? []) as TimetableSlotView[],
    [dashboardQuery.data?.weeklySlots],
  );
  const dailySlots = useMemo(
    () => weeklySlots.filter((s) => s.dayOfWeek === selectedDayOfWeek),
    [selectedDayOfWeek, weeklySlots],
  );
  const selectedSlot = useMemo(
    () => weeklySlots.find((s) => s.slotId === selectedSlotId) ?? null,
    [selectedSlotId, weeklySlots],
  );

  // دمج المهام والاختبارات المجدولة في التقويم الذكي للمعلم لتمييز أيام الواجبات والاختبارات تلقائياً.
  const calendarItems = useMemo(() => {
    const examItems = (dashboardQuery.data?.calendarMarkers ?? [])
      .filter((m) => m.examCount > 0)
      .map((m) => ({
        id: `exam-marker-${m.date}`,
        subjectId: "exam",
        title: `اختبار (${m.examCount})`,
        priority: "عالية" as const,
        type: "امتحان" as const,
        status: "not_started" as const,
        dueDate: m.date,
        day: m.date === todayKey ? "اليوم" : m.date,
        duration: 30,
      }));
    const liveItems = (teacherLiveQuery.data ?? []).map((ls) => {
      const dateKey = ls.scheduledStart.slice(0, 10);
      return {
        id: `tch-live-${ls.id}`,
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
    return [...tasks, ...examItems, ...liveItems];
  }, [dashboardQuery.data?.calendarMarkers, tasks, teacherLiveQuery.data, todayKey]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      const pub = (t.publishStatus ?? "published") as PublishStatus;
      if (taskFilter === "selected_date") {
        const taskDate = t.executionDate ?? t.dueDate ?? null;
        return taskDate === selectedDate;
      }
      if (taskFilter === "published") return pub === "published";
      if (taskFilter === "draft") return pub === "draft" || pub === "unpublished";
      if (taskFilter === "needs_review") return (t.needsReviewCount ?? 0) > 0;
      return true;
    });
  }, [selectedDate, taskFilter, tasks]);

  const kpis = dashboardQuery.data?.kpis ?? {
    classesCount: 0,
    studentsCount: 0,
    todayPeriodsCount: dailySlots.length,
    executedPeriodsCount: 0,
    recordedLessonsCount: 0,
    publishedTasksCount: tasks.filter((t) => (t.publishStatus ?? "published") === "published").length,
    draftTasksCount: tasks.filter((t) => t.publishStatus === "draft").length,
    upcomingExamsCount: 0,
    pendingReviewCount: tasks.reduce((acc, t) => acc + (t.needsReviewCount ?? 0), 0),
  };

  const refreshAll = async () => {
    await Promise.all([
      dashboardQuery.refetch(),
      utils.tasks.myTasks.invalidate(),
      utils.teacher.curriculumAndReports.invalidate(),
    ]);
  };

  const handleSaveInlineEdit = async (taskId: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed.length < 2) return;
    try {
      await updateCloudTask.mutateAsync({
        taskId,
        title: trimmed,
        executionDate: /^\d{4}-\d{2}-\d{2}$/.test(editingDueDate.trim())
          ? editingDueDate.trim()
          : undefined,
        dueAt: /^\d{4}-\d{2}-\d{2}$/.test(editingDueDate.trim())
          ? new Date(`${editingDueDate.trim()}T23:59:00+03:00`)
          : undefined,
      });
      setEditingTaskId(null);
      setActionMsg("تم حفظ التعديلات وإشعار الطلاب المتأثرين تلقائياً.");
      await refreshAll();
    } catch {
      setActionMsg("تعذر حفظ تعديل المهمة.");
    }
  };

  const handleTogglePublish = async (taskId: string, nextStatus: PublishStatus) => {
    try {
      await togglePublishMutation.mutateAsync({ taskId, publishStatus: nextStatus });
      setActionMsg(
        nextStatus === "published"
          ? "تم نشر المهمة للطلاب وإشعارهم فوراً."
          : "تم إلغاء نشر المهمة وإخفاؤها عن الطلاب.",
      );
      await refreshAll();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : "تعذر تغيير حالة النشر.");
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    try {
      await deleteCloudTask.mutateAsync({ taskId });
      setActionMsg("تم حذف المهمة.");
      await refreshAll();
    } catch {
      setActionMsg("تعذر حذف المهمة.");
    }
  };

  return (
    <View style={styles.container}>
      {/* التقويم التفاعلي الذكي للمعلم */}
      <SmartCalendarBar
        selectedDate={selectedDate}
        todayKey={todayKey}
        tasks={calendarItems}
        onSelectDate={(nextDate) => {
          setSelectedDate(nextDate);
          setSelectedSlotId(null);
        }}
      />

      <Pressable
        onPress={() => router.push("/live" as Href)}
        style={{
          backgroundColor: "#0D2747",
          borderWidth: 1,
          borderColor: "#F5C451",
          borderRadius: 14,
          paddingHorizontal: 14,
          paddingVertical: 11,
          flexDirection: "row-reverse",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "row-reverse", alignItems: "center", gap: 8, flex: 1 }}>
          <MaterialIcons name="cast-for-education" size={20} color="#F5C451" />
          <View style={{ flex: 1 }}>
            <Text style={{ color: "#fff", fontSize: 13, fontWeight: "900", textAlign: "right" }}>
              الفصول المباشرة والسبورة الذكية
            </Text>
            <Text style={{ color: "#C8DAF0", fontSize: 11, textAlign: "right", marginTop: 1 }}>
              {(teacherLiveQuery.data ?? []).filter((s) => s.status === "live").length > 0
                ? `لديك ${(teacherLiveQuery.data ?? []).filter((s) => s.status === "live").length} حصة مباشرة جارية الآن`
                : "ابدأ حصة مباشرة جديدة أو افتح السبورة الذكية لطلابك"}
            </Text>
          </View>
        </View>
        <MaterialIcons name="arrow-back-ios" size={14} color="#F5C451" />
      </Pressable>

      {/* اختيار المدرسة إذا كان المعلم في أكثر من مدرسة */}
      {(teacherSchools.data?.length ?? 0) > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.schoolRow}>
          {teacherSchools.data!.map((s) => (
            <Pressable
              key={s.id}
              onPress={() => setSchoolId(s.id)}
              style={[styles.schoolChip, activeSchoolId === s.id && styles.schoolChipActive]}
            >
              <Text style={[styles.schoolChipText, activeSchoolId === s.id && styles.schoolChipTextActive]}>
                {s.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {/* تخطيط عمودين احترافي على سطح المكتب (العمود الأيمن: الحصص والمهام والتبويبات · العمود الأيسر: الملخص وإضافة مهمة سريعة) */}
      <View style={isWideDesktop ? styles.desktopSplitGrid : styles.mobileStack}>
        <View style={isWideDesktop ? styles.desktopSideCol : styles.mobileStack}>
          {/* لوحة التحكم الرئيسية التفاعلية للمعلم (KPI Cards) */}
          <View style={[styles.heroCard, { borderTopWidth: 4, borderTopColor: "#0F766E" }]}>
        <View style={styles.heroTop}>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroEyebrow}>مركز إدارة العملية التعليمية اليومية</Text>
            <Text style={styles.heroTitle}>
              {meQuery.data?.name || "المعلم"} · {selectedDate === todayKey ? "اليوم" : selectedDate}
            </Text>
            <Text style={styles.heroSub}>
              {kpis.classesCount} فصول · {kpis.studentsCount} طالب · {kpis.recordedLessonsCount} درس مسجّل
            </Text>
          </View>
          <View style={styles.heroBadge}>
            <Text style={styles.heroBadgeNum}>
              {kpis.executedPeriodsCount}/{kpis.todayPeriodsCount}
            </Text>
            <Text style={styles.heroBadgeLbl}>حصص منفّذة</Text>
          </View>
        </View>

        <View style={styles.kpiGrid}>
          <Pressable onPress={() => setActiveTab("schedule")} style={styles.kpiTile}>
            <Text style={styles.kpiTileNum}>{kpis.todayPeriodsCount}</Text>
            <Text style={styles.kpiTileLbl}>حصص التاريخ</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setActiveTab("tasks");
              setTaskFilter("published");
            }}
            style={styles.kpiTile}
          >
            <Text style={[styles.kpiTileNum, { color: "#93C5FD" }]}>{kpis.publishedTasksCount}</Text>
            <Text style={styles.kpiTileLbl}>واجبات منشورة</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setActiveTab("tasks");
              setTaskFilter("needs_review");
            }}
            style={styles.kpiTile}
          >
            <Text style={[styles.kpiTileNum, { color: kpis.pendingReviewCount > 0 ? "#FCD34D" : "#86EFAC" }]}>
              {kpis.pendingReviewCount}
            </Text>
            <Text style={styles.kpiTileLbl}>تحتاج مراجعة</Text>
          </Pressable>
          <Pressable onPress={() => router.push("/exams" as Href)} style={styles.kpiTile}>
            <Text style={[styles.kpiTileNum, { color: "#A7F3D0" }]}>{kpis.upcomingExamsCount}</Text>
            <Text style={styles.kpiTileLbl}>اختبارات قادمة</Text>
          </Pressable>
        </View>
      </View>

      {/* بطاقة إضافة مهمة منظمة تظهر في العمود الجانبي على سطح المكتب أو في تبويب الحصص والمهام على الهاتف */}
      {(isWideDesktop || activeTab === "schedule" || activeTab === "tasks") && activeSchoolId ? (
        <TeacherTaskComposer
          schoolId={activeSchoolId}
          selectedDate={selectedDate}
          prefill={composerPrefill}
          onClearPrefill={() => setComposerPrefill(null)}
          onCreated={refreshAll}
          recentLessons={dashboardQuery.data?.recentLessons}
        />
      ) : null}
        </View>

        <View style={isWideDesktop ? styles.desktopMainCol : styles.mobileStack}>
          {/* تبويبات مساحة عمل المعلم */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
            {(
              [
                { id: "schedule", label: "جدول الحصص", icon: "schedule" },
                { id: "tasks", label: `المهام والواجبات (${tasks.length})`, icon: "assignment" },
                { id: "prep", label: "دفتر التحضير", icon: "menu-book" },
                { id: "curriculum", label: "المنهج والتقارير", icon: "insights" },
                { id: "ai", label: "مساعد المعلم AI", icon: "auto-awesome" },
              ] as const
            ).map((tab) => (
              <Pressable
                key={tab.id}
                onPress={() => setActiveTab(tab.id)}
                style={[styles.tabChip, activeTab === tab.id && styles.tabChipActive]}
              >
                <MaterialIcons
                  name={tab.icon}
                  size={16}
                  color={activeTab === tab.id ? "#fff" : navy}
                />
                <Text style={[styles.tabChipText, activeTab === tab.id && styles.tabChipTextActive]}>
                  {tab.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

      {/* 1) تبويب الجدول الدراسي اليومي والأسبوعي + تسجيل تنفيذ الدروس */}
      {activeTab === "schedule" ? (
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>
                {timetableMode === "daily"
                  ? `جدول الحصص ليوم ${selectedDate}`
                  : "الجدول الأسبوعي الكامل للحصص"}
              </Text>
              <Text style={styles.sectionSub}>
                اضغط على أي حصة لتسجيل تنفيذ الدرس الفعلي أو رصد الحضور أو اعتماد الواجب المرتبط.
              </Text>
            </View>
            <View style={styles.switchWrap}>
              <Pressable
                onPress={() => setTimetableMode("daily")}
                style={[styles.switchBtn, timetableMode === "daily" && styles.switchBtnActive]}
              >
                <Text style={[styles.switchText, timetableMode === "daily" && styles.switchTextActive]}>
                  يومي
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setTimetableMode("weekly")}
                style={[styles.switchBtn, timetableMode === "weekly" && styles.switchBtnActive]}
              >
                <Text style={[styles.switchText, timetableMode === "weekly" && styles.switchTextActive]}>
                  أسبوعي
                </Text>
              </Pressable>
            </View>
          </View>

          {dashboardQuery.isLoading ? (
            <Text style={styles.emptyText}>جارٍ تحميل جدول الحصص...</Text>
          ) : timetableMode === "daily" ? (
            !dailySlots.length ? (
              <Text style={styles.emptyText}>
                لا توجد حصص مجدولة لك في تاريخ {selectedDate}. اختر يوماً دراسياً من التقويم أو بدّل إلى العرض الأسبوعي.
              </Text>
            ) : (
              dailySlots.map((slot) => {
                const execState = (slot.executionState ?? "not_taught") as LessonExecutionState;
                const badge = executionBadgeStyle(execState);
                const isSelected = selectedSlotId === slot.slotId;
                return (
                  <Pressable
                    key={slot.slotId}
                    onPress={() => setSelectedSlotId(isSelected ? null : slot.slotId)}
                    style={[styles.slotCard, isSelected && styles.slotCardActive]}
                  >
                    <View style={styles.slotRow}>
                      <View style={styles.periodPill}>
                        <Text style={styles.periodNum}>ح{slot.periodNumber}</Text>
                        <Text style={styles.periodTime}>
                          {slot.startTime}–{slot.endTime}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.slotSubject}>{slot.subjectName}</Text>
                        <Text style={styles.slotMeta}>
                          {formatClassDisplayName(slot.className, slot.section)}
                          {slot.room ? ` · ${slot.room}` : ""} · {LESSON_STATUS_LABELS[slot.status]}
                        </Text>
                        <Text style={styles.slotLesson} numberOfLines={2}>
                          {slot.lessonTitle
                            ? formatLessonMetaLabel({
                                unitNumber: slot.unitNumber,
                                unitName: slot.unitName,
                                lessonNumber: slot.lessonNumber,
                                lessonTitle: slot.lessonTitle,
                              })
                            : "اضغط لتسجيل تنفيذ الدرس واعتماد الواجب للطلاب"}
                        </Text>
                      </View>
                      <View style={[styles.execBadge, { backgroundColor: badge.bg }]}>
                        <Text style={[styles.execBadgeText, { color: badge.fg }]}>
                          {LESSON_EXECUTION_LABEL_MAP[execState]}
                        </Text>
                      </View>
                    </View>
                  </Pressable>
                );
              })
            )
          ) : (
            <View style={{ gap: 10 }}>
              {ARABIC_WEEKDAYS.slice(0, 5).map((day) => {
                const dayList = weeklySlots.filter((s) => s.dayOfWeek === day.dayOfWeek);
                return (
                  <View key={day.dayOfWeek} style={styles.weekDayBlock}>
                    <Text style={styles.weekDayTitle}>
                      {day.label} ({dayList.length} حصص)
                    </Text>
                    {!dayList.length ? (
                      <Text style={styles.weekEmpty}>لا توجد حصص</Text>
                    ) : (
                      dayList.map((slot) => {
                        const execState = (slot.executionState ?? "not_taught") as LessonExecutionState;
                        const badge = executionBadgeStyle(execState);
                        return (
                          <Pressable
                            key={slot.slotId}
                            onPress={() => {
                              setSelectedDate(slot.lessonDate);
                              setSelectedSlotId(slot.slotId);
                              setTimetableMode("daily");
                            }}
                            style={styles.weekSlotLine}
                          >
                            <Text style={styles.weekSlotText}>
                              ح{slot.periodNumber} ({slot.startTime}) · {slot.subjectName} —{" "}
                              {formatClassDisplayName(slot.className, slot.section)}
                            </Text>
                            <View style={[styles.execBadge, { backgroundColor: badge.bg }]}>
                              <Text style={[styles.execBadgeText, { color: badge.fg }]}>
                                {LESSON_EXECUTION_LABEL_MAP[execState]}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      })
                    )}
                  </View>
                );
              })}
            </View>
          )}

          {selectedSlot ? (
            <View style={{ marginTop: 10 }}>
              <LessonApprovalPanel
                key={`${selectedSlot.slotId}-${selectedSlot.lessonDate}`}
                slot={selectedSlot}
                onSuccess={refreshAll}
              />
              <SlotAttendancePanel
                key={`att-${selectedSlot.slotId}-${selectedSlot.lessonDate}`}
                slot={selectedSlot}
                onSaved={refreshAll}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {/* 2) تبويب إدارة الواجبات والمهام + متابعة وتقييم الطلاب */}
      {activeTab === "tasks" ? (
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>إدارة الواجبات والمهام ومتابعة الطلاب</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
            {(
              [
                { id: "all", label: `الكل (${tasks.length})` },
                { id: "selected_date", label: `تاريخ ${selectedDate}` },
                { id: "published", label: "المنشورة" },
                { id: "draft", label: `المسودات (${kpis.draftTasksCount})` },
                { id: "needs_review", label: `تحتاج تقييم (${kpis.pendingReviewCount})` },
              ] as const
            ).map((f) => (
              <Pressable
                key={f.id}
                onPress={() => setTaskFilter(f.id)}
                style={[styles.filterPill, taskFilter === f.id && styles.filterPillActive]}
              >
                <Text style={[styles.filterPillText, taskFilter === f.id && styles.filterPillTextActive]}>
                  {f.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          {actionMsg ? <Text style={styles.actionBanner}>{actionMsg}</Text> : null}

          {!filteredTasks.length ? (
            <Text style={styles.emptyText}>لا توجد مهام مطابقة لهذه التصفية حالياً.</Text>
          ) : (
            <View style={{ gap: 10 }}>
              {filteredTasks.map((task) => {
                const sub = getSubject(task.subjectId);
                const pub = (task.publishStatus ?? "published") as PublishStatus;
                const kindInfo = task.taskKind
                  ? TEACHER_TASK_KIND_MAP[task.taskKind as TeacherTaskKind]
                  : null;
                const isEditing = editingTaskId === task.id;
                const isTracking = trackingTaskId === task.id;
                const assignedCount = task.assignedCount ?? 0;
                const completedCount = task.completedCount ?? 0;
                const pct = assignedCount ? Math.round((completedCount / assignedCount) * 100) : 0;

                return (
                  <View key={task.id} style={styles.taskCard}>
                    <View style={styles.taskTop}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.taskTitle}>{task.title}</Text>
                        <Text style={styles.taskMeta}>
                          {sub.name}
                          {task.className
                            ? ` · ${formatClassDisplayName(task.className, task.classSection)}`
                            : ""}
                          {kindInfo ? ` · ${kindInfo.shortLabel}` : ` · ${task.type}`}
                        </Text>
                        {task.unitNumber || task.lessonNumber || task.lessonTitle ? (
                          <Text style={styles.taskMeta}>
                            {formatLessonMetaLabel({
                              unitNumber: task.unitNumber,
                              unitName: task.unitName,
                              lessonNumber: task.lessonNumber,
                              lessonTitle: task.lessonTitle,
                            })}
                          </Text>
                        ) : null}
                        <Text style={styles.taskMeta}>
                          التنفيذ: {task.executionDate ?? task.dueDate ?? "غير محدد"} · {task.duration} د · الأولوية:{" "}
                          {task.priority}
                          {task.maxScore != null ? ` · الدرجة: ${task.maxScore}` : ""}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.execBadge,
                          {
                            backgroundColor:
                              pub === "published" ? "#E7F8F0" : pub === "draft" ? "#FFF4E5" : "#FFF1F2",
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.execBadgeText,
                            { color: pub === "published" ? green : pub === "draft" ? orange : red },
                          ]}
                        >
                          {PUBLISH_STATUS_LABELS[pub]}
                        </Text>
                      </View>
                    </View>

                    {assignedCount > 0 ? (
                      <View style={styles.progressStrip}>
                        <Text style={styles.progressStripText}>
                          إنجاز الطلاب: {completedCount}/{assignedCount} ({pct}%)
                          {(task.needsReviewCount ?? 0) > 0
                            ? ` · ${task.needsReviewCount} بانتظار التقييم`
                            : ""}
                        </Text>
                      </View>
                    ) : null}

                    {isEditing ? (
                      <View style={styles.editBox}>
                        <TextInput
                          value={editingTitle}
                          onChangeText={setEditingTitle}
                          placeholder="عنوان المهمة"
                          placeholderTextColor={muted}
                          style={styles.input}
                          textAlign="right"
                        />
                        <TextInput
                          value={editingDueDate}
                          onChangeText={setEditingDueDate}
                          placeholder="تاريخ التنفيذ/التسليم (YYYY-MM-DD)"
                          placeholderTextColor={muted}
                          style={styles.input}
                          textAlign="center"
                        />
                        <View style={styles.actionRow}>
                          <Pressable
                            onPress={() => void handleSaveInlineEdit(task.id)}
                            disabled={updateCloudTask.isPending}
                            style={styles.primaryMiniBtn}
                          >
                            <Text style={styles.primaryMiniText}>حفظ وإشعار الطلاب</Text>
                          </Pressable>
                          <Pressable onPress={() => setEditingTaskId(null)} style={styles.outlineMiniBtn}>
                            <Text style={styles.outlineMiniText}>إلغاء</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <View style={styles.actionRow}>
                        <Pressable
                          onPress={() => setTrackingTaskId(isTracking ? null : task.id)}
                          style={styles.primaryMiniBtn}
                        >
                          <Text style={styles.primaryMiniText}>
                            {isTracking ? "إخفاء المتابعة" : "متابعة وتقييم الطلاب"}
                          </Text>
                        </Pressable>
                        {pub !== "published" ? (
                          <Pressable
                            onPress={() => void handleTogglePublish(task.id, "published")}
                            style={[styles.outlineMiniBtn, { borderColor: "#BBF7D0", backgroundColor: "#E7F8F0" }]}
                          >
                            <Text style={[styles.outlineMiniText, { color: green }]}>نشر للطلاب</Text>
                          </Pressable>
                        ) : (
                          <Pressable
                            onPress={() => void handleTogglePublish(task.id, "unpublished")}
                            style={styles.outlineMiniBtn}
                          >
                            <Text style={styles.outlineMiniText}>إلغاء النشر</Text>
                          </Pressable>
                        )}
                        <Pressable
                          onPress={() => {
                            setEditingTaskId(task.id);
                            setEditingTitle(task.title);
                            setEditingDueDate(task.executionDate ?? task.dueDate ?? selectedDate);
                          }}
                          style={styles.outlineMiniBtn}
                        >
                          <Text style={styles.outlineMiniText}>تعديل</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void handleDeleteTask(task.id)}
                          style={[styles.outlineMiniBtn, { borderColor: "#FECACA", backgroundColor: "#FFF1F2" }]}
                        >
                          <Text style={[styles.outlineMiniText, { color: red }]}>حذف</Text>
                        </Pressable>
                      </View>
                    )}

                    {isTracking ? <TeacherTaskTrackingCard taskId={task.id} /> : null}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      ) : null}

      {/* 3) دفتر التحضير الإلكتروني */}
      {activeTab === "prep" ? (
        <TeacherPrepNotebook
          schoolId={activeSchoolId}
          selectedDate={selectedDate}
          onConverted={refreshAll}
        />
      ) : null}

      {/* 4) متابعة المنهج والتقارير */}
      {activeTab === "curriculum" ? (
        <TeacherCurriculumAndAiPanel
          schoolId={activeSchoolId}
          mode="curriculum"
          onSendDraftToComposer={(prefill) => {
            setComposerPrefill(prefill);
            setActiveTab("tasks");
          }}
        />
      ) : null}

      {/* 5) مساعد المعلم الذكي */}
      {activeTab === "ai" ? (
        <TeacherCurriculumAndAiPanel
          schoolId={activeSchoolId}
          mode="ai"
          onSendDraftToComposer={(prefill) => {
            setComposerPrefill(prefill);
            setActiveTab("tasks");
          }}
        />
      ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  mobileStack: { gap: 12 },
  desktopSplitGrid: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 18 },
  desktopMainCol: { flex: 1.65, minWidth: 0, gap: 12 },
  desktopSideCol: { flex: 1, minWidth: 330, maxWidth: 420, gap: 12 },
  schoolRow: { flexDirection: "row-reverse", gap: 8, paddingBottom: 2 },
  schoolChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
  },
  schoolChipActive: { backgroundColor: navy, borderColor: navy },
  schoolChipText: { fontSize: 12, fontWeight: "700", color: navy },
  schoolChipTextActive: { color: "#fff" },
  heroCard: {
    backgroundColor: navy,
    borderRadius: 20,
    padding: 16,
    gap: 12,
  },
  heroTop: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  heroEyebrow: { fontSize: 11, fontWeight: "700", color: "#9CC7FF", textAlign: "right" },
  heroTitle: { fontSize: 17, fontWeight: "800", color: "#fff", textAlign: "right", marginTop: 2 },
  heroSub: { fontSize: 12, color: "#D6E6FF", textAlign: "right", marginTop: 2 },
  heroBadge: {
    backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(156,199,255,0.28)",
  },
  heroBadgeNum: { fontSize: 17, fontWeight: "800", color: "#fff" },
  heroBadgeLbl: { fontSize: 10, color: "#CFE2FF", fontWeight: "700" },
  kpiGrid: { flexDirection: "row-reverse", gap: 8 },
  kpiTile: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.09)",
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: "center",
  },
  kpiTileNum: { fontSize: 16, fontWeight: "800", color: "#fff" },
  kpiTileLbl: { fontSize: 10, color: "#CFE2FF", fontWeight: "700", marginTop: 2, textAlign: "center" },
  tabsRow: { flexDirection: "row-reverse", gap: 8, paddingVertical: 2 },
  tabChip: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  tabChipActive: { backgroundColor: navy, borderColor: navy },
  tabChipText: { fontSize: 12, fontWeight: "800", color: navy },
  tabChipTextActive: { color: "#fff" },
  sectionCard: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 10,
  },
  sectionHeader: { flexDirection: "row-reverse", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  sectionTitle: { fontSize: 15, fontWeight: "800", color: navy, textAlign: "right" },
  sectionSub: { fontSize: 12, color: muted, textAlign: "right", marginTop: 2, lineHeight: 18 },
  switchWrap: {
    flexDirection: "row-reverse",
    backgroundColor: "#EEF4FB",
    borderRadius: 10,
    padding: 3,
    gap: 3,
  },
  switchBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  switchBtnActive: { backgroundColor: navy },
  switchText: { fontSize: 11, fontWeight: "700", color: navy },
  switchTextActive: { color: "#fff" },
  emptyText: { fontSize: 12, color: muted, textAlign: "center", paddingVertical: 14 },
  slotCard: {
    backgroundColor: "#F8FBFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#E1EAF4",
  },
  slotCardActive: { borderColor: skyText, backgroundColor: "#EEF6FF" },
  slotRow: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  periodPill: {
    width: 68,
    backgroundColor: "#EAF3FF",
    borderRadius: 10,
    paddingVertical: 7,
    alignItems: "center",
  },
  periodNum: { fontSize: 13, fontWeight: "800", color: navy },
  periodTime: { fontSize: 10, color: skyText, fontWeight: "700" },
  slotSubject: { fontSize: 14, fontWeight: "800", color: navy, textAlign: "right" },
  slotMeta: { fontSize: 11, color: muted, textAlign: "right", marginTop: 2 },
  slotLesson: { fontSize: 12, color: ink, textAlign: "right", marginTop: 3, fontWeight: "600" },
  execBadge: { borderRadius: 9, paddingHorizontal: 8, paddingVertical: 4 },
  execBadgeText: { fontSize: 10, fontWeight: "800" },
  weekDayBlock: {
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 6,
  },
  weekDayTitle: { fontSize: 13, fontWeight: "800", color: navy, textAlign: "right" },
  weekEmpty: { fontSize: 11, color: muted, textAlign: "right" },
  weekSlotLine: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#fff",
    borderRadius: 9,
    padding: 8,
    borderWidth: 1,
    borderColor: "#E6EEF8",
    gap: 8,
  },
  weekSlotText: { fontSize: 12, fontWeight: "700", color: ink, flex: 1, textAlign: "right" },
  filterRow: { flexDirection: "row-reverse", gap: 6 },
  filterPill: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: "#F2F6FC",
    borderWidth: 1,
    borderColor: "#DCE7F5",
  },
  filterPillActive: { backgroundColor: navy, borderColor: navy },
  filterPillText: { fontSize: 11, fontWeight: "700", color: ink },
  filterPillTextActive: { color: "#fff" },
  actionBanner: {
    backgroundColor: "#EAF3FF",
    color: navy,
    fontSize: 12,
    fontWeight: "700",
    padding: 10,
    borderRadius: 10,
    textAlign: "right",
  },
  taskCard: {
    backgroundColor: "#F8FBFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 8,
  },
  taskTop: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  taskTitle: { fontSize: 14, fontWeight: "800", color: navy, textAlign: "right" },
  taskMeta: { fontSize: 11, color: muted, textAlign: "right", marginTop: 2 },
  progressStrip: {
    backgroundColor: "#EAF3FF",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  progressStripText: { fontSize: 11, fontWeight: "800", color: skyText, textAlign: "right" },
  editBox: { gap: 6 },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: ink,
  },
  actionRow: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6 },
  primaryMiniBtn: {
    backgroundColor: navy,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  primaryMiniText: { fontSize: 11, fontWeight: "800", color: "#fff" },
  outlineMiniBtn: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#CBD8EA",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  outlineMiniText: { fontSize: 11, fontWeight: "700", color: navy },
});
