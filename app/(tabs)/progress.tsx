import { MaterialIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { StudyDataStateCard } from "@/components/study-data-state";
import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import { toLocalDateKey } from "@/shared/student-calendar";
import {
  buildPeriodProgressReport,
  buildPositiveMotivationSummary,
  type ProgressPeriod,
} from "@/shared/student-progress";

const navy = "#0D2747";
const ink = "#12233B";
const muted = "#4F6075";
const skyText = "#1D5FAF";
const green = "#16865A";
const amber = "#946200";
const red = "#B42318";

const PERIOD_TABS: { value: ProgressPeriod; label: string }[] = [
  { value: "daily", label: "يومي" },
  { value: "weekly", label: "أسبوعي" },
  { value: "monthly", label: "شهري" },
];

export default function ProgressScreen() {
  const router = useRouter();
  const { tasks, getSubject, dataState } = useStudy();
  const canShowContent = dataState === "ready" || dataState === "demo";
  const [period, setPeriod] = useState<ProgressPeriod>("weekly");
  const todayKey = useMemo(() => toLocalDateKey(new Date()), []);

  const analyticsQuery = trpc.analytics.studentReport.useQuery(
    { days: period === "monthly" ? 30 : 7 },
    { enabled: !DEMO_MODE && dataState === "ready", retry: false },
  );
  const analytics = analyticsQuery.data;

  const report = useMemo(
    () => buildPeriodProgressReport(tasks, period, todayKey, (id) => getSubject(id).name),
    [getSubject, period, tasks, todayKey],
  );
  const motivation = useMemo(
    () => buildPositiveMotivationSummary(tasks, todayKey),
    [tasks, todayKey],
  );

  const loggedMinutes = Math.max(report.totalLoggedMinutes, analytics?.totalStudyMinutes ?? 0);
  const completedHoursLabel =
    loggedMinutes >= 60
      ? `${(loggedMinutes / 60).toFixed(1).replace(/\.0$/, "")}س`
      : `${loggedMinutes}د`;

  const periodHeading =
    period === "daily" ? "تقرير اليوم" : period === "weekly" ? "تقرير آخر 7 أيام" : "تقرير آخر 30 يومًا";

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <View>
            <Text style={styles.title}>تقدمي وإنجازاتي</Text>
            <Text style={styles.subtitle}>متابعة واقعية لإنجازك وتطورك الدراسي</Text>
          </View>
          <View style={styles.trophy} accessible={false}>
            <MaterialIcons accessible={false} name="emoji-events" size={24} color={amber} />
          </View>
        </View>

        <StudyDataStateCard dataState={dataState} />

        {canShowContent ? (
          <>
            {/* ألسنة الفترة: يومي / أسبوعي / شهري */}
            <View style={styles.periodRow} accessibilityRole="tablist">
              {PERIOD_TABS.map((tab) => (
                <Pressable
                  key={tab.value}
                  onPress={() => setPeriod(tab.value)}
                  style={[styles.periodChip, period === tab.value && styles.periodChipActive]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: period === tab.value }}
                >
                  <Text style={[styles.periodText, period === tab.value && styles.periodTextActive]}>
                    {tab.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {/* بطاقة الإنجاز الرئيسية */}
            <View style={styles.scoreCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.scoreLabel}>نسبة الالتزام — {periodHeading}</Text>
                <Text style={styles.score}>
                  {report.completionRate}
                  <Text style={styles.scoreSmall}>%</Text>
                </Text>
                <Text style={styles.scoreNote}>
                  {report.totalTasks > 0
                    ? `أنجزت ${report.completedTasks} من ${report.totalTasks} مهام${report.overdueTasks > 0 ? ` · ${report.overdueTasks} متأخرة` : ""}`
                    : "لا توجد مهام مسجلة في هذه الفترة"}
                </Text>
              </View>
              <View style={styles.scoreRing} accessible={false}>
                <MaterialIcons accessible={false} name="trending-up" size={34} color="#9CC7FF" />
              </View>
            </View>

            {/* مؤشرات الإنجاز الفعلية */}
            <View style={styles.statGrid}>
              <View style={styles.statCard}>
                <View style={[styles.statIcon, { backgroundColor: "#EAF3FF" }]} accessible={false}>
                  <MaterialIcons accessible={false} name="task-alt" size={20} color={skyText} />
                </View>
                <Text style={styles.statNumber}>{report.completedTasks}</Text>
                <Text style={styles.statLabel}>مهام مكتملة</Text>
              </View>
              <View style={styles.statCard}>
                <View style={[styles.statIcon, { backgroundColor: "#E7F8F0" }]} accessible={false}>
                  <MaterialIcons accessible={false} name="schedule" size={20} color={green} />
                </View>
                <Text style={styles.statNumber}>{completedHoursLabel}</Text>
                <Text style={styles.statLabel}>وقت فعلي مسجّل</Text>
              </View>
              <View style={styles.statCard}>
                <View style={[styles.statIcon, { backgroundColor: "#FFF4D9" }]} accessible={false}>
                  <MaterialIcons accessible={false} name="timer" size={20} color={amber} />
                </View>
                <Text style={styles.statNumber}>{report.avgMinutesPerTask}د</Text>
                <Text style={styles.statLabel}>متوسط زمن المهمة</Text>
              </View>
            </View>

            {/* مقارنة الأسابيع */}
            <View style={styles.compareCard}>
              <View style={styles.compareCopy}>
                <Text style={styles.compareTitle}>مقارنة الإنجاز بين الأسابيع</Text>
                <Text style={styles.compareSub}>
                  الأسبوع الحالي: {report.weekComparison.currentWeekCompleted} مهام · الأسبوع السابق:{" "}
                  {report.weekComparison.previousWeekCompleted} مهام
                </Text>
              </View>
              <View
                style={[
                  styles.deltaPill,
                  {
                    backgroundColor:
                      report.weekComparison.delta >= 0 ? "#E7F8F0" : "#FFF4E5",
                  },
                ]}
              >
                <Text
                  style={[
                    styles.deltaText,
                    { color: report.weekComparison.delta >= 0 ? green : amber },
                  ]}
                >
                  {report.weekComparison.delta >= 0
                    ? `+${report.weekComparison.delta}`
                    : `${report.weekComparison.delta}`}
                </Text>
              </View>
            </View>

            {/* الرسم البياني التفاعلي حسب الفترة */}
            <View style={styles.chartCard}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>
                  {period === "daily"
                    ? "إنجاز اليوم حسب المادة"
                    : period === "weekly"
                      ? "نشاط المذاكرة اليومي"
                      : "مقارنة الأسابيع الأربعة"}
                </Text>
                <Text style={styles.cardHint}>{periodHeading}</Text>
              </View>
              {report.chartBars.length ? (
                <View
                  style={styles.chart}
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={`مخطط نشاط المذاكرة (${periodHeading}). نسبة الإنجاز ${report.completionRate} بالمئة.`}
                >
                  <View style={styles.gridLine} accessible={false} />
                  <View style={[styles.gridLine, { top: "50%" }]} accessible={false} />
                  <View style={styles.gridLineBottom} accessible={false} />
                  <View style={styles.bars}>
                    {report.chartBars.map((bar) => (
                      <View key={bar.key} style={styles.barItem} accessible={false}>
                        <View style={styles.barTrack}>
                          <View
                            style={[
                              styles.barFill,
                              { height: `${bar.ratio > 0 ? Math.max(bar.ratio * 100, 12) : 0}%` },
                            ]}
                          />
                        </View>
                        <Text style={styles.barLabel} numberOfLines={1}>
                          {bar.label}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : (
                <Text style={styles.emptyChartNote}>لا توجد بيانات كافية لعرض الرسم البياني لهذه الفترة.</Text>
              )}
              <Text style={styles.qualityNote}>
                ملاحظة تربوية: يُقاس التقدم الدراسي بجودة الإنجاز والفهم ونتائج الاختبارات، وليس بكثرة الساعات وحدها.
              </Text>
            </View>

            {/* المواد الأكثر التزاماً والتي تحتاج متابعة */}
            {report.mostCommittedSubjects.length || report.needsAttentionSubjects.length ? (
              <View style={styles.subjectReportCard}>
                <Text style={styles.cardTitle}>توزيع الالتزام حسب المواد</Text>
                {report.mostCommittedSubjects.length ? (
                  <>
                    <Text style={[styles.groupTag, { color: green }]}>المواد الأكثر التزاماً</Text>
                    {report.mostCommittedSubjects.map((s) => (
                      <View key={`top-${s.subjectId}`} style={styles.subjectRow}>
                        <View style={styles.subjectRowCopy}>
                          <Text style={styles.subjectRowName}>{s.subjectName}</Text>
                          <Text style={styles.subjectRowMeta}>
                            أنجزت {s.completed} من {s.total} مهام
                          </Text>
                        </View>
                        <View style={[styles.levelBadge, { backgroundColor: "#E7F8F0" }]}>
                          <Text style={[styles.levelBadgeText, { color: green }]}>{s.rate}%</Text>
                        </View>
                      </View>
                    ))}
                  </>
                ) : null}
                {report.needsAttentionSubjects.length ? (
                  <>
                    <Text style={[styles.groupTag, { color: red, marginTop: 8 }]}>مواد تحتاج متابعة إضافية</Text>
                    {report.needsAttentionSubjects.map((s) => (
                      <View key={`att-${s.subjectId}`} style={styles.subjectRow}>
                        <View style={styles.subjectRowCopy}>
                          <Text style={styles.subjectRowName}>{s.subjectName}</Text>
                          <Text style={styles.subjectRowMeta}>
                            إنجاز {s.rate}%{s.overdue > 0 ? ` · ${s.overdue} متأخرة` : ""}
                          </Text>
                        </View>
                        <View style={[styles.levelBadge, { backgroundColor: "#FFF1F2" }]}>
                          <Text style={[styles.levelBadgeText, { color: red }]}>تحتاج دعم</Text>
                        </View>
                      </View>
                    ))}
                  </>
                ) : null}
              </View>
            ) : null}

            {/* التحليلات السحابية للامتحانات والحضور */}
            {analytics ? (
              <View style={[styles.statGrid, { marginTop: 14 }]}>
                <View style={styles.statCard}>
                  <View style={[styles.statIcon, { backgroundColor: "#EAF3FF" }]} accessible={false}>
                    <MaterialIcons accessible={false} name="quiz" size={20} color={skyText} />
                  </View>
                  <Text style={styles.statNumber}>
                    {analytics.avgExamPercent !== null ? `${analytics.avgExamPercent}%` : "—"}
                  </Text>
                  <Text style={styles.statLabel}>متوسط الاختبارات</Text>
                </View>
                <View style={styles.statCard}>
                  <View style={[styles.statIcon, { backgroundColor: "#E7F8F0" }]} accessible={false}>
                    <MaterialIcons accessible={false} name="event-available" size={20} color={green} />
                  </View>
                  <Text style={styles.statNumber}>{analytics.attendanceRate}%</Text>
                  <Text style={styles.statLabel}>نسبة الحضور</Text>
                </View>
                <View style={styles.statCard}>
                  <View style={[styles.statIcon, { backgroundColor: "#FFF4D9" }]} accessible={false}>
                    <MaterialIcons accessible={false} name="show-chart" size={20} color={amber} />
                  </View>
                  <Text style={styles.statNumber}>
                    {analytics.weeklyMinutesDelta >= 0
                      ? `+${analytics.weeklyMinutesDelta}د`
                      : `${analytics.weeklyMinutesDelta}د`}
                  </Text>
                  <Text style={styles.statLabel}>فارق دقائق الأسبوع</Text>
                </View>
              </View>
            ) : null}

            {/* نظام التحفيز والتشجيع الإيجابي */}
            <View style={styles.motivationCard}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>التحفيز والإنجازات</Text>
                <View style={styles.pointsBadge}>
                  <MaterialIcons name="stars" size={15} color={amber} />
                  <Text style={styles.pointsText}>{motivation.points} نقطة</Text>
                </View>
              </View>
              <Text style={styles.encouragementText}>{motivation.encouragementMessage}</Text>

              <View style={styles.motivationMetrics}>
                <View style={styles.motBox}>
                  <Text style={[styles.motValue, { color: skyText }]}>{motivation.gentleStreakDays}</Text>
                  <Text style={styles.motLabel}>أيام التزام متوازن</Text>
                </View>
                <View style={styles.motBox}>
                  <Text style={[styles.motValue, { color: green }]}>
                    {motivation.weeklyCompleted}/{motivation.weeklyTarget}
                  </Text>
                  <Text style={styles.motLabel}>هدف الأسبوع ({motivation.weeklyGoalPercent}%)</Text>
                </View>
              </View>

              <View style={styles.goalTrack} accessible={false}>
                <View style={[styles.goalFill, { width: `${Math.max(motivation.weeklyGoalPercent, 4)}%` }]} />
              </View>

              <Text style={styles.badgesTitle}>شاراتك التشجيعية</Text>
              <View style={styles.badgesGrid}>
                {motivation.badges.map((badge) => (
                  <View
                    key={badge.id}
                    style={[styles.badgeCard, badge.earned ? styles.badgeEarned : styles.badgeLocked]}
                  >
                    <MaterialIcons
                      name={badge.icon}
                      size={20}
                      color={badge.earned ? amber : "#94A3B8"}
                    />
                    <Text style={[styles.badgeName, !badge.earned && styles.badgeNameLocked]}>
                      {badge.title}
                    </Text>
                    <Text style={styles.badgeDesc} numberOfLines={2}>
                      {badge.description}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            <Pressable
              style={({ pressed }) => [styles.focusCard, pressed && styles.focusCardPressed]}
              onPress={() => router.push("/(tabs)")}
              accessibilityRole="button"
              accessibilityLabel="العودة إلى خطة اليوم"
            >
              <View style={styles.focusIcon} accessible={false}>
                <MaterialIcons accessible={false} name="flag" size={22} color={skyText} />
              </View>
              <View style={styles.focusCopy}>
                <Text style={styles.focusTitle}>متابعة خطة اليوم</Text>
                <Text style={styles.focusText}>
                  {report.remainingTasks > 0
                    ? `تبقّى لك ${report.remainingTasks} مهام في هذه الفترة — اضغط للانتقال إلى جدولك الذكي.`
                    : "أحسنت! جدولك منجز بالكامل لهذه الفترة."}
                </Text>
              </View>
              <MaterialIcons accessible={false} name="chevron-left" size={20} color="#52657A" />
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 36, writingDirection: "rtl" },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 16 },
  title: { color: ink, fontSize: 26, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 13, marginTop: 5, textAlign: "right" },
  trophy: { width: 46, height: 46, borderRadius: 15, backgroundColor: "#FFF4D9", alignItems: "center", justifyContent: "center" },
  periodRow: { flexDirection: "row", gap: 8, marginBottom: 14 },
  periodChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    alignItems: "center",
  },
  periodChipActive: { backgroundColor: navy, borderColor: navy },
  periodText: { color: muted, fontSize: 12, fontWeight: "800" },
  periodTextActive: { color: "#fff" },
  scoreCard: { backgroundColor: navy, borderRadius: 22, padding: 21, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 13 },
  scoreLabel: { color: "#B5CCE7", fontSize: 12, textAlign: "right" },
  score: { color: "#fff", fontSize: 44, fontWeight: "900", marginTop: 3, textAlign: "right" },
  scoreSmall: { fontSize: 22, color: "#9CC7FF" },
  scoreNote: { color: "#B5CCE7", fontSize: 11, marginTop: 2, textAlign: "right" },
  scoreRing: { width: 74, height: 74, borderRadius: 37, borderWidth: 7, borderColor: "#26588C", backgroundColor: "#163B64", alignItems: "center", justifyContent: "center" },
  statGrid: { flexDirection: "row", gap: 9, marginBottom: 14 },
  statCard: { flex: 1, backgroundColor: "#fff", borderRadius: 17, padding: 12, alignItems: "center", borderWidth: 1, borderColor: "#D7E1EC" },
  statIcon: { width: 34, height: 34, borderRadius: 11, alignItems: "center", justifyContent: "center", marginBottom: 7 },
  statNumber: { color: ink, fontSize: 19, fontWeight: "900" },
  statLabel: { color: muted, fontSize: 10, marginTop: 3, textAlign: "center" },
  compareCard: {
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 13,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  compareCopy: { flex: 1 },
  compareTitle: { color: ink, fontSize: 13, fontWeight: "900", textAlign: "right" },
  compareSub: { color: muted, fontSize: 11, textAlign: "right", marginTop: 3 },
  deltaPill: { borderRadius: 10, paddingHorizontal: 11, paddingVertical: 6 },
  deltaText: { fontSize: 13, fontWeight: "900" },
  chartCard: { backgroundColor: "#fff", borderRadius: 19, padding: 17, borderWidth: 1, borderColor: "#D7E1EC" },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { color: ink, fontSize: 16, fontWeight: "900", textAlign: "right" },
  cardHint: { color: muted, fontSize: 11 },
  chart: { height: 170, marginTop: 18, position: "relative" },
  gridLine: { position: "absolute", top: "25%", left: 0, right: 0, height: 1, backgroundColor: "#C8D4E2" },
  gridLineBottom: { position: "absolute", bottom: 25, left: 0, right: 0, height: 1, backgroundColor: "#AEBCCD" },
  bars: { flexDirection: "row", height: "100%", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 2 },
  barItem: { height: "100%", alignItems: "center", justifyContent: "flex-end", flex: 1 },
  barTrack: { height: 133, width: 18, backgroundColor: "#E2E9F1", borderRadius: 99, overflow: "hidden", justifyContent: "flex-end" },
  barFill: { width: 18, backgroundColor: skyText, borderRadius: 99 },
  barLabel: { color: muted, fontSize: 9, marginTop: 8, textAlign: "center" },
  emptyChartNote: { color: muted, fontSize: 12, textAlign: "center", paddingVertical: 22 },
  qualityNote: { color: muted, fontSize: 10, textAlign: "right", marginTop: 12, lineHeight: 16 },
  subjectReportCard: { backgroundColor: "#fff", borderRadius: 19, padding: 17, borderWidth: 1, borderColor: "#D7E1EC", marginTop: 14, gap: 8 },
  groupTag: { fontSize: 11, fontWeight: "900", textAlign: "right", marginTop: 2 },
  subjectRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingTop: 9, borderTopWidth: 1, borderTopColor: "#EEF3F9" },
  subjectRowCopy: { flex: 1 },
  subjectRowName: { color: ink, fontSize: 14, fontWeight: "800", textAlign: "right" },
  subjectRowMeta: { color: muted, fontSize: 11, marginTop: 2, textAlign: "right" },
  levelBadge: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  levelBadgeText: { fontSize: 11, fontWeight: "800" },
  motivationCard: {
    backgroundColor: "#fff",
    borderRadius: 19,
    padding: 17,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    marginTop: 14,
  },
  pointsBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#FFF4D9",
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  pointsText: { color: amber, fontSize: 12, fontWeight: "900" },
  encouragementText: { color: muted, fontSize: 12, lineHeight: 19, textAlign: "right", marginTop: 8 },
  motivationMetrics: { flexDirection: "row", gap: 10, marginTop: 12 },
  motBox: {
    flex: 1,
    backgroundColor: "#F8FBFF",
    borderRadius: 13,
    borderWidth: 1,
    borderColor: "#E3EDF8",
    paddingVertical: 10,
    alignItems: "center",
  },
  motValue: { fontSize: 18, fontWeight: "900" },
  motLabel: { color: muted, fontSize: 10, fontWeight: "700", marginTop: 2 },
  goalTrack: { height: 7, backgroundColor: "#E2E9F1", borderRadius: 99, overflow: "hidden", marginTop: 11 },
  goalFill: { height: 7, backgroundColor: green, borderRadius: 99 },
  badgesTitle: { color: ink, fontSize: 13, fontWeight: "900", textAlign: "right", marginTop: 14, marginBottom: 8 },
  badgesGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  badgeCard: {
    width: "48%",
    borderRadius: 13,
    padding: 10,
    borderWidth: 1,
    alignItems: "flex-end",
  },
  badgeEarned: { backgroundColor: "#FFFBF0", borderColor: "#F3D99B" },
  badgeLocked: { backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", opacity: 0.72 },
  badgeName: { color: ink, fontSize: 12, fontWeight: "900", marginTop: 5, textAlign: "right" },
  badgeNameLocked: { color: muted },
  badgeDesc: { color: muted, fontSize: 10, marginTop: 2, textAlign: "right", lineHeight: 14 },
  focusCard: { backgroundColor: "#EAF3FF", borderRadius: 18, padding: 14, marginTop: 15, flexDirection: "row", alignItems: "center" },
  focusCardPressed: { opacity: 0.85 },
  focusIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: "#D8EAFE", alignItems: "center", justifyContent: "center", marginLeft: 11 },
  focusCopy: { flex: 1 },
  focusTitle: { color: ink, fontWeight: "900", fontSize: 13, textAlign: "right" },
  focusText: { color: muted, fontSize: 11, marginTop: 3, lineHeight: 17, textAlign: "right" },
});
