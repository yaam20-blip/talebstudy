export const HOMEWORK_CATEGORIES = [
  "واجب مدرسي",
  "مراجعة درس",
  "حفظ مصطلحات",
  "حل تدريبات",
  "استعداد لاختبار",
  "تحضير وقراءة",
  "مهمة علاجية",
  "مهمة إثرائية",
] as const;

export type HomeworkCategory = (typeof HOMEWORK_CATEGORIES)[number];

export const LESSON_STATUSES = ["not_started", "in_progress", "completed", "cancelled"] as const;
export type LessonStatus = (typeof LESSON_STATUSES)[number];

export const ATTENDANCE_STATUSES = ["present", "absent", "late", "excused"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: "حاضر",
  absent: "غائب",
  late: "متأخر",
  excused: "غائب بعذر",
};

export const LESSON_STATUS_LABELS: Record<LessonStatus, string> = {
  not_started: "لم تبدأ",
  in_progress: "جارية",
  completed: "مكتملة",
  cancelled: "ملغاة",
};

export const REVIEW_ACTIVITY_TYPES = [
  "true_false",
  "mcq",
  "fill_blank",
  "short_answer",
  "flashcard",
  "summary",
  "mini_quiz",
] as const;

export type ReviewActivityType = (typeof REVIEW_ACTIVITY_TYPES)[number];

export const REVIEW_ACTIVITY_LABELS: Record<ReviewActivityType, string> = {
  true_false: "صح أو خطأ",
  mcq: "اختيار من متعدد",
  fill_blank: "أكمل الفراغ",
  short_answer: "سؤال قصير",
  flashcard: "بطاقة مصطلح",
  summary: "ملخص النقاط",
  mini_quiz: "اختبار قصير",
};

export const ARABIC_WEEKDAYS = [
  { dayOfWeek: 0, label: "الأحد", short: "أحد" },
  { dayOfWeek: 1, label: "الاثنين", short: "اثنين" },
  { dayOfWeek: 2, label: "الثلاثاء", short: "ثلاثاء" },
  { dayOfWeek: 3, label: "الأربعاء", short: "أربعاء" },
  { dayOfWeek: 4, label: "الخميس", short: "خميس" },
  { dayOfWeek: 5, label: "الجمعة", short: "جمعة" },
  { dayOfWeek: 6, label: "السبت", short: "سبت" },
] as const;

export const SCHOOL_WEEKDAYS = ARABIC_WEEKDAYS.slice(0, 5);

export type GeneratedReviewActivity = {
  activityType: ReviewActivityType;
  prompt: string;
  options: string[] | null;
  answer: string;
  sortOrder: number;
};

/**
 * يولّد أنشطة مراجعة مخصصة لموضوع الدرس الفعلي ونقاطه الأساسية (وليست أسئلة عامة عن المادة).
 */
export function buildLessonReviewActivities(input: {
  subjectName: string;
  lessonTitle: string;
  lessonTopic: string;
  unitName?: string | null;
  pagesRef?: string | null;
  keyPoints?: string[];
}): GeneratedReviewActivity[] {
  const title = input.lessonTitle.trim();
  const topic = input.lessonTopic.trim();
  const unitPart = input.unitName?.trim() ? ` ضمن وحدة «${input.unitName.trim()}»` : "";
  const pagesPart = input.pagesRef?.trim() ? ` (الصفحات: ${input.pagesRef.trim()})` : "";
  const points = (input.keyPoints ?? []).map((p) => p.trim()).filter(Boolean).slice(0, 6);

  const activities: GeneratedReviewActivity[] = [];
  let order = 0;

  activities.push({
    activityType: "summary",
    prompt: `ملخص درس «${title}» — ${topic}${unitPart}${pagesPart}`,
    options: null,
    answer: points.length
      ? points.map((p, idx) => `${idx + 1}. ${p}`).join("\n")
      : `المحور الأساسي للدرس: ${topic}. راجع الأمثلة والتطبيقات الواردة في درس «${title}».`,
    sortOrder: order++,
  });

  if (points.length > 0) {
    for (const point of points.slice(0, 3)) {
      activities.push({
        activityType: "flashcard",
        prompt: `بطاقة مصطلح / مفهوم من درس «${title}»: ${point}`,
        options: null,
        answer: `اشرح المفهوم «${point}» بأسلوبك واربطه بموضوع «${topic}».`,
        sortOrder: order++,
      });
    }
  } else {
    activities.push({
      activityType: "flashcard",
      prompt: `بطاقة مفهوم رئيسي: ${title}`,
      options: null,
      answer: `الفكرة المحورية في «${title}» تركز على: ${topic}.`,
      sortOrder: order++,
    });
  }

  const firstPoint = points[0] ?? topic;
  activities.push({
    activityType: "true_false",
    prompt: `صح أم خطأ: يرتبط المفهوم «${firstPoint}» بشكل مباشر بدرس «${title}» في مادة ${input.subjectName}.`,
    options: ["صح", "خطأ"],
    answer: "صح",
    sortOrder: order++,
  });

  const mcqOptions = [
    topic,
    `موضوع غير مرتبط بدرس ${title}`,
    "مراجعة عامة خارج الوحدة الحالية",
    "لا شيء مما سبق",
  ];
  activities.push({
    activityType: "mcq",
    prompt: `ما المحور الأساسي الذي تمت دراسته اليوم في درس «${title}»؟`,
    options: mcqOptions,
    answer: topic,
    sortOrder: order++,
  });

  activities.push({
    activityType: "fill_blank",
    prompt: `أكمل الفراغ: يتناول درس «${title}» في مادة ${input.subjectName} موضوع __________.`,
    options: null,
    answer: topic,
    sortOrder: order++,
  });

  activities.push({
    activityType: "short_answer",
    prompt: `سؤال قصير: لخّص في سطرين أهم ما تعلمته حول «${topic}» في درس «${title}»${pagesPart}.`,
    options: null,
    answer: points.length
      ? `الإجابة النموذجية تغطي: ${points.join("، ")}.`
      : `إجابة دقيقة توضح مفهوم «${topic}» وتطبيقه في درس «${title}».`,
    sortOrder: order++,
  });

  activities.push({
    activityType: "mini_quiz",
    prompt: `اختبار فهم سريع لدرس «${title}»: اذكر تطبيقاً عملياً أو مثالاً واحداً يوضح «${firstPoint}».`,
    options: null,
    answer: `تطبيق صحيح يربط «${firstPoint}» بموضوع «${topic}».`,
    sortOrder: order++,
  });

  return activities;
}

export function mapCategoryToLegacyTaskType(category: HomeworkCategory): "درس" | "واجب" | "امتحان" {
  if (category === "استعداد لاختبار") return "امتحان";
  if (
    category === "مراجعة درس" ||
    category === "حفظ مصطلحات" ||
    category === "تحضير وقراءة"
  ) {
    return "درس";
  }
  return "واجب";
}
