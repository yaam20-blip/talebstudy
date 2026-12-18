import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { SelectDropdown } from "@/components/select-dropdown";
import type { TeacherComposerPrefill } from "@/components/teacher-task-composer";
import { trpc } from "@/lib/trpc";
import { formatClassDisplayName } from "@/shared/learning";
import { TEACHER_AI_TOOLS, type TeacherAiTool } from "@/shared/teacher-dashboard";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

export function TeacherCurriculumAndAiPanel({
  schoolId,
  mode,
  onSendDraftToComposer,
}: {
  schoolId: string | null;
  mode: "curriculum" | "ai";
  onSendDraftToComposer: (prefill: TeacherComposerPrefill) => void;
}) {
  const [period, setPeriod] = useState<"daily" | "weekly" | "monthly">("weekly");
  const [filterClassId, setFilterClassId] = useState<string | null>(null);
  const [filterSubjectId, setFilterSubjectId] = useState<string | null>(null);

  // مساعد المعلم الذكي
  const [aiClassId, setAiClassId] = useState<string | null>(null);
  const [aiSubjectId, setAiSubjectId] = useState<string | null>(null);
  const [aiLessonTitle, setAiLessonTitle] = useState("");
  const [aiCustomPrompt, setAiCustomPrompt] = useState("");
  const [aiDraftText, setAiDraftText] = useState<string | null>(null);
  const [aiDraftMeta, setAiDraftMeta] = useState<{
    tool: TeacherAiTool;
    title: string;
    suggestedTaskTitle?: string;
    suggestedInstructions?: string;
    suggestedEstimatedMinutes?: number;
    sourceNote: string;
  } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const classesQuery = trpc.teacher.classes.useQuery(
    { schoolId: schoolId! },
    { enabled: Boolean(schoolId), retry: false },
  );
  const activeFilterClass = filterClassId;
  const activeAiClass = aiClassId ?? classesQuery.data?.[0]?.id ?? null;

  const filterSubjectsQuery = trpc.teacher.subjects.useQuery(
    { schoolId: schoolId!, classId: activeFilterClass! },
    { enabled: Boolean(schoolId && activeFilterClass), retry: false },
  );
  const aiSubjectsQuery = trpc.teacher.subjects.useQuery(
    { schoolId: schoolId!, classId: activeAiClass! },
    { enabled: Boolean(schoolId && activeAiClass), retry: false },
  );
  const activeAiSubject = aiSubjectId ?? aiSubjectsQuery.data?.[0]?.id ?? null;

  const reportsQuery = trpc.teacher.curriculumAndReports.useQuery(
    {
      schoolId: schoolId ?? undefined,
      classId: filterClassId ?? undefined,
      subjectId: filterSubjectId ?? undefined,
      period,
    },
    { enabled: Boolean(schoolId) && mode === "curriculum", retry: false },
  );

  const aiMutation = trpc.teacher.aiAssist.useMutation();

  const runTool = async (tool: TeacherAiTool) => {
    if (!schoolId || !activeAiClass || !activeAiSubject) {
      setAiError("اختر الصف والمادة المسندة إليك أولاً.");
      return;
    }
    setAiError(null);
    try {
      const res = await aiMutation.mutateAsync({
        schoolId,
        classId: activeAiClass,
        subjectId: activeAiSubject,
        lessonTitle: aiLessonTitle.trim() || null,
        tool,
        customPrompt: aiCustomPrompt.trim() || null,
      });
      setAiDraftText(res.content);
      setAiDraftMeta({
        tool: res.tool,
        title: res.title,
        suggestedTaskTitle: res.suggestedTaskTitle,
        suggestedInstructions: res.suggestedInstructions,
        suggestedEstimatedMinutes: res.suggestedEstimatedMinutes,
        sourceNote: res.sourceNote,
      });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "تعذر تشغيل مساعد المعلم الذكي.");
    }
  };

  if (mode === "ai") {
    return (
      <View style={styles.card}>
        <View style={styles.aiHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>مساعد المعلم الذكي</Text>
            <Text style={styles.sub}>
              توليد واجبات وأسئلة واختبارات وأنشطة وتقارير مبنية على المنهج وبيانات فصلك الفعلية — تُراجَع وتُعدَّل قبل النشر.
            </Text>
          </View>
          <View style={styles.aiIconBox}>
            <MaterialIcons name="auto-awesome" size={22} color="#fff" />
          </View>
        </View>

        <SelectDropdown
          label="الصف والشعبة"
          placeholder="اختر الصف..."
          searchable
          value={activeAiClass}
          onChange={(val) => {
            setAiClassId(val);
            setAiSubjectId(null);
          }}
          options={(classesQuery.data ?? []).map((c) => ({
            value: c.id,
            label: formatClassDisplayName(c.name, c.section),
          }))}
        />
        <SelectDropdown
          label="المادة الدراسية"
          placeholder="اختر المادة..."
          searchable
          value={activeAiSubject}
          onChange={setAiSubjectId}
          options={(aiSubjectsQuery.data ?? []).map((s) => ({
            value: s.id,
            label: s.name,
          }))}
        />
        <TextInput
          value={aiLessonTitle}
          onChangeText={setAiLessonTitle}
          placeholder="عنوان الدرس (اختياري — يستخدم آخر درس مسجل تلقائياً)"
          placeholderTextColor={muted}
          style={styles.input}
          textAlign="right"
        />
        <TextInput
          value={aiCustomPrompt}
          onChangeText={setAiCustomPrompt}
          placeholder="توجيه إضافي للمساعد (مثال: ركّز على مسائل القانون الثاني لنيوتن)"
          placeholderTextColor={muted}
          style={styles.input}
          textAlign="right"
        />

        <View style={styles.toolsGrid}>
          {TEACHER_AI_TOOLS.map((tool) => (
            <Pressable
              key={tool.id}
              onPress={() => void runTool(tool.id)}
              disabled={aiMutation.isPending}
              style={styles.toolCard}
            >
              <MaterialIcons name={tool.icon as never} size={20} color={skyText} />
              <Text style={styles.toolTitle}>{tool.title}</Text>
              <Text style={styles.toolSub} numberOfLines={2}>
                {tool.subtitle}
              </Text>
            </Pressable>
          ))}
        </View>

        {aiMutation.isPending ? (
          <Text style={styles.loadingText}>جارٍ إعداد المسودة التعليمية بناءً على المنهج وبيانات الفصل...</Text>
        ) : null}
        {aiError ? <Text style={styles.errorText}>{aiError}</Text> : null}

        {aiDraftMeta && aiDraftText !== null ? (
          <View style={styles.draftBox}>
            <View style={styles.draftHeader}>
              <Text style={styles.draftTitle}>{aiDraftMeta.title}</Text>
              <View style={styles.reviewBadge}>
                <Text style={styles.reviewBadgeText}>يتطلب مراجعة المعلم</Text>
              </View>
            </View>
            <Text style={styles.sourceNote}>{aiDraftMeta.sourceNote}</Text>
            <TextInput
              value={aiDraftText}
              onChangeText={setAiDraftText}
              multiline
              style={styles.draftEditor}
              textAlign="right"
            />
            {aiDraftMeta.suggestedTaskTitle ? (
              <Pressable
                onPress={() =>
                  onSendDraftToComposer({
                    taskKind:
                      aiDraftMeta.tool === "mini_quiz"
                        ? "exam"
                        : aiDraftMeta.tool === "class_activity"
                          ? "class_activity"
                          : aiDraftMeta.tool === "lesson_summary"
                            ? "lesson_review"
                            : "homework",
                    classId: activeAiClass,
                    subjectId: activeAiSubject,
                    lessonTitle: aiLessonTitle.trim() || undefined,
                    title: aiDraftMeta.suggestedTaskTitle,
                    description: aiDraftText,
                    estimatedMinutes: aiDraftMeta.suggestedEstimatedMinutes ?? 25,
                  })
                }
                style={styles.primaryBtn}
              >
                <MaterialIcons name="fact-check" size={16} color="#fff" />
                <Text style={styles.primaryBtnText}>مراجعة واعتماد في نموذج إضافة المهمة</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  // وضع متابعة المنهج والتقارير
  const data = reportsQuery.data;
  return (
    <View style={styles.card}>
      <Text style={styles.title}>متابعة تنفيذ المنهج والتقارير التحليلية</Text>
      <Text style={styles.sub}>
        قارن التقدم الفعلي بالخطة الدراسية وتابع التزام الطلاب والنتائج حسب الصف والمادة والفترة.
      </Text>

      <View style={styles.periodRow}>
        {(
          [
            { id: "daily", label: "يومي" },
            { id: "weekly", label: "أسبوعي" },
            { id: "monthly", label: "شهري" },
          ] as const
        ).map((p) => (
          <Pressable
            key={p.id}
            onPress={() => setPeriod(p.id)}
            style={[styles.pill, period === p.id && styles.pillActive]}
          >
            <Text style={[styles.pillText, period === p.id && styles.pillTextActive]}>{p.label}</Text>
          </Pressable>
        ))}
      </View>

      <SelectDropdown
        label="تصفية حسب الصف"
        placeholder="كل الصفوف المسندة"
        searchable
        value={filterClassId ?? "__all__"}
        onChange={(val) => {
          setFilterClassId(val === "__all__" ? null : val);
          setFilterSubjectId(null);
        }}
        options={[
          { value: "__all__", label: "كل الصفوف المسندة" },
          ...(classesQuery.data ?? []).map((c) => ({
            value: c.id,
            label: formatClassDisplayName(c.name, c.section),
          })),
        ]}
      />
      {filterClassId ? (
        <SelectDropdown
          label="تصفية حسب المادة"
          placeholder="كل المواد"
          value={filterSubjectId ?? "__all__"}
          onChange={(val) => setFilterSubjectId(val === "__all__" ? null : val)}
          options={[
            { value: "__all__", label: "كل المواد" },
            ...(filterSubjectsQuery.data ?? []).map((s) => ({
              value: s.id,
              label: s.name,
            })),
          ]}
        />
      ) : null}

      {reportsQuery.isLoading ? (
        <Text style={styles.loadingText}>جارٍ تحليل بيانات المنهج والطلاب...</Text>
      ) : !data ? null : (
        <>
          <View style={styles.kpiGrid}>
            <View style={styles.kpiBox}>
              <Text style={styles.kpiNum}>{data.report.executedLessonsCount}</Text>
              <Text style={styles.kpiLbl}>دروس مشروحة</Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={styles.kpiNum}>{data.report.publishedTasksCount}</Text>
              <Text style={styles.kpiLbl}>واجبات منشورة</Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={[styles.kpiNum, { color: green }]}>{data.report.completionRate}%</Text>
              <Text style={styles.kpiLbl}>نسبة الإنجاز</Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={[styles.kpiNum, { color: skyText }]}>
                {data.report.avgExamScore != null ? `${data.report.avgExamScore}%` : "—"}
              </Text>
              <Text style={styles.kpiLbl}>متوسط الاختبارات</Text>
            </View>
          </View>

          <Text style={styles.sectionHeading}>تقدم تنفيذ المنهج الدراسي</Text>
          {!data.curriculum.length ? (
            <Text style={styles.emptyText}>لا توجد مقررات مسندة مطابقة للتصفية الحالية.</Text>
          ) : (
            data.curriculum.map((item) => (
              <View key={`${item.classId}-${item.subjectId}`} style={styles.curriculumRow}>
                <View style={styles.currTop}>
                  <Text style={styles.currTitle}>
                    {item.subjectName} — {formatClassDisplayName(item.className, item.section)}
                  </Text>
                  <Text style={styles.currPct}>{item.completionPercent}%</Text>
                </View>
                <View style={styles.track}>
                  <View
                    style={[
                      styles.fill,
                      {
                        width: `${Math.max(item.completionPercent, 4)}%`,
                        backgroundColor:
                          item.paceStatus === "behind"
                            ? red
                            : item.paceStatus === "slightly_behind"
                              ? orange
                              : green,
                      },
                    ]}
                  />
                </View>
                <Text style={styles.currMeta}>
                  منفّذ بالكامل: {item.fullyTaughtCount} · جزئي: {item.partiallyTaughtCount} · يحتاج استكمال:{" "}
                  {item.needsContinuationCount} · متبقي تقديري: {item.remainingEstimated}
                </Text>
                {item.paceAlert ? <Text style={styles.paceAlert}>{item.paceAlert}</Text> : null}
              </View>
            ))
          )}

          {data.report.supportStudents.length > 0 ? (
            <View style={styles.subBox}>
              <Text style={[styles.sectionHeading, { color: red }]}>طلاب يحتاجون إلى متابعة ودعم</Text>
              {data.report.supportStudents.map((s) => (
                <View key={s.studentId} style={styles.studentLine}>
                  <Text style={styles.studentName}>{s.name}</Text>
                  <Text style={[styles.studentStat, { color: red }]}>
                    إنجاز {s.completionRate}% {s.overdueCount > 0 ? `· ${s.overdueCount} متأخرة` : ""}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          {data.report.topStudents.length > 0 ? (
            <View style={styles.subBox}>
              <Text style={[styles.sectionHeading, { color: green }]}>الطلاب الملتزمون والمتفوقون</Text>
              {data.report.topStudents.map((s) => (
                <View key={s.studentId} style={styles.studentLine}>
                  <Text style={styles.studentName}>{s.name}</Text>
                  <Text style={[styles.studentStat, { color: green }]}>إنجاز {s.completionRate}%</Text>
                </View>
              ))}
            </View>
          ) : null}

          {data.report.topicsNeedingReview.length > 0 ? (
            <View style={styles.subBox}>
              <Text style={[styles.sectionHeading, { color: orange }]}>دروس وموضوعات تحتاج إلى استكمال أو مراجعة</Text>
              <ScrollView horizontal={false} style={{ gap: 4 }}>
                {data.report.topicsNeedingReview.map((t, i) => (
                  <Text key={`${t.lessonTitle}-${i}`} style={styles.reviewTopicLine}>
                    • {t.subjectName}: {t.lessonTitle} ({t.reason})
                  </Text>
                ))}
              </ScrollView>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    marginBottom: 14,
    gap: 8,
  },
  aiHeader: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  aiIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: navy,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 16, fontWeight: "800", color: navy, textAlign: "right" },
  sub: { fontSize: 12, color: muted, textAlign: "right", lineHeight: 18 },
  input: {
    backgroundColor: "#F8FBFF",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13,
    color: ink,
  },
  toolsGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginTop: 4 },
  toolCard: {
    width: "48%",
    backgroundColor: "#F6FAFF",
    borderWidth: 1,
    borderColor: "#D8E6F7",
    borderRadius: 13,
    padding: 10,
    alignItems: "flex-end",
    gap: 4,
  },
  toolTitle: { fontSize: 13, fontWeight: "800", color: navy, textAlign: "right" },
  toolSub: { fontSize: 11, color: muted, textAlign: "right", lineHeight: 16 },
  loadingText: { fontSize: 12, color: skyText, fontWeight: "700", textAlign: "center", paddingVertical: 8 },
  errorText: { fontSize: 12, color: red, fontWeight: "700", textAlign: "right" },
  draftBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#BFDBFE",
    gap: 8,
    marginTop: 6,
  },
  draftHeader: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", gap: 6 },
  draftTitle: { fontSize: 14, fontWeight: "800", color: navy, flex: 1, textAlign: "right" },
  reviewBadge: { backgroundColor: "#FFF4E5", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  reviewBadgeText: { fontSize: 10, fontWeight: "800", color: orange },
  sourceNote: { fontSize: 11, color: muted, textAlign: "right" },
  draftEditor: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 10,
    padding: 10,
    minHeight: 130,
    fontSize: 13,
    color: ink,
    lineHeight: 20,
    textAlignVertical: "top",
  },
  primaryBtn: {
    flexDirection: "row-reverse",
    gap: 6,
    backgroundColor: navy,
    borderRadius: 11,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { fontSize: 12, fontWeight: "800", color: "#fff" },
  periodRow: { flexDirection: "row-reverse", gap: 8 },
  pill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#F2F6FC",
    borderWidth: 1,
    borderColor: "#DCE7F5",
    alignItems: "center",
  },
  pillActive: { backgroundColor: navy, borderColor: navy },
  pillText: { fontSize: 12, fontWeight: "700", color: ink },
  pillTextActive: { color: "#fff" },
  kpiGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginTop: 4 },
  kpiBox: {
    flex: 1,
    minWidth: "22%",
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    alignItems: "center",
  },
  kpiNum: { fontSize: 18, fontWeight: "800", color: navy },
  kpiLbl: { fontSize: 11, color: muted, marginTop: 2, textAlign: "center" },
  sectionHeading: { fontSize: 14, fontWeight: "800", color: navy, textAlign: "right", marginTop: 6 },
  emptyText: { fontSize: 12, color: muted, textAlign: "center", paddingVertical: 10 },
  curriculumRow: {
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 5,
  },
  currTop: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" },
  currTitle: { fontSize: 13, fontWeight: "800", color: navy, flex: 1, textAlign: "right" },
  currPct: { fontSize: 13, fontWeight: "800", color: skyText },
  track: { height: 7, backgroundColor: "#E2ECF8", borderRadius: 99, overflow: "hidden" },
  fill: { height: 7, borderRadius: 99 },
  currMeta: { fontSize: 11, color: muted, textAlign: "right" },
  paceAlert: { fontSize: 11, fontWeight: "700", color: red, textAlign: "right" },
  subBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 6,
  },
  studentLine: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" },
  studentName: { fontSize: 13, fontWeight: "700", color: ink },
  studentStat: { fontSize: 12, fontWeight: "700" },
  reviewTopicLine: { fontSize: 12, color: ink, textAlign: "right" },
});
