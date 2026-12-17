import { MaterialIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { StudyDataStateCard } from "@/components/study-data-state";
import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy, type StudyTask } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";

const navy = "#0D2747";
const ink = "#12233B";
const muted = "#4F6075";
const skyText = "#1D5FAF";

const SHORT_WEEKDAYS = ["أحد", "إثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"] as const;

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function buildLastSevenDays(tasks: StudyTask[]) {
  const now = new Date();
  const todayKey = dateKey(now);
  const buckets = new Map<string, { total: number; completed: number }>();

  for (const task of tasks) {
    const key = task.dueDate ?? (task.day === "اليوم" ? todayKey : null);
    if (!key) continue;
    const entry = buckets.get(key) ?? { total: 0, completed: 0 };
    entry.total += 1;
    if (task.status === "completed") entry.completed += 1;
    buckets.set(key, entry);
  }

  return Array.from({ length: 7 }, (_, offset) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (6 - offset));
    const key = dateKey(day);
    const stats = buckets.get(key) ?? { total: 0, completed: 0 };
    const ratio = stats.total > 0 ? stats.completed / stats.total : 0;
    return {
      key,
      label: SHORT_WEEKDAYS[day.getDay()],
      value: ratio,
      completed: stats.completed,
      total: stats.total,
    };
  });
}

export default function ProgressScreen() {
  const router = useRouter();
  const { tasks, dataState } = useStudy();
  const canShowContent = dataState === "ready" || dataState === "demo";
  const analyticsQuery = trpc.analytics.studentReport.useQuery(
    { days: 30 },
    { enabled: !DEMO_MODE && dataState === "ready", retry: false },
  );
  const analytics = analyticsQuery.data;
  const completed = tasks.filter((task) => task.status === "completed").length;
  const remaining = tasks.length - completed;
  // جمع الدقائق الفعلية المسجّلة عبر مؤقت المذاكرة (minutesSpent) بدل المدة المقدّرة (Audit P2-7).
  const loggedMinutes = Math.max(
    tasks.reduce((sum, task) => sum + Math.max(0, task.minutesSpent ?? 0), 0),
    analytics?.totalStudyMinutes ?? 0,
  );
  const percentage = tasks.length ? Math.round((completed / tasks.length) * 100) : 0;
  const bars = useMemo(() => buildLastSevenDays(tasks), [tasks]);
  const activeDays = bars.filter((bar) => bar.completed > 0).length;
  const completedHoursLabel =
    loggedMinutes >= 60
      ? `${(loggedMinutes / 60).toFixed(1).replace(/\.0$/, "")}س`
      : `${loggedMinutes}د`;

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <View>
            <Text style={styles.title}>تقدمك الأسبوعي</Text>
            <Text style={styles.subtitle}>كل إنجاز يستحق أن تفتخر به</Text>
          </View>
          <View style={styles.trophy} accessible={false}>
            <MaterialIcons accessible={false} name="emoji-events" size={24} color="#946200" />
          </View>
        </View>

        <StudyDataStateCard dataState={dataState} />

        {canShowContent ? (
          <>
            <View style={styles.scoreCard}>
              <View>
                <Text style={styles.scoreLabel}>نسبة الإنجاز</Text>
                <Text style={styles.score}>
                  {percentage}
                  <Text style={styles.scoreSmall}>%</Text>
                </Text>
                <Text style={styles.scoreNote}>
                  {tasks.length > 0
                    ? `أنجزت ${completed} من ${tasks.length} مهام`
                    : "لا توجد مهام مسجلة بعد"}
                </Text>
              </View>
              <View style={styles.scoreRing} accessible={false}>
                <MaterialIcons accessible={false} name="trending-up" size={34} color="#9CC7FF" />
              </View>
            </View>

            <View style={styles.statGrid}>
              <View style={styles.statCard}>
                <View style={[styles.statIcon, { backgroundColor: "#EAF3FF" }]} accessible={false}>
                  <MaterialIcons accessible={false} name="task-alt" size={20} color={skyText} />
                </View>
                <Text style={styles.statNumber}>{completed}</Text>
                <Text style={styles.statLabel}>مهام مكتملة</Text>
              </View>
              <View style={styles.statCard}>
                <View style={[styles.statIcon, { backgroundColor: "#E7F8F0" }]} accessible={false}>
                  <MaterialIcons accessible={false} name="schedule" size={20} color="#16865A" />
                </View>
                <Text style={styles.statNumber}>{completedHoursLabel}</Text>
                <Text style={styles.statLabel}>وقت فعلي مسجّل</Text>
              </View>
              <View style={styles.statCard}>
                <View style={[styles.statIcon, { backgroundColor: "#FFF4D9" }]} accessible={false}>
                  <MaterialIcons accessible={false} name="auto-awesome" size={20} color="#946200" />
                </View>
                <Text style={styles.statNumber}>{activeDays}</Text>
                <Text style={styles.statLabel}>أيام إنجاز (٧ أيام)</Text>
              </View>
            </View>

            <View style={styles.chartCard}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>نشاط المذاكرة</Text>
                <Text style={styles.cardHint}>آخر ٧ أيام</Text>
              </View>
              <View
                style={styles.chart}
                accessible
                accessibilityRole="image"
                accessibilityLabel={`مخطط نشاط المذاكرة لآخر سبعة أيام. نسبة الإنجاز الحالية ${percentage} بالمئة.`}
              >
                <View style={styles.gridLine} accessible={false} />
                <View style={[styles.gridLine, { top: "50%" }]} accessible={false} />
                <View style={styles.gridLineBottom} accessible={false} />
                <View style={styles.bars}>
                  {bars.map((bar) => (
                    <View key={bar.key} style={styles.barItem} accessible={false}>
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.barFill,
                            { height: `${bar.value > 0 ? Math.max(bar.value * 100, 10) : 0}%` },
                          ]}
                        />
                      </View>
                      <Text style={styles.barLabel}>{bar.label}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </View>

            {analytics ? (
              <>
                <View style={styles.statGrid}>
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
                      <MaterialIcons accessible={false} name="event-available" size={20} color="#16865A" />
                    </View>
                    <Text style={styles.statNumber}>{analytics.attendanceRate}%</Text>
                    <Text style={styles.statLabel}>نسبة الحضور (30 يومًا)</Text>
                  </View>
                  <View style={styles.statCard}>
                    <View style={[styles.statIcon, { backgroundColor: "#FFF4D9" }]} accessible={false}>
                      <MaterialIcons accessible={false} name="show-chart" size={20} color="#946200" />
                    </View>
                    <Text style={styles.statNumber}>
                      {analytics.weeklyMinutesDelta >= 0 ? `+${analytics.weeklyMinutesDelta}د` : `${analytics.weeklyMinutesDelta}د`}
                    </Text>
                    <Text style={styles.statLabel}>التحسن الأسبوعي</Text>
                  </View>
                </View>

                {analytics.subjectBreakdown.length ? (
                  <View style={styles.subjectReportCard}>
                    <View style={styles.cardHeader}>
                      <Text style={styles.cardTitle}>مستوى التحصيل حسب المادة</Text>
                      <Text style={styles.cardHint}>آخر 30 يومًا</Text>
                    </View>
                    {analytics.subjectBreakdown.map((sub) => {
                      const isStrong = sub.compositeScore >= 80;
                      const isWeak = sub.compositeScore < 70;
                      return (
                        <View key={sub.subjectId} style={styles.subjectRow}>
                          <View style={styles.subjectRowCopy}>
                            <Text style={styles.subjectRowName}>{sub.subjectName}</Text>
                            <Text style={styles.subjectRowMeta}>
                              إنجاز المهام {sub.taskCompletionRate}%
                              {sub.avgExamPercent !== null ? ` · متوسط الاختبارات ${sub.avgExamPercent}%` : ""}
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.levelBadge,
                              {
                                backgroundColor: isWeak ? "#FFF1F2" : isStrong ? "#E7F8F0" : "#EAF3FF",
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.levelBadgeText,
                                { color: isWeak ? "#B42318" : isStrong ? "#16865A" : skyText },
                              ]}
                            >
                              {sub.level}
                            </Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </>
            ) : null}

            <Pressable
              style={({ pressed }) => [styles.focusCard, pressed && styles.focusCardPressed]}
              onPress={() => router.push("/(tabs)")}
              accessibilityRole="button"
              accessibilityLabel="عرض مهام خطة اليوم"
            >
              <View style={styles.focusIcon} accessible={false}>
                <MaterialIcons accessible={false} name="flag" size={22} color={skyText} />
              </View>
              <View style={styles.focusCopy}>
                <Text style={styles.focusTitle}>هدف الأسبوع</Text>
                <Text style={styles.focusText}>
                  {remaining > 0
                    ? `تبقّى لك ${remaining} مهام لإكمال خطتك الحالية — اضغط لفتح خطة اليوم.`
                    : tasks.length > 0
                      ? "أحسنت! أكملت جميع المهام المسندة إليك."
                      : "ستظهر أهدافك الأسبوعية تلقائيًا عند إضافة مهام جديدة."}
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
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 22 },
  title: { color: ink, fontSize: 26, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 13, marginTop: 5, textAlign: "right" },
  trophy: { width: 46, height: 46, borderRadius: 15, backgroundColor: "#FFF4D9", alignItems: "center", justifyContent: "center" },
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
  chartCard: { backgroundColor: "#fff", borderRadius: 19, padding: 17, borderWidth: 1, borderColor: "#D7E1EC" },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { color: ink, fontSize: 16, fontWeight: "900" },
  cardHint: { color: muted, fontSize: 11 },
  chart: { height: 170, marginTop: 18, position: "relative" },
  gridLine: { position: "absolute", top: "25%", left: 0, right: 0, height: 1, backgroundColor: "#C8D4E2" },
  gridLineBottom: { position: "absolute", bottom: 25, left: 0, right: 0, height: 1, backgroundColor: "#AEBCCD" },
  bars: { flexDirection: "row", height: "100%", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 2 },
  barItem: { height: "100%", alignItems: "center", justifyContent: "flex-end", width: 36 },
  barTrack: { height: 133, width: 16, backgroundColor: "#E2E9F1", borderRadius: 99, overflow: "hidden", justifyContent: "flex-end" },
  barFill: { width: 16, backgroundColor: skyText, borderRadius: 99 },
  barLabel: { color: muted, fontSize: 9, marginTop: 8 },
  focusCard: { backgroundColor: "#EAF3FF", borderRadius: 18, padding: 14, marginTop: 15, flexDirection: "row", alignItems: "center" },
  focusCardPressed: { opacity: 0.85 },
  focusIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: "#D8EAFE", alignItems: "center", justifyContent: "center", marginLeft: 11 },
  focusCopy: { flex: 1 },
  focusTitle: { color: ink, fontWeight: "900", fontSize: 13, textAlign: "right" },
  focusText: { color: muted, fontSize: 11, marginTop: 3, lineHeight: 17, textAlign: "right" },
  subjectReportCard: { backgroundColor: "#fff", borderRadius: 19, padding: 17, borderWidth: 1, borderColor: "#D7E1EC", marginTop: 14, gap: 10 },
  subjectRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#EEF3F9" },
  subjectRowCopy: { flex: 1 },
  subjectRowName: { color: ink, fontSize: 14, fontWeight: "800", textAlign: "right" },
  subjectRowMeta: { color: muted, fontSize: 11, marginTop: 2, textAlign: "right" },
  levelBadge: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  levelBadgeText: { fontSize: 11, fontWeight: "800" },
});
