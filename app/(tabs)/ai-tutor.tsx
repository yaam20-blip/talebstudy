import { MaterialIcons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { SelectDropdown } from "@/components/select-dropdown";
import { StudyDataStateCard } from "@/components/study-data-state";
import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import {
  AI_QUIZ_DIFFICULTIES,
  AI_QUIZ_DIFFICULTY_LABELS,
  AI_TUTOR_SERVICES,
  EXPLAIN_LEVELS,
  FLASHCARD_MASTERY_LABELS,
  type AiQuizDifficulty,
  type AiQuizQuestionClient,
  type AiQuizReviewItem,
  type AiTutorServiceId,
  type ExplainLevel,
  type FlashcardMastery,
} from "@/shared/ai-tutor";

import { amber, border, green, ink, muted, navy, red, sky, styles } from "@/components/ai-tutor/ai-tutor-styles";

type WorkspaceView = "hub" | "chat" | "quiz" | "flashcards" | "weaknesses";

type LocalChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: string[];
  sourceBasis?: string;
};

type ActiveQuizState = {
  quizToken: string;
  mode: "quiz" | "mastery_loop";
  subjectName: string;
  lessonTitle: string;
  durationMinutes: number;
  questions: AiQuizQuestionClient[];
};

type SubmittedQuizResult = {
  attemptNumber: number;
  subjectName: string;
  lessonTitle: string;
  totalQuestions: number;
  correctCount: number;
  percent: number;
  mastered: boolean;
  weakPoints: string[];
  review: AiQuizReviewItem[];
  coachingNote: string;
  history: { attemptNumber: number; percent: number; mastered: boolean }[];
};

export default function AiTutorScreen() {
  const params = useLocalSearchParams<{
    subjectId?: string;
    subjectName?: string;
    lessonTitle?: string;
    unitLabel?: string;
    service?: string;
  }>();

  const { subjects: storeSubjects, dataState } = useStudy();
  const canShowContent = dataState === "ready" || dataState === "demo";

  const initialServiceMeta = AI_TUTOR_SERVICES.find((s) => s.id === params.service);
  const [view, setView] = useState<WorkspaceView>(() => initialServiceMeta?.workspace ?? "hub");
  const [activeService, setActiveService] = useState<AiTutorServiceId>(
    () => initialServiceMeta?.id ?? "explain",
  );
  const [explainLevel, setExplainLevel] = useState<ExplainLevel>("medium");
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  const [customSubjectName, setCustomSubjectName] = useState(() =>
    params.subjectName ? String(params.subjectName) : "",
  );
  const [customUnitLabel, setCustomUnitLabel] = useState(() =>
    params.unitLabel ? String(params.unitLabel) : "",
  );
  const [customLessonTitle, setCustomLessonTitle] = useState(() =>
    params.lessonTitle ? String(params.lessonTitle) : "",
  );

  // تحديث سياق المعلم الذكي عند الانتقال من شاشة أخرى (مثل «اشرح لي») حتى لو كان التبويب مركّباً مسبقاً
  const routeParamsKey = `${params.service ?? ""}|${params.subjectName ?? ""}|${params.unitLabel ?? ""}|${params.lessonTitle ?? ""}`;
  const [lastRouteParamsKey, setLastRouteParamsKey] = useState(routeParamsKey);
  if (routeParamsKey !== lastRouteParamsKey) {
    setLastRouteParamsKey(routeParamsKey);
    if (params.service) {
      const svc = AI_TUTOR_SERVICES.find((s) => s.id === params.service);
      if (svc) {
        setActiveService(svc.id);
        setView(svc.workspace);
      }
    }
    if (params.subjectName) setCustomSubjectName(String(params.subjectName));
    if (params.unitLabel) setCustomUnitLabel(String(params.unitLabel));
    if (params.lessonTitle) setCustomLessonTitle(String(params.lessonTitle));
  }

  // محادثة + إرفاق صورة سؤال (Gemini Vision)
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<LocalChatMessage[]>([]);
  const [promptInput, setPromptInput] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  const [attachedImage, setAttachedImage] = useState<{
    name: string;
    mimeType: "image/jpeg" | "image/png" | "image/webp";
    base64: string;
  } | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const handlePickQuestionImage = (file: File | null | undefined) => {
    if (!file) return;
    const allowed: Record<string, "image/jpeg" | "image/png" | "image/webp"> = {
      "image/jpeg": "image/jpeg",
      "image/jpg": "image/jpeg",
      "image/png": "image/png",
      "image/webp": "image/webp",
    };
    const mimeType = allowed[file.type];
    if (!mimeType) {
      setChatError("يُسمح بإرفاق صور PNG أو JPG أو WebP فقط.");
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setChatError("حجم الصورة يتجاوز الحد الأقصى (3MB). اختر صورة أصغر.");
      return;
    }
    setChatError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      if (base64) {
        setAttachedImage({ name: file.name, mimeType, base64 });
      }
    };
    reader.readAsDataURL(file);
  };

  // اختبار & اختبرني حتى أتقن الدرس
  const [quizMode, setQuizMode] = useState<"quiz" | "mastery_loop">(() =>
    initialServiceMeta?.id === "quiz" ? "quiz" : "mastery_loop",
  );
  const [quizDifficulty, setQuizDifficulty] = useState<AiQuizDifficulty>("medium");
  const [quizCount, setQuizCount] = useState<number>(4);
  const [activeQuiz, setActiveQuiz] = useState<ActiveQuizState | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});
  const [quizResult, setQuizResult] = useState<SubmittedQuizResult | null>(null);
  const [quizError, setQuizError] = useState<string | null>(null);

  // بطاقات تعليمية
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [dueOnly, setDueOnly] = useState(false);
  const [cardNotice, setCardNotice] = useState<string | null>(null);

  const contextQuery = trpc.aiTutor.context.useQuery(undefined, {
    enabled: !DEMO_MODE && dataState === "ready",
    retry: false,
  });
  const flashcardsQuery = trpc.aiTutor.listFlashcards.useQuery(
    { dueOnly, subjectId: selectedSubjectId },
    { enabled: !DEMO_MODE && dataState === "ready" && view === "flashcards", retry: false },
  );
  const weaknessQuery = trpc.aiTutor.weaknessReport.useQuery(undefined, {
    enabled: !DEMO_MODE && dataState === "ready" && view === "weaknesses",
    retry: false,
  });
  const sessionMessagesQuery = trpc.aiTutor.sessionMessages.useQuery(
    { sessionId: sessionId ?? "00000000-0000-0000-0000-000000000000" },
    { enabled: !DEMO_MODE && Boolean(sessionId) && view === "chat" && messages.length === 0, retry: false },
  );

  const askMutation = trpc.aiTutor.ask.useMutation();
  const genCardsMutation = trpc.aiTutor.generateFlashcards.useMutation();
  const rateCardMutation = trpc.aiTutor.rateFlashcard.useMutation();
  const genQuizMutation = trpc.aiTutor.generateQuiz.useMutation();
  const submitQuizMutation = trpc.aiTutor.submitQuiz.useMutation();

  const displayedMessages = useMemo<LocalChatMessage[]>(() => {
    if (messages.length > 0) return messages;
    const loaded = sessionMessagesQuery.data?.messages ?? [];
    return loaded.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      citations: m.citations,
      sourceBasis: m.sourceBasis,
    }));
  }, [messages, sessionMessagesQuery.data]);

  const subjectOptions = useMemo(() => {
    const cloudSubs = contextQuery.data?.subjects ?? [];
    if (cloudSubs.length) {
      return cloudSubs.map((s) => ({ value: s.id, label: s.name, color: s.color ?? sky }));
    }
    return storeSubjects.map((s) => ({ value: s.id, label: s.name, color: s.color }));
  }, [contextQuery.data?.subjects, storeSubjects]);

  const lessonOptions = useMemo(() => {
    const lessons = contextQuery.data?.lessons ?? [];
    const filtered = selectedSubjectId
      ? lessons.filter((l) => l.subjectId === selectedSubjectId)
      : lessons;
    return filtered.map((l) => ({
      value: l.id,
      label: `${l.lessonNumber ? `الدرس ${l.lessonNumber}: ` : ""}${l.lessonTitle}`,
      subtitle: `${l.subjectName}${l.unitName ? ` · ${l.unitName}` : ""}${l.pagesRef ? ` · ${l.pagesRef}` : ""}`,
    }));
  }, [contextQuery.data?.lessons, selectedSubjectId]);

  const activeSubjectLabel = useMemo(() => {
    const found = subjectOptions.find((s) => s.value === selectedSubjectId);
    return found?.label || customSubjectName.trim() || "مادة دراسية";
  }, [customSubjectName, selectedSubjectId, subjectOptions]);

  const activeLessonObj = useMemo(
    () => (contextQuery.data?.lessons ?? []).find((l) => l.id === selectedLessonId) ?? null,
    [contextQuery.data?.lessons, selectedLessonId],
  );

  const activeLessonLabel = activeLessonObj?.lessonTitle || customLessonTitle.trim() || "";

  const openService = (serviceId: AiTutorServiceId) => {
    const svc = AI_TUTOR_SERVICES.find((s) => s.id === serviceId);
    if (!svc) return;
    setActiveService(serviceId);
    setChatError(null);
    setQuizError(null);
    setCardNotice(null);

    if (svc.workspace === "quiz") {
      setQuizMode(serviceId === "mastery_loop" ? "mastery_loop" : "quiz");
      setActiveQuiz(null);
      setQuizResult(null);
      setView("quiz");
      return;
    }
    if (svc.workspace === "flashcards") {
      setCardIndex(0);
      setCardFlipped(false);
      setView("flashcards");
      return;
    }
    if (svc.workspace === "weaknesses") {
      setView("weaknesses");
      return;
    }
    setSessionId(null);
    setMessages([]);
    setView("chat");
  };

  const sendMessage = async (overridePrompt?: string, overrideLevel?: ExplainLevel) => {
    const text = (overridePrompt ?? promptInput).trim();
    const effectivePrompt =
      text ||
      (activeService === "explain"
        ? `اشرح لي درس ${activeLessonLabel || activeSubjectLabel}`
        : activeService === "summarize"
          ? `لخّص لي درس ${activeLessonLabel || activeSubjectLabel}`
          : activeService === "review"
            ? `راجع معي درس ${activeLessonLabel || activeSubjectLabel}`
            : activeService === "study_plan"
              ? "أعدّ لي خطة مذاكرة متوازنة بناءً على جدولي ودروسي"
              : `ساعدني في ${activeLessonLabel || activeSubjectLabel}`);

    const currentAttachment = attachedImage;
    setChatError(null);
    if (!overridePrompt) setPromptInput("");
    setAttachedImage(null);

    if (DEMO_MODE) {
      const userId = `u-${Date.now()}`;
      const botId = `a-${Date.now() + 1}`;
      setMessages((prev) => [
        ...prev,
        { id: userId, role: "user", content: effectivePrompt + (currentAttachment ? " [📷 صورة مرفقة]" : "") },
        {
          id: botId,
          role: "assistant",
          sourceBasis: "curriculum",
          citations: [`${activeSubjectLabel}${activeLessonLabel ? ` · ${activeLessonLabel}` : ""}`],
          content: `📘 وضع المعاينة (${activeSubjectLabel}${activeLessonLabel ? ` — ${activeLessonLabel}` : ""}):\n• الخطوة 1: حدّد الفكرة الرئيسية والمصطلحات الأساسية في الدرس.\n• الخطوة 2: طبّق الفكرة على مثال محلول.\n• الخطوة 3: جرّب «اختبرني حتى أتقن الدرس» لقياس فهمك فوراً.\n*(سجّل الدخول بحساب مدرسي للاستفادة من كامل سجل الدروس المعتمدة وقاعدة البيانات).*`,
        },
      ]);
      return;
    }

    try {
      const res = await askMutation.mutateAsync({
        sessionId,
        service: activeService,
        level: overrideLevel ?? explainLevel,
        subjectId: selectedSubjectId,
        lessonRecordId: selectedLessonId,
        subjectName: activeSubjectLabel,
        unitLabel: activeLessonObj?.unitName || customUnitLabel.trim() || null,
        lessonTitle: activeLessonLabel || null,
        message: effectivePrompt,
        imageBase64: currentAttachment?.base64 ?? null,
        imageMimeType: currentAttachment?.mimeType ?? null,
      });
      setSessionId(res.sessionId);
      setMessages((prev) => [
        ...(prev.length > 0 ? prev : displayedMessages),
        { id: res.userMessage.id, role: "user", content: res.userMessage.content },
        {
          id: res.assistantMessage.id,
          role: "assistant",
          content: res.assistantMessage.content,
          citations: res.assistantMessage.citations,
          sourceBasis: res.assistantMessage.sourceBasis,
        },
      ]);
      void contextQuery.refetch();
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "تعذر التواصل مع المعلم الذكي الآن.");
    }
  };

  const startQuiz = async (focusTopics?: string[]) => {
    setQuizError(null);
    setQuizResult(null);
    setQuizAnswers({});

    if (DEMO_MODE) {
      setActiveQuiz({
        quizToken: "demo-quiz",
        mode: quizMode,
        subjectName: activeSubjectLabel,
        lessonTitle: activeLessonLabel || activeSubjectLabel,
        durationMinutes: 6,
        questions: [
          {
            id: "dq-1",
            questionType: "true_false",
            topicLabel: activeLessonLabel || activeSubjectLabel,
            prompt: "تساعد مراجعة الدرس في نفس يوم شرحه على تثبيت المعلومات قبل الاختبار.",
            options: ["صح", "خطأ"],
          },
          {
            id: "dq-2",
            questionType: "mcq",
            topicLabel: activeLessonLabel || activeSubjectLabel,
            prompt: "ما أفضل طريقة للتأكد من فهم درس جديد؟",
            options: ["فهم المفاهيم ثم حل تدريبات تطبيقية", "تأجيل الدرس لليلة الاختبار", "القراءة السريعة فقط"],
          },
        ],
      });
      return;
    }

    try {
      const generated = await genQuizMutation.mutateAsync({
        subjectId: selectedSubjectId,
        lessonRecordId: selectedLessonId,
        subjectName: activeSubjectLabel,
        lessonTitle: activeLessonLabel || null,
        mode: quizMode,
        difficulty: quizDifficulty,
        questionCount: quizCount,
        focusTopics,
      });
      setActiveQuiz(generated);
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : "تعذر إنشاء الاختبار التفاعلي.");
    }
  };

  const finishQuiz = async () => {
    if (!activeQuiz) return;
    setQuizError(null);
    if (DEMO_MODE) {
      const c1 = quizAnswers["dq-1"] === "صح";
      const c2 = quizAnswers["dq-2"] === "فهم المفاهيم ثم حل تدريبات تطبيقية";
      const correct = (c1 ? 1 : 0) + (c2 ? 1 : 0);
      const pct = Math.round((correct / 2) * 100);
      setQuizResult({
        attemptNumber: 1,
        subjectName: activeQuiz.subjectName,
        lessonTitle: activeQuiz.lessonTitle,
        totalQuestions: 2,
        correctCount: correct,
        percent: pct,
        mastered: pct >= 85,
        weakPoints: pct < 85 ? [activeQuiz.lessonTitle] : [],
        review: [
          {
            questionId: "dq-1",
            topicLabel: activeQuiz.lessonTitle,
            prompt: activeQuiz.questions[0].prompt,
            studentAnswer: quizAnswers["dq-1"] || "—",
            correctAnswer: "صح",
            isCorrect: c1,
            explanation: "المراجعة في اليوم نفسه تثبّت الدرس في الذاكرة.",
          },
          {
            questionId: "dq-2",
            topicLabel: activeQuiz.lessonTitle,
            prompt: activeQuiz.questions[1].prompt,
            studentAnswer: quizAnswers["dq-2"] || "—",
            correctAnswer: "فهم المفاهيم ثم حل تدريبات تطبيقية",
            isCorrect: c2,
            explanation: "الجمع بين الفهم وحل التدريبات هو طريق الإتقان الحقيقي.",
          },
        ],
        coachingNote: pct >= 85 ? "ممتاز! حققت درجة الإتقان." : "راجع الشرح وأعد المحاولة لتصل إلى الإتقان.",
        history: [{ attemptNumber: 1, percent: pct, mastered: pct >= 85 }],
      });
      setActiveQuiz(null);
      return;
    }

    try {
      const res = await submitQuizMutation.mutateAsync({
        quizToken: activeQuiz.quizToken,
        answers: quizAnswers,
      });
      setQuizResult(res);
      setActiveQuiz(null);
      void contextQuery.refetch();
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : "تعذر تسليم وتصحيح الاختبار.");
    }
  };

  const handleGenerateCards = async () => {
    setCardNotice(null);
    if (DEMO_MODE) {
      setCardNotice("توليد البطاقات وحفظها للمراجعة المتباعدة متاح عند تسجيل الدخول بحسابك المدرسي.");
      return;
    }
    try {
      const res = await genCardsMutation.mutateAsync({
        subjectId: selectedSubjectId,
        lessonRecordId: selectedLessonId,
        subjectName: activeSubjectLabel,
        lessonTitle: activeLessonLabel || null,
      });
      setCardNotice(
        res.createdCount > 0
          ? `تم توليد ${res.createdCount} بطاقات تعليمية من الدرس وإضافتها لمراجعتك المتباعدة.`
          : "البطاقات لهذا الدرس موجودة مسبقاً في قائمتك.",
      );
      setCardIndex(0);
      setCardFlipped(false);
      await Promise.all([flashcardsQuery.refetch(), contextQuery.refetch()]);
    } catch (err) {
      setCardNotice(err instanceof Error ? err.message : "تعذر توليد البطاقات التعليمية.");
    }
  };

  const handleRateCard = async (cardId: string, mastery: FlashcardMastery) => {
    if (DEMO_MODE) return;
    try {
      await rateCardMutation.mutateAsync({ cardId, mastery });
      setCardFlipped(false);
      setCardIndex((prev) => prev + 1);
      void flashcardsQuery.refetch();
      void contextQuery.refetch();
    } catch {
      // keep UI stable
    }
  };

  const cards = flashcardsQuery.data ?? [];
  const currentCard = cards.length ? cards[cardIndex % cards.length] : null;
  const activeServiceMeta = AI_TUTOR_SERVICES.find((s) => s.id === activeService) ?? AI_TUTOR_SERVICES[0];

  return (
    <ScreenContainer safeAreaClassName="bg-[#F6F9FD]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* الترويسة */}
        <View style={styles.heroCard}>
          <View style={styles.heroCopy}>
            <View style={styles.heroBadgeRow}>
              <View style={styles.aiPill}>
                <MaterialIcons name="auto-awesome" size={13} color="#9CC7FF" />
                <Text style={styles.aiPillText}>
                  {contextQuery.data?.externalAiConfigured
                    ? "متصل بالمنهج + Gemini AI Vision"
                    : "مرتبط بمنهجك ودروسك الفعلية"}
                </Text>
              </View>
              {contextQuery.data?.quotaSummary ? (
                <View style={styles.aiPill}>
                  <MaterialIcons name="speed" size={13} color="#F5C451" />
                  <Text style={styles.aiPillText}>
                    اليوم: {contextQuery.data.quotaSummary.usedToday}/{contextQuery.data.quotaSummary.limitPerDay}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.heroTitle}>المعلم الذكي AI</Text>
            <Text style={styles.heroSub}>
              معلمك الخصوصي الرقمي لشرح الدروس، المراجعة التفاعلية، البطاقات التعليمية، والاختبار حتى الإتقان.
            </Text>
          </View>
          <View style={styles.heroIcon} accessible={false}>
            <MaterialIcons name="smart-toy" size={32} color="#fff" />
          </View>
        </View>

        <StudyDataStateCard dataState={dataState} />

        {canShowContent ? (
          <>
            {/* محدد المادة والدرس من المنهج الفعلي */}
            <View style={styles.selectorCard}>
              <Text style={styles.selectorTitle}>حدّد المادة والدرس من منهجك</Text>
              <SelectDropdown
                label="المادة الدراسية"
                placeholder="اختر المادة الدراسية..."
                searchable
                value={selectedSubjectId}
                onChange={(val) => {
                  setSelectedSubjectId(val);
                  setSelectedLessonId(null);
                }}
                options={subjectOptions}
              />
              {lessonOptions.length ? (
                <SelectDropdown
                  label="الدرس المعتمد من المعلم"
                  placeholder="اختر درساً من سجل الدروس..."
                  searchable
                  value={selectedLessonId}
                  onChange={(val) => {
                    setSelectedLessonId(val);
                    const found = (contextQuery.data?.lessons ?? []).find((l) => l.id === val);
                    if (found) setCustomLessonTitle(found.lessonTitle);
                  }}
                  options={lessonOptions}
                />
              ) : null}
              <TextInput
                value={customLessonTitle}
                onChangeText={setCustomLessonTitle}
                placeholder="أو اكتب اسم الدرس / النقطة التي تريد فهمها..."
                placeholderTextColor={muted}
                style={styles.input}
                textAlign="right"
              />
            </View>

            {/* ================= 1. المركز الرئيسي للخدمات ================= */}
            {view === "hub" ? (
              <>
                {/* بطاقة الميزة الذهبية: اختبرني حتى أتقن الدرس */}
                <Pressable
                  onPress={() => openService("mastery_loop")}
                  style={({ pressed }) => [styles.masteryHero, pressed && styles.pressed]}
                  accessibilityRole="button"
                >
                  <View style={styles.masteryHeroIcon}>
                    <MaterialIcons name="gps-fixed" size={26} color="#fff" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.masteryHeroTitle}>اختبرني حتى أتقن الدرس</Text>
                    <Text style={styles.masteryHeroSub}>
                      اختبار تشخيصي ← شرح أخطائك ← إعادة التركيز على نقاط الضعف حتى تتقن الدرس (85%+)
                    </Text>
                  </View>
                  <MaterialIcons name="chevron-left" size={22} color="#fff" />
                </Pressable>

                <Text style={styles.sectionTitle}>خدمات المذاكرة الذكية</Text>
                <View style={styles.servicesGrid}>
                  {AI_TUTOR_SERVICES.filter((s) => s.id !== "mastery_loop").map((svc) => (
                    <Pressable
                      key={svc.id}
                      onPress={() => openService(svc.id)}
                      style={({ pressed }) => [styles.serviceCard, pressed && styles.pressed]}
                      accessibilityRole="button"
                    >
                      <View style={[styles.serviceIconBox, { backgroundColor: `${svc.color}16` }]}>
                        <MaterialIcons
                          name={svc.icon as keyof typeof MaterialIcons.glyphMap}
                          size={22}
                          color={svc.color}
                        />
                      </View>
                      <Text style={styles.serviceLabel}>{svc.label}</Text>
                      <Text style={styles.serviceDesc} numberOfLines={2}>
                        {svc.shortDesc}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                {/* سجل الجلسات السابقة */}
                {contextQuery.data?.recentSessions?.length ? (
                  <View style={styles.panelCard}>
                    <Text style={styles.panelTitle}>جلساتك التعليمية السابقة</Text>
                    {contextQuery.data.recentSessions.slice(0, 5).map((s) => (
                      <Pressable
                        key={s.id}
                        onPress={() => {
                          setSessionId(s.id);
                          setActiveService((s.serviceType as AiTutorServiceId) || "ask");
                          setMessages([]);
                          setView("chat");
                        }}
                        style={styles.sessionRow}
                        accessibilityRole="button"
                      >
                        <MaterialIcons name="chevron-left" size={18} color={muted} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.sessionTitle} numberOfLines={1}>
                            {s.title}
                          </Text>
                          <Text style={styles.sessionMeta}>{s.subjectName}</Text>
                        </View>
                        <MaterialIcons name="history" size={18} color={sky} />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </>
            ) : null}

            {/* ================= 2. مساحة المحادثة والشرح والمراجعة والملخص ================= */}
            {view === "chat" ? (
              <View style={styles.panelCard}>
                <View style={styles.workspaceHeader}>
                  <Pressable onPress={() => setView("hub")} style={styles.backBtn} accessibilityRole="button">
                    <MaterialIcons name="arrow-forward" size={16} color={navy} />
                    <Text style={styles.backBtnText}>الخدمات</Text>
                  </Pressable>
                  <Text style={styles.panelTitle}>{activeServiceMeta.label}</Text>
                </View>

                {activeService === "explain" ? (
                  <>
                    <Text style={styles.fieldLabel}>مستوى الشرح المناسب لك</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                      {EXPLAIN_LEVELS.map((lv) => (
                        <Pressable
                          key={lv.id}
                          onPress={() => setExplainLevel(lv.id)}
                          style={[styles.chip, explainLevel === lv.id && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, explainLevel === lv.id && styles.chipTextActive]}>
                            {lv.label}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </>
                ) : null}

                {displayedMessages.length === 0 ? (
                  <View style={styles.emptyChatBox}>
                    <MaterialIcons name="auto-awesome" size={26} color={sky} />
                    <Text style={styles.emptyChatTitle}>
                      جاهز لمساعدتك في {activeLessonLabel || activeSubjectLabel}
                    </Text>
                    <Pressable
                      onPress={() => void sendMessage()}
                      disabled={askMutation.isPending}
                      style={styles.primaryBtn}
                      accessibilityRole="button"
                    >
                      <Text style={styles.primaryBtnText}>
                        {askMutation.isPending ? "جارٍ التحضير..." : `ابدأ «${activeServiceMeta.label}» الآن`}
                      </Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={styles.messagesList}>
                    {displayedMessages.map((m) => (
                      <View
                        key={m.id}
                        style={[styles.msgBubble, m.role === "user" ? styles.msgUser : styles.msgAssistant]}
                      >
                        <Text style={[styles.msgText, m.role === "user" && styles.msgUserText]}>
                          {m.content}
                        </Text>
                        {m.citations?.length ? (
                          <View style={styles.citationsRow}>
                            {m.citations.map((c, idx) => (
                              <Text key={`${m.id}-c-${idx}`} style={styles.citationPill}>
                                📘 {c}
                              </Text>
                            ))}
                          </View>
                        ) : null}
                      </View>
                    ))}
                  </View>
                )}

                {/* اختصارات المتابعة السريعة */}
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                  <Pressable
                    onPress={() => void sendMessage("أعد الشرح بطريقة أبسط مع مثال سهل", "simple")}
                    style={styles.quickFollowChip}
                  >
                    <Text style={styles.quickFollowText}>اشرح بطريقة أبسط</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void sendMessage("أعطني مثالاً إضافياً محلولاً خطوة بخطوة")}
                    style={styles.quickFollowChip}
                  >
                    <Text style={styles.quickFollowText}>مثال إضافي</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => openService("mastery_loop")}
                    style={styles.quickFollowChip}
                  >
                    <Text style={styles.quickFollowText}>اختبرني حتى أتقن</Text>
                  </Pressable>
                </ScrollView>

                {chatError ? <Text style={styles.errorText}>{chatError}</Text> : null}

                {attachedImage ? (
                  <View style={styles.imageAttachBar}>
                    <Pressable onPress={() => setAttachedImage(null)} style={styles.removeAttachBtn}>
                      <MaterialIcons name="close" size={14} color={red} />
                    </Pressable>
                    <Text style={styles.imageAttachText} numberOfLines={1}>
                      📷 صورة مرفقة: {attachedImage.name}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.chatInputRow}>
                  <Pressable
                    onPress={() => void sendMessage()}
                    disabled={askMutation.isPending}
                    style={styles.sendBtn}
                    accessibilityRole="button"
                  >
                    <MaterialIcons name="send" size={18} color="#fff" />
                  </Pressable>
                  {Platform.OS === "web" ? (
                    <>
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        style={{ display: "none" }}
                        onChange={(ev) => {
                          handlePickQuestionImage(ev.target.files?.[0]);
                          ev.target.value = "";
                        }}
                      />
                      <Pressable
                        onPress={() => imageInputRef.current?.click()}
                        style={styles.attachImgBtn}
                        accessibilityRole="button"
                        accessibilityLabel="إرفاق صورة سؤال"
                      >
                        <MaterialIcons name="add-a-photo" size={18} color={navy} />
                      </Pressable>
                    </>
                  ) : null}
                  <TextInput
                    value={promptInput}
                    onChangeText={setPromptInput}
                    placeholder="اكتب سؤالك أو أرفق صورة مسألة من الكتاب..."
                    placeholderTextColor={muted}
                    multiline
                    style={styles.chatInput}
                    textAlign="right"
                  />
                </View>
              </View>
            ) : null}

            {/* ================= 3. الاختبارات التفاعلية و«اختبرني حتى أتقن الدرس» ================= */}
            {view === "quiz" ? (
              <View style={styles.panelCard}>
                <View style={styles.workspaceHeader}>
                  <Pressable onPress={() => setView("hub")} style={styles.backBtn} accessibilityRole="button">
                    <MaterialIcons name="arrow-forward" size={16} color={navy} />
                    <Text style={styles.backBtnText}>الخدمات</Text>
                  </Pressable>
                  <Text style={styles.panelTitle}>
                    {quizMode === "mastery_loop" ? "اختبرني حتى أتقن الدرس" : "اختبر معلوماتي"}
                  </Text>
                </View>

                {!activeQuiz && !quizResult ? (
                  <>
                    <Text style={styles.fieldLabel}>عدد الأسئلة</Text>
                    <View style={styles.chipsRow}>
                      {[3, 4, 6].map((n) => (
                        <Pressable
                          key={n}
                          onPress={() => setQuizCount(n)}
                          style={[styles.chip, quizCount === n && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, quizCount === n && styles.chipTextActive]}>
                            {n} أسئلة
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    <Text style={styles.fieldLabel}>مستوى الصعوبة</Text>
                    <View style={styles.chipsRow}>
                      {AI_QUIZ_DIFFICULTIES.map((d) => (
                        <Pressable
                          key={d}
                          onPress={() => setQuizDifficulty(d)}
                          style={[styles.chip, quizDifficulty === d && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, quizDifficulty === d && styles.chipTextActive]}>
                            {AI_QUIZ_DIFFICULTY_LABELS[d]}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    {quizError ? <Text style={styles.errorText}>{quizError}</Text> : null}
                    <Pressable
                      onPress={() => void startQuiz()}
                      disabled={genQuizMutation.isPending}
                      style={[styles.primaryBtn, { marginTop: 12 }]}
                      accessibilityRole="button"
                    >
                      <Text style={styles.primaryBtnText}>
                        {genQuizMutation.isPending ? "جارٍ إعداد الأسئلة..." : "ابدأ الاختبار الآن"}
                      </Text>
                    </Pressable>
                  </>
                ) : null}

                {activeQuiz ? (
                  <View style={{ gap: 12 }}>
                    <View style={styles.quizMetaBanner}>
                      <Text style={styles.quizMetaText}>
                        {activeQuiz.subjectName} — {activeQuiz.lessonTitle} · {activeQuiz.questions.length} أسئلة · الزمن المقترح {activeQuiz.durationMinutes} د
                      </Text>
                    </View>
                    {activeQuiz.questions.map((q, idx) => (
                      <View key={q.id} style={styles.questionBox}>
                        <Text style={styles.questionPrompt}>
                          {idx + 1}. {q.prompt}
                        </Text>
                        {q.options?.length ? (
                          <View style={{ gap: 6, marginTop: 8 }}>
                            {q.options.map((opt) => {
                              const picked = quizAnswers[q.id] === opt;
                              return (
                                <Pressable
                                  key={opt}
                                  onPress={() => setQuizAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                                  style={[styles.optionBtn, picked && styles.optionBtnActive]}
                                >
                                  <Text style={[styles.optionText, picked && styles.optionTextActive]}>{opt}</Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        ) : (
                          <TextInput
                            value={quizAnswers[q.id] ?? ""}
                            onChangeText={(val) => setQuizAnswers((prev) => ({ ...prev, [q.id]: val }))}
                            placeholder="اكتب إجابتك هنا..."
                            placeholderTextColor={muted}
                            style={[styles.input, { marginTop: 8, marginBottom: 0 }]}
                            textAlign="right"
                          />
                        )}
                      </View>
                    ))}
                    {quizError ? <Text style={styles.errorText}>{quizError}</Text> : null}
                    <Pressable
                      onPress={() => void finishQuiz()}
                      disabled={submitQuizMutation.isPending}
                      style={[styles.primaryBtn, { backgroundColor: green }]}
                      accessibilityRole="button"
                    >
                      <Text style={styles.primaryBtnText}>
                        {submitQuizMutation.isPending ? "جارٍ التصحيح..." : "تسليم وتصحيح الإجابات"}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}

                {quizResult ? (
                  <View style={{ gap: 12 }}>
                    <View
                      style={[
                        styles.resultBanner,
                        { backgroundColor: quizResult.mastered ? "#E7F8F0" : "#FFF4E5" },
                      ]}
                    >
                      <Text
                        style={[
                          styles.resultScore,
                          { color: quizResult.mastered ? green : amber },
                        ]}
                      >
                        {quizResult.percent}% ({quizResult.correctCount}/{quizResult.totalQuestions})
                      </Text>
                      <Text style={styles.resultNote}>{quizResult.coachingNote}</Text>
                    </View>

                    {/* سجل تدرج المحاولات (50% → 75% → 90%) */}
                    {quizResult.history.length > 0 ? (
                      <View style={styles.historyBox}>
                        <Text style={styles.fieldLabel}>تطوّر محاولاتك في هذا الدرس:</Text>
                        <View style={styles.chipsRow}>
                          {quizResult.history.map((h) => (
                            <View
                              key={h.attemptNumber}
                              style={[
                                styles.historyPill,
                                { backgroundColor: h.mastered ? "#E7F8F0" : "#EAF3FF" },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.historyPillText,
                                  { color: h.mastered ? green : sky },
                                ]}
                              >
                                محاولة {h.attemptNumber}: {h.percent}% {h.mastered ? "✓" : ""}
                              </Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    ) : null}

                    {/* تفسير كل سؤال */}
                    {quizResult.review.map((r, idx) => (
                      <View key={r.questionId} style={styles.questionBox}>
                        <Text style={styles.questionPrompt}>
                          {idx + 1}. {r.prompt}
                        </Text>
                        <Text style={[styles.reviewLine, { color: r.isCorrect ? green : red }]}>
                          إجابتك: {r.studentAnswer} ({r.isCorrect ? "صحيحة ✓" : "تحتاج تصحيح"})
                        </Text>
                        {!r.isCorrect ? (
                          <Text style={[styles.reviewLine, { color: sky }]}>
                            الإجابة الصحيحة: {r.correctAnswer}
                          </Text>
                        ) : null}
                        <Text style={styles.reviewExplain}>{r.explanation}</Text>
                      </View>
                    ))}

                    <View style={{ flexDirection: "row", gap: 8 }}>
                      {!quizResult.mastered ? (
                        <Pressable
                          onPress={() => void startQuiz(quizResult.weakPoints)}
                          style={[styles.primaryBtn, { flex: 1, backgroundColor: "#102A5C" }]}
                        >
                          <Text style={styles.primaryBtnText}>محاولة جديدة على نقاط الضعف</Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          onPress={() => setQuizResult(null)}
                          style={[styles.primaryBtn, { flex: 1 }]}
                        >
                          <Text style={styles.primaryBtnText}>اختبار درس جديد</Text>
                        </Pressable>
                      )}
                      {quizResult.weakPoints.length ? (
                        <Pressable
                          onPress={() => {
                            setActiveService("explain");
                            setExplainLevel("simple");
                            setSessionId(null);
                            setMessages([]);
                            setView("chat");
                            void sendMessage(`اشرح لي ببساطة نقاط الضعف التالية: ${quizResult.weakPoints.join("، ")}`, "simple");
                          }}
                          style={styles.secondaryBtn}
                        >
                          <Text style={styles.secondaryBtnText}>اشرح أخطائي</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* ================= 4. البطاقات التعليمية الذكية Flashcards ================= */}
            {view === "flashcards" ? (
              <View style={styles.panelCard}>
                <View style={styles.workspaceHeader}>
                  <Pressable onPress={() => setView("hub")} style={styles.backBtn} accessibilityRole="button">
                    <MaterialIcons name="arrow-forward" size={16} color={navy} />
                    <Text style={styles.backBtnText}>الخدمات</Text>
                  </Pressable>
                  <Text style={styles.panelTitle}>البطاقات التعليمية الذكية</Text>
                </View>

                <View style={{ flexDirection: "row", gap: 8, marginBottom: 10 }}>
                  <Pressable
                    onPress={() => void handleGenerateCards()}
                    disabled={genCardsMutation.isPending}
                    style={[styles.primaryBtn, { flex: 1 }]}
                  >
                    <Text style={styles.primaryBtnText}>
                      {genCardsMutation.isPending ? "جارٍ التوليد..." : "توليد بطاقات من الدرس المختار"}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setDueOnly((v) => !v);
                      setCardIndex(0);
                      setCardFlipped(false);
                    }}
                    style={styles.secondaryBtn}
                  >
                    <Text style={styles.secondaryBtnText}>{dueOnly ? "كل البطاقات" : "المستحقة الآن"}</Text>
                  </Pressable>
                </View>

                {cardNotice ? <Text style={styles.infoNote}>{cardNotice}</Text> : null}

                {currentCard ? (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.cardCounter}>
                      البطاقة {(cardIndex % cards.length) + 1} من {cards.length} · {currentCard.subjectName} — {currentCard.lessonTitle}
                    </Text>
                    <Pressable
                      onPress={() => setCardFlipped((v) => !v)}
                      style={[styles.flashcard, cardFlipped && styles.flashcardFlipped]}
                      accessibilityRole="button"
                    >
                      <Text style={styles.flashcardTag}>
                        {cardFlipped ? "الإجابة والتعريف" : "السؤال / المصطلح — اضغط للقلب"}
                      </Text>
                      <Text style={styles.flashcardText}>
                        {cardFlipped ? currentCard.back : currentCard.front}
                      </Text>
                    </Pressable>

                    {cardFlipped ? (
                      <View style={styles.chipsRow}>
                        {(["known", "review", "unfamiliar"] as FlashcardMastery[]).map((m) => (
                          <Pressable
                            key={m}
                            onPress={() => void handleRateCard(currentCard.id, m)}
                            style={[
                              styles.rateBtn,
                              {
                                backgroundColor:
                                  m === "known" ? "#E7F8F0" : m === "review" ? "#FFF4E5" : "#FFF1F2",
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.rateBtnText,
                                { color: m === "known" ? green : m === "review" ? amber : red },
                              ]}
                            >
                              {FLASHCARD_MASTERY_LABELS[m]}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : (
                  <Text style={styles.emptyChatTitle}>
                    لا توجد بطاقات بعد. اضغط «توليد بطاقات من الدرس المختار» لإنشاء بطاقات فورية للمراجعة المتباعدة.
                  </Text>
                )}
              </View>
            ) : null}

            {/* ================= 5. اكتشف نقاط ضعفي ================= */}
            {view === "weaknesses" ? (
              <View style={styles.panelCard}>
                <View style={styles.workspaceHeader}>
                  <Pressable onPress={() => setView("hub")} style={styles.backBtn} accessibilityRole="button">
                    <MaterialIcons name="arrow-forward" size={16} color={navy} />
                    <Text style={styles.backBtnText}>الخدمات</Text>
                  </Pressable>
                  <Text style={styles.panelTitle}>تحليل نقاط الضعف والإتقان</Text>
                </View>

                {weaknessQuery.data ? (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.infoNote}>
                      بناءً على {weaknessQuery.data.totalEvaluatedAttempts} محاولة اختبار حقيقية (لا نُصنّف موضوعاً كنقطة ضعف من خطأ واحد فقط).
                    </Text>
                    {weaknessQuery.data.confirmedWeakTopics.length ? (
                      <>
                        <Text style={[styles.fieldLabel, { color: red }]}>موضوعات تحتاج خطة علاجية:</Text>
                        {weaknessQuery.data.confirmedWeakTopics.map((w) => (
                          <View key={w.topic} style={styles.weakRow}>
                            <Text style={styles.weakCount}>تكرر {w.occurrences} مرات</Text>
                            <Text style={styles.weakTopic}>{w.topic}</Text>
                          </View>
                        ))}
                        <Pressable
                          onPress={() => {
                            setQuizMode("mastery_loop");
                            setView("quiz");
                            void startQuiz(weaknessQuery.data!.confirmedWeakTopics.map((w) => w.topic));
                          }}
                          style={[styles.primaryBtn, { backgroundColor: "#102A5C" }]}
                        >
                          <Text style={styles.primaryBtnText}>ابدأ اختباراً علاجياً على نقاط الضعف</Text>
                        </Pressable>
                      </>
                    ) : (
                      <Text style={styles.emptyChatTitle}>
                        ممتاز! لا توجد نقاط ضعف متكررة مرصودة حتى الآن.
                      </Text>
                    )}

                    {weaknessQuery.data.masteredLessons.length ? (
                      <>
                        <Text style={[styles.fieldLabel, { color: green, marginTop: 6 }]}>دروس أتقنتها مؤخراً:</Text>
                        {weaknessQuery.data.masteredLessons.map((m, idx) => (
                          <View key={`${m.lessonTitle}-${idx}`} style={styles.sessionRow}>
                            <Text style={[styles.historyPillText, { color: green }]}>{m.percent}% ✓</Text>
                            <Text style={styles.sessionTitle}>
                              {m.subjectName} — {m.lessonTitle}
                            </Text>
                          </View>
                        ))}
                      </>
                    ) : null}
                  </View>
                ) : (
                  <Text style={styles.emptyChatTitle}>
                    أكمل اختباراً أسبوعياً أو جولة «اختبرني حتى أتقن الدرس» ليبدأ التحليل الدقيق لأدائك.
                  </Text>
                )}
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </ScreenContainer>
  );
}

