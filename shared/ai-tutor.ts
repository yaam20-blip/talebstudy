/**
 * ثوابت وأنواع نظام «المعلم الذكي AI» المشتركة بين الخادم والواجهة (Phase 25).
 */

export const AI_TUTOR_SERVICES = [
  {
    id: "explain",
    label: "اشرح لي الدرس",
    shortDesc: "شرح مبسط ومتدرج حسب مستواك",
    icon: "menu-book",
    color: "#1D5FAF",
    workspace: "chat",
  },
  {
    id: "mastery_loop",
    label: "اختبرني حتى أتقن الدرس",
    shortDesc: "اختبار → شرح أخطاء → إعادة حتى الإتقان",
    icon: "gps-fixed",
    color: "#0F766E",
    workspace: "quiz",
  },
  {
    id: "review",
    label: "راجع معي",
    shortDesc: "مراجعة تفاعلية بأسئلة استرجاع تدريجية",
    icon: "psychology",
    color: "#6E43B8",
    workspace: "chat",
  },
  {
    id: "quiz",
    label: "اختبر معلوماتي",
    shortDesc: "اختبار قصير بتصحيح فوري وتفسير",
    icon: "quiz",
    color: "#B54708",
    workspace: "quiz",
  },
  {
    id: "summarize",
    label: "لخص الدرس",
    shortDesc: "ملخص منظم، تعريفات وخريطة مفاهيم",
    icon: "summarize",
    color: "#16865A",
    workspace: "chat",
  },
  {
    id: "flashcards",
    label: "البطاقات التعليمية",
    shortDesc: "بطاقات سؤال وجواب بمراجعة متباعدة",
    icon: "style",
    color: "#0369A1",
    workspace: "flashcards",
  },
  {
    id: "practice",
    label: "تدرب على الأسئلة",
    shortDesc: "حل مسائل وتدريبات خطوة بخطوة",
    icon: "calculate",
    color: "#7C3AED",
    workspace: "chat",
  },
  {
    id: "study_plan",
    label: "خطط مذاكرتي",
    shortDesc: "خطة مذاكرة متوازنة مرتبطة بجدولك",
    icon: "event-note",
    color: "#1E40AF",
    workspace: "chat",
  },
  {
    id: "weaknesses",
    label: "اكتشف نقاط ضعفي",
    shortDesc: "تحليل الأخطاء المتكررة وخطة علاجية",
    icon: "troubleshoot",
    color: "#B42318",
    workspace: "weaknesses",
  },
  {
    id: "ask",
    label: "اسأل المعلم الذكي",
    shortDesc: "محادثة تعليمية حرة مرتبطة بمنهجك",
    icon: "chat",
    color: "#0D2747",
    workspace: "chat",
  },
] as const;

export type AiTutorServiceId = (typeof AI_TUTOR_SERVICES)[number]["id"];

export const EXPLAIN_LEVELS = [
  { id: "simple", label: "مبسط جداً للمبتدئين" },
  { id: "medium", label: "متوسط مع أمثلة" },
  { id: "deep", label: "تفصيلي وعميق" },
  { id: "point", label: "شرح نقطة محددة" },
] as const;

export type ExplainLevel = (typeof EXPLAIN_LEVELS)[number]["id"];

export const AI_QUIZ_DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type AiQuizDifficulty = (typeof AI_QUIZ_DIFFICULTIES)[number];

export const AI_QUIZ_DIFFICULTY_LABELS: Record<AiQuizDifficulty, string> = {
  easy: "سهل",
  medium: "متوسط",
  hard: "متقدم",
};

export const FLASHCARD_MASTERY_LEVELS = ["known", "review", "unfamiliar"] as const;
export type FlashcardMastery = (typeof FLASHCARD_MASTERY_LEVELS)[number];

export const FLASHCARD_MASTERY_LABELS: Record<FlashcardMastery, string> = {
  known: "أعرفها جيداً",
  review: "أحتاج لمراجعتها",
  unfamiliar: "لم أفهمها بعد",
};

export type AiQuizQuestionClient = {
  id: string;
  questionType: "mcq" | "true_false" | "fill_blank" | "short_answer";
  topicLabel: string;
  prompt: string;
  options: string[] | null;
};

export type AiQuizQuestionFull = AiQuizQuestionClient & {
  correctAnswer: string;
  explanation: string;
};

export type AiQuizReviewItem = {
  questionId: string;
  topicLabel: string;
  prompt: string;
  studentAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  explanation: string;
};

/**
 * يحسب موعد المراجعة المتباعدة القادم للبطاقة التعليمية حسب تقييم الطالب:
 * - لم أفهمها بعد: تُعاد فوراً (بعد 10 دقائق)
 * - أحتاج مراجعتها: بعد 24 ساعة
 * - أعرفها جيداً: تتوسع المسافة (3 → 7 → 14 يوماً) حسب عدد المراجعات
 */
export function computeNextFlashcardReviewAt(
  mastery: FlashcardMastery,
  previousReviewCount: number,
  nowMs: number = Date.now(),
): Date {
  if (mastery === "unfamiliar") {
    return new Date(nowMs + 10 * 60_000);
  }
  if (mastery === "review") {
    return new Date(nowMs + 24 * 60 * 60_000);
  }
  const days = previousReviewCount >= 3 ? 14 : previousReviewCount >= 1 ? 7 : 3;
  return new Date(nowMs + days * 24 * 60 * 60_000);
}

/**
 * يحسب نتيجة تصحيح اختبار تفاعلي واكتشاف نقاط الضعف دون إظهار الإجابات قبل المحاولة.
 */
export function gradeAiQuizSubmission(
  questions: AiQuizQuestionFull[],
  answers: Record<string, string>,
  masteryThresholdPercent = 85,
): {
  totalQuestions: number;
  correctCount: number;
  percent: number;
  mastered: boolean;
  weakPoints: string[];
  review: AiQuizReviewItem[];
} {
  const normalize = (v: string) =>
    v
      .trim()
      .toLowerCase()
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/\s+/g, " ");

  let correctCount = 0;
  const weakSet = new Set<string>();
  const review: AiQuizReviewItem[] = [];

  for (const q of questions) {
    const rawAns = String(answers[q.id] ?? "").trim();
    const normAns = normalize(rawAns);
    const normCorrect = normalize(q.correctAnswer);

    let isCorrect = false;
    if (normAns && normCorrect) {
      if (q.questionType === "mcq" || q.questionType === "true_false") {
        isCorrect = normAns === normCorrect;
      } else {
        isCorrect =
          normAns === normCorrect ||
          (normCorrect.length >= 3 && (normAns.includes(normCorrect) || normCorrect.includes(normAns)));
      }
    }

    if (isCorrect) {
      correctCount += 1;
    } else if (q.topicLabel.trim()) {
      weakSet.add(q.topicLabel.trim());
    }

    review.push({
      questionId: q.id,
      topicLabel: q.topicLabel,
      prompt: q.prompt,
      studentAnswer: rawAns || "— لم يُجب —",
      correctAnswer: q.correctAnswer,
      isCorrect,
      explanation: q.explanation,
    });
  }

  const totalQuestions = questions.length;
  const percent = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
  return {
    totalQuestions,
    correctCount,
    percent,
    mastered: totalQuestions > 0 && percent >= masteryThresholdPercent,
    weakPoints: Array.from(weakSet),
    review,
  };
}
