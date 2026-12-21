import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";

import {
  AdminActionsAndAnnouncementsPanel,
  AdminSmartAiAssistantPanel,
} from "@/components/admin-operations-panels";
import { AdminUserManagementCenter } from "@/components/admin-user-management";
import { ReportPrintButton } from "@/components/report-print-button";
import { SelectDropdown } from "@/components/select-dropdown";
import { SmartCalendarBar } from "@/components/smart-calendar-bar";
import { trpc } from "@/lib/trpc";
import {
  ADMIN_SUB_ROLE_LABEL_MAP,
  type AdminSubRole,
} from "@/shared/admin-dashboard";
import {
  ATTENDANCE_STATUS_LABELS,
  formatClassDisplayName,
  type AttendanceStatus,
} from "@/shared/learning";
import { toLocalDateKey } from "@/shared/student-calendar";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

type CommandTab = "overview" | "users" | "teachers" | "students" | "tasks_exams" | "actions" | "ai";

export function AdminCommandCenter() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWideDesktop = width >= 1024;
  const todayKey = useMemo(() => toLocalDateKey(new Date()), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CommandTab>("overview");
  const [filterClassId, setFilterClassId] = useState<string | null>(null);
  const [filterSubjectId, setFilterSubjectId] = useState<string | null>(null);
  const [filterTeacherId, setFilterTeacherId] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [alertFeedback, setAlertFeedback] = useState<string | null>(null);

  const schoolsQuery = trpc.school.managedSchools.useQuery(undefined, { retry: false });
  const activeSchoolId = schoolId ?? schoolsQuery.data?.[0]?.id ?? null;

  const overviewQuery = trpc.adminCommand.overview.useQuery(
    {
      schoolId: activeSchoolId!,
      date: selectedDate,
      classId: filterClassId ?? undefined,
      subjectId: filterSubjectId ?? undefined,
      teacherId: filterTeacherId ?? undefined,
    },
    { enabled: Boolean(activeSchoolId), retry: false },
  );

  const teachersQuery = trpc.adminCommand.teachersAndCurriculum.useQuery(
    {
      schoolId: activeSchoolId!,
      classId: filterClassId ?? undefined,
      subjectId: filterSubjectId ?? undefined,
      teacherId: filterTeacherId ?? undefined,
    },
    { enabled: Boolean(activeSchoolId) && activeTab === "teachers", retry: false },
  );

  const studentsQuery = trpc.adminCommand.studentsAndParents.useQuery(
    { schoolId: activeSchoolId!, classId: filterClassId ?? undefined },
    { enabled: Boolean(activeSchoolId) && activeTab === "students", retry: false },
  );

  const hubQuery = trpc.adminCommand.tasksAndExams.useQuery(
    {
      schoolId: activeSchoolId!,
      classId: filterClassId ?? undefined,
      subjectId: filterSubjectId ?? undefined,
      teacherId: filterTeacherId ?? undefined,
    },
    { enabled: Boolean(activeSchoolId) && activeTab === "tasks_exams", retry: false },
  );

  const createActionMutation = trpc.adminCommand.createAction.useMutation();
  const schoolLiveQuery = trpc.liveClassroom.listForTeacher.useQuery(undefined, {
    enabled: Boolean(activeSchoolId),
    retry: false,
  });
  const activeLiveSessionsCount = (schoolLiveQuery.data ?? []).filter(
    (s) => s.schoolId === activeSchoolId && s.status === "live",
  ).length;

  const calendarItems = useMemo(() => {
    const markers = overviewQuery.data?.calendarMarkers ?? [];
    const items: {
      id: string;
      subjectId: string;
      title: string;
      priority: "عالية" | "متوسطة";
      type: "واجب" | "امتحان";
      status: "not_started";
      dueDate: string;
      day: string;
      duration: number;
      isOverdue: boolean;
    }[] = [];
    for (const m of markers) {
      if (m.taskCount > 0) {
        items.push({
          id: `adm-task-${m.dateKey}`,
          subjectId: "school",
          title: `${m.taskCount} مهام`,
          priority: "متوسطة",
          type: "واجب",
          status: "not_started",
          dueDate: m.dateKey,
          day: m.dateKey === todayKey ? "اليوم" : m.dateKey,
          duration: 30,
          isOverdue: m.overdueCount > 0,
        });
      }
      if (m.examCount > 0) {
        items.push({
          id: `adm-exam-${m.dateKey}`,
          subjectId: "exam",
          title: `${m.examCount} اختبارات`,
          priority: "عالية",
          type: "امتحان",
          status: "not_started",
          dueDate: m.dateKey,
          day: m.dateKey === todayKey ? "اليوم" : m.dateKey,
          duration: 30,
          isOverdue: false,
        });
      }
    }
    return items;
  }, [overviewQuery.data?.calendarMarkers, todayKey]);

  if (schoolsQuery.isLoading) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyText}>جارٍ تحميل مركز قيادة إدارة المدرسة...</Text>
      </View>
    );
  }

  if (!activeSchoolId) {
    return (
      <View style={styles.emptyCard}>
        <MaterialIcons name="admin-panel-settings" size={28} color={skyText} />
        <Text style={styles.emptyTitle}>لم يتم إعداد مدرسة لحساب الإدارة بعد</Text>
        <Pressable onPress={() => router.push("/admin" as Href)} style={styles.primaryBtn}>
          <Text style={styles.primaryBtnText}>فتح إعدادات المدرسة وإضافة الصفوف</Text>
        </Pressable>
      </View>
    );
  }

  const ov = overviewQuery.data;
  const kpis = ov?.kpis;
  const subRoleLabel =
    ADMIN_SUB_ROLE_LABEL_MAP[(ov?.subRole as AdminSubRole) ?? "principal"] ?? "مدير المدرسة";
  const activeFilterCount =
    (filterClassId ? 1 : 0) + (filterSubjectId ? 1 : 0) + (filterTeacherId ? 1 : 0);
  const useDesktopSplit = isWideDesktop && activeTab !== "users";

  return (
    <View style={styles.container}>
      {/* اختيار المدرسة عند إدارة أكثر من مدرسة */}
      {(schoolsQuery.data?.length ?? 0) > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
          {schoolsQuery.data!.map((s) => (
            <Pressable
              key={s.id}
              onPress={() => {
                setSchoolId(s.id);
                setFilterClassId(null);
                setFilterSubjectId(null);
                setFilterTeacherId(null);
              }}
              style={[styles.schoolChip, activeSchoolId === s.id && styles.schoolChipActive]}
            >
              <Text style={[styles.schoolChipText, activeSchoolId === s.id && styles.schoolChipTextActive]}>
                {s.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {/* التقويم الإداري الذكي */}
      <SmartCalendarBar
        selectedDate={selectedDate}
        todayKey={todayKey}
        tasks={calendarItems}
        onSelectDate={(d) => setSelectedDate(d)}
      />

      {/* تخطيط عمودين احترافي لإدارة المدرسة على سطح المكتب (يتوسع لعرض كامل تلقائياً عند فتح جداول المستخدمين) */}
      <View style={useDesktopSplit ? styles.desktopSplitGrid : styles.mobileStack}>
        <View style={useDesktopSplit ? styles.desktopSideCol : styles.mobileStack}>
          {/* لوحة القيادة الإدارية الرئيسية (12 مؤشراً تفاعلياً حقيقياً) */}
          <View style={[styles.heroCard, { borderTopWidth: 4, borderTopColor: "#F5C451" }]}>
        <View style={styles.heroTop}>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroEyebrow}>مركز قيادة إدارة المدرسة · {subRoleLabel}</Text>
            <Text style={styles.heroTitle}>
              {schoolsQuery.data?.find((s) => s.id === activeSchoolId)?.name ?? "المدرسة"}
            </Text>
            <Text style={styles.heroSub}>
              التاريخ: {selectedDate} · {kpis?.classesCount ?? 0} صفوف · {kpis?.studentsCount ?? 0} طالب ·{" "}
              {kpis?.teachersCount ?? 0} معلم · {kpis?.parentsCount ?? 0} ولي أمر
            </Text>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", marginTop: 8 }}>
              <ReportPrintButton
                label="تصدير التقرير الإداري PDF"
                buildSpec={() => ({
                  title: "التقرير الإشرافي الإداري للمدرسة",
                  subtitle: `تقرير الحالة اليومية للتنفيذ والمهام والتنبيهات لتاريخ ${selectedDate}`,
                  organizationName: schoolsQuery.data?.find((s) => s.id === activeSchoolId)?.name ?? "المدرسة",
                  badgeText: subRoleLabel,
                  issuedDate: selectedDate,
                  kpis: [
                    { label: "الطلاب", value: kpis?.studentsCount ?? 0 },
                    { label: "المعلمون", value: kpis?.teachersCount ?? 0 },
                    { label: "الحصص المنفذة", value: `${kpis?.executedPeriodsToday ?? 0}/${kpis?.scheduledPeriodsToday ?? 0}` },
                    { label: "الواجبات المنشورة", value: kpis?.publishedTasksCount ?? 0 },
                    { label: "المهام المتأخرة", value: kpis?.overdueTasksCount ?? 0 },
                    { label: "التنبيهات الإدارية", value: kpis?.alertsCount ?? 0 },
                  ],
                  tables: [
                    {
                      title: "التنبيهات الإدارية النشطة",
                      columns: ["التنبيه", "التفاصيل", "الأولوية"],
                      rows: (ov?.alerts ?? []).map((a) => [a.title, a.description, a.severity]),
                      emptyText: "لا توجد تنبيهات إدارية معلّقة في هذا التاريخ.",
                    },
                  ],
                })}
              />
            </View>
          </View>
          <Pressable
            onPress={() => setShowFilters((v) => !v)}
            style={styles.filterHeroBtn}
            accessibilityRole="button"
          >
            <MaterialIcons name="tune" size={18} color="#fff" />
            <Text style={styles.filterHeroText}>
              {activeFilterCount > 0 ? `تصفية (${activeFilterCount})` : "تصفية"}
            </Text>
          </Pressable>
        </View>

        <View style={styles.kpiGrid}>
          <Pressable onPress={() => setActiveTab("overview")} style={styles.kpiTile}>
            <Text style={styles.kpiVal}>
              {kpis?.executedPeriodsToday ?? 0}/{kpis?.scheduledPeriodsToday ?? 0}
            </Text>
            <Text style={styles.kpiLbl}>حصص منفّذة</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("overview")} style={styles.kpiTile}>
            <Text style={[styles.kpiVal, { color: "#FCD34D" }]}>{kpis?.notUpdatedPeriodsToday ?? 0}</Text>
            <Text style={styles.kpiLbl}>لم تُحدَّث</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("teachers")} style={styles.kpiTile}>
            <Text style={[styles.kpiVal, { color: "#86EFAC" }]}>{kpis?.recordedLessonsCount ?? 0}</Text>
            <Text style={styles.kpiLbl}>دروس مسجلة</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("tasks_exams")} style={styles.kpiTile}>
            <Text style={[styles.kpiVal, { color: "#93C5FD" }]}>{kpis?.publishedTasksCount ?? 0}</Text>
            <Text style={styles.kpiLbl}>واجبات منشورة</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("tasks_exams")} style={styles.kpiTile}>
            <Text style={[styles.kpiVal, { color: "#A7F3D0" }]}>{kpis?.upcomingExamsCount ?? 0}</Text>
            <Text style={styles.kpiLbl}>اختبارات قادمة</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("students")} style={styles.kpiTile}>
            <Text style={[styles.kpiVal, { color: (kpis?.overdueTasksCount ?? 0) > 0 ? "#FCA5A5" : "#CFE2FF" }]}>
              {kpis?.overdueTasksCount ?? 0}
            </Text>
            <Text style={styles.kpiLbl}>مهام متأخرة</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("overview")} style={styles.kpiTile}>
            <Text style={[styles.kpiVal, { color: (kpis?.alertsCount ?? 0) > 0 ? "#FCD34D" : "#86EFAC" }]}>
              {kpis?.alertsCount ?? 0}
            </Text>
            <Text style={styles.kpiLbl}>تنبيهات إدارية</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("actions")} style={styles.kpiTile}>
            <Text style={styles.kpiVal}>{kpis?.openActionsCount ?? 0}</Text>
            <Text style={styles.kpiLbl}>إجراءات مفتوحة</Text>
          </Pressable>
        </View>

        <View style={styles.quickLinksRow}>
          <Pressable onPress={() => router.push("/live" as Href)} style={styles.quickLinkBtn}>
            <MaterialIcons name="cast-for-education" size={14} color="#F5C451" />
            <Text style={styles.quickLinkText}>
              متابعة الفصول المباشرة ({activeLiveSessionsCount} جارية الآن)
            </Text>
          </Pressable>
          <Pressable onPress={() => router.push("/admin" as Href)} style={styles.quickLinkBtn}>
            <MaterialIcons name="settings" size={14} color="#CFE2FF" />
            <Text style={styles.quickLinkText}>إعداد الصفوف والجداول والتقارير CSV</Text>
          </Pressable>
        </View>
      </View>

      {/* شريط التصفية الإدارية */}
      {showFilters && ov ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>تصفية مؤشرات المدرسة</Text>
          <SelectDropdown
            label="الصف والشعبة"
            placeholder="كل الصفوف"
            searchable
            value={filterClassId ?? "__all__"}
            onChange={(v) => setFilterClassId(v === "__all__" ? null : v)}
            options={[
              { value: "__all__", label: "كل الصفوف" },
              ...ov.filters.classes.map((c) => ({
                value: c.id,
                label: formatClassDisplayName(c.name, c.section),
              })),
            ]}
          />
          <SelectDropdown
            label="المادة الدراسية"
            placeholder="كل المواد"
            searchable
            value={filterSubjectId ?? "__all__"}
            onChange={(v) => setFilterSubjectId(v === "__all__" ? null : v)}
            options={[
              { value: "__all__", label: "كل المواد" },
              ...ov.filters.subjects.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
          <SelectDropdown
            label="المعلم"
            placeholder="كل المعلمين"
            searchable
            value={filterTeacherId ?? "__all__"}
            onChange={(v) => setFilterTeacherId(v === "__all__" ? null : v)}
            options={[
              { value: "__all__", label: "كل المعلمين" },
              ...ov.filters.teachers.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
          {activeFilterCount > 0 ? (
            <Pressable
              onPress={() => {
                setFilterClassId(null);
                setFilterSubjectId(null);
                setFilterTeacherId(null);
              }}
              style={styles.outlineMiniBtn}
            >
              <Text style={styles.outlineMiniText}>إعادة ضبط جميع الفلاتر</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
        </View>

        <View style={useDesktopSplit ? styles.desktopMainCol : styles.mobileStack}>
          {/* تبويبات مركز القيادة */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
        {(
          [
            { id: "overview", label: "اليوم والتنبيهات", icon: "dashboard" },
            { id: "users", label: "المستخدمون والصلاحيات", icon: "manage-accounts" },
            { id: "teachers", label: "المعلمون والمنهج", icon: "school" },
            { id: "students", label: "الطلاب وأولياء الأمور", icon: "groups" },
            { id: "tasks_exams", label: "المهام والاختبارات", icon: "assignment" },
            { id: "actions", label: "الإجراءات والإعلانات", icon: "campaign" },
            { id: "ai", label: "المساعد الإداري AI", icon: "auto-awesome" },
          ] as const
        ).map((tab) => (
          <Pressable
            key={tab.id}
            onPress={() => setActiveTab(tab.id)}
            style={[styles.tabChip, activeTab === tab.id && styles.tabChipActive]}
          >
            <MaterialIcons name={tab.icon} size={15} color={activeTab === tab.id ? "#fff" : navy} />
            <Text style={[styles.tabChipText, activeTab === tab.id && styles.tabChipTextActive]}>
              {tab.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {/* 1) ملخص اليوم + الحصص + الغياب + مركز التنبيهات */}
      {activeTab === "overview" && ov ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>مركز التنبيهات الإدارية ({ov.alerts.length})</Text>
            {alertFeedback ? <Text style={styles.successBanner}>{alertFeedback}</Text> : null}
            {!ov.alerts.length ? (
              <Text style={styles.emptyText}>لا توجد تنبيهات إدارية عاجلة في هذا التاريخ.</Text>
            ) : (
              ov.alerts.map((al) => (
                <View key={al.id} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>{al.title}</Text>
                    <View
                      style={[
                        styles.badge,
                        {
                          backgroundColor:
                            al.severity === "critical" || al.severity === "high"
                              ? "#FFF1F2"
                              : al.severity === "medium"
                                ? "#FFF4E5"
                                : "#EAF3FF",
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.badgeText,
                          {
                            color:
                              al.severity === "critical" || al.severity === "high"
                                ? red
                                : al.severity === "medium"
                                  ? orange
                                  : skyText,
                          },
                        ]}
                      >
                        {al.severity === "critical"
                          ? "حرج"
                          : al.severity === "high"
                            ? "عالٍ"
                            : al.severity === "medium"
                              ? "متوسط"
                              : "معلومة"}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.itemMeta}>المعني: {al.targetLabel}</Text>
                  <Text style={styles.itemBody}>{al.description}</Text>
                  <Text style={[styles.itemMeta, { color: skyText }]}>
                    الإجراء المقترح: {al.suggestedAction}
                  </Text>
                  <Pressable
                    onPress={async () => {
                      await createActionMutation.mutateAsync({
                        schoolId: activeSchoolId,
                        alertType: al.alertType,
                        severity: al.severity,
                        title: al.title,
                        description: al.description,
                        targetType: al.targetType,
                        targetId: al.targetId,
                        targetLabel: al.targetLabel,
                        requiredAction: al.suggestedAction,
                      });
                      setAlertFeedback(`تم تحويل التنبيه «${al.title}» إلى إجراء متابعة إداري موثّق.`);
                      await overviewQuery.refetch();
                    }}
                    style={[styles.outlineMiniBtn, { alignSelf: "flex-end", marginTop: 4 }]}
                  >
                    <Text style={styles.outlineMiniText}>فتح إجراء متابعة</Text>
                  </Pressable>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              جدول وحالة تنفيذ حصص المدرسة ({selectedDate} · {ov.periods.length} حصص)
            </Text>
            <Text style={styles.cardSub}>
              يميّز النظام بدقة بين الحصة المنفّذة والحصة الملغاة والحصة التي لم تُحدَّث حالتها بعد.
            </Text>
            {!ov.periods.length ? (
              <Text style={styles.emptyText}>لا توجد حصص مجدولة في هذا التاريخ.</Text>
            ) : (
              ov.periods.map((p) => (
                <View key={p.slotId} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>
                      ح{p.periodNumber} ({p.startTime}–{p.endTime}) · {p.subjectName}
                    </Text>
                    <View style={[styles.badge, { backgroundColor: p.adminStateBg }]}>
                      <Text style={[styles.badgeText, { color: p.adminStateColor }]}>
                        {p.adminStateLabel}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.itemMeta}>
                    {formatClassDisplayName(p.className, p.section)} · المعلم: {p.teacherName}
                    {p.room ? ` · ${p.room}` : ""}
                  </Text>
                  {p.lessonTitle ? (
                    <Text style={styles.itemBody}>الدرس: {p.lessonTitle}</Text>
                  ) : null}
                </View>
              ))
            )}
          </View>

          {ov.absencesToday.length > 0 ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>حالات الغياب والتأخر المسجلة ({ov.absencesToday.length})</Text>
              {ov.absencesToday.map((a, i) => (
                <View key={`${a.studentId}-${i}`} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>
                      {a.studentName} — {a.className}
                    </Text>
                    <Text style={[styles.badgeText, { color: a.status === "absent" ? red : orange }]}>
                      {ATTENDANCE_STATUS_LABELS[a.status as AttendanceStatus] ?? a.status}
                    </Text>
                  </View>
                  <Text style={styles.itemMeta}>
                    ح{a.periodNumber} · {a.subjectName}
                    {a.note ? ` · ${a.note}` : ""}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </>
      ) : null}

      {/* 1.5) مركز إدارة المستخدمين والهوية والصلاحيات */}
      {activeTab === "users" ? <AdminUserManagementCenter schoolId={activeSchoolId} /> : null}

      {/* 2) متابعة المعلمين وتنفيذ المنهج */}
      {activeTab === "teachers" ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>متابعة أداء المعلمين ({teachersQuery.data?.teachers.length ?? 0})</Text>
            {teachersQuery.isLoading ? (
              <Text style={styles.emptyText}>جارٍ تحميل بيانات المعلمين...</Text>
            ) : !(teachersQuery.data?.teachers.length ?? 0) ? (
              <Text style={styles.emptyText}>لا يوجد معلمون نشطون مطابقون للتصفية.</Text>
            ) : (
              teachersQuery.data!.teachers.map((t) => (
                <View key={t.teacherId} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>{t.teacherName}</Text>
                    <View style={[styles.badge, { backgroundColor: "#EAF3FF" }]}>
                      <Text style={[styles.badgeText, { color: skyText }]}>
                        الخطة {t.planExecutionPercent}%
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.itemMeta}>
                    المواد: {t.subjectsList.length ? t.subjectsList.join("، ") : "—"} · الفصول:{" "}
                    {t.classesList.length ? t.classesList.join("، ") : "—"}
                  </Text>
                  <Text style={styles.itemBody}>
                    حصص أسبوعية: {t.weeklyPeriods} · دروس منفّذة: {t.executedLessons} · جزئي: {t.partialLessons} · تحضير إلكتروني:{" "}
                    {t.prepsCount}
                  </Text>
                  <Text style={styles.itemMeta}>
                    واجبات منشورة: {t.publishedTasks} · تقييمات/تصحيح: {t.gradedSubmissions} · اختبارات: {t.examsCreated}
                    {t.openNotesCount > 0 ? ` · ${t.openNotesCount} ملاحظات مفتوحة` : ""}
                  </Text>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>متابعة تنفيذ المنهج الدراسي</Text>
            {!(teachersQuery.data?.curriculum.length ?? 0) ? (
              <Text style={styles.emptyText}>لا توجد مقررات مسندة مطابقة للتصفية.</Text>
            ) : (
              teachersQuery.data!.curriculum.map((c) => (
                <View key={`${c.classId}-${c.subjectId}-${c.teacherId}`} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>
                      {c.subjectName} — {formatClassDisplayName(c.className, c.section)}
                    </Text>
                    <Text style={[styles.badgeText, { color: c.paceStatus === "behind" ? red : green }]}>
                      {c.completionPercent}%
                    </Text>
                  </View>
                  <Text style={styles.itemMeta}>
                    المعلم: {c.teacherName} · منفّذ: {c.fullyTaughtCount} · متبقٍ تقديري: {c.remainingEstimated}
                    {c.lastLessonDate ? ` · آخر تنفيذ: ${c.lastLessonDate}` : ""}
                  </Text>
                  <View style={styles.track}>
                    <View
                      style={[
                        styles.fill,
                        {
                          width: `${Math.max(c.completionPercent, 4)}%`,
                          backgroundColor:
                            c.paceStatus === "behind" ? red : c.paceStatus === "slightly_behind" ? orange : green,
                        },
                      ]}
                    />
                  </View>
                  {c.paceAlert ? <Text style={[styles.itemMeta, { color: red }]}>{c.paceAlert}</Text> : null}
                </View>
              ))
            )}
          </View>
        </>
      ) : null}

      {/* 3) متابعة الطلاب وأولياء الأمور */}
      {activeTab === "students" ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              متابعة أداء الطلاب ({studentsQuery.data?.students.length ?? 0} · يحتاجون دعماً:{" "}
              {studentsQuery.data?.supportCount ?? 0})
            </Text>
            {studentsQuery.isLoading ? (
              <Text style={styles.emptyText}>جارٍ تحميل بيانات الطلاب...</Text>
            ) : !(studentsQuery.data?.students.length ?? 0) ? (
              <Text style={styles.emptyText}>لا يوجد طلاب مطابقون للتصفية.</Text>
            ) : (
              studentsQuery.data!.students.map((s) => (
                <View key={s.studentId} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>{s.studentName}</Text>
                    <View
                      style={[
                        styles.badge,
                        { backgroundColor: s.needsSupport ? "#FFF4E5" : "#E7F8F0" },
                      ]}
                    >
                      <Text style={[styles.badgeText, { color: s.needsSupport ? orange : green }]}>
                        {s.needsSupport ? "يحتاج دعماً مبكراً" : `إنجاز ${s.completionRate}%`}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.itemMeta}>
                    {s.className ? formatClassDisplayName(s.className, s.section) : "غير مسكن بصف"} · واجبات{" "}
                    {s.completedTasks}/{s.totalTasks} · متأخرة: {s.overdueTasks} · غياب (14ي): {s.absences14d}
                    {s.avgExamPercent !== null ? ` · اختبارات: ${s.avgExamPercent}%` : ""}
                  </Text>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              مشاركة أولياء الأمور ({studentsQuery.data?.parents.length ?? 0} مرتبط · نشطون:{" "}
              {studentsQuery.data?.activeParentsCount ?? 0})
            </Text>
            {!(studentsQuery.data?.parents.length ?? 0) ? (
              <Text style={styles.emptyText}>لا توجد حسابات أولياء أمور مرتبطة بالمدرسة بعد.</Text>
            ) : (
              studentsQuery.data!.parents.map((p) => (
                <View key={p.parentId} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>{p.parentName}</Text>
                    <View
                      style={[
                        styles.badge,
                        { backgroundColor: p.recentlyActive ? "#E7F8F0" : "#EEF3F9" },
                      ]}
                    >
                      <Text style={[styles.badgeText, { color: p.recentlyActive ? green : muted }]}>
                        {p.recentlyActive ? "نشط مؤخراً" : "غير نشط مؤخراً"}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.itemMeta}>
                    الأبناء: {p.childrenNames.join("، ")} · ملاحظات معلمين: {p.feedbackCount}
                    {p.childrenOverdue > 0 ? ` · ${p.childrenOverdue} مهام متأخرة` : ""}
                  </Text>
                </View>
              ))
            )}
          </View>
        </>
      ) : null}

      {/* 4) مركز المهام والاختبارات */}
      {activeTab === "tasks_exams" ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>إشراف الاختبارات والنتائج المعتمدة ({hubQuery.data?.exams.length ?? 0})</Text>
            <Text style={styles.cardSub}>
              تُعرض المتوسطات من المحاولات المصححة والمعتمدة فقط، مع توضيح المحاولات بانتظار التصحيح.
            </Text>
            {!(hubQuery.data?.exams.length ?? 0) ? (
              <Text style={styles.emptyText}>لا توجد اختبارات مسجلة في المدرسة بعد.</Text>
            ) : (
              hubQuery.data!.exams.map((ex) => (
                <View key={ex.id} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>{ex.title}</Text>
                    <View style={[styles.badge, { backgroundColor: "#EAF3FF" }]}>
                      <Text style={[styles.badgeText, { color: skyText }]}>
                        {ex.approvedAvgPercent !== null ? `المتوسط ${ex.approvedAvgPercent}%` : "بانتظار الاعتماد"}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.itemMeta}>
                    {ex.subjectName} · {formatClassDisplayName(ex.className, ex.section)} · المعلم: {ex.teacherName}
                  </Text>
                  <Text style={styles.itemMeta}>
                    المشاركة: {ex.submittedCount}/{ex.targetStudents} ({ex.participationRate}%) · مصحح: {ex.gradedCount}
                    {ex.pendingGradingCount > 0 ? ` · بانتظار التصحيح: ${ex.pendingGradingCount}` : ""}
                  </Text>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>مركز المهام والواجبات في المدرسة ({hubQuery.data?.tasks.length ?? 0})</Text>
            {!(hubQuery.data?.tasks.length ?? 0) ? (
              <Text style={styles.emptyText}>لا توجد مهام مطابقة للتصفية.</Text>
            ) : (
              hubQuery.data!.tasks.slice(0, 20).map((t) => (
                <View key={t.id} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>{t.title}</Text>
                    <Text style={[styles.badgeText, { color: t.overdueCount > 0 ? red : green }]}>
                      {t.completedCount}/{t.assignedCount} إنجاز
                    </Text>
                  </View>
                  <Text style={styles.itemMeta}>
                    {t.subjectName ?? "عام"} ·{" "}
                    {t.className ? formatClassDisplayName(t.className, t.section) : "—"} · المعلم: {t.teacherName} ·{" "}
                    {t.executionDate ?? "—"}
                  </Text>
                </View>
              ))
            )}
          </View>
        </>
      ) : null}

      {/* 5) الإجراءات الإدارية والإعلانات */}
      {activeTab === "actions" ? (
        <AdminActionsAndAnnouncementsPanel
          schoolId={activeSchoolId}
          classes={ov?.filters.classes ?? []}
          onChanged={() => void overviewQuery.refetch()}
        />
      ) : null}

      {/* 6) المساعد الإداري الذكي */}
      {activeTab === "ai" ? (
        <AdminSmartAiAssistantPanel schoolId={activeSchoolId} selectedDate={selectedDate} />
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
  desktopMainCol: { flex: 1.7, minWidth: 0, gap: 12 },
  desktopSideCol: { flex: 1, minWidth: 330, maxWidth: 420, gap: 12 },
  rowGap: { flexDirection: "row-reverse", gap: 8, paddingVertical: 2 },
  schoolChip: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  schoolChipActive: { backgroundColor: navy, borderColor: navy },
  schoolChipText: { fontSize: 12, fontWeight: "700", color: navy },
  schoolChipTextActive: { color: "#fff" },
  heroCard: { backgroundColor: navy, borderRadius: 20, padding: 16, gap: 12 },
  heroTop: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 10 },
  heroEyebrow: { fontSize: 11, fontWeight: "700", color: "#9CC7FF", textAlign: "right" },
  heroTitle: { fontSize: 18, fontWeight: "800", color: "#fff", textAlign: "right", marginTop: 2 },
  heroSub: { fontSize: 11, color: "#D6E6FF", textAlign: "right", marginTop: 3 },
  filterHeroBtn: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(255,255,255,0.14)",
    borderRadius: 11,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  filterHeroText: { fontSize: 11, fontWeight: "800", color: "#fff" },
  kpiGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 7 },
  kpiTile: {
    width: "23%",
    backgroundColor: "rgba(255,255,255,0.09)",
    borderRadius: 12,
    paddingVertical: 9,
    paddingHorizontal: 4,
    alignItems: "center",
  },
  kpiVal: { fontSize: 15, fontWeight: "800", color: "#fff" },
  kpiLbl: { fontSize: 10, color: "#CFE2FF", fontWeight: "700", marginTop: 2, textAlign: "center" },
  quickLinksRow: { flexDirection: "row-reverse", justifyContent: "flex-start" },
  quickLinkBtn: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(255,255,255,0.1)",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  quickLinkText: { fontSize: 11, fontWeight: "700", color: "#CFE2FF" },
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
  card: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 9,
  },
  cardTitle: { fontSize: 15, fontWeight: "800", color: navy, textAlign: "right" },
  cardSub: { fontSize: 12, color: muted, textAlign: "right", lineHeight: 18 },
  itemCard: {
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 4,
  },
  itemTop: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", gap: 8 },
  itemTitle: { fontSize: 13, fontWeight: "800", color: navy, flex: 1, textAlign: "right" },
  itemMeta: { fontSize: 11, color: muted, textAlign: "right" },
  itemBody: { fontSize: 12, color: ink, textAlign: "right", lineHeight: 18 },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  track: { height: 7, backgroundColor: "#E2ECF8", borderRadius: 99, overflow: "hidden", marginTop: 3 },
  fill: { height: 7, borderRadius: 99 },
  outlineMiniBtn: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#CBD8EA",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: "center",
  },
  outlineMiniText: { fontSize: 11, fontWeight: "700", color: navy },
  successBanner: {
    backgroundColor: "#E7F8F0",
    color: green,
    fontSize: 12,
    fontWeight: "700",
    padding: 9,
    borderRadius: 9,
    textAlign: "right",
  },
  emptyCard: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    alignItems: "center",
    gap: 8,
  },
  emptyTitle: { fontSize: 15, fontWeight: "800", color: navy, textAlign: "center" },
  emptyText: { fontSize: 12, color: muted, textAlign: "center", paddingVertical: 8 },
  primaryBtn: { backgroundColor: navy, borderRadius: 11, paddingHorizontal: 14, paddingVertical: 10 },
  primaryBtnText: { fontSize: 12, fontWeight: "800", color: "#fff" },
});
