import { MaterialIcons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { SmartDailyPlanCard } from "@/components/smart-daily-plan-card";
import { StudyDataStateCard } from "@/components/study-data-state";
import { useStudy, statusColor, statusLabel } from "@/lib/study-store";
import { formatLessonMetaLabel } from "@/shared/learning";

const ink = "#12233B";
const muted = "#4F6075";
const skyText = "#1D5FAF";

const dayRank = (day: string) => (day === "اليوم" ? 0 : day === "غدًا" ? 1 : 2);

/** يبني أيام الخطة من بيانات المهام نفسها بدل قائمة أيام ثابتة. */
function orderedDays(tasks: { day: string; dueDate?: string | null }[]): string[] {
  const seen = new Map<string, string | null>();
  for (const task of tasks) if (!seen.has(task.day)) seen.set(task.day, task.dueDate ?? null);
  return Array.from(seen.entries())
    .sort(([dayA, dateA], [dayB, dateB]) => {
      const byRank = dayRank(dayA) - dayRank(dayB);
      if (byRank !== 0) return byRank;
      return (dateA ?? "").localeCompare(dateB ?? "");
    })
    .map(([day]) => day);
}

export default function PlannerScreen() {
  const { tasks, getSubject, toggleTask, dataState } = useStudy();
  const canShowContent = dataState === "ready" || dataState === "demo";
  const [filter, setFilter] = useState<"all" | "pending" | "completed">("all");
  const days = useMemo(() => orderedDays(tasks), [tasks]);
  const filteredTasks = useMemo(() => tasks.filter((task) => filter === "all" || (filter === "completed" ? task.status === "completed" : task.status !== "completed")), [filter, tasks]);
  const completedToday = tasks.filter((task) => task.day === "اليوم" && task.status === "completed").length;
  const todayCount = tasks.filter((task) => task.day === "اليوم").length;
  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <View><Text style={styles.title}>الخطة الدراسية</Text><Text style={styles.subtitle}>رتّب وقتك، واترك للإنجاز أثره</Text></View>
          <View style={styles.calendar} accessible={false}><MaterialIcons accessible={false} name="event-note" size={22} color={skyText} /></View>
        </View>
        <StudyDataStateCard dataState={dataState} />
        {canShowContent && <>
        <SmartDailyPlanCard />
        <View style={styles.weekStrip}>
          {days.map((day, index) => <View key={day} style={[styles.day, index === 0 && styles.activeDay]}>
            <Text style={[styles.dayName, index === 0 && styles.activeText]}>{day}</Text>
            <Text style={[styles.dayCount, index === 0 && styles.activeText]}>{tasks.filter((task) => task.day === day).length} مهام</Text>
          </View>)}
        </View>
        <View style={styles.progressSummary}>
          <View style={styles.progressSummaryCopy}><Text style={styles.progressSummaryTitle}>إنجاز اليوم</Text><Text style={styles.progressSummaryText}>{completedToday} من {todayCount} مهام مكتملة</Text></View>
          <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${todayCount ? (completedToday / todayCount) * 100 : 0}%` }]} /></View>
        </View>
        <View style={styles.filters} accessibilityRole="tablist">
          {([ ["all", "كل المهام"], ["pending", "المتبقية"], ["completed", "المكتملة"] ] as const).map(([value, label]) => <Pressable key={value} onPress={() => setFilter(value)} style={[styles.filterChip, filter === value && styles.filterChipActive]} accessibilityRole="tab" accessibilityState={{ selected: filter === value }}><Text style={[styles.filterText, filter === value && styles.filterTextActive]}>{label}</Text></Pressable>)}
        </View>
        {days.map((day) => {
          const dayTasks = filteredTasks.filter((task) => task.day === day);
          if (!dayTasks.length) return null;
          return <View key={day} style={styles.daySection}>
            <View style={styles.dayHeader}><Text style={styles.dayLabel}>{day}</Text><View style={styles.line} accessible={false} /></View>
            {dayTasks.map((task) => {
              const subject = getSubject(task.subjectId);
              return <Pressable
                key={task.id}
                onPress={() => toggleTask(task.id)}
                accessibilityRole="button"
                accessibilityLabel={`${task.title}، ${subject.name}، ${task.type}، ${task.time}، الحالة: ${statusLabel(task.status)}`}
                accessibilityHint="اضغط للتبديل بين لم يبدأ وقيد الإنجاز ومكتمل"
                style={({ pressed }) => [styles.planCard, pressed && styles.pressed]}
              >
                <View style={styles.timeCol}><Text style={styles.time}>{task.time}</Text><View style={[styles.timelineDot, { backgroundColor: subject.color }]} accessible={false} /></View>
                <View style={[styles.planAccent, { backgroundColor: subject.color }]} accessible={false} />
                <View style={styles.planContent}>
                  <View style={styles.planTitleRow}><Text style={styles.planTitle}>{task.title}</Text><View style={[styles.statusBadge, { backgroundColor: `${statusColor(task.status)}18` }]} accessible={false}><Text style={[styles.statusText, { color: statusColor(task.status) }]}>{statusLabel(task.status)}</Text></View></View>
                  <Text style={[styles.subject, { color: subject.color }]}>{subject.name} · {task.type}</Text>
                  {formatLessonMetaLabel(task) ? (
                    <Text style={styles.lessonMeta} numberOfLines={1}>{formatLessonMetaLabel(task)}</Text>
                  ) : null}
                  <View style={styles.duration} accessible={false}><MaterialIcons accessible={false} name="schedule" size={14} color={muted} /><Text style={styles.durationText}>{task.duration} دقيقة مذاكرة</Text></View>
                </View>
              </Pressable>;
            })}
          </View>;
        })}
        {!filteredTasks.length && <View style={styles.emptyState}><MaterialIcons accessible={false} name="task-alt" size={25} color={skyText} /><Text style={styles.emptyTitle}>لا توجد مهام في هذا العرض</Text><Text style={styles.emptyText}>جرّب تغيير المرشح لرؤية بقية خطتك.</Text></View>}
        <View style={styles.note} accessible={false}><MaterialIcons accessible={false} name="touch-app" size={20} color={skyText} /><Text style={styles.noteText}>اضغط على أي مهمة لتحديث حالتها بسرعة.</Text></View>
        </>}
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 36, writingDirection: "rtl" },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 22 },
  title: { color: ink, fontSize: 26, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 13, marginTop: 5, textAlign: "right" },
  calendar: { width: 46, height: 46, borderRadius: 15, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  weekStrip: { flexDirection: "row", gap: 8, marginBottom: 26 },
  day: { flex: 1, minHeight: 62, borderRadius: 16, paddingVertical: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#fff", borderWidth: 1, borderColor: "#D7E1EC" },
  activeDay: { backgroundColor: "#0D2747", borderColor: "#0D2747" },
  dayName: { color: ink, fontSize: 11, fontWeight: "800" },
  dayCount: { color: muted, fontSize: 10, marginTop: 4 },
  activeText: { color: "#fff" },
  daySection: { marginBottom: 22 },
  dayHeader: { flexDirection: "row", alignItems: "center", marginBottom: 11 },
  dayLabel: { color: ink, fontSize: 16, fontWeight: "900", marginLeft: 10 },
  line: { height: 1, flex: 1, backgroundColor: "#C8D4E2" },
  planCard: { backgroundColor: "#fff", borderRadius: 17, marginBottom: 9, paddingVertical: 13, paddingHorizontal: 13, flexDirection: "row", borderWidth: 1, borderColor: "#D7E1EC", alignItems: "center" },
  pressed: { opacity: 0.8 },
  timeCol: { width: 54, alignItems: "center", position: "relative" },
  time: { color: muted, fontSize: 11, fontWeight: "700" },
  timelineDot: { width: 7, height: 7, borderRadius: 4, marginTop: 8 },
  planAccent: { width: 4, alignSelf: "stretch", borderRadius: 99, marginHorizontal: 11 },
  planContent: { flex: 1 },
  planTitleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  planTitle: { color: ink, fontSize: 14, fontWeight: "800", flex: 1, textAlign: "right" },
  statusBadge: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 4 },
  statusText: { fontSize: 9, fontWeight: "800" },
  subject: { fontSize: 11, fontWeight: "700", marginTop: 8, textAlign: "right" },
  lessonMeta: { color: muted, fontSize: 11, fontWeight: "600", marginTop: 4, textAlign: "right" },
  duration: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8 },
  durationText: { color: muted, fontSize: 10 },
  note: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 14, marginTop: 2 },
  noteText: { color: muted, fontSize: 11 },
  progressSummary: { backgroundColor: "#EAF3FF", borderRadius: 17, padding: 14, marginBottom: 12 },
  progressSummaryCopy: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  progressSummaryTitle: { color: ink, fontSize: 13, fontWeight: "900" },
  progressSummaryText: { color: skyText, fontSize: 11, fontWeight: "800" },
  progressTrack: { height: 7, backgroundColor: "#CFE3FB", borderRadius: 99, overflow: "hidden", marginTop: 10 },
  progressFill: { height: "100%", backgroundColor: skyText, borderRadius: 99 },
  filters: { flexDirection: "row", gap: 8, marginBottom: 20 },
  filterChip: { borderRadius: 99, backgroundColor: "#fff", borderWidth: 1, borderColor: "#D7E1EC", paddingHorizontal: 13, paddingVertical: 8 },
  filterChipActive: { backgroundColor: "#0D2747", borderColor: "#0D2747" },
  filterText: { color: muted, fontSize: 11, fontWeight: "800" },
  filterTextActive: { color: "#fff" },
  emptyState: { alignItems: "center", paddingVertical: 35, backgroundColor: "#fff", borderRadius: 17, borderWidth: 1, borderColor: "#D7E1EC" },
  emptyTitle: { color: ink, fontSize: 14, fontWeight: "900", marginTop: 8 },
  emptyText: { color: muted, fontSize: 11, marginTop: 5 },
});
