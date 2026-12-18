import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { SelectDropdown } from "@/components/select-dropdown";
import { trpc } from "@/lib/trpc";
import { formatClassDisplayName, formatLessonMetaLabel } from "@/shared/learning";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const red = "#B42318";

export function TeacherPrepNotebook({
  schoolId,
  selectedDate,
  onConverted,
}: {
  schoolId: string | null;
  selectedDate: string;
  onConverted: () => Promise<void> | void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [classId, setClassId] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [prepDate, setPrepDate] = useState(selectedDate);
  const [unitNumber, setUnitNumber] = useState("");
  const [unitName, setUnitName] = useState("");
  const [lessonNumber, setLessonNumber] = useState("");
  const [lessonTitle, setLessonTitle] = useState("");
  const [objectives, setObjectives] = useState("");
  const [warmUp, setWarmUp] = useState("");
  const [teachingAids, setTeachingAids] = useState("");
  const [strategies, setStrategies] = useState("");
  const [explanationSteps, setExplanationSteps] = useState("");
  const [assessmentQuestions, setAssessmentQuestions] = useState("");
  const [homeworkPlan, setHomeworkPlan] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const classesQuery = trpc.teacher.classes.useQuery(
    { schoolId: schoolId! },
    { enabled: Boolean(schoolId), retry: false },
  );
  const subjectsQuery = trpc.teacher.subjects.useQuery(
    { schoolId: schoolId!, classId: classId! },
    { enabled: Boolean(schoolId && classId), retry: false },
  );
  const prepsQuery = trpc.teacher.listPreps.useQuery(
    { schoolId: schoolId ?? undefined },
    { enabled: Boolean(schoolId), retry: false },
  );
  const upsertMutation = trpc.teacher.upsertPrep.useMutation();
  const deleteMutation = trpc.teacher.deletePrep.useMutation();
  const convertMutation = trpc.teacher.convertPrepToLesson.useMutation();

  const resetForm = () => {
    setEditingId(undefined);
    setUnitNumber("");
    setUnitName("");
    setLessonNumber("");
    setLessonTitle("");
    setObjectives("");
    setWarmUp("");
    setTeachingAids("");
    setStrategies("");
    setExplanationSteps("");
    setAssessmentQuestions("");
    setHomeworkPlan("");
    setPrepDate(selectedDate);
  };

  const handleSave = async (status: "draft" | "ready") => {
    if (!schoolId || !classId || !subjectId || lessonTitle.trim().length < 2) {
      setMessage("يرجى اختيار الصف والمادة وإدخال عنوان الدرس أولاً.");
      return;
    }
    setMessage(null);
    try {
      await upsertMutation.mutateAsync({
        id: editingId,
        schoolId,
        classId,
        subjectId,
        prepDate,
        unitNumber: unitNumber.trim() || null,
        unitName: unitName.trim() || null,
        lessonNumber: lessonNumber.trim() || null,
        lessonTitle: lessonTitle.trim(),
        objectives: objectives.trim() || null,
        warmUp: warmUp.trim() || null,
        teachingAids: teachingAids.trim() || null,
        strategies: strategies.trim() || null,
        explanationSteps: explanationSteps.trim() || null,
        assessmentQuestions: assessmentQuestions.trim() || null,
        homeworkPlan: homeworkPlan.trim() || null,
        status,
      });
      await prepsQuery.refetch();
      resetForm();
      setShowForm(false);
      setMessage(status === "ready" ? "تم حفظ التحضير بنجاح وجاهز للتنفيذ." : "تم حفظ التحضير كمسودة.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "تعذر حفظ التحضير.");
    }
  };

  const handleConvert = async (prepId: string) => {
    setMessage(null);
    try {
      const res = await convertMutation.mutateAsync({
        prepId,
        executionState: "fully_taught",
        approveHomework: true,
        enableCumulativeReview: true,
      });
      await Promise.all([prepsQuery.refetch(), onConverted()]);
      setMessage(
        `تم تحويل التحضير إلى درس منفّذ ونشر الواجب لـ ${res.assignedStudentCount} طالب دون إعادة إدخال البيانات.`,
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "تعذر تحويل التحضير إلى درس منفذ.");
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>دفتر التحضير الإلكتروني</Text>
          <Text style={styles.sub}>
            حضّر دروس الأسبوع مسبقاً ثم حوّل أي تحضير بضغطة واحدة إلى درس منفّذ بعد انتهاء الحصة.
          </Text>
        </View>
        <Pressable
          onPress={() => {
            if (!showForm) {
              resetForm();
            }
            setShowForm((v) => !v);
          }}
          style={styles.primaryMiniBtn}
        >
          <MaterialIcons name={showForm ? "close" : "add"} size={16} color="#fff" />
          <Text style={styles.primaryMiniText}>{showForm ? "إغلاق" : "تحضير جديد"}</Text>
        </Pressable>
      </View>

      {message ? <Text style={styles.msgBanner}>{message}</Text> : null}

      {showForm ? (
        <View style={styles.formBox}>
          <SelectDropdown
            label="الصف والشعبة"
            placeholder="اختر الصف..."
            searchable
            value={classId}
            onChange={(val) => {
              setClassId(val);
              setSubjectId(null);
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
            value={subjectId}
            onChange={setSubjectId}
            options={(subjectsQuery.data ?? []).map((s) => ({
              value: s.id,
              label: s.name,
            }))}
          />
          <View style={styles.twoCol}>
            <TextInput
              value={prepDate}
              onChangeText={setPrepDate}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={muted}
              style={[styles.input, { flex: 1 }]}
              textAlign="center"
            />
            <TextInput
              value={unitNumber}
              onChangeText={setUnitNumber}
              placeholder="رقم الوحدة"
              placeholderTextColor={muted}
              style={[styles.input, { width: 92 }]}
              textAlign="center"
            />
            <TextInput
              value={lessonNumber}
              onChangeText={setLessonNumber}
              placeholder="رقم الدرس"
              placeholderTextColor={muted}
              style={[styles.input, { width: 92 }]}
              textAlign="center"
            />
          </View>
          <TextInput
            value={unitName}
            onChangeText={setUnitName}
            placeholder="اسم الوحدة الدراسية (اختياري)"
            placeholderTextColor={muted}
            style={styles.input}
            textAlign="right"
          />
          <TextInput
            value={lessonTitle}
            onChangeText={setLessonTitle}
            placeholder="عنوان الدرس (مطلوب)"
            placeholderTextColor={muted}
            style={styles.input}
            textAlign="right"
          />
          <TextInput
            value={objectives}
            onChangeText={setObjectives}
            placeholder="أهداف الدرس (سطر لكل هدف تعليمي)"
            placeholderTextColor={muted}
            multiline
            style={[styles.input, styles.multiline]}
            textAlign="right"
          />
          <TextInput
            value={warmUp}
            onChangeText={setWarmUp}
            placeholder="التمهيد والتهيئة الحافزة"
            placeholderTextColor={muted}
            multiline
            style={[styles.input, styles.multilineSm]}
            textAlign="right"
          />
          <View style={styles.twoCol}>
            <TextInput
              value={teachingAids}
              onChangeText={setTeachingAids}
              placeholder="الوسائل التعليمية"
              placeholderTextColor={muted}
              style={[styles.input, { flex: 1 }]}
              textAlign="right"
            />
            <TextInput
              value={strategies}
              onChangeText={setStrategies}
              placeholder="استراتيجيات التدريس"
              placeholderTextColor={muted}
              style={[styles.input, { flex: 1 }]}
              textAlign="right"
            />
          </View>
          <TextInput
            value={explanationSteps}
            onChangeText={setExplanationSteps}
            placeholder="خطوات شرح الدرس والمحاور الأساسية"
            placeholderTextColor={muted}
            multiline
            style={[styles.input, styles.multiline]}
            textAlign="right"
          />
          <TextInput
            value={assessmentQuestions}
            onChangeText={setAssessmentQuestions}
            placeholder="التقويم وأسئلة التقييم الصفي"
            placeholderTextColor={muted}
            multiline
            style={[styles.input, styles.multilineSm]}
            textAlign="right"
          />
          <TextInput
            value={homeworkPlan}
            onChangeText={setHomeworkPlan}
            placeholder="الواجب المنزلي المخطط (يُنشر تلقائياً عند التحويل لدرس منفذ)"
            placeholderTextColor={muted}
            multiline
            style={[styles.input, styles.multilineSm]}
            textAlign="right"
          />
          <View style={styles.btnRow}>
            <Pressable
              onPress={() => void handleSave("draft")}
              disabled={upsertMutation.isPending}
              style={styles.outlineBtn}
            >
              <Text style={styles.outlineBtnText}>حفظ كمسودة</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleSave("ready")}
              disabled={upsertMutation.isPending}
              style={[styles.primaryBtn, { flex: 1 }]}
            >
              <Text style={styles.primaryBtnText}>
                {upsertMutation.isPending ? "جارٍ الحفظ..." : "حفظ التحضير جاهزاً للتنفيذ"}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {prepsQuery.isLoading ? (
        <Text style={styles.emptyText}>جارٍ تحميل دفتر التحضير...</Text>
      ) : !(prepsQuery.data?.length ?? 0) ? (
        <Text style={styles.emptyText}>
          لا توجد تحضيرات محفوظة بعد. اضغط «تحضير جديد» لتجهيز دروس الأسبوع.
        </Text>
      ) : (
        <View style={styles.listWrap}>
          {prepsQuery.data!.map((prep) => (
            <View key={prep.id} style={styles.prepCard}>
              <View style={styles.prepTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.prepTitle}>{prep.lessonTitle}</Text>
                  <Text style={styles.prepMeta}>
                    {prep.subjectName} · {formatClassDisplayName(prep.className, prep.section)} · {prep.prepDate}
                  </Text>
                  {prep.unitNumber || prep.lessonNumber ? (
                    <Text style={styles.prepMeta}>
                      {formatLessonMetaLabel({
                        unitNumber: prep.unitNumber,
                        unitName: prep.unitName,
                        lessonNumber: prep.lessonNumber,
                        lessonTitle: null,
                      })}
                    </Text>
                  ) : null}
                </View>
                <View
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor:
                        prep.status === "converted"
                          ? "#E7F8F0"
                          : prep.status === "ready"
                            ? "#EAF3FF"
                            : "#F2F6FC",
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      {
                        color:
                          prep.status === "converted"
                            ? green
                            : prep.status === "ready"
                              ? skyText
                              : muted,
                      },
                    ]}
                  >
                    {prep.status === "converted"
                      ? "تم التحويل لدرس منفّذ"
                      : prep.status === "ready"
                        ? "جاهز للتنفيذ"
                        : "مسودة"}
                  </Text>
                </View>
              </View>
              {prep.objectives ? (
                <Text style={styles.prepDetail} numberOfLines={2}>
                  الأهداف: {prep.objectives}
                </Text>
              ) : null}
              {prep.homeworkPlan ? (
                <Text style={styles.prepDetail} numberOfLines={2}>
                  الواجب المخطط: {prep.homeworkPlan}
                </Text>
              ) : null}
              <View style={styles.btnRow}>
                {prep.status !== "converted" ? (
                  <Pressable
                    onPress={() => void handleConvert(prep.id)}
                    disabled={convertMutation.isPending}
                    style={[styles.convertBtn, { flex: 1 }]}
                  >
                    <MaterialIcons name="check-circle" size={16} color="#fff" />
                    <Text style={styles.primaryBtnText}>
                      {convertMutation.isPending ? "جارٍ التحويل..." : "تحويل إلى درس منفّذ"}
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => {
                    setEditingId(prep.id);
                    setClassId(prep.classId);
                    setSubjectId(prep.subjectId);
                    setPrepDate(prep.prepDate);
                    setUnitNumber(prep.unitNumber ?? "");
                    setUnitName(prep.unitName ?? "");
                    setLessonNumber(prep.lessonNumber ?? "");
                    setLessonTitle(prep.lessonTitle);
                    setObjectives(prep.objectives ?? "");
                    setWarmUp(prep.warmUp ?? "");
                    setTeachingAids(prep.teachingAids ?? "");
                    setStrategies(prep.strategies ?? "");
                    setExplanationSteps(prep.explanationSteps ?? "");
                    setAssessmentQuestions(prep.assessmentQuestions ?? "");
                    setHomeworkPlan(prep.homeworkPlan ?? "");
                    setShowForm(true);
                  }}
                  style={styles.outlineBtn}
                >
                  <Text style={styles.outlineBtnText}>تعديل</Text>
                </Pressable>
                <Pressable
                  onPress={async () => {
                    await deleteMutation.mutateAsync({ prepId: prep.id });
                    await prepsQuery.refetch();
                  }}
                  style={[styles.outlineBtn, { borderColor: "#FECACA", backgroundColor: "#FFF1F2" }]}
                >
                  <Text style={[styles.outlineBtnText, { color: red }]}>حذف</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </View>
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
  },
  headerRow: { flexDirection: "row-reverse", alignItems: "center", gap: 10, marginBottom: 10 },
  title: { fontSize: 16, fontWeight: "800", color: navy, textAlign: "right" },
  sub: { fontSize: 12, color: muted, textAlign: "right", marginTop: 2, lineHeight: 18 },
  primaryMiniBtn: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 4,
    backgroundColor: navy,
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  primaryMiniText: { fontSize: 12, fontWeight: "800", color: "#fff" },
  msgBanner: {
    backgroundColor: "#EAF3FF",
    color: navy,
    fontSize: 12,
    fontWeight: "700",
    padding: 10,
    borderRadius: 10,
    textAlign: "right",
    marginBottom: 10,
  },
  formBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#D8E5F4",
    gap: 8,
    marginBottom: 12,
  },
  twoCol: { flexDirection: "row-reverse", gap: 8 },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13,
    color: ink,
  },
  multiline: { minHeight: 68, textAlignVertical: "top" },
  multilineSm: { minHeight: 52, textAlignVertical: "top" },
  btnRow: { flexDirection: "row-reverse", gap: 8, marginTop: 6 },
  outlineBtn: {
    borderWidth: 1,
    borderColor: "#CBD8EA",
    backgroundColor: "#fff",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  outlineBtnText: { fontSize: 12, fontWeight: "700", color: navy },
  primaryBtn: {
    backgroundColor: navy,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  convertBtn: {
    flexDirection: "row-reverse",
    gap: 6,
    backgroundColor: green,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { fontSize: 12, fontWeight: "800", color: "#fff" },
  emptyText: { fontSize: 12, color: muted, textAlign: "center", paddingVertical: 14 },
  listWrap: { gap: 10 },
  prepCard: {
    backgroundColor: "#F8FBFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 6,
  },
  prepTop: { flexDirection: "row-reverse", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  prepTitle: { fontSize: 14, fontWeight: "800", color: navy, textAlign: "right" },
  prepMeta: { fontSize: 11, color: muted, textAlign: "right", marginTop: 2 },
  prepDetail: { fontSize: 12, color: ink, textAlign: "right", lineHeight: 18 },
  statusPill: { borderRadius: 9, paddingHorizontal: 8, paddingVertical: 4 },
  statusPillText: { fontSize: 11, fontWeight: "800" },
});
