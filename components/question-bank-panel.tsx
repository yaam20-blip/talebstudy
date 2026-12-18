import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { trpc } from "@/lib/trpc";

const navy = "#0D2747";
const sky = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";
const border = "#D7E1EC";

type BankDifficulty = "easy" | "medium" | "hard";
type BankQuestionType = "true_false" | "mcq" | "fill_blank" | "short_answer" | "essay";

const DIFFICULTY_FILTERS: { id: BankDifficulty | "all"; label: string }[] = [
  { id: "all", label: "الكل" },
  { id: "easy", label: "سهل" },
  { id: "medium", label: "متوسط" },
  { id: "hard", label: "صعب" },
];

const DIFFICULTY_LABELS: Record<BankDifficulty, { label: string; color: string; bg: string }> = {
  easy: { label: "سهل", color: green, bg: "#E7F8F0" },
  medium: { label: "متوسط", color: orange, bg: "#FFF4E5" },
  hard: { label: "صعب", color: red, bg: "#FFF1F2" },
};

const TYPE_LABELS: Record<BankQuestionType, string> = {
  true_false: "صح وخطأ",
  mcq: "اختيار من متعدد",
  fill_blank: "أكمل الفراغ",
  short_answer: "إجابة قصيرة",
  essay: "سؤال مقالي / مسألة",
};

export function QuestionBankPanel({
  schoolId,
  subjectId,
  selectedIds,
  onToggleSelect,
}: {
  schoolId: string | null;
  subjectId: string | null;
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
}) {
  const [difficultyFilter, setDifficultyFilter] = useState<BankDifficulty | "all">("all");
  const [showForm, setShowForm] = useState(false);
  const [topicLabel, setTopicLabel] = useState("");
  const [difficulty, setDifficulty] = useState<BankDifficulty>("medium");
  const [questionType, setQuestionType] = useState<BankQuestionType>("true_false");
  const [prompt, setPrompt] = useState("");
  const [optionsText, setOptionsText] = useState("");
  const [correctAnswer, setCorrectAnswer] = useState("صح");
  const [points, setPoints] = useState("2");
  const [feedback, setFeedback] = useState<string | null>(null);

  const bankQuery = trpc.exams.bankList.useQuery(
    {
      schoolId: schoolId ?? "00000000-0000-0000-0000-000000000000",
      subjectId: subjectId ?? undefined,
      difficulty: difficultyFilter === "all" ? undefined : difficultyFilter,
    },
    { enabled: Boolean(schoolId && subjectId), retry: false },
  );

  const createMutation = trpc.exams.bankCreate.useMutation();
  const deleteMutation = trpc.exams.bankDelete.useMutation();

  const handleAdd = async () => {
    if (!schoolId || !subjectId || topicLabel.trim().length < 2 || prompt.trim().length < 2) {
      setFeedback("أدخل الموضوع ونص السؤال لحفظه في بنك الأسئلة.");
      return;
    }
    const parsedOptions =
      questionType === "mcq"
        ? optionsText
            .split(/[،,]/)
            .map((s) => s.trim())
            .filter(Boolean)
        : questionType === "true_false"
          ? ["صح", "خطأ"]
          : undefined;

    if (questionType === "mcq" && (!parsedOptions || parsedOptions.length < 2)) {
      setFeedback("أدخل خيارين على الأقل مفصولين بفاصلة لسؤال الاختيار من متعدد.");
      return;
    }

    setFeedback(null);
    try {
      await createMutation.mutateAsync({
        schoolId,
        subjectId,
        topicLabel: topicLabel.trim(),
        difficulty,
        questionType,
        prompt: prompt.trim(),
        options: parsedOptions,
        correctAnswer: correctAnswer.trim() || null,
        points: Math.max(1, Math.min(50, Number(points) || 2)),
      });
      setTopicLabel("");
      setPrompt("");
      setOptionsText("");
      setCorrectAnswer(questionType === "true_false" ? "صح" : "");
      setShowForm(false);
      setFeedback("تمت إضافة السؤال إلى البنك الدائم بنجاح.");
      await bankQuery.refetch();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "تعذر حفظ السؤال في البنك.");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteMutation.mutateAsync({ questionId: id });
      await bankQuery.refetch();
    } catch {
      setFeedback("تعذر حذف السؤال.");
    }
  };

  if (!schoolId || !subjectId) return null;

  const questions = bankQuery.data ?? [];

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>بنك الأسئلة الدائم للمادة ({selectedIds.length} مختار)</Text>
          <Text style={styles.sub}>اختر أسئلة محفوظة لإدراجها في الاختبار أو أضف أسئلة جديدة</Text>
        </View>
        <Pressable
          onPress={() => {
            setShowForm((v) => !v);
            setFeedback(null);
          }}
          style={styles.toggleBtn}
          accessibilityRole="button"
        >
          <MaterialIcons name={showForm ? "close" : "add-circle-outline"} size={16} color={sky} />
          <Text style={styles.toggleBtnText}>
            {showForm ? "إغلاق" : "إضافة سؤال جديد للبنك"}
          </Text>
        </Pressable>
      </View>

      <View style={styles.chipsRow}>
        {DIFFICULTY_FILTERS.map((f) => (
          <Pressable
            key={f.id}
            onPress={() => setDifficultyFilter(f.id)}
            style={[styles.chip, difficultyFilter === f.id && styles.chipActive]}
          >
            <Text style={[styles.chipText, difficultyFilter === f.id && styles.chipTextActive]}>
              {f.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {showForm ? (
        <View style={styles.formBox}>
          <TextInput
            value={topicLabel}
            onChangeText={setTopicLabel}
            placeholder="موضوع السؤال (مثال: قوانين نيوتن)"
            placeholderTextColor={muted}
            style={styles.input}
            textAlign="right"
          />

          <View style={styles.chipsRow}>
            {(["easy", "medium", "hard"] as BankDifficulty[]).map((d) => (
              <Pressable
                key={d}
                onPress={() => setDifficulty(d)}
                style={[styles.chip, difficulty === d && styles.chipActive]}
              >
                <Text style={[styles.chipText, difficulty === d && styles.chipTextActive]}>
                  {DIFFICULTY_LABELS[d].label}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.chipsRow}>
            {(Object.keys(TYPE_LABELS) as BankQuestionType[]).map((qt) => (
              <Pressable
                key={qt}
                onPress={() => {
                  setQuestionType(qt);
                  if (qt === "true_false") setCorrectAnswer("صح");
                  else if (correctAnswer === "صح") setCorrectAnswer("");
                }}
                style={[styles.chip, questionType === qt && styles.chipActive]}
              >
                <Text style={[styles.chipText, questionType === qt && styles.chipTextActive]}>
                  {TYPE_LABELS[qt]}
                </Text>
              </Pressable>
            ))}
          </View>

          <TextInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder="نص السؤال"
            placeholderTextColor={muted}
            multiline
            style={[styles.input, { minHeight: 52 }]}
            textAlign="right"
          />

          {questionType === "mcq" ? (
            <TextInput
              value={optionsText}
              onChangeText={setOptionsText}
              placeholder="الخيارات مفصولة بفاصلة (مثال: النيوتن, الجول, الواط)"
              placeholderTextColor={muted}
              style={styles.input}
              textAlign="right"
            />
          ) : null}

          <View style={styles.inlineRow}>
            <TextInput
              value={correctAnswer}
              onChangeText={setCorrectAnswer}
              placeholder={questionType === "essay" ? "معيار الإجابة (اختياري)" : "الإجابة الصحيحة"}
              placeholderTextColor={muted}
              style={[styles.input, { flex: 1, marginBottom: 0 }]}
              textAlign="right"
            />
            <TextInput
              value={points}
              onChangeText={setPoints}
              placeholder="الدرجة"
              keyboardType="numeric"
              placeholderTextColor={muted}
              style={[styles.input, { width: 72, marginBottom: 0 }]}
              textAlign="center"
            />
          </View>

          <Pressable
            onPress={() => void handleAdd()}
            disabled={createMutation.isPending}
            style={styles.saveBtn}
            accessibilityRole="button"
          >
            <Text style={styles.saveBtnText}>
              {createMutation.isPending ? "جارٍ الحفظ..." : "حفظ في بنك الأسئلة"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {feedback ? <Text style={styles.feedback}>{feedback}</Text> : null}

      {bankQuery.isLoading ? (
        <Text style={styles.empty}>جارٍ تحميل أسئلة البنك...</Text>
      ) : !questions.length ? (
        <Text style={styles.empty}>لا توجد أسئلة محفوظة لهذه المادة بالتصنيف المختار بعد.</Text>
      ) : (
        <View style={styles.list}>
          {questions.map((q) => {
            const selected = selectedIds.includes(q.id);
            const diffStyle = DIFFICULTY_LABELS[q.difficulty];
            return (
              <View key={q.id} style={[styles.qRow, selected && styles.qRowSelected]}>
                <Pressable
                  onPress={() => onToggleSelect(q.id)}
                  style={styles.qMain}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                >
                  <MaterialIcons
                    name={selected ? "check-box" : "check-box-outline-blank"}
                    size={20}
                    color={selected ? sky : muted}
                  />
                  <View style={styles.qCopy}>
                    <Text style={styles.qPrompt}>{q.prompt}</Text>
                    <View style={styles.metaRow}>
                      <View style={[styles.diffBadge, { backgroundColor: diffStyle.bg }]}>
                        <Text style={[styles.diffText, { color: diffStyle.color }]}>
                          {diffStyle.label}
                        </Text>
                      </View>
                      <Text style={styles.metaText}>
                        {q.topicLabel} · {TYPE_LABELS[q.questionType as BankQuestionType] ?? q.questionType} · {q.points} د
                      </Text>
                    </View>
                  </View>
                </Pressable>
                <Pressable
                  onPress={() => void handleDelete(q.id)}
                  style={styles.delBtn}
                  accessibilityRole="button"
                >
                  <MaterialIcons name="delete-outline" size={16} color={red} />
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#E5EDF6",
    gap: 8,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  headerCopy: { flex: 1 },
  title: { color: navy, fontSize: 13, fontWeight: "900", textAlign: "right" },
  sub: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  toggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#EAF3FF",
    borderWidth: 1,
    borderColor: "#AFC9E8",
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  toggleBtnText: { color: sky, fontSize: 11, fontWeight: "800" },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    backgroundColor: "#F5F8FC",
    borderWidth: 1,
    borderColor: "#C3CFDC",
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  chipActive: { backgroundColor: "#EAF3FF", borderColor: sky },
  chipText: { color: muted, fontSize: 11, fontWeight: "700" },
  chipTextActive: { color: sky, fontWeight: "900" },
  formBox: {
    backgroundColor: "#F8FBFF",
    borderWidth: 1,
    borderColor: border,
    borderRadius: 13,
    padding: 11,
    gap: 7,
  },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: ink,
    fontSize: 12,
  },
  inlineRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  saveBtn: {
    backgroundColor: navy,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
  },
  saveBtnText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  feedback: { color: green, fontSize: 12, fontWeight: "800", textAlign: "right" },
  empty: { color: muted, fontSize: 11, textAlign: "center", paddingVertical: 6 },
  list: { gap: 6 },
  qRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#F8FBFF",
    borderRadius: 11,
    borderWidth: 1,
    borderColor: "#E2EAF4",
    padding: 9,
  },
  qRowSelected: { borderColor: sky, backgroundColor: "#EAF3FF" },
  qMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  qCopy: { flex: 1, gap: 4 },
  qPrompt: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  diffBadge: { borderRadius: 7, paddingHorizontal: 6, paddingVertical: 2 },
  diffText: { fontSize: 10, fontWeight: "800" },
  metaText: { color: muted, fontSize: 10 },
  delBtn: { backgroundColor: "#FFF1F2", borderRadius: 8, padding: 6 },
});
