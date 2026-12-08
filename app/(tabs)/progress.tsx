import { MaterialIcons } from "@expo/vector-icons";
import { useMemo } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { useStudy } from "@/lib/study-store";

const navy = "#0D2747";
const ink = "#12233B";
const muted = "#4F6075";
const skyText = "#1D5FAF";

export default function ProgressScreen() {
  const { tasks } = useStudy();
  const completed = tasks.filter((task) => task.status === "completed").length;
  const plannedMinutes = tasks.reduce((sum, task) => sum + task.duration, 0);
  const completedMinutes = tasks.filter((task) => task.status === "completed").reduce((sum, task) => sum + task.duration, 0);
  const percentage = tasks.length ? Math.round((completed / tasks.length) * 100) : 0;
  const bars = useMemo(() => [
    { day: "السبت", value: 0.45 }, { day: "الأحد", value: 0.7 }, { day: "الإثنين", value: 0.32 }, { day: "الثلاثاء", value: Math.max(percentage / 100, 0.12) }, { day: "الأربعاء", value: 0.2 }, { day: "الخميس", value: 0.1 }, { day: "الجمعة", value: 0.05 },
  ], [percentage]);

  return <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}><ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
    <View style={styles.topRow}><View><Text style={styles.title}>تقدمك الأسبوعي</Text><Text style={styles.subtitle}>كل إنجاز يستحق أن تفتخر به</Text></View><View style={styles.trophy} accessible={false}><MaterialIcons accessible={false} name="emoji-events" size={24} color="#946200" /></View></View>
    <View style={styles.scoreCard}><View><Text style={styles.scoreLabel}>نسبة الإنجاز</Text><Text style={styles.score}>{percentage}<Text style={styles.scoreSmall}>%</Text></Text><Text style={styles.scoreNote}>مقارنة بالأسبوع الماضي <Text style={styles.up}>+١٢٪</Text></Text></View><View style={styles.scoreRing} accessible={false}><MaterialIcons accessible={false} name="trending-up" size={34} color="#9CC7FF" /></View></View>
    <View style={styles.statGrid}>
      <View style={styles.statCard}><View style={[styles.statIcon, { backgroundColor: "#EAF3FF" }]} accessible={false}><MaterialIcons accessible={false} name="task-alt" size={20} color={skyText} /></View><Text style={styles.statNumber}>{completed}</Text><Text style={styles.statLabel}>مهام مكتملة</Text></View>
      <View style={styles.statCard}><View style={[styles.statIcon, { backgroundColor: "#E7F8F0" }]} accessible={false}><MaterialIcons accessible={false} name="schedule" size={20} color="#16865A" /></View><Text style={styles.statNumber}>{Math.round(completedMinutes / 60)}س</Text><Text style={styles.statLabel}>وقت منجز</Text></View>
      <View style={styles.statCard}><View style={[styles.statIcon, { backgroundColor: "#FFF4D9" }]} accessible={false}><MaterialIcons accessible={false} name="auto-awesome" size={20} color="#946200" /></View><Text style={styles.statNumber}>{Math.max(3, completed + 2)}</Text><Text style={styles.statLabel}>أيام متتالية</Text></View>
    </View>
    <View style={styles.chartCard}>
      <View style={styles.cardHeader}><Text style={styles.cardTitle}>نشاط المذاكرة</Text><Text style={styles.cardHint}>آخر ٧ أيام</Text></View>
      <View style={styles.chart} accessible accessibilityRole="image" accessibilityLabel={`مخطط نشاط المذاكرة لآخر سبعة أيام. نسبة الإنجاز الحالية ${percentage} بالمئة.`}>
        <View style={styles.gridLine} accessible={false} /><View style={[styles.gridLine, { top: "50%" }]} accessible={false} /><View style={styles.gridLineBottom} accessible={false} />
        <View style={styles.bars}>{bars.map((bar) => <View key={bar.day} style={styles.barItem} accessible={false}><View style={styles.barTrack}><View style={[styles.barFill, { height: `${bar.value * 100}%` }]} /></View><Text style={styles.barLabel}>{bar.day.slice(0, 3)}</Text></View>)}</View>
      </View>
    </View>
    <View style={styles.focusCard}><View style={styles.focusIcon} accessible={false}><MaterialIcons accessible={false} name="flag" size={22} color={skyText} /></View><View style={styles.focusCopy}><Text style={styles.focusTitle}>هدف الأسبوع</Text><Text style={styles.focusText}>أنجز {plannedMinutes > 0 ? Math.min(10, Math.max(5, completed + 3)) : 5} مهام إضافية قبل نهاية الأسبوع.</Text></View><MaterialIcons accessible={false} name="chevron-left" size={20} color="#52657A" /></View>
  </ScrollView></ScreenContainer>;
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
  scoreNote: { color: "#B5CCE7", fontSize: 10, marginTop: 2, textAlign: "right" },
  up: { color: "#72D3A5", fontWeight: "800" },
  scoreRing: { width: 74, height: 74, borderRadius: 37, borderWidth: 7, borderColor: "#26588C", backgroundColor: "#163B64", alignItems: "center", justifyContent: "center" },
  statGrid: { flexDirection: "row", gap: 9, marginBottom: 14 },
  statCard: { flex: 1, backgroundColor: "#fff", borderRadius: 17, padding: 12, alignItems: "center", borderWidth: 1, borderColor: "#D7E1EC" },
  statIcon: { width: 34, height: 34, borderRadius: 11, alignItems: "center", justifyContent: "center", marginBottom: 7 },
  statNumber: { color: ink, fontSize: 19, fontWeight: "900" },
  statLabel: { color: muted, fontSize: 10, marginTop: 3 },
  chartCard: { backgroundColor: "#fff", borderRadius: 19, padding: 17, borderWidth: 1, borderColor: "#D7E1EC" },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { color: ink, fontSize: 16, fontWeight: "900" },
  cardHint: { color: muted, fontSize: 11 },
  chart: { height: 170, marginTop: 18, position: "relative" },
  gridLine: { position: "absolute", top: "25%", left: 0, right: 0, height: 1, backgroundColor: "#C8D4E2" },
  gridLineBottom: { position: "absolute", bottom: 25, left: 0, right: 0, height: 1, backgroundColor: "#AEBCCD" },
  bars: { flexDirection: "row", height: "100%", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 4 },
  barItem: { height: "100%", alignItems: "center", justifyContent: "flex-end", width: 28 },
  barTrack: { height: 133, width: 16, backgroundColor: "#E2E9F1", borderRadius: 99, overflow: "hidden", justifyContent: "flex-end" },
  barFill: { width: 16, backgroundColor: skyText, borderRadius: 99 },
  barLabel: { color: muted, fontSize: 9, marginTop: 8 },
  focusCard: { backgroundColor: "#EAF3FF", borderRadius: 18, padding: 14, marginTop: 15, flexDirection: "row", alignItems: "center" },
  focusIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: "#D8EAFE", alignItems: "center", justifyContent: "center", marginLeft: 11 },
  focusCopy: { flex: 1 },
  focusTitle: { color: ink, fontWeight: "900", fontSize: 13, textAlign: "right" },
  focusText: { color: muted, fontSize: 11, marginTop: 3, lineHeight: 17, textAlign: "right" },
});
