import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { StudyDataStateCard } from "@/components/study-data-state";
import { SubjectLibraryPanel } from "@/components/subject-library-panel";
import { DEMO_MODE } from "@/constants/app-mode";
import { statusColor, statusLabel, useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import { buildCurriculumProgressMap } from "@/shared/student-focus";
import { groupSubjectUnitsAndLessons } from "@/shared/student-progress";

const navy = "#0D2747";
const ink = "#12233B";
const muted = "#4F6075";
const skyText = "#1D5FAF";
const green = "#16865A";
const amber = "#B54708";

export default function SubjectsScreen() {
  const router = useRouter();
  const { subjects, tasks, role, getSubject, dataState } = useStudy();
  const [expandedSubjectId, setExpandedSubjectId] = useState<string | null>(null);
  const [expandedLessonKey, setExpandedLessonKey] = useState<string | null>(null);
  const canShowContent = dataState === "ready" || dataState === "demo";

  const examsQuery = trpc.exams.list.useQuery(undefined, {
    enabled: !DEMO_MODE && dataState === "ready",
    retry: false,
  });

  const examsList = examsQuery.data;
  const curriculumTracks = useMemo(
    () => (role === "student" ? buildCurriculumProgressMap(subjects, tasks) : []),
    [role, subjects, tasks],
  );
  const examsBySubjectName = useMemo(() => {
    const map = new Map<string, NonNullable<typeof examsList>>();
    for (const exam of examsList ?? []) {
      const name = String(exam.subjectName ?? "").trim();
      if (!name) continue;
      const list = map.get(name) ?? [];
      list.push(exam);
      map.set(name, list);
    }
    return map;
  }, [examsList]);

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <View>
            <Text style={styles.title}>موادي الدراسية</Text>
            <Text style={styles.subtitle}>الوحدات والدروس والواجبات والاختبارات لكل مادة</Text>
          </View>
          <View style={styles.bookIcon} accessible={false}>
            <MaterialIcons accessible={false} name="auto-stories" size={23} color={skyText} />
          </View>
        </View>
        <StudyDataStateCard dataState={dataState} />
        {canShowContent && role === "student" ? (
          <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>
            <View style={{ flex: 1, backgroundColor: navy, borderRadius: 12, paddingVertical: 10, alignItems: "center" }}>
              <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "900" }}>موادي ومكتبتي</Text>
            </View>
            <Pressable
              onPress={() => router.push("/planner" as Href)}
              style={{ flex: 1, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#D7E1EC", borderRadius: 12, paddingVertical: 10, alignItems: "center" }}
              accessibilityRole="button"
            >
              <Text style={{ color: navy, fontSize: 12, fontWeight: "800" }}>خطتي الأسبوعية</Text>
            </Pressable>
          </View>
        ) : null}
        {canShowContent && (
          <>
            <View style={styles.summary}>
              <Text style={styles.summaryNumber}>{subjects.length}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.summaryTitle}>المواد المسجلة في خطتك</Text>
                <Text style={styles.summaryText}>
                  {tasks.length} دروس وواجبات · {tasks.filter((t) => t.status === "completed").length} منجزة
                </Text>
              </View>
              <MaterialIcons accessible={false} name="school" size={32} color="#A7C9F7" />
            </View>

            {role === "student" && curriculumTracks.length > 0 ? (
              <View style={styles.mapCard}>
                <View style={styles.mapHeader}>
                  <MaterialIcons name="route" size={20} color={skyText} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.mapTitle}>خريطة تقدم المنهج البصرية</Text>
                    <Text style={styles.mapSubtitle}>
                      مسار الوحدات الدراسية لكل مادة بناءً على الدروس والمهام المنجزة
                    </Text>
                  </View>
                </View>
                <View style={{ gap: 12 }}>
                  {curriculumTracks.map((track) => (
                    <View key={track.subjectId} style={styles.trackBox}>
                      <View style={styles.trackHead}>
                        <Text style={[styles.trackPct, { color: track.subjectColor }]}>
                          {track.overallPercent}%
                        </Text>
                        <View style={styles.trackNameRow}>
                          <Text style={styles.trackName}>{track.subjectName}</Text>
                          <View style={[styles.trackDot, { backgroundColor: track.subjectColor }]} />
                        </View>
                      </View>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.nodesRow}
                      >
                        {track.units.map((unit, idx) => {
                          const nodeColor =
                            unit.status === "completed"
                              ? green
                              : unit.status === "in_progress"
                                ? skyText
                                : "#94A3B8";
                          const nodeBg =
                            unit.status === "completed"
                              ? "#ECFDF5"
                              : unit.status === "in_progress"
                                ? "#EAF3FF"
                                : "#F8FAFC";
                          return (
                            <View key={unit.unitKey} style={styles.nodeSegment}>
                              <Pressable
                                onPress={() => setExpandedSubjectId(track.subjectId)}
                                style={[
                                  styles.unitNode,
                                  { backgroundColor: nodeBg, borderColor: nodeColor },
                                ]}
                                accessibilityRole="button"
                              >
                                <View style={styles.unitNodeTop}>
                                  <MaterialIcons
                                    name={
                                      unit.status === "completed"
                                        ? "check-circle"
                                        : unit.status === "in_progress"
                                          ? "timelapse"
                                          : "radio-button-unchecked"
                                    }
                                    size={14}
                                    color={nodeColor}
                                  />
                                  <Text style={[styles.unitNodePct, { color: nodeColor }]}>
                                    {unit.percent}%
                                  </Text>
                                </View>
                                <Text style={styles.unitNodeLabel} numberOfLines={1}>
                                  {unit.unitLabel}
                                </Text>
                                <Text style={styles.unitNodeMeta}>
                                  {unit.completedTasks}/{unit.totalTasks} مهام
                                </Text>
                              </Pressable>
                              {idx < track.units.length - 1 ? (
                                <View
                                  style={[
                                    styles.nodeConnector,
                                    unit.status === "completed" && { backgroundColor: green },
                                  ]}
                                />
                              ) : null}
                            </View>
                          );
                        })}
                      </ScrollView>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}

            <View style={styles.subjectList}>
              {subjects.length ? (
                subjects.map((subject) => {
                  const subjectTasks = tasks.filter((task) => task.subjectId === subject.id);
                  const completed = subjectTasks.filter((task) => task.status === "completed").length;
                  const pct = subjectTasks.length ? Math.round((completed / subjectTasks.length) * 100) : 0;
                  const isExpanded = expandedSubjectId === subject.id;
                  const units = isExpanded ? groupSubjectUnitsAndLessons(subjectTasks) : [];
                  const allLessons = units.flatMap((u) => u.lessons);
                  const studiedLessons = allLessons.filter((l) => l.studied).length;
                  const unstudiedLessons = allLessons.length - studiedLessons;
                  const subjectExams = examsBySubjectName.get(subject.name.trim()) ?? [];
                  const teacherName =
                    subject.teacher || subjectTasks.find((t) => t.teacherName)?.teacherName || "";

                  return (
                    <View key={subject.id} style={styles.subjectWrapper}>
                      <Pressable
                        style={({ pressed }) => [styles.subjectCard, pressed && styles.cardPressed]}
                        onPress={() => {
                          setExpandedSubjectId(isExpanded ? null : subject.id);
                          setExpandedLessonKey(null);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isExpanded }}
                        accessibilityLabel={`عرض وحدات ودروس مادة ${subject.name}`}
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
                            {teacherName ? `${teacherName} · ` : ""}
                            {subjectTasks.length} مهام · إنجاز {pct}%
                            {subjectExams.length ? ` · ${subjectExams.length} اختبارات` : ""}
                          </Text>
                          <View style={styles.subjectProgress} accessible={false}>
                            <View
                              style={[
                                styles.subjectFill,
                                {
                                  backgroundColor: subject.color,
                                  width: `${subjectTasks.length ? Math.max(pct, 8) : 0}%`,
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
                          {/* ملخص سريع للمادة */}
                          <View style={styles.subjectMiniStats}>
                            <View style={styles.miniStatBox}>
                              <Text style={[styles.miniStatNum, { color: green }]}>{studiedLessons}</Text>
                              <Text style={styles.miniStatLabel}>دروس منجزة</Text>
                            </View>
                            <View style={styles.miniStatBox}>
                              <Text style={[styles.miniStatNum, { color: amber }]}>{unstudiedLessons}</Text>
                              <Text style={styles.miniStatLabel}>متبقية</Text>
                            </View>
                            <View style={styles.miniStatBox}>
                              <Text style={[styles.miniStatNum, { color: skyText }]}>{subjectExams.length}</Text>
                              <Text style={styles.miniStatLabel}>اختبارات</Text>
                            </View>
                          </View>

                          {/* قائمة الوحدات والدروس */}
                          {units.length ? (
                            units.map((unit) => (
                              <View key={unit.unitKey} style={styles.unitBlock}>
                                <View style={styles.unitHeader}>
                                  <Text style={styles.unitTitle}>{unit.unitLabel}</Text>
                                  <Text style={styles.unitCount}>
                                    {unit.completedCount}/{unit.totalCount}
                                  </Text>
                                </View>
                                {unit.lessons.map((lesson) => {
                                  const fullKey = `${subject.id}:${unit.unitKey}:${lesson.lessonKey}`;
                                  const lessonOpen = expandedLessonKey === fullKey;
                                  return (
                                    <View key={fullKey} style={styles.lessonCard}>
                                      <Pressable
                                        onPress={() => setExpandedLessonKey(lessonOpen ? null : fullKey)}
                                        style={styles.lessonRow}
                                        accessibilityRole="button"
                                        accessibilityState={{ expanded: lessonOpen }}
                                      >
                                        <View
                                          style={[
                                            styles.statusPill,
                                            { backgroundColor: lesson.studied ? "#E7F8F0" : "#EAF3FF" },
                                          ]}
                                        >
                                          <Text
                                            style={[
                                              styles.statusPillText,
                                              { color: lesson.studied ? green : skyText },
                                            ]}
                                          >
                                            {lesson.studied ? "تمت دراسته" : "قيد المتابعة"}
                                          </Text>
                                        </View>
                                        <View style={styles.drawerCopy}>
                                          <Text style={styles.drawerTitle}>
                                            {lesson.lessonNumber ? `الدرس ${lesson.lessonNumber}: ` : ""}
                                            {lesson.lessonTitle}
                                          </Text>
                                          <Text style={styles.drawerMeta}>
                                            {lesson.completedCount}/{lesson.totalCount} مهام
                                            {lesson.homeworkCount ? ` · ${lesson.homeworkCount} واجب` : ""}
                                            {lesson.minutesSpent ? ` · ${lesson.minutesSpent}د فعلي` : ""}
                                          </Text>
                                        </View>
                                      </Pressable>

                                      {lessonOpen ? (
                                        <View style={styles.lessonDetails}>
                                          {lesson.tasks.map((task) => (
                                            <View key={task.id} style={styles.lessonTaskItem}>
                                              <View style={styles.drawerCopy}>
                                                <Text style={styles.lessonTaskTitle}>{task.title}</Text>
                                                <Text style={styles.drawerMeta}>
                                                  {task.type} · {task.day === "اليوم" ? task.time : task.day}
                                                  {task.pagesRef ? ` · ${task.pagesRef}` : ""}
                                                </Text>
                                                {task.description ? (
                                                  <Text style={styles.lessonTaskDesc} numberOfLines={2}>
                                                    {task.description}
                                                  </Text>
                                                ) : null}
                                              </View>
                                              <View
                                                style={[
                                                  styles.statusPill,
                                                  { backgroundColor: `${statusColor(task.status)}1A` },
                                                ]}
                                              >
                                                <Text
                                                  style={[
                                                    styles.statusPillText,
                                                    { color: statusColor(task.status) },
                                                  ]}
                                                >
                                                  {statusLabel(task.status)}
                                                </Text>
                                              </View>
                                            </View>
                                          ))}
                                          <Pressable
                                            onPress={() => {
                                              const qs = new URLSearchParams({
                                                subjectName: subject.name,
                                                unitLabel: unit.unitLabel,
                                                lessonTitle: lesson.lessonTitle,
                                                service: "explain",
                                              }).toString();
                                              router.push(`/ai-tutor?${qs}` as Href);
                                            }}
                                            style={styles.aiHelpBtn}
                                            accessibilityRole="button"
                                          >
                                            <MaterialIcons name="auto-awesome" size={15} color="#fff" />
                                            <Text style={styles.aiHelpBtnText}>ساعدني في فهم هذا الدرس (المعلم الذكي)</Text>
                                          </Pressable>
                                        </View>
                                      ) : null}
                                    </View>
                                  );
                                })}
                              </View>
                            ))
                          ) : (
                            <Text style={styles.drawerEmpty}>لا توجد دروس أو مهام مسندة لهذه المادة حاليًا.</Text>
                          )}

                          {/* اختبارات المادة المرتبطة */}
                          {subjectExams.length ? (
                            <View style={styles.examsBox}>
                              <Text style={styles.unitTitle}>اختبارات المادة ({subjectExams.length})</Text>
                              {subjectExams.slice(0, 3).map((ex) => (
                                <View key={ex.id} style={styles.examRow}>
                                  <Text style={styles.examScore}>
                                    {typeof ex.percent === "number" ? `${ex.percent}%` : "متاح"}
                                  </Text>
                                  <Text style={styles.examTitle} numberOfLines={1}>
                                    {ex.title}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          ) : null}

                          <View style={styles.drawerActionsRow}>
                            <Pressable
                              style={[styles.openTodayBtn, { flex: 1 }]}
                              onPress={() => router.push("/(tabs)")}
                              accessibilityRole="button"
                            >
                              <Text style={styles.openTodayText}>فتح خطة اليوم</Text>
                              <MaterialIcons name="chevron-left" size={18} color={skyText} />
                            </Pressable>
                            {subjectExams.length ? (
                              <Pressable
                                style={[styles.openTodayBtn, { backgroundColor: "#FFF4E5" }]}
                                onPress={() => router.push("/(tabs)/exams" as Href)}
                                accessibilityRole="button"
                              >
                                <Text style={[styles.openTodayText, { color: amber }]}>الاختبارات</Text>
                              </Pressable>
                            ) : null}
                          </View>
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
  summary: { backgroundColor: navy, borderRadius: 20, padding: 18, flexDirection: "row", alignItems: "center", gap: 13, marginBottom: 20 },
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
  drawer: { borderTopWidth: 1, borderTopColor: "#E4ECF4", paddingHorizontal: 14, paddingVertical: 12, backgroundColor: "#F9FBFE", gap: 10 },
  subjectMiniStats: { flexDirection: "row", gap: 8 },
  miniStatBox: { flex: 1, backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#E4ECF4", paddingVertical: 8, alignItems: "center" },
  miniStatNum: { fontSize: 15, fontWeight: "900" },
  miniStatLabel: { color: muted, fontSize: 10, fontWeight: "700", marginTop: 2 },
  unitBlock: { backgroundColor: "#fff", borderRadius: 14, borderWidth: 1, borderColor: "#E4ECF4", padding: 11, gap: 7 },
  unitHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: "#EEF3F9" },
  unitTitle: { color: navy, fontSize: 13, fontWeight: "900", textAlign: "right" },
  unitCount: { color: skyText, fontSize: 11, fontWeight: "900" },
  lessonCard: { borderRadius: 10, backgroundColor: "#F8FBFF", padding: 8 },
  lessonRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  drawerCopy: { flex: 1 },
  drawerTitle: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right" },
  drawerMeta: { color: muted, fontSize: 10, marginTop: 2, textAlign: "right" },
  lessonDetails: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#E3EDF8", gap: 6 },
  lessonTaskItem: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, backgroundColor: "#fff", borderRadius: 9, padding: 8, borderWidth: 1, borderColor: "#E8EFF6" },
  lessonTaskTitle: { color: ink, fontSize: 12, fontWeight: "700", textAlign: "right" },
  lessonTaskDesc: { color: muted, fontSize: 10, marginTop: 3, textAlign: "right" },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
  statusPillText: { fontSize: 10, fontWeight: "800" },
  drawerEmpty: { color: muted, fontSize: 12, textAlign: "center", paddingVertical: 6 },
  examsBox: { backgroundColor: "#fff", borderRadius: 14, borderWidth: 1, borderColor: "#E4ECF4", padding: 11, gap: 6 },
  examRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  examTitle: { flex: 1, color: ink, fontSize: 12, fontWeight: "700", textAlign: "right" },
  examScore: { color: amber, fontSize: 11, fontWeight: "900" },
  drawerActionsRow: { flexDirection: "row", gap: 8 },
  openTodayBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12, backgroundColor: "#EAF3FF" },
  openTodayText: { color: skyText, fontSize: 12, fontWeight: "800" },
  aiHelpBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: navy, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10, marginTop: 2 },
  aiHelpBtnText: { color: "#fff", fontSize: 11, fontWeight: "800" },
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
  mapCard: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 15, marginBottom: 16, gap: 12 },
  mapHeader: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  mapTitle: { color: navy, fontSize: 15, fontWeight: "900", textAlign: "right" },
  mapSubtitle: { color: muted, fontSize: 11, marginTop: 2, textAlign: "right" },
  trackBox: { backgroundColor: "#F8FBFF", borderRadius: 14, borderWidth: 1, borderColor: "#E3EDF8", padding: 11, gap: 9 },
  trackHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  trackNameRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  trackDot: { width: 9, height: 9, borderRadius: 5 },
  trackName: { color: ink, fontSize: 13, fontWeight: "900" },
  trackPct: { fontSize: 12, fontWeight: "900" },
  nodesRow: { flexDirection: "row-reverse", alignItems: "center", paddingVertical: 2 },
  nodeSegment: { flexDirection: "row-reverse", alignItems: "center" },
  unitNode: { width: 132, borderRadius: 12, borderWidth: 1.5, padding: 9, gap: 3 },
  unitNodeTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  unitNodePct: { fontSize: 10, fontWeight: "900" },
  unitNodeLabel: { color: ink, fontSize: 11, fontWeight: "800", textAlign: "right" },
  unitNodeMeta: { color: muted, fontSize: 10, textAlign: "right" },
  nodeConnector: { width: 18, height: 3, backgroundColor: "#CBD5E1", borderRadius: 2, marginHorizontal: 2 },
});
