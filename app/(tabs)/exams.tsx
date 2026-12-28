import AsyncStorage from "@react-native-async-storage/async-storage";
import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { QuestionBankPanel } from "@/components/question-bank-panel";
import { ScreenContainer } from "@/components/screen-container";
import { StudyDataStateCard } from "@/components/study-data-state";
import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";

const navy = "#0D2747";
const sky = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

export default function WeeklyExamsScreen() {
  const router = useRouter();
  const { role, dataState } = useStudy();
  const serverRole = role === "admin" ? "school_admin" : role;
  const examsQuery = trpc.exams.list.useQuery(
    { asRole: serverRole },
    { enabled: !DEMO_MODE && dataState === "ready", retry: false },
  );

  const [activeExamId, setActiveExamId] = useState<string | null>(null);
  const [reportExamId, setReportExamId] = useState<string | null>(null);

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>الاختبارات الأسبوعية</Text>
            <Text style={styles.subtitle}>
              اختبارات مبنية على الدروس المشروحة فعلياً خلال الأسبوع مع تحليل الأخطاء وتوليد مهام علاجية تلقائية
            </Text>
          </View>
          <View style={styles.iconBox}>
            <MaterialIcons name="quiz" size={24} color={sky} />
          </View>
        </View>

        <StudyDataStateCard dataState={dataState} />

        {(dataState === "ready" || dataState === "demo") && role === "student" ? (
          <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>
            <View style={{ flex: 1, backgroundColor: navy, borderRadius: 12, paddingVertical: 10, alignItems: "center" }}>
              <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "900" }}>اختباراتي الأسبوعية</Text>
            </View>
            <Pressable
              onPress={() => router.push("/progress" as Href)}
              style={{ flex: 1, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#D7E1EC", borderRadius: 12, paddingVertical: 10, alignItems: "center" }}
              accessibilityRole="button"
            >
              <Text style={{ color: navy, fontSize: 12, fontWeight: "800" }}>تقدمي وإنجازاتي</Text>
            </Pressable>
          </View>
        ) : null}

        {DEMO_MODE ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>وضع المعاينة</Text>
            <Text style={styles.muted}>
              سجّل الدخول بحسابك الحقيقي لإنشاء الاختبارات الأسبوعية من الدروس المعتمدة وتصحيحها تلقائياً على قاعدة البيانات.
            </Text>
          </View>
        ) : null}

        {!DEMO_MODE && dataState === "ready" ? (
          <>
            {role === "teacher" ? (
              <TeacherExamBuilder onCreated={() => void examsQuery.refetch()} />
            ) : null}

            <Text style={styles.sectionTitle}>
              {role === "teacher"
                ? "الاختبارات التي أنشأتها"
                : role === "parent"
                  ? "نتائج اختبارات الأبناء الأسبوعية"
                  : "اختباراتي الأسبوعية"}
            </Text>

            {examsQuery.isLoading ? (
              <View style={styles.card}><Text style={styles.muted}>جارٍ تحميل الاختبارات...</Text></View>
            ) : !examsQuery.data?.length ? (
              <View style={styles.card}>
                <MaterialIcons name="assignment-turned-in" size={24} color={sky} />
                <Text style={styles.muted}>لا توجد اختبارات أسبوعية منشورة بعد.</Text>
              </View>
            ) : (
              examsQuery.data.map((exam: any) => (
                <View key={`${exam.id}-${exam.studentId ?? "self"}`} style={styles.card}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <View style={styles.titleBadgeRow}>
                        <Text style={styles.cardTitle}>{exam.title}</Text>
                        {exam.examKind === "diagnostic" ? (
                          <View style={styles.diagnosticBadge}>
                            <Text style={styles.diagnosticBadgeText}>تشخيصي</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.meta}>
                        {exam.subjectName} · {exam.className} · {exam.questionCount} أسئلة · {exam.durationMinutes} دقيقة
                        {exam.studentName ? ` · الطالب: ${exam.studentName}` : ""}
                      </Text>
                      {exam.opensAt || exam.closesAt ? (
                        <Text style={styles.meta}>
                          {exam.opensAt ? `يفتح: ${new Date(exam.opensAt).toLocaleString("ar-SA")}` : ""}
                          {exam.opensAt && exam.closesAt ? " · " : ""}
                          {exam.closesAt ? `يغلق: ${new Date(exam.closesAt).toLocaleString("ar-SA")}` : ""}
                        </Text>
                      ) : null}
                    </View>
                    {exam.percent !== undefined && exam.percent !== null ? (
                      <View
                        style={[
                          styles.scorePill,
                          { backgroundColor: exam.percent >= exam.passPercent ? "#E7F8F0" : "#FFF1F2" },
                        ]}
                      >
                        <Text
                          style={[
                            styles.scorePillText,
                            { color: exam.percent >= exam.passPercent ? green : red },
                          ]}
                        >
                          {exam.percent}%
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {Array.isArray(exam.weakTopics) && exam.weakTopics.length > 0 ? (
                    <View style={styles.weakBox}>
                      <Text style={styles.weakTitle}>موضوعات تحتاج تقوية:</Text>
                      {exam.weakTopics.map((w: any, idx: number) => (
                        <Text key={idx} style={styles.weakItem}>
                          • {w.topicLabel} ({w.missedCount} أخطاء)
                        </Text>
                      ))}
                    </View>
                  ) : null}

                  {exam.teacherNote ? (
                    <Text style={styles.noteLine}>ملاحظة المعلم: {exam.teacherNote}</Text>
                  ) : null}

                  <View style={styles.actionsRow}>
                    {role === "student" ? (
                      <Pressable
                        onPress={() => setActiveExamId(activeExamId === exam.id ? null : exam.id)}
                        style={styles.primaryBtn}
                      >
                        <Text style={styles.primaryBtnText}>
                          {exam.attemptId
                            ? activeExamId === exam.id
                              ? "إغلاق المراجعة"
                              : "عرض النتيجة والإجابات"
                            : activeExamId === exam.id
                              ? "إغلاق الاختبار"
                              : "بدء الاختبار الآن"}
                        </Text>
                      </Pressable>
                    ) : null}

                    {role === "teacher" || role === "admin" ? (
                      <Pressable
                        onPress={() => setReportExamId(reportExamId === exam.id ? null : exam.id)}
                        style={styles.secondaryBtn}
                      >
                        <Text style={styles.secondaryBtnText}>
                          {reportExamId === exam.id
                            ? "إخفاء التقرير"
                            : `تقرير الفصل (${exam.attemptCount ?? 0} تسليم · متوسط ${exam.averagePercent ?? 0}%)`}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>

                  {role === "student" && activeExamId === exam.id ? (
                    <StudentExamRunner
                      examId={exam.id}
                      onSubmitted={() => void examsQuery.refetch()}
                    />
                  ) : null}

                  {(role === "teacher" || role === "admin") && reportExamId === exam.id ? (
                    <TeacherExamReport examId={exam.id} />
                  ) : null}
                </View>
              ))
            )}
          </>
        ) : null}
      </ScrollView>
    </ScreenContainer>
  );
}

function TeacherExamBuilder({ onCreated }: { onCreated: () => void }) {
  const schoolsQuery = trpc.teacher.schools.useQuery(undefined, { retry: false });
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [classId, setClassId] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [examKind, setExamKind] = useState<"weekly" | "diagnostic">("weekly");
  const [selectedLessons, setSelectedLessons] = useState<string[]>([]);
  const [selectedBankIds, setSelectedBankIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [duration, setDuration] = useState("30");
  const [examDate, setExamDate] = useState("");
  const [openTime, setOpenTime] = useState("");
  const [closeTime, setCloseTime] = useState("");
  const [customEssay, setCustomEssay] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const activeSchoolId = schoolId ?? schoolsQuery.data?.[0]?.id ?? null;
  const classesQuery = trpc.teacher.classes.useQuery(
    { schoolId: activeSchoolId! },
    { enabled: Boolean(activeSchoolId), retry: false },
  );
  const activeClassId = classId ?? classesQuery.data?.[0]?.id ?? null;
  const subjectsQuery = trpc.teacher.subjects.useQuery(
    { schoolId: activeSchoolId!, classId: activeClassId! },
    { enabled: Boolean(activeSchoolId && activeClassId), retry: false },
  );
  const activeSubjectId = subjectId ?? subjectsQuery.data?.[0]?.id ?? null;
  const lessonsQuery = trpc.exams.approvedLessons.useQuery(
    { schoolId: activeSchoolId!, classId: activeClassId!, subjectId: activeSubjectId! },
    { enabled: Boolean(activeSchoolId && activeClassId && activeSubjectId), retry: false },
  );
  const createMutation = trpc.exams.create.useMutation();

  const toggleLesson = (id: string) => {
    setSelectedLessons((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };

  const toggleBankQuestion = (id: string) => {
    setSelectedBankIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };

  const handleCreate = async () => {
    if (!activeSchoolId || !activeClassId || !activeSubjectId || title.trim().length < 2) {
      setStatusMsg("أدخل عنوان الاختبار واختر المدرسة والصف والمادة.");
      return;
    }
    if (examKind === "weekly" && !selectedLessons.length) {
      setStatusMsg("اختر درساً معتمداً واحداً على الأقل من دروس الأسبوع للاختبار الأسبوعي.");
      return;
    }
    if (
      examKind === "diagnostic" &&
      !selectedBankIds.length &&
      !customEssay.trim() &&
      !selectedLessons.length
    ) {
      setStatusMsg("اختر سؤالاً من بنك الأسئلة أو أضف سؤالاً مخصصاً للاختبار التشخيصي.");
      return;
    }
    try {
      const dateClean = examDate.trim();
      const opensAt =
        /^\d{4}-\d{2}-\d{2}$/.test(dateClean) && /^([01]\d|2[0-3]):[0-5]\d$/.test(openTime.trim())
          ? new Date(`${dateClean}T${openTime.trim()}:00+03:00`)
          : /^\d{4}-\d{2}-\d{2}$/.test(dateClean)
            ? new Date(`${dateClean}T08:00:00+03:00`)
            : null;
      const closesAt =
        /^\d{4}-\d{2}-\d{2}$/.test(dateClean) && /^([01]\d|2[0-3]):[0-5]\d$/.test(closeTime.trim())
          ? new Date(`${dateClean}T${closeTime.trim()}:00+03:00`)
          : null;
      const res = await createMutation.mutateAsync({
        schoolId: activeSchoolId,
        classId: activeClassId,
        subjectId: activeSubjectId,
        title: title.trim(),
        examKind,
        lessonRecordIds: selectedLessons,
        bankQuestionIds: selectedBankIds.length ? selectedBankIds : undefined,
        durationMinutes: Math.max(5, Math.min(180, Number(duration) || 30)),
        scheduledAt: opensAt,
        opensAt,
        closesAt,
        customQuestions: customEssay.trim()
          ? [
              {
                lessonRecordId: selectedLessons[0] ?? null,
                questionType: "essay",
                prompt: customEssay.trim(),
                points: 4,
              },
            ]
          : undefined,
      });
      setTitle("");
      setCustomEssay("");
      setSelectedLessons([]);
      setSelectedBankIds([]);
      setStatusMsg(
        `تم نشر الاختبار ${examKind === "diagnostic" ? "التشخيصي" : "الأسبوعي"} بنجاح (${res.questionCount} أسئلة · تم إشعار ${res.notifiedStudents} طالب).`,
      );
      onCreated();
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : "تعذر إنشاء الاختبار.");
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>إنشاء اختبار أسبوعي أو تشخيصي</Text>
      <Text style={styles.meta}>يجمع النظام أسئلة الدروس المعتمدة أو بنك الأسئلة الدائم ويربط كل سؤال بموضوعه.</Text>

      <View style={styles.chipsRow}>
        <Pressable
          onPress={() => setExamKind("weekly")}
          style={[styles.chip, examKind === "weekly" && styles.chipActive]}
        >
          <Text style={[styles.chipText, examKind === "weekly" && styles.chipTextActive]}>
            اختبار أسبوعي
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setExamKind("diagnostic")}
          style={[styles.chip, examKind === "diagnostic" && styles.chipActive]}
        >
          <Text style={[styles.chipText, examKind === "diagnostic" && styles.chipTextActive]}>
            اختبار تشخيصي (قبل الوحدة)
          </Text>
        </Pressable>
      </View>

      {(schoolsQuery.data?.length ?? 0) > 1 ? (
        <View style={styles.chipsRow}>
          {schoolsQuery.data?.map((sch) => (
            <Pressable
              key={sch.id}
              onPress={() => {
                setSchoolId(sch.id);
                setClassId(null);
                setSubjectId(null);
                setSelectedLessons([]);
                setSelectedBankIds([]);
              }}
              style={[styles.chip, activeSchoolId === sch.id && styles.chipActive]}
            >
              <Text style={[styles.chipText, activeSchoolId === sch.id && styles.chipTextActive]}>{sch.name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={styles.chipsRow}>
        {classesQuery.data?.map((c) => (
          <Pressable key={c.id} onPress={() => { setClassId(c.id); setSelectedLessons([]); }} style={[styles.chip, activeClassId === c.id && styles.chipActive]}>
            <Text style={[styles.chipText, activeClassId === c.id && styles.chipTextActive]}>{c.name}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.chipsRow}>
        {subjectsQuery.data?.map((s) => (
          <Pressable key={s.id} onPress={() => { setSubjectId(s.id); setSelectedLessons([]); setSelectedBankIds([]); }} style={[styles.chip, activeSubjectId === s.id && styles.chipActive]}>
            <Text style={[styles.chipText, activeSubjectId === s.id && styles.chipTextActive]}>{s.name}</Text>
          </Pressable>
        ))}
      </View>

      <TextInput value={title} onChangeText={setTitle} placeholder="عنوان الاختبار (مثال: اختبار الأسبوع الثالث — العلوم)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
      <TextInput value={duration} onChangeText={setDuration} placeholder="مدة الاختبار بالدقائق (30)" keyboardType="numeric" placeholderTextColor={muted} style={styles.input} textAlign="right" />
      <View style={{ flexDirection: "row-reverse", gap: 8 }}>
        <TextInput
          value={examDate}
          onChangeText={setExamDate}
          placeholder="تاريخ الاختبار YYYY-MM-DD"
          placeholderTextColor={muted}
          style={[styles.input, { flex: 1.3 }]}
          textAlign="center"
        />
        <TextInput
          value={openTime}
          onChangeText={setOpenTime}
          placeholder="الفتح 08:00"
          placeholderTextColor={muted}
          style={[styles.input, { flex: 1 }]}
          textAlign="center"
        />
        <TextInput
          value={closeTime}
          onChangeText={setCloseTime}
          placeholder="الإغلاق 20:00"
          placeholderTextColor={muted}
          style={[styles.input, { flex: 1 }]}
          textAlign="center"
        />
      </View>

      <Text style={styles.label}>اختر الدروس المعتمدة الداخلة في الاختبار ({selectedLessons.length})</Text>
      {lessonsQuery.data?.length ? (
        lessonsQuery.data.map((les) => {
          const checked = selectedLessons.includes(les.id);
          return (
            <Pressable key={les.id} onPress={() => toggleLesson(les.id)} style={[styles.lessonPickRow, checked && styles.lessonPickActive]}>
              <MaterialIcons name={checked ? "check-box" : "check-box-outline-blank"} size={20} color={checked ? sky : muted} />
              <View style={{ flex: 1 }}>
                <Text style={styles.lessonPickTitle}>{les.lessonTitle} ({les.lessonDate})</Text>
                <Text style={styles.meta}>{les.lessonTopic} · {les.activityCount} أسئلة جاهزة</Text>
              </View>
            </Pressable>
          );
        })
      ) : (
        <Text style={styles.muted}>لا توجد دروس معتمدة مؤخراً لهذا الصف والمادة. اعتمد درساً من شاشة «اليوم» أولاً.</Text>
      )}

      <QuestionBankPanel
        schoolId={activeSchoolId}
        subjectId={activeSubjectId}
        selectedIds={selectedBankIds}
        onToggleSelect={toggleBankQuestion}
      />

      <TextInput
        value={customEssay}
        onChangeText={setCustomEssay}
        placeholder="سؤال مقالي أو مسألة إضافية (اختياري — للتصحيح اليدوي)"
        placeholderTextColor={muted}
        multiline
        style={[styles.input, { marginTop: 8, minHeight: 56 }]}
        textAlign="right"
      />

      <Pressable onPress={() => void handleCreate()} disabled={createMutation.isPending} style={[styles.primaryBtn, { marginTop: 8 }]}>
        <MaterialIcons name="publish" size={18} color="#fff" />
        <Text style={styles.primaryBtnText}>
          {createMutation.isPending ? "جارٍ النشر..." : "إنشاء ونشر الاختبار الأسبوعي"}
        </Text>
      </Pressable>
      {statusMsg ? <Text style={styles.successNote}>{statusMsg}</Text> : null}
    </View>
  );
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const examDraftKey = (examId: string) => `masari_exam_draft:${examId}`;

function StudentExamRunner({ examId, onSubmitted }: { examId: string; onSubmitted: () => void }) {
  const detailsQuery = trpc.exams.details.useQuery({ examId }, { retry: false });
  const startMutation = trpc.exams.startAttempt.useMutation();
  const submitMutation = trpc.exams.submitAttempt.useMutation();
  const utils = trpc.useUtils();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [startedExpiresAtMs, setStartedExpiresAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const startedRef = useRef(false);
  const autoSubmittedRef = useRef(false);

  const data = detailsQuery.data;
  const submitted = Boolean(data?.myAttempt && data.myAttempt.status !== "in_progress");
  const effectiveExpiresAtMs = data?.myAttempt?.expiresAt
    ? new Date(data.myAttempt.expiresAt).getTime()
    : startedExpiresAtMs;
  const remainingSeconds =
    effectiveExpiresAtMs !== null ? Math.max(0, Math.floor((effectiveExpiresAtMs - nowMs) / 1000)) : null;

  // استعادة مسودة إجابات الطالب تلقائياً عند العودة أو إعادة التحميل لمنع فقدان الإجابات
  useEffect(() => {
    let active = true;
    setDraftLoaded(false);
    void AsyncStorage.getItem(examDraftKey(examId))
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw) as Record<string, string>;
        if (parsed && typeof parsed === "object") {
          setAnswers(parsed);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setDraftLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [examId]);

  // حفظ مسودة الإجابات تلقائياً عند كل تعديل قبل التسليم
  useEffect(() => {
    if (!draftLoaded || submitted) return;
    void AsyncStorage.setItem(examDraftKey(examId), JSON.stringify(answers)).catch(() => undefined);
  }, [answers, draftLoaded, examId, submitted]);

  useEffect(() => {
    if (!data || submitted || data.myAttempt?.expiresAt || startedRef.current) return;
    startedRef.current = true;
    startMutation.mutate(
      { examId },
      {
        onSuccess: (res) => {
          setStartedExpiresAtMs(new Date(res.expiresAt).getTime());
          setNowMs(Date.now());
        },
      },
    );
  }, [data, examId, startMutation, submitted]);

  useEffect(() => {
    if (!effectiveExpiresAtMs || submitted) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [effectiveExpiresAtMs, submitted]);

  const handleSubmit = async (autoTriggered = false) => {
    if (submitMutation.isPending) return;
    try {
      const res = await submitMutation.mutateAsync({ examId, answers });
      await AsyncStorage.removeItem(examDraftKey(examId)).catch(() => undefined);
      setResultMsg(
        `${autoTriggered ? "انتهى الوقت وتم التسليم تلقائياً! " : "تم التسليم! "}الدرجة التلقائية: ${res.autoScore}/${res.maxScore} (${res.percent}%)${res.remedialTaskIds.length ? ` — أُضيفت ${res.remedialTaskIds.length} مهام علاجية تلقائياً لخطتك المنزلية.` : ""}`,
      );
      await Promise.all([
        detailsQuery.refetch(),
        utils.tasks.myTasks.invalidate(),
        utils.learning.dailyStudyPlan.invalidate(),
      ]);
      onSubmitted();
    } catch (error) {
      setResultMsg(error instanceof Error ? error.message : "تعذر تسليم الاختبار.");
    }
  };

  // التسليم الآلي الموثوق فور وصول العداد إلى الصفر
  useEffect(() => {
    if (
      !data ||
      submitted ||
      remainingSeconds !== 0 ||
      autoSubmittedRef.current ||
      submitMutation.isPending
    ) {
      return;
    }
    autoSubmittedRef.current = true;
    void handleSubmit(true);
  }, [data, remainingSeconds, submitted, submitMutation.isPending]);

  if (detailsQuery.isLoading) return <Text style={styles.muted}>جارٍ تحميل الأسئلة...</Text>;
  if (!data) return null;

  return (
    <View style={styles.runnerBox}>
      {!submitted && remainingSeconds !== null ? (
        <View
          style={[
            styles.timerBanner,
            remainingSeconds <= 180 ? { backgroundColor: "#FFF1F2", borderColor: "#FECDD3" } : null,
          ]}
        >
          <MaterialIcons name="timer" size={18} color={remainingSeconds <= 180 ? red : navy} />
          <Text style={[styles.timerText, remainingSeconds <= 180 ? { color: red } : null]}>
            {remainingSeconds > 0
              ? `الوقت المتبقي للاختبار: ${formatCountdown(remainingSeconds)}`
              : "انتهى الوقت المخصص — يرجى تسليم إجاباتك فوراً"}
          </Text>
        </View>
      ) : null}
      {data.questions.map((q, idx) => {
        const currentAns = submitted ? (data.myAttempt?.answers?.[q.id] ?? "") : (answers[q.id] ?? "");
        return (
          <View key={q.id} style={styles.qCard}>
            <Text style={styles.qPrompt}>
              {idx + 1}. {q.prompt} ({q.points} درجات)
            </Text>
            {Array.isArray(q.options) && q.options.length > 0 ? (
              <View style={styles.chipsRow}>
                {q.options.map((opt) => (
                  <Pressable
                    key={opt}
                    disabled={submitted}
                    onPress={() => setAnswers((cur) => ({ ...cur, [q.id]: opt }))}
                    style={[styles.chip, currentAns === opt && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, currentAns === opt && styles.chipTextActive]}>{opt}</Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <TextInput
                editable={!submitted}
                value={currentAns}
                onChangeText={(txt) => setAnswers((cur) => ({ ...cur, [q.id]: txt }))}
                placeholder="اكتب إجابتك هنا..."
                placeholderTextColor={muted}
                multiline={q.questionType === "essay" || q.questionType === "short_answer"}
                style={styles.input}
                textAlign="right"
              />
            )}
            {submitted && q.correctAnswer ? (
              <Text style={styles.correctHint}>الإجابة النموذجية: {q.correctAnswer}</Text>
            ) : null}
          </View>
        );
      })}
      {!submitted ? (
        <Pressable onPress={() => void handleSubmit()} disabled={submitMutation.isPending} style={styles.primaryBtn}>
          <Text style={styles.primaryBtnText}>
            {submitMutation.isPending ? "جارٍ التصحيح..." : "تسليم الاختبار والتصحيح التلقائي"}
          </Text>
        </Pressable>
      ) : null}
      {resultMsg ? <Text style={styles.successNote}>{resultMsg}</Text> : null}
    </View>
  );
}

function TeacherExamReport({ examId }: { examId: string }) {
  const reportQuery = trpc.exams.report.useQuery({ examId }, { retry: false });
  const gradeMutation = trpc.exams.gradeAttempt.useMutation();
  const [scores, setScores] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});

  if (reportQuery.isLoading) return <Text style={styles.muted}>جارٍ تحميل التقرير...</Text>;
  const data = reportQuery.data;
  if (!data) return null;

  return (
    <View style={styles.runnerBox}>
      <Text style={styles.label}>
        متوسط الفصل: {data.averagePercent}% · عدد المتقدمين: {data.attemptCount}
      </Text>
      {data.mostMissedTopics.length ? (
        <View style={styles.weakBox}>
          <Text style={styles.weakTitle}>أكثر الموضوعات التي أخفق فيها الفصل:</Text>
          {data.mostMissedTopics.map((t) => (
            <Text key={t.topicLabel} style={styles.weakItem}>
              • {t.topicLabel} ({t.missCount} إخفاقات)
            </Text>
          ))}
        </View>
      ) : null}

      {data.attempts.map((a) => (
        <View key={a.attemptId} style={styles.qCard}>
          <View style={styles.rowBetween}>
            <Text style={styles.lessonPickTitle}>{a.studentName}</Text>
            <Text style={[styles.scorePillText, { color: a.percent >= 60 ? green : red }]}>
              {a.totalScore}/{a.maxScore} ({a.percent}%) · {a.status === "graded" ? "مُصحّح" : "بانتظار المقالي"}
            </Text>
          </View>
          {a.status !== "graded" ? (
            <View style={{ marginTop: 8, gap: 6 }}>
              <TextInput
                value={scores[a.attemptId] ?? ""}
                onChangeText={(v) => setScores((cur) => ({ ...cur, [a.attemptId]: v }))}
                placeholder="درجة الأسئلة المقالية"
                keyboardType="numeric"
                placeholderTextColor={muted}
                style={styles.input}
                textAlign="right"
              />
              <TextInput
                value={notes[a.attemptId] ?? ""}
                onChangeText={(v) => setNotes((cur) => ({ ...cur, [a.attemptId]: v }))}
                placeholder="ملاحظة للطالب وولي الأمر"
                placeholderTextColor={muted}
                style={styles.input}
                textAlign="right"
              />
              <Pressable
                onPress={async () => {
                  await gradeMutation.mutateAsync({
                    attemptId: a.attemptId,
                    manualScore: Math.max(0, Number(scores[a.attemptId]) || 0),
                    teacherNote: notes[a.attemptId] || undefined,
                  });
                  await reportQuery.refetch();
                }}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>اعتماد الدرجة النهائية</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 40, writingDirection: "rtl" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 18 },
  title: { color: ink, fontSize: 24, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 12, lineHeight: 18, marginTop: 4, textAlign: "right" },
  iconBox: { width: 48, height: 48, borderRadius: 15, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  sectionTitle: { color: ink, fontSize: 16, fontWeight: "900", textAlign: "right", marginTop: 14, marginBottom: 10 },
  card: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 14, marginBottom: 12 },
  cardTitle: { color: navy, fontSize: 15, fontWeight: "900", textAlign: "right" },
  titleBadgeRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  diagnosticBadge: { backgroundColor: "#FEF3C7", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  diagnosticBadgeText: { color: "#92400E", fontSize: 10, fontWeight: "900" },
  meta: { color: muted, fontSize: 11, textAlign: "right", marginTop: 3 },
  muted: { color: muted, fontSize: 12, textAlign: "center", marginTop: 6 },
  label: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right", marginVertical: 6 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  scorePill: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  scorePillText: { fontSize: 12, fontWeight: "900" },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginVertical: 6 },
  chip: { backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#C3CFDC", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  chipActive: { backgroundColor: "#EAF3FF", borderColor: sky },
  chipText: { color: muted, fontSize: 11, fontWeight: "700" },
  chipTextActive: { color: sky, fontWeight: "900" },
  input: { backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#D7E1EC", borderRadius: 11, paddingHorizontal: 12, paddingVertical: 10, color: ink, fontSize: 13, marginBottom: 8 },
  lessonPickRow: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#F8FBFF", borderRadius: 12, borderWidth: 1, borderColor: "#E2EAF4", padding: 10, marginBottom: 6 },
  lessonPickActive: { borderColor: sky, backgroundColor: "#EAF3FF" },
  lessonPickTitle: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" },
  primaryBtn: { flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", backgroundColor: navy, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 14 },
  primaryBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  secondaryBtn: { backgroundColor: "#EAF3FF", borderWidth: 1, borderColor: "#AFC9E8", borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, alignItems: "center" },
  secondaryBtnText: { color: sky, fontSize: 12, fontWeight: "900" },
  actionsRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  weakBox: { backgroundColor: "#FFF7ED", borderWidth: 1, borderColor: "#FED7AA", borderRadius: 12, padding: 10, marginTop: 8 },
  weakTitle: { color: orange, fontSize: 12, fontWeight: "900", textAlign: "right" },
  weakItem: { color: red, fontSize: 11, fontWeight: "700", textAlign: "right", marginTop: 3 },
  noteLine: { color: sky, fontSize: 12, fontWeight: "800", textAlign: "right", marginTop: 6 },
  successNote: { color: green, fontSize: 12, fontWeight: "800", textAlign: "right", marginTop: 8 },
  runnerBox: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: "#E5EDF6" },
  timerBanner: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#EAF3FF", borderWidth: 1, borderColor: "#AFC9E8", borderRadius: 12, paddingVertical: 9, paddingHorizontal: 12, marginBottom: 10 },
  timerText: { color: navy, fontSize: 13, fontWeight: "900" },
  qCard: { backgroundColor: "#F8FBFF", borderRadius: 12, borderWidth: 1, borderColor: "#E2ECF7", padding: 11, marginBottom: 9 },
  qPrompt: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right", marginBottom: 8 },
  correctHint: { color: green, fontSize: 11, fontWeight: "800", textAlign: "right", marginTop: 4 },
});
