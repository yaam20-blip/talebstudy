import { MaterialIcons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";

import { ParentLiveClassesPanel } from "@/components/live-classroom-enterprise-panels";
import { ReportPrintButton } from "@/components/report-print-button";
import { SmartCalendarBar } from "@/components/smart-calendar-bar";
import { trpc } from "@/lib/trpc";
import {
  ATTENDANCE_STATUS_LABELS,
  formatClassDisplayName,
  formatLessonMetaLabel,
  type AttendanceStatus,
} from "@/shared/learning";
import { toLocalDateKey } from "@/shared/student-calendar";
import {
  LESSON_EXECUTION_LABEL_MAP,
  type LessonExecutionState,
} from "@/shared/teacher-dashboard";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

type ParentTab = "today" | "weekly" | "exams" | "notes" | "attendance";

function attendanceColor(status: AttendanceStatus) {
  if (status === "present") return green;
  if (status === "late") return orange;
  if (status === "excused") return skyText;
  return red;
}

export function ParentSmartWorkspace() {
  const { width } = useWindowDimensions();
  const isWideDesktop = width >= 1024;
  const todayKey = useMemo(() => toLocalDateKey(new Date()), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ParentTab>("today");

  const dashboardQuery = trpc.learning.parentDashboard.useQuery(
    { date: selectedDate },
    { retry: false },
  );

  const children = useMemo(
    () => dashboardQuery.data?.children ?? [],
    [dashboardQuery.data?.children],
  );
  const child = useMemo(
    () => children.find((c) => c.studentId === selectedChildId) ?? children[0] ?? null,
    [children, selectedChildId],
  );

  const calendarItems = useMemo(() => {
    if (!child) return [];
    const taskItems = child.tasks.map((t) => ({
      id: t.taskId,
      subjectId: t.subjectName,
      title: t.title,
      priority: "متوسطة" as const,
      type: "واجب" as const,
      status: t.status,
      dueDate: t.executionDate ?? (t.dueAt ? t.dueAt.slice(0, 10) : todayKey),
      day: (t.executionDate ?? todayKey) === todayKey ? "اليوم" : (t.executionDate ?? todayKey),
      duration: 30,
      isOverdue: t.isOverdue,
    }));
    const examItems = child.examResults
      .map((ex) => {
        const raw = ex.opensAt ?? ex.scheduledAt ?? ex.submittedAt;
        if (!raw) return null;
        const dKey = raw.slice(0, 10);
        return {
          id: `parent-exam-${ex.examId}`,
          subjectId: ex.subjectName,
          title: ex.title,
          priority: "عالية" as const,
          type: "امتحان" as const,
          status:
            ex.attemptStatus === "graded" || ex.attemptStatus === "submitted"
              ? ("completed" as const)
              : ("not_started" as const),
          dueDate: dKey,
          day: dKey === todayKey ? "اليوم" : dKey,
          duration: ex.durationMinutes,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    return [...taskItems, ...examItems];
  }, [child, todayKey]);

  const selectedDateTasks = useMemo(() => {
    if (!child) return [];
    return child.tasks.filter((t) => {
      const d = t.executionDate ?? (t.dueAt ? t.dueAt.slice(0, 10) : null);
      if (d === selectedDate) return true;
      return selectedDate === todayKey && t.isOverdue;
    });
  }, [child, selectedDate, todayKey]);

  if (dashboardQuery.isLoading) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyText}>جارٍ تحميل لوحة متابعة الأبناء...</Text>
      </View>
    );
  }

  if (!child) {
    return (
      <View style={styles.emptyCard}>
        <MaterialIcons name="family-restroom" size={28} color={skyText} />
        <Text style={styles.emptyTitle}>لم يتم ربط أي طالب بحساب ولي الأمر بعد</Text>
        <Text style={styles.emptyText}>
          اطلب من إدارة المدرسة ربط حسابك بأبنائك لمتابعة الدروس والواجبات والاختبارات والحضور مباشرة.
        </Text>
      </View>
    );
  }

  const studyGoalPct = Math.min(
    100,
    Math.round((child.studiedMinutesToday / Math.max(1, child.dailyStudyGoalMinutes)) * 100),
  );

  return (
    <View style={styles.container}>
      {/* شريط اختيار الابن (عند وجود أكثر من طالب) */}
      {children.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
          {children.map((c) => (
            <Pressable
              key={c.studentId}
              onPress={() => setSelectedChildId(c.studentId)}
              style={[styles.childChip, child.studentId === c.studentId && styles.childChipActive]}
            >
              <Text style={[styles.childChipName, child.studentId === c.studentId && styles.childChipNameActive]}>
                {c.studentName}
              </Text>
              {c.className ? (
                <Text style={[styles.childChipSub, child.studentId === c.studentId && { color: "#CFE2FF" }]}>
                  {formatClassDisplayName(c.className, c.section)}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {/* التقويم الذكي التفاعلي لولي الأمر */}
      <SmartCalendarBar
        selectedDate={selectedDate}
        todayKey={todayKey}
        tasks={calendarItems}
        onSelectDate={(nextDate) => setSelectedDate(nextDate)}
      />

      {/* تخطيط عمودين احترافي لولي الأمر على سطح المكتب */}
      <View style={isWideDesktop ? styles.desktopSplitGrid : styles.mobileStack}>
        <View style={isWideDesktop ? styles.desktopSideCol : styles.mobileStack}>
          {/* البطاقة الرئيسية لملخص أداء الطالب */}
          <View style={[styles.heroCard, { borderTopWidth: 4, borderTopColor: "#6D28D9" }]}>
        <View style={styles.heroTop}>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroEyebrow}>متابعة ولي الأمر · {selectedDate === todayKey ? "اليوم" : selectedDate}</Text>
            <Text style={styles.heroTitle}>{child.studentName}</Text>
            <Text style={styles.heroSub}>
              {child.className ? formatClassDisplayName(child.className, child.section) : "الصف غير محدد"}
              {child.examAvgPercent !== null ? ` · متوسط الاختبارات ${child.examAvgPercent}%` : ""}
            </Text>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", marginTop: 8 }}>
              <ReportPrintButton
                label="تصدير تقرير الطالب PDF"
                buildSpec={() => ({
                  title: `التقرير الأكاديمي للطالب: ${child.studentName}`,
                  subtitle: `ملخص التحصيل والمواد والاختبارات والانضباط لتاريخ ${selectedDate}`,
                  organizationName: child.className ? formatClassDisplayName(child.className, child.section) : "متابعة ولي الأمر",
                  badgeText: `نسبة الإنجاز ${child.completionRate}%`,
                  issuedDate: selectedDate,
                  kpis: [
                    { label: "نسبة إنجاز المهام", value: `${child.completionRate}%` },
                    { label: "متوسط الاختبارات", value: child.examAvgPercent !== null ? `${child.examAvgPercent}%` : "—" },
                    { label: "وقت المذاكرة اليوم", value: `${child.studiedMinutesToday} دقيقة` },
                    { label: "المهام المتأخرة", value: child.overdueTasksCount },
                  ],
                  highlights: [
                    {
                      title: "نقاط التميز والتوجيه التربوي المقترح لولي الأمر",
                      items: [
                        ...child.insights.strengths,
                        ...child.insights.attentionItems,
                        ...child.insights.homeTips,
                      ],
                    },
                  ],
                  tables: [
                    {
                      title: "مستوى التحصيل حسب المادة الدراسية",
                      columns: ["المادة", "نسبة الإنجاز", "متوسط الاختبارات", "المستوى"],
                      rows: child.subjectReport.map((s) => [
                        s.subjectName,
                        `${s.taskRate}%`,
                        s.examAvg !== null ? `${s.examAvg}%` : "—",
                        s.achievement.label,
                      ]),
                    },
                  ],
                })}
              />
            </View>
          </View>
          <View style={styles.heroRing}>
            <Text style={styles.heroRingNum}>{child.completionRate}%</Text>
            <Text style={styles.heroRingLbl}>الإنجاز</Text>
          </View>
        </View>

        <View style={styles.goalBox}>
          <View style={styles.goalHeader}>
            <Text style={styles.goalLabel}>وقت المذاكرة في هذا التاريخ</Text>
            <Text style={styles.goalValue}>
              {child.studiedMinutesToday} / {child.dailyStudyGoalMinutes} دقيقة ({studyGoalPct}%)
            </Text>
          </View>
          <View style={styles.goalTrack}>
            <View style={[styles.goalFill, { width: `${Math.max(studyGoalPct, 4)}%` }]} />
          </View>
        </View>

        <View style={styles.kpiRow}>
          <Pressable onPress={() => setActiveTab("today")} style={styles.kpiTile}>
            <Text style={[styles.kpiVal, { color: "#86EFAC" }]}>{child.completedTasks}</Text>
            <Text style={styles.kpiLbl}>مكتملة</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("today")} style={styles.kpiTile}>
            <Text style={[styles.kpiVal, { color: "#93C5FD" }]}>{child.pendingTasks}</Text>
            <Text style={styles.kpiLbl}>متبقية</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("today")} style={styles.kpiTile}>
            <Text style={[styles.kpiVal, { color: child.overdueTasksCount > 0 ? "#FCA5A5" : "#CFE2FF" }]}>
              {child.overdueTasksCount}
            </Text>
            <Text style={styles.kpiLbl}>متأخرة</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab("attendance")} style={styles.kpiTile}>
            <Text
              style={[
                styles.kpiVal,
                { color: child.attendanceSummary.recentAbsences > 0 ? "#FCD34D" : "#86EFAC" },
              ]}
            >
              {child.attendanceSummary.recentAbsences}
            </Text>
            <Text style={styles.kpiLbl}>غياب (14ي)</Text>
          </Pressable>
        </View>
      </View>

      {/* تنبيهات فورية لولي الأمر */}
      {child.overdueTasksCount > 0 ? (
        <View style={styles.alertRed}>
          <MaterialIcons name="warning-amber" size={18} color={red} />
          <Text style={styles.alertRedText}>
            تنبيه: توجد {child.overdueTasksCount} مهام متأخرة على {child.studentName} تحتاج متابعة منزلية.
          </Text>
        </View>
      ) : null}
      {child.returnedForRevisionCount > 0 ? (
        <Pressable onPress={() => setActiveTab("notes")} style={styles.alertAmber}>
          <MaterialIcons name="rate-review" size={18} color={orange} />
          <Text style={styles.alertAmberText}>
            أرجع المعلم {child.returnedForRevisionCount} واجباً للمراجعة — اضغط للاطلاع على ملاحظة المعلم.
          </Text>
        </Pressable>
      ) : null}

      {/* ملخص أين يتفوق الطالب وأين يحتاج دعماً */}
      {child.insights.strengths.length > 0 || child.insights.attentionItems.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>خلاصة ذكية لولي الأمر</Text>
          {child.insights.strengths.map((line, i) => (
            <View key={`str-${i}`} style={styles.insightRow}>
              <MaterialIcons name="emoji-events" size={16} color={green} />
              <Text style={[styles.insightText, { color: green }]}>{line}</Text>
            </View>
          ))}
          {child.insights.attentionItems.map((line, i) => (
            <View key={`att-${i}`} style={styles.insightRow}>
              <MaterialIcons name="priority-high" size={16} color={orange} />
              <Text style={[styles.insightText, { color: orange }]}>{line}</Text>
            </View>
          ))}
          {child.insights.homeTips.map((tip, i) => (
            <View key={`tip-${i}`} style={styles.insightRow}>
              <MaterialIcons name="lightbulb-outline" size={16} color={skyText} />
              <Text style={[styles.insightText, { color: ink }]}>{tip}</Text>
            </View>
          ))}
        </View>
      ) : null}
        </View>

        <View style={isWideDesktop ? styles.desktopMainCol : styles.mobileStack}>
          {/* تبويبات مساحة ولي الأمر */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
        {(
          [
            { id: "today", label: "اليوم والدروس", icon: "today" },
            { id: "weekly", label: "التقرير الأسبوعي", icon: "assessment" },
            { id: "exams", label: `الاختبارات (${child.examResults.length})`, icon: "quiz" },
            { id: "notes", label: `ملاحظات المعلمين (${child.teacherNotes.length})`, icon: "chat-bubble-outline" },
            { id: "attendance", label: "الحضور والغياب", icon: "fact-check" },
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

      {/* 1) تبويب اليوم والدروس والواجبات */}
      {activeTab === "today" ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>الدروس المشروحة في المدرسة ({selectedDate})</Text>
            {!child.todayLessons.length ? (
              <Text style={styles.emptyText}>لا توجد حصص مسجلة في هذا التاريخ.</Text>
            ) : (
              child.todayLessons.map((les, idx) => {
                const execLabel =
                  LESSON_EXECUTION_LABEL_MAP[(les.executionState as LessonExecutionState) ?? "not_taught"] ??
                  "مسجّل";
                return (
                  <View key={`${les.periodNumber}-${idx}`} style={styles.itemRow}>
                    <View style={styles.itemTop}>
                      <Text style={styles.itemTitle}>
                        ح{les.periodNumber} · {les.subjectName} ({les.startTime}–{les.endTime})
                      </Text>
                      <View
                        style={[
                          styles.badge,
                          { backgroundColor: les.approvedAt ? "#E7F8F0" : "#EEF3F9" },
                        ]}
                      >
                        <Text style={[styles.badgeText, { color: les.approvedAt ? green : muted }]}>
                          {execLabel}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.itemMeta}>المعلم: {les.teacherName}</Text>
                    <Text style={styles.itemBody}>
                      {les.lessonTitle
                        ? formatLessonMetaLabel({
                            unitNumber: les.unitNumber,
                            lessonNumber: les.lessonNumber,
                            lessonTitle: les.lessonTitle,
                          }) + (les.lessonTopic ? ` — ${les.lessonTopic}` : "")
                        : "لم يُسجل المعلم موضوع الدرس بعد"}
                    </Text>
                    {les.pagesRef ? <Text style={styles.itemMeta}>الصفحات: {les.pagesRef}</Text> : null}
                  </View>
                );
              })
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              الواجبات والمهام المنزلية ({selectedDateTasks.length})
            </Text>
            {!selectedDateTasks.length ? (
              <Text style={styles.emptyText}>لا توجد مهام مجدولة أو متأخرة في هذا التاريخ.</Text>
            ) : (
              selectedDateTasks.map((task) => {
                const statusClr =
                  task.status === "completed" ? green : task.isOverdue ? red : orange;
                const statusTxt =
                  task.status === "completed"
                    ? "مكتملة"
                    : task.isOverdue
                      ? "متأخرة"
                      : task.status === "in_progress"
                        ? "قيد التنفيذ"
                        : "لم تبدأ";
                return (
                  <View key={task.taskId} style={styles.itemRow}>
                    <View style={styles.itemTop}>
                      <Text style={styles.itemTitle}>{task.title}</Text>
                      <View style={[styles.badge, { backgroundColor: "#F4F8FD" }]}>
                        <Text style={[styles.badgeText, { color: statusClr }]}>{statusTxt}</Text>
                      </View>
                    </View>
                    <Text style={styles.itemMeta}>
                      {task.subjectName}
                      {task.teacherName ? ` · ${task.teacherName}` : ""}
                      {task.minutesSpent > 0 ? ` · ذاكر ${task.minutesSpent} د` : ""}
                      {task.score != null
                        ? ` · الدرجة: ${task.score}${task.maxScore != null ? `/${task.maxScore}` : ""}`
                        : ""}
                    </Text>
                    {task.teacherFeedback ? (
                      <Text style={[styles.itemBody, { color: skyText }]}>
                        ملاحظة المعلم: {task.teacherFeedback}
                      </Text>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        </>
      ) : null}

      {/* 2) التقرير الأسبوعي: جدول المواد + تطور الأداء خلال 4 أسابيع */}
      {activeTab === "weekly" ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>تقرير مستوى الطالب في كل مادة</Text>
            <Text style={styles.cardSub}>
              يجمع بين نسبة إنجاز الواجبات ونتائج الاختبارات لتحديد نقاط التفوق والمواد التي تحتاج إلى دعم.
            </Text>
            {!child.subjectReport.length ? (
              <Text style={styles.emptyText}>لا توجد بيانات مواد كافية بعد.</Text>
            ) : (
              <View style={styles.tableWrap}>
                <View style={styles.tableHeader}>
                  <Text style={[styles.th, { flex: 1.4 }]}>المادة</Text>
                  <Text style={[styles.th, { flex: 0.8, textAlign: "center" }]}>الدرجة</Text>
                  <Text style={[styles.th, { flex: 1.2, textAlign: "left" }]}>مستوى التحصيل</Text>
                </View>
                {child.subjectReport.map((row) => (
                  <View key={row.subjectName} style={styles.tableRow}>
                    <View style={{ flex: 1.4 }}>
                      <Text style={styles.tdTitle}>{row.subjectName}</Text>
                      <Text style={styles.tdSub}>
                        واجبات {row.completedTasks}/{row.totalTasks}
                        {row.examAvg !== null ? ` · اختبار ${row.examAvg}%` : ""}
                      </Text>
                    </View>
                    <Text style={[styles.tdScore, { flex: 0.8, color: row.achievement.color }]}>
                      {row.combinedScore}%
                    </Text>
                    <View style={{ flex: 1.2, alignItems: "flex-start" }}>
                      <View style={[styles.badge, { backgroundColor: row.achievement.bg }]}>
                        <Text style={[styles.badgeText, { color: row.achievement.color }]}>
                          {row.achievement.label}
                        </Text>
                      </View>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View style={styles.card}>
            <View style={styles.itemTop}>
              <Text style={styles.cardTitle}>تطور الأداء خلال آخر 4 أسابيع</Text>
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor:
                      child.weeklyTrend.direction === "up"
                        ? "#E7F8F0"
                        : child.weeklyTrend.direction === "down"
                          ? "#FFF1F2"
                          : "#EEF3F9",
                  },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    {
                      color:
                        child.weeklyTrend.direction === "up"
                          ? green
                          : child.weeklyTrend.direction === "down"
                            ? red
                            : muted,
                    },
                  ]}
                >
                  {child.weeklyTrend.direction === "up"
                    ? `تحسّن (+${child.weeklyTrend.deltaRate}%)`
                    : child.weeklyTrend.direction === "down"
                      ? `تراجع (${child.weeklyTrend.deltaRate}%)`
                      : "أداء مستقر"}
                </Text>
              </View>
            </View>
            {child.weeklyTrend.points.map((w) => (
              <View key={w.weekIndex} style={styles.trendRow}>
                <View style={styles.itemTop}>
                  <Text style={styles.itemTitle}>{w.label}</Text>
                  <Text style={styles.itemMeta}>
                    {w.completionRate}% ({w.completedTasks}/{w.totalTasks} مهام · {w.studiedMinutes} د)
                  </Text>
                </View>
                <View style={styles.track}>
                  <View
                    style={[
                      styles.fill,
                      {
                        width: `${Math.max(w.completionRate, w.totalTasks ? 6 : 0)}%`,
                        backgroundColor: w.weekIndex === 0 ? navy : "#4F9CF9",
                      },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        </>
      ) : null}

      {/* 3) الاختبارات والنتائج */}
      {activeTab === "exams" ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>نتائج الاختبارات والاختبارات القادمة</Text>
          {!child.examResults.length ? (
            <Text style={styles.emptyText}>لا توجد اختبارات مسجلة لهذا الطالب بعد.</Text>
          ) : (
            child.examResults.map((ex) => {
              const passed = ex.percent !== null && ex.percent >= ex.passPercent;
              return (
                <View key={ex.examId} style={styles.itemRow}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>{ex.title}</Text>
                    {ex.percent !== null ? (
                      <View style={[styles.badge, { backgroundColor: passed ? "#E7F8F0" : "#FFF1F2" }]}>
                        <Text style={[styles.badgeText, { color: passed ? green : red }]}>
                          {ex.percent}% ({ex.totalScore}/{ex.maxScore})
                        </Text>
                      </View>
                    ) : (
                      <View style={[styles.badge, { backgroundColor: "#EAF3FF" }]}>
                        <Text style={[styles.badgeText, { color: skyText }]}>لم يُؤدَّ بعد</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.itemMeta}>
                    {ex.subjectName} · {ex.examKind === "diagnostic" ? "تشخيصي" : "أسبوعي"} · {ex.durationMinutes} د
                  </Text>
                  {ex.weakTopics.length > 0 ? (
                    <Text style={[styles.itemBody, { color: orange }]}>
                      نقاط تحتاج مراجعة: {ex.weakTopics.map((w) => w.topicLabel).join("، ")}
                    </Text>
                  ) : null}
                  {ex.teacherNote ? (
                    <Text style={[styles.itemBody, { color: skyText }]}>ملاحظة المعلم: {ex.teacherNote}</Text>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      ) : null}

      {/* 4) ملاحظات المعلمين */}
      {activeTab === "notes" ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>ملاحظات وتقييمات المعلمين</Text>
          {!child.teacherNotes.length ? (
            <Text style={styles.emptyText}>لا توجد ملاحظات مسجلة من المعلمين حتى الآن.</Text>
          ) : (
            child.teacherNotes.map((n) => (
              <View key={n.id} style={styles.itemRow}>
                <View style={styles.itemTop}>
                  <Text style={styles.itemTitle}>
                    {n.subjectName} — {n.title}
                  </Text>
                  {n.returnedForRevision ? (
                    <View style={[styles.badge, { backgroundColor: "#FFF1F2" }]}>
                      <Text style={[styles.badgeText, { color: red }]}>مُرجَع للمراجعة</Text>
                    </View>
                  ) : n.score != null ? (
                    <View style={[styles.badge, { backgroundColor: "#E7F8F0" }]}>
                      <Text style={[styles.badgeText, { color: green }]}>
                        الدرجة: {n.score}{n.maxScore != null ? `/${n.maxScore}` : ""}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.itemMeta}>
                  {n.teacherName}
                  {n.createdAt ? ` · ${new Date(n.createdAt).toLocaleDateString("ar-SA")}` : ""}
                </Text>
                <Text style={styles.itemBody}>{n.feedback}</Text>
              </View>
            ))
          )}
        </View>
      ) : null}

      {/* 5) الحضور والغياب */}
      {activeTab === "attendance" ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>سجل الحضور والغياب (آخر 14 يوماً)</Text>
          <View style={styles.attGrid}>
            <View style={styles.attPill}>
              <Text style={[styles.attNum, { color: green }]}>{child.attendanceSummary.recentPresents}</Text>
              <Text style={styles.attLbl}>حاضر</Text>
            </View>
            <View style={styles.attPill}>
              <Text style={[styles.attNum, { color: red }]}>{child.attendanceSummary.recentAbsences}</Text>
              <Text style={styles.attLbl}>غياب</Text>
            </View>
            <View style={styles.attPill}>
              <Text style={[styles.attNum, { color: orange }]}>{child.attendanceSummary.recentLates}</Text>
              <Text style={styles.attLbl}>تأخر</Text>
            </View>
          </View>

          <View style={styles.itemRow}>
            <View style={styles.itemTop}>
              <Text style={styles.itemTitle}>حضور الفصول الافتراضية المباشرة</Text>
              <View style={[styles.badge, { backgroundColor: "#ECFDF5" }]}>
                <Text style={[styles.badgeText, { color: green }]}>
                  {child.liveSessionsAttended ?? 0} حصة
                </Text>
              </View>
            </View>
            <Text style={styles.itemMeta}>
              وقت التفاعل الفعلي: {child.liveEngagedMinutes ?? 0} دقيقة · عدد المشاركات (أسئلة / استطلاعات / سبورة): {child.liveInteractionCount ?? 0}
            </Text>
          </View>
          <ParentLiveClassesPanel studentId={child.studentId} />
          {!child.attendanceSummary.recentRecords.length ? (
            <Text style={styles.emptyText}>لم تُرصد سجلات حضور خلال آخر 14 يوماً.</Text>
          ) : (
            child.attendanceSummary.recentRecords.map((rec, idx) => (
              <View key={`${rec.lessonDate}-${rec.periodNumber}-${idx}`} style={styles.itemRow}>
                <View style={styles.itemTop}>
                  <Text style={styles.itemTitle}>
                    {rec.lessonDate} · ح{rec.periodNumber} ({rec.subjectName})
                  </Text>
                  <Text style={[styles.badgeText, { color: attendanceColor(rec.status) }]}>
                    {ATTENDANCE_STATUS_LABELS[rec.status]}
                  </Text>
                </View>
                {rec.note ? <Text style={styles.itemMeta}>ملاحظة: {rec.note}</Text> : null}
              </View>
            ))
          )}
        </View>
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
  desktopSideCol: { flex: 1, minWidth: 320, maxWidth: 410, gap: 12 },
  rowGap: { flexDirection: "row-reverse", gap: 8, paddingVertical: 2 },
  childChip: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 9,
    alignItems: "flex-end",
  },
  childChipActive: { backgroundColor: navy, borderColor: navy },
  childChipName: { fontSize: 13, fontWeight: "800", color: navy },
  childChipNameActive: { color: "#fff" },
  childChipSub: { fontSize: 11, color: muted, marginTop: 1 },
  heroCard: { backgroundColor: navy, borderRadius: 20, padding: 16, gap: 12 },
  heroTop: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  heroEyebrow: { fontSize: 11, fontWeight: "700", color: "#9CC7FF", textAlign: "right" },
  heroTitle: { fontSize: 18, fontWeight: "800", color: "#fff", textAlign: "right", marginTop: 2 },
  heroSub: { fontSize: 12, color: "#D6E6FF", textAlign: "right", marginTop: 2 },
  heroRing: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 3,
    borderColor: "#60A5FA",
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  heroRingNum: { fontSize: 16, fontWeight: "800", color: "#fff" },
  heroRingLbl: { fontSize: 10, color: "#CFE2FF", fontWeight: "700" },
  goalBox: { gap: 5 },
  goalHeader: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" },
  goalLabel: { fontSize: 11, color: "#CFE2FF", fontWeight: "700" },
  goalValue: { fontSize: 11, color: "#fff", fontWeight: "800" },
  goalTrack: { height: 7, borderRadius: 99, backgroundColor: "rgba(255,255,255,0.16)", overflow: "hidden" },
  goalFill: { height: 7, borderRadius: 99, backgroundColor: "#4ADE80" },
  kpiRow: { flexDirection: "row-reverse", gap: 8 },
  kpiTile: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.09)",
    borderRadius: 12,
    paddingVertical: 9,
    alignItems: "center",
  },
  kpiVal: { fontSize: 16, fontWeight: "800", color: "#fff" },
  kpiLbl: { fontSize: 10, color: "#CFE2FF", fontWeight: "700", marginTop: 2 },
  alertRed: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FFF1F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 13,
    padding: 11,
  },
  alertRedText: { flex: 1, fontSize: 12, fontWeight: "700", color: red, textAlign: "right" },
  alertAmber: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FFF4E5",
    borderWidth: 1,
    borderColor: "#FED7AA",
    borderRadius: 13,
    padding: 11,
  },
  alertAmberText: { flex: 1, fontSize: 12, fontWeight: "700", color: orange, textAlign: "right" },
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
  insightRow: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 7 },
  insightText: { flex: 1, fontSize: 12, fontWeight: "700", textAlign: "right", lineHeight: 18 },
  itemRow: {
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 3,
  },
  itemTop: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", gap: 8 },
  itemTitle: { fontSize: 13, fontWeight: "800", color: navy, flex: 1, textAlign: "right" },
  itemMeta: { fontSize: 11, color: muted, textAlign: "right" },
  itemBody: { fontSize: 12, color: ink, textAlign: "right", lineHeight: 18 },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 11, fontWeight: "800" },
  tableWrap: { borderWidth: 1, borderColor: "#E1EAF4", borderRadius: 12, overflow: "hidden" },
  tableHeader: {
    flexDirection: "row-reverse",
    backgroundColor: "#EEF4FB",
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  th: { fontSize: 11, fontWeight: "800", color: navy, textAlign: "right" },
  tableRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#E6EEF8",
  },
  tdTitle: { fontSize: 13, fontWeight: "800", color: navy, textAlign: "right" },
  tdSub: { fontSize: 11, color: muted, textAlign: "right" },
  tdScore: { fontSize: 14, fontWeight: "800", textAlign: "center" },
  trendRow: { gap: 4 },
  track: { height: 7, backgroundColor: "#E2ECF8", borderRadius: 99, overflow: "hidden" },
  fill: { height: 7, borderRadius: 99 },
  attGrid: { flexDirection: "row-reverse", gap: 8 },
  attPill: {
    flex: 1,
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    alignItems: "center",
  },
  attNum: { fontSize: 17, fontWeight: "800" },
  attLbl: { fontSize: 11, color: muted, fontWeight: "700", marginTop: 2 },
  emptyCard: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    alignItems: "center",
    gap: 6,
  },
  emptyTitle: { fontSize: 15, fontWeight: "800", color: navy, textAlign: "center" },
  emptyText: { fontSize: 12, color: muted, textAlign: "center", lineHeight: 18 },
});
