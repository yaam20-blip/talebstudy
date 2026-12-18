import { MaterialIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { StudyDataStateCard } from "@/components/study-data-state";
import { SubjectLibraryPanel } from "@/components/subject-library-panel";
import { statusColor, statusLabel, useStudy } from "@/lib/study-store";

const ink = "#12233B";
const muted = "#4F6075";
const skyText = "#1D5FAF";

export default function SubjectsScreen() {
  const router = useRouter();
  const { subjects, tasks, role, getSubject, dataState } = useStudy();
  const [expandedSubjectId, setExpandedSubjectId] = useState<string | null>(null);
  const canShowContent = dataState === "ready" || dataState === "demo";

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <View>
            <Text style={styles.title}>موادي الدراسية</Text>
            <Text style={styles.subtitle}>دروسك المدرسية وواجباتك في مكان واحد</Text>
          </View>
          <View style={styles.bookIcon} accessible={false}>
            <MaterialIcons accessible={false} name="auto-stories" size={23} color={skyText} />
          </View>
        </View>
        <StudyDataStateCard dataState={dataState} />
        {canShowContent && (
          <>
            <View style={styles.summary}>
              <Text style={styles.summaryNumber}>{subjects.length}</Text>
              <View>
                <Text style={styles.summaryTitle}>مواد هذا الأسبوع</Text>
                <Text style={styles.summaryText}>{tasks.length} دروس وواجبات مجدولة</Text>
              </View>
              <MaterialIcons accessible={false} name="school" size={32} color="#A7C9F7" />
            </View>

            <View style={styles.subjectList}>
              {subjects.length ? (
                subjects.map((subject) => {
                  const subjectTasks = tasks.filter((task) => task.subjectId === subject.id);
                  const completed = subjectTasks.filter((task) => task.status === "completed").length;
                  const isExpanded = expandedSubjectId === subject.id;

                  return (
                    <View key={subject.id} style={styles.subjectWrapper}>
                      <Pressable
                        style={({ pressed }) => [styles.subjectCard, pressed && styles.cardPressed]}
                        onPress={() => setExpandedSubjectId(isExpanded ? null : subject.id)}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isExpanded }}
                        accessibilityLabel={`عرض مهام مادة ${subject.name}`}
                      >
                        <View
                          style={[styles.subjectIcon, { backgroundColor: `${subject.color}18` }]}
                          accessible={false}
                        >
                          <MaterialIcons
                            accessible={false}
                            name={subject.icon as keyof typeof MaterialIcons.glyphMap}
                            size={24}
                            color={subject.color}
                          />
                        </View>
                        <View style={styles.subjectBody}>
                          <Text style={styles.subjectTitle}>{subject.name}</Text>
                          <Text style={styles.teacher}>
                            {subject.teacher ? `${subject.teacher} · ` : ""}
                            {subjectTasks.length} مهام
                          </Text>
                          <View style={styles.subjectProgress} accessible={false}>
                            <View
                              style={[
                                styles.subjectFill,
                                {
                                  backgroundColor: subject.color,
                                  width: `${subjectTasks.length ? Math.max((completed / subjectTasks.length) * 100, 8) : 0}%`,
                                },
                              ]}
                            />
                          </View>
                        </View>
                        <View style={styles.subjectCount} accessible={false}>
                          <Text style={[styles.countNumber, { color: subject.color }]}>
                            {completed}/{subjectTasks.length}
                          </Text>
                          <MaterialIcons
                            accessible={false}
                            name={isExpanded ? "expand-less" : "expand-more"}
                            size={22}
                            color="#52657A"
                          />
                        </View>
                      </Pressable>

                      {isExpanded ? (
                        <View style={styles.drawer}>
                          {subjectTasks.length ? (
                            subjectTasks.slice(0, 8).map((task) => (
                              <View key={task.id} style={styles.drawerRow}>
                                <View style={styles.drawerCopy}>
                                  <Text style={styles.drawerTitle}>{task.title}</Text>
                                  <Text style={styles.drawerMeta}>
                                    {task.day === "اليوم" ? task.time : task.day}
                                    {task.pagesRef ? ` · ${task.pagesRef}` : ""}
                                    {task.minutesSpent ? ` · ${task.minutesSpent}د فعلي` : ""}
                                  </Text>
                                </View>
                                <View
                                  style={[
                                    styles.statusPill,
                                    { backgroundColor: `${statusColor(task.status)}1A` },
                                  ]}
                                >
                                  <Text style={[styles.statusPillText, { color: statusColor(task.status) }]}>
                                    {statusLabel(task.status)}
                                  </Text>
                                </View>
                              </View>
                            ))
                          ) : (
                            <Text style={styles.drawerEmpty}>لا توجد مهام مسندة لهذه المادة حاليًا.</Text>
                          )}
                          <Pressable
                            style={styles.openTodayBtn}
                            onPress={() => router.push("/(tabs)")}
                            accessibilityRole="button"
                          >
                            <Text style={styles.openTodayText}>فتح خطة اليوم للبدء بالمذاكرة</Text>
                            <MaterialIcons name="chevron-left" size={18} color={skyText} />
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  );
                })
              ) : (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyTitle}>لا توجد مواد مرتبطة بعد</Text>
                  <Text style={styles.emptyText}>ستظهر موادك تلقائيًا فور إسناد المهام من معلميك.</Text>
                </View>
              )}
            </View>

            <View style={styles.upcoming}>
              <View style={styles.upcomingHeader}>
                <Text style={styles.upcomingTitle}>أقرب درس</Text>
                <Pressable onPress={() => router.push("/(tabs)/planner")} accessibilityRole="button">
                  <Text style={styles.upcomingLink}>عرض الخطة الذكية</Text>
                </Pressable>
              </View>
              {tasks
                .filter((task) => task.status !== "completed")
                .slice(0, 3)
                .map((task) => {
                  const subject = getSubject(task.subjectId);
                  return (
                    <View key={task.id} style={styles.upcomingRow}>
                      <View style={[styles.miniDot, { backgroundColor: subject.color }]} accessible={false} />
                      <Text style={styles.upcomingTask}>{task.title}</Text>
                      <Text style={styles.upcomingTime}>{task.day === "اليوم" ? task.time : task.day}</Text>
                    </View>
                  );
                })}
            </View>
            <SubjectLibraryPanel role={role} filterSubjectId={expandedSubjectId} />
          </>
        )}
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
  subjectWrapper: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", overflow: "hidden" },
  subjectCard: { padding: 13, flexDirection: "row", alignItems: "center" },
  cardPressed: { backgroundColor: "#F4F8FD" },
  subjectIcon: { width: 48, height: 48, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  subjectBody: { flex: 1, marginHorizontal: 12 },
  subjectTitle: { color: ink, fontSize: 15, fontWeight: "800", textAlign: "right" },
  teacher: { color: muted, fontSize: 11, marginTop: 4, textAlign: "right" },
  subjectProgress: { height: 5, backgroundColor: "#D7E1EC", borderRadius: 99, overflow: "hidden", marginTop: 10 },
  subjectFill: { height: 5, borderRadius: 99 },
  subjectCount: { alignItems: "center", gap: 5 },
  countNumber: { fontSize: 11, fontWeight: "900" },
  drawer: { borderTopWidth: 1, borderTopColor: "#E4ECF4", paddingHorizontal: 14, paddingVertical: 10, backgroundColor: "#F9FBFE", gap: 8 },
  drawerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: "#E8EFF6" },
  drawerCopy: { flex: 1 },
  drawerTitle: { color: ink, fontSize: 13, fontWeight: "700", textAlign: "right" },
  drawerMeta: { color: muted, fontSize: 11, marginTop: 2, textAlign: "right" },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
  statusPillText: { fontSize: 10, fontWeight: "800" },
  drawerEmpty: { color: muted, fontSize: 12, textAlign: "center", paddingVertical: 6 },
  openTodayBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingVertical: 8, marginTop: 2, borderRadius: 12, backgroundColor: "#EAF3FF" },
  openTodayText: { color: skyText, fontSize: 12, fontWeight: "800" },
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
