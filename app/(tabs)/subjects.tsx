import { MaterialIcons } from "@expo/vector-icons";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { StudyDataStateCard } from "@/components/study-data-state";
import { useStudy } from "@/lib/study-store";

const ink = "#12233B";
const muted = "#4F6075";
const skyText = "#1D5FAF";

export default function SubjectsScreen() {
  const { subjects, tasks, getSubject, dataState } = useStudy();
  const canShowContent = dataState === "ready" || dataState === "demo";
  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <View><Text style={styles.title}>موادي الدراسية</Text><Text style={styles.subtitle}>دروسك المدرسية في مكان واحد</Text></View>
          <View style={styles.bookIcon} accessible={false}><MaterialIcons accessible={false} name="auto-stories" size={23} color={skyText} /></View>
        </View>
        <StudyDataStateCard dataState={dataState} />
        {canShowContent && <>
        <View style={styles.summary}>
          <Text style={styles.summaryNumber}>{subjects.length}</Text>
          <View><Text style={styles.summaryTitle}>مواد هذا الأسبوع</Text><Text style={styles.summaryText}>{tasks.length} دروس وواجبات مجدولة</Text></View>
          <MaterialIcons accessible={false} name="school" size={32} color="#A7C9F7" />
        </View>
        <View style={styles.subjectList}>{subjects.length ? subjects.map((subject) => {
          const subjectTasks = tasks.filter((task) => task.subjectId === subject.id);
          const completed = subjectTasks.filter((task) => task.status === "completed").length;
          return <View key={subject.id} style={styles.subjectCard}>
            <View style={[styles.subjectIcon, { backgroundColor: `${subject.color}18` }]} accessible={false}><MaterialIcons accessible={false} name={subject.icon as keyof typeof MaterialIcons.glyphMap} size={24} color={subject.color} /></View>
            <View style={styles.subjectBody}>
              <Text style={styles.subjectTitle}>{subject.name}</Text>
              <Text style={styles.teacher}>{subject.teacher ? `${subject.teacher} · ` : ""}{subjectTasks.length} مهام</Text>
              <View style={styles.subjectProgress} accessible={false}><View style={[styles.subjectFill, { backgroundColor: subject.color, width: `${subjectTasks.length ? Math.max((completed / subjectTasks.length) * 100, 8) : 0}%` }]} /></View>
            </View>
            <View style={styles.subjectCount} accessible={false}><Text style={[styles.countNumber, { color: subject.color }]}>{completed}/{subjectTasks.length}</Text><MaterialIcons accessible={false} name="chevron-left" size={20} color="#52657A" /></View>
          </View>;
        }) : <View style={styles.emptyCard}><Text style={styles.emptyTitle}>لا توجد مواد مرتبطة بعد</Text><Text style={styles.emptyText}>ستظهر موادك تلقائيًا فور إسناد المهام من معلميك.</Text></View>}</View>
        <View style={styles.upcoming}>
          <View style={styles.upcomingHeader}><Text style={styles.upcomingTitle}>أقرب درس</Text><Text style={styles.upcomingLink}>هذا الأسبوع</Text></View>
          {tasks.filter((task) => task.status !== "completed").slice(0, 3).map((task) => {
            const subject = getSubject(task.subjectId);
            return <View key={task.id} style={styles.upcomingRow}>
              <View style={[styles.miniDot, { backgroundColor: subject.color }]} accessible={false} />
              <Text style={styles.upcomingTask}>{task.title}</Text>
              <Text style={styles.upcomingTime}>{task.day === "اليوم" ? task.time : task.day}</Text>
            </View>;
          })}
        </View>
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
  bookIcon: { width: 46, height: 46, borderRadius: 15, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  summary: { backgroundColor: "#0D2747", borderRadius: 20, padding: 18, flexDirection: "row", alignItems: "center", gap: 13, marginBottom: 20 },
  summaryNumber: { color: "#fff", fontSize: 30, fontWeight: "900" },
  summaryTitle: { color: "#fff", fontSize: 14, fontWeight: "800", textAlign: "right" },
  summaryText: { color: "#BDD0E6", fontSize: 11, marginTop: 3, textAlign: "right" },
  subjectList: { gap: 10 },
  subjectCard: { backgroundColor: "#fff", borderRadius: 18, padding: 13, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: "#D7E1EC" },
  subjectIcon: { width: 48, height: 48, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  subjectBody: { flex: 1, marginHorizontal: 12 },
  subjectTitle: { color: ink, fontSize: 15, fontWeight: "800", textAlign: "right" },
  teacher: { color: muted, fontSize: 11, marginTop: 4, textAlign: "right" },
  subjectProgress: { height: 5, backgroundColor: "#D7E1EC", borderRadius: 99, overflow: "hidden", marginTop: 10 },
  subjectFill: { height: 5, borderRadius: 99 },
  subjectCount: { alignItems: "center", gap: 5 },
  countNumber: { fontSize: 11, fontWeight: "900" },
  upcoming: { marginTop: 24, backgroundColor: "#fff", borderRadius: 18, padding: 16, borderWidth: 1, borderColor: "#D7E1EC" },
  upcomingHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  upcomingTitle: { color: ink, fontSize: 16, fontWeight: "900" },
  upcomingLink: { color: skyText, fontSize: 11, fontWeight: "700" },
  upcomingRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderTopWidth: 1, borderTopColor: "#D7E1EC" },
  miniDot: { width: 7, height: 7, borderRadius: 4, marginLeft: 9 },
  upcomingTask: { color: ink, fontSize: 12, fontWeight: "700", flex: 1, textAlign: "right" },
  upcomingTime: { color: muted, fontSize: 10, marginRight: 8 },
  emptyCard: { backgroundColor: "#fff", borderRadius: 18, padding: 20, alignItems: "center", borderWidth: 1, borderColor: "#D7E1EC" },
  emptyTitle: { color: ink, fontSize: 14, fontWeight: "900" },
  emptyText: { color: muted, fontSize: 11, marginTop: 5, textAlign: "center" },
});
