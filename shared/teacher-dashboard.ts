import type { HomeworkCategory } from "./learning";

export type TeacherTaskKind =
  | "lesson_log"
  | "homework"
  | "exam"
  | "class_activity"
  | "lesson_review"
  | "project"
  | "reading_video";

export type PublishStatus = "draft" | "published" | "unpublished";

export type LessonExecutionState =
  | "not_taught"
  | "partially_taught"
  | "fully_taught"
  | "needs_continuation";

export type SubmissionMethod = "app" | "photo" | "file" | "in_class" | "none";

export type TeacherAiTool =
  | "suggest_homework"
  | "practice_questions"
  | "mini_quiz"
  | "class_activity"
  | "lesson_summary"
  | "support_analysis"
  | "weekly_report";

export type TeacherTaskKindMeta = {
  id: TeacherTaskKind;
  label: string;
  shortLabel: string;
  icon: string;
  legacyType: "درس" | "واجب" | "امتحان";
  defaultCategory: HomeworkCategory;
  supportsScore: boolean;
  supportsSubmission: boolean;
};

export const TEACHER_TASK_KINDS: TeacherTaskKindMeta[] = [
  {
    id: "homework",
    label: "واجب منزلي",
    shortLabel: "واجب",
    icon: "assignment",
    legacyType: "واجب",
    defaultCategory: "واجب مدرسي",
    supportsScore: true,
    supportsSubmission: true,
  },
  {
    id: "lesson_log",
    label: "تسجيل درس",
    shortLabel: "درس",
    icon: "menu-book",
    legacyType: "درس",
    defaultCategory: "مراجعة درس",
    supportsScore: false,
    supportsSubmission: false,
  },
  {
    id: "exam",
    label: "اختبار",
    shortLabel: "اختبار",
    icon: "quiz",
    legacyType: "امتحان",
    defaultCategory: "استعداد لاختبار",
    supportsScore: true,
    supportsSubmission: true,
  },
  {
    id: "class_activity",
    label: "نشاط صفي",
    shortLabel: "نشاط",
    icon: "groups",
    legacyType: "واجب",
    defaultCategory: "حل تدريبات",
    supportsScore: true,
    supportsSubmission: true,
  },
  {
    id: "lesson_review",
    label: "مراجعة درس",
    shortLabel: "مراجعة",
    icon: "replay",
    legacyType: "درس",
    defaultCategory: "مراجعة درس",
    supportsScore: false,
    supportsSubmission: false,
  },
  {
    id: "project",
    label: "مشروع تعليمي",
    shortLabel: "مشروع",
    icon: "science",
    legacyType: "واجب",
    defaultCategory: "مهمة إثرائية",
    supportsScore: true,
    supportsSubmission: true,
  },
  {
    id: "reading_video",
    label: "قراءة / محتوى تعليمي",
    shortLabel: "قراءة",
    icon: "play-circle-outline",
    legacyType: "درس",
    defaultCategory: "تحضير وقراءة",
    supportsScore: false,
    supportsSubmission: false,
  },
];

export const TEACHER_TASK_KIND_MAP: Record<TeacherTaskKind, TeacherTaskKindMeta> =
  TEACHER_TASK_KINDS.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<TeacherTaskKind, TeacherTaskKindMeta>,
  );

export const LESSON_EXECUTION_STATES: {
  id: LessonExecutionState;
  label: string;
  color: string;
  bg: string;
}[] = [
  { id: "not_taught", label: "لم يُدرَّس بعد", color: "#52657A", bg: "#EEF3F9" },
  { id: "partially_taught", label: "تم شرحه جزئياً", color: "#B54708", bg: "#FFF4E5" },
  { id: "fully_taught", label: "تم شرحه بالكامل", color: "#16865A", bg: "#E7F8F0" },
  { id: "needs_continuation", label: "يحتاج إلى استكمال", color: "#B42318", bg: "#FFF1F2" },
];

export const LESSON_EXECUTION_LABEL_MAP: Record<LessonExecutionState, string> = {
  not_taught: "لم يُدرَّس بعد",
  partially_taught: "تم شرحه جزئياً",
  fully_taught: "تم شرحه بالكامل",
  needs_continuation: "يحتاج إلى استكمال",
};

export const SUBMISSION_METHODS: { id: SubmissionMethod; label: string }[] = [
  { id: "app", label: "إنجاز داخل التطبيق" },
  { id: "photo", label: "إرفاق صورة الحل" },
  { id: "file", label: "رفع ملف (PDF/صورة)" },
  { id: "in_class", label: "تسليم ورقي في الصف" },
  { id: "none", label: "متابعة بدون تسليم" },
];

export const PUBLISH_STATUS_LABELS: Record<PublishStatus, string> = {
  draft: "مسودة",
  published: "منشورة للطلاب",
  unpublished: "ملغى نشرها",
};

export const TEACHER_AI_TOOLS: {
  id: TeacherAiTool;
  title: string;
  subtitle: string;
  icon: string;
}[] = [
  {
    id: "suggest_homework",
    title: "اقتراح واجب منزلي",
    subtitle: "توليد واجب متدرج مرتبط بالدرس والصفحات",
    icon: "assignment",
  },
  {
    id: "practice_questions",
    title: "أسئلة تدريبية",
    subtitle: "أسئلة فهم وتطبيق وتفكير عليا مع الحل",
    icon: "help-outline",
  },
  {
    id: "mini_quiz",
    title: "اختبار قصير (5 أسئلة)",
    subtitle: "أسئلة اختيار من متعدد وصح/خطأ جاهزة للمراجعة",
    icon: "quiz",
  },
  {
    id: "class_activity",
    title: "نشاط صفي تفاعلي",
    subtitle: "نشاط جماعي قصير مع خطوات التنفيذ داخل الحصة",
    icon: "groups",
  },
  {
    id: "lesson_summary",
    title: "ملخص منظم للدرس",
    subtitle: "ملخص مركّز لنشره للطلاب بعد الحصة",
    icon: "summarize",
  },
  {
    id: "support_analysis",
    title: "تحديد الطلاب المحتاجين للدعم",
    subtitle: "تحليل فوري لنتائج والتزام الفصل وتوصيات علاجية",
    icon: "support-agent",
  },
  {
    id: "weekly_report",
    title: "تقرير أسبوعي للفصل",
    subtitle: "خلاصة الحصص والواجبات والالتزام جاهزة للإدارة",
    icon: "assessment",
  },
];

export type TeacherTaskDraftValidationInput = {
  classId?: string | null;
  subjectId?: string | null;
  title?: string | null;
  lessonTitle?: string | null;
  executionDate?: string | null;
  dueDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  estimatedMinutes?: number | null;
  studentCount: number;
  publishStatus: PublishStatus;
};

export type TeacherTaskValidationResult = {
  valid: boolean;
  errors: string[];
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * يتحقق من صحة بيانات المهمة قبل النشر ويمنع أي قيم افتراضية مضللة
 * (مثل النشر بدون تحديد صف/مادة/تاريخ تنفيذ/طلاب مستهدفين).
 */
export function validateTeacherTaskDraft(
  input: TeacherTaskDraftValidationInput,
): TeacherTaskValidationResult {
  const errors: string[] = [];
  const resolvedTitle = (input.title ?? "").trim() || (input.lessonTitle ?? "").trim();

  if (!input.classId) {
    errors.push("يجب اختيار الصف والشعبة قبل حفظ أو نشر المهمة.");
  }
  if (!input.subjectId) {
    errors.push("يجب اختيار المادة الدراسية المسندة إليك.");
  }
  if (resolvedTitle.length < 2) {
    errors.push("أدخل عنوان المهمة أو اسم الدرس (حرفان على الأقل).");
  }
  if (!input.executionDate || !DATE_RE.test(input.executionDate)) {
    errors.push("يجب تحديد تاريخ التنفيذ الصحيح بصيغة YYYY-MM-DD (دون استخدام تاريخ عشوائي).");
  }
  if (input.dueDate && !DATE_RE.test(input.dueDate)) {
    errors.push("تاريخ التسليم غير صالح (الصيغة المطلوبة YYYY-MM-DD).");
  }
  if (input.dueDate && input.executionDate && input.dueDate < input.executionDate) {
    errors.push("موعد التسليم لا يمكن أن يكون قبل تاريخ التنفيذ.");
  }
  if (input.startTime && !TIME_RE.test(input.startTime)) {
    errors.push("وقت البداية غير صالح (الصيغة المطلوبة HH:MM).");
  }
  if (input.endTime && !TIME_RE.test(input.endTime)) {
    errors.push("وقت النهاية غير صالح (الصيغة المطلوبة HH:MM).");
  }
  if (input.startTime && input.endTime && input.endTime <= input.startTime) {
    errors.push("وقت النهاية يجب أن يكون بعد وقت البداية.");
  }
  if (input.estimatedMinutes != null && (input.estimatedMinutes < 5 || input.estimatedMinutes > 600)) {
    errors.push("المدة المتوقعة يجب أن تكون بين 5 و600 دقيقة.");
  }
  if (input.publishStatus === "published" && input.studentCount <= 0) {
    errors.push("لا يمكن نشر المهمة قبل تحديد طالب واحد على الأقل من الصف المستهدف.");
  }

  return { valid: errors.length === 0, errors };
}

export type ClassDayLoadSummary = {
  date: string;
  taskCount: number;
  totalMinutes: number;
};

export type HomeworkLoadCheckResult = {
  date: string;
  existingTaskCount: number;
  existingMinutes: number;
  projectedTaskCount: number;
  projectedMinutes: number;
  overloaded: boolean;
  severity: "ok" | "moderate" | "heavy";
  message: string;
  suggestedDate: string | null;
};

/**
 * التوزيع الذكي للواجبات: يتحقق من حمل الواجبات على الصف في التاريخ المطلوب
 * ويقترح أخف يوم دراسي قادم لمنع تكديس المهام على الطلاب.
 */
export function evaluateClassHomeworkLoad(
  targetDate: string,
  newEstimatedMinutes: number,
  dailyLoads: ClassDayLoadSummary[],
): HomeworkLoadCheckResult {
  const safeMinutes = Math.max(5, newEstimatedMinutes || 30);
  const current = dailyLoads.find((d) => d.date === targetDate) ?? {
    date: targetDate,
    taskCount: 0,
    totalMinutes: 0,
  };
  const projectedTaskCount = current.taskCount + 1;
  const projectedMinutes = current.totalMinutes + safeMinutes;

  const heavy = projectedTaskCount >= 4 || projectedMinutes > 150;
  const moderate = !heavy && (projectedTaskCount === 3 || projectedMinutes > 105);

  const candidates = dailyLoads
    .filter((d) => d.date > targetDate)
    .sort((a, b) => a.totalMinutes - b.totalMinutes || a.taskCount - b.taskCount || a.date.localeCompare(b.date));
  const bestAlternative = candidates.find(
    (c) => c.taskCount + 1 <= 2 && c.totalMinutes + safeMinutes <= 105,
  ) ?? candidates[0] ?? null;

  if (heavy) {
    return {
      date: targetDate,
      existingTaskCount: current.taskCount,
      existingMinutes: current.totalMinutes,
      projectedTaskCount,
      projectedMinutes,
      overloaded: true,
      severity: "heavy",
      message: `تنبيه تكديس واجبات: لدى طلاب الصف ${current.taskCount} مهام (${current.totalMinutes} د) في ${targetDate}. ${bestAlternative ? `يُفضّل ترحيل التنفيذ إلى ${bestAlternative.date} (${bestAlternative.taskCount} مهام حالياً).` : "يُنصح بتخفيف المدة أو ترحيل الموعد."}`,
      suggestedDate: bestAlternative?.date ?? null,
    };
  }
  if (moderate) {
    return {
      date: targetDate,
      existingTaskCount: current.taskCount,
      existingMinutes: current.totalMinutes,
      projectedTaskCount,
      projectedMinutes,
      overloaded: false,
      severity: "moderate",
      message: `الحمل متوسط في ${targetDate} (${projectedTaskCount} مهام / ${projectedMinutes} د).`,
      suggestedDate: bestAlternative?.date ?? null,
    };
  }
  return {
    date: targetDate,
    existingTaskCount: current.taskCount,
    existingMinutes: current.totalMinutes,
    projectedTaskCount,
    projectedMinutes,
    overloaded: false,
    severity: "ok",
    message: `التاريخ ${targetDate} متوازن ومناسب لنشر المهمة (${projectedTaskCount} مهام / ${projectedMinutes} د).`,
    suggestedDate: null,
  };
}

export type CurriculumItemInput = {
  classId: string;
  className: string;
  section?: string | null;
  subjectId: string;
  subjectName: string;
  weeklySlotsCount: number;
  fullyTaughtCount: number;
  partiallyTaughtCount: number;
  needsContinuationCount: number;
  plannedPrepsCount: number;
};

export type CurriculumProgressItem = CurriculumItemInput & {
  expectedLessonsSoFar: number;
  remainingEstimated: number;
  completionPercent: number;
  paceStatus: "on_track" | "slightly_behind" | "behind";
  paceAlert: string | null;
};

/**
 * يحسب نسبة إنجاز المنهج لكل صف ومادة ومقارنة الخطة بالتنفيذ الفعلي مع تنبيه التأخر.
 */
export function computeCurriculumProgress(
  items: CurriculumItemInput[],
  weeksElapsed = 4,
): CurriculumProgressItem[] {
  const safeWeeks = Math.max(1, weeksElapsed);
  return items.map((item) => {
    const expectedFromTimetable = Math.max(1, item.weeklySlotsCount * safeWeeks);
    const totalTracked = Math.max(
      expectedFromTimetable,
      item.fullyTaughtCount + item.partiallyTaughtCount + item.needsContinuationCount + item.plannedPrepsCount,
    );
    const weightedExecuted = item.fullyTaughtCount + item.partiallyTaughtCount * 0.5;
    const completionPercent = Math.min(100, Math.round((weightedExecuted / Math.max(1, totalTracked)) * 100));
    const remainingEstimated = Math.max(0, totalTracked - item.fullyTaughtCount);

    let paceStatus: "on_track" | "slightly_behind" | "behind" = "on_track";
    let paceAlert: string | null = null;
    if (item.needsContinuationCount >= 2 || completionPercent < 45) {
      paceStatus = "behind";
      paceAlert = `تأخر في تنفيذ منهج ${item.subjectName} (${item.className}): يُنصح بجدولة حصة استكمال ومراجعة.`;
    } else if (item.needsContinuationCount === 1 || completionPercent < 70) {
      paceStatus = "slightly_behind";
      paceAlert = `يوجد درس يحتاج إلى استكمال أو وتيرة أقل قليلاً من المخطط في ${item.subjectName}.`;
    }

    return {
      ...item,
      expectedLessonsSoFar: expectedFromTimetable,
      remainingEstimated,
      completionPercent,
      paceStatus,
      paceAlert,
    };
  });
}

export type TeacherAiStructuredDraft = {
  tool: TeacherAiTool;
  title: string;
  content: string;
  suggestedTaskTitle?: string;
  suggestedInstructions?: string;
  suggestedEstimatedMinutes?: number;
  requiresTeacherReview: true;
  sourceNote: string;
};

/**
 * مولّد منهجي منظّم لمساعد المعلم الذكي (يُستخدم مباشرة أو كبديل مضمون عند عدم توفر مفتاح AI خارجي).
 * جميع المخرجات مسودات قابلة للمراجعة والتعديل قبل النشر.
 */
export function buildStructuredTeacherAiDraft(input: {
  tool: TeacherAiTool;
  subjectName: string;
  className: string;
  lessonTitle?: string | null;
  lessonTopic?: string | null;
  unitName?: string | null;
  pagesRef?: string | null;
  keyPoints?: string[];
  stats?: {
    totalStudents: number;
    completionRate: number;
    avgExamScore: number | null;
    supportStudents: { name: string; completionRate: number; overdueCount: number }[];
    topStudents: { name: string; completionRate: number }[];
    executedLessonsCount: number;
    publishedTasksCount: number;
  };
}): TeacherAiStructuredDraft {
  const lesson = input.lessonTitle?.trim() || "الدرس المحدد";
  const topic = input.lessonTopic?.trim() || lesson;
  const unitPart = input.unitName?.trim() ? ` (${input.unitName.trim()})` : "";
  const pagesPart = input.pagesRef?.trim() ? ` — الصفحات: ${input.pagesRef.trim()}` : "";
  const points = (input.keyPoints ?? []).map((p) => p.trim()).filter(Boolean);
  const pointsList = points.length
    ? points.map((p, i) => `${i + 1}. ${p}`).join("\n")
    : `1. الفكرة المحورية: ${topic}\n2. تطبيق عملي من الدرس\n3. استنتاج وربط بالمفاهيم السابقة`;

  const sourceNote = `مبني على بيانات المنهج المسجلة فعلياً لصف ${input.className} — مادة ${input.subjectName} (مسودة تتطلب مراجعة واعتماد المعلم قبل النشر).`;

  switch (input.tool) {
    case "suggest_homework": {
      const instructions = [
        `أولاً (الفهم والاستيعاب): راجع درس «${lesson}»${unitPart}${pagesPart} ولخّص النقاط الأساسية بأسلوبك.`,
        `ثانياً (التطبيق): أجب عن سؤالين تطبيقيين حول «${topic}»${points[0] ? ` مع التركيز على «${points[0]}»` : ""}.`,
        `ثالثاً (التحقق الذاتي): دوّن أي نقطة غير واضحة لمناقشتها في الحصة القادمة.`,
      ].join("\n");
      return {
        tool: input.tool,
        title: `مسودة واجب منزلي — ${lesson}`,
        content: `المادة: ${input.subjectName} | الصف: ${input.className}\n\n${instructions}\n\nالمدة المقترحة: 30 دقيقة.`,
        suggestedTaskTitle: `واجب درس: ${lesson}`,
        suggestedInstructions: instructions,
        suggestedEstimatedMinutes: 30,
        requiresTeacherReview: true,
        sourceNote,
      };
    }
    case "practice_questions": {
      const q1 = `1) (فهم مباشر): عرّف أو وضّح المقصود بـ «${points[0] ?? topic}» كما ورد في درس «${lesson}».`;
      const q2 = `2) (تطبيق): أعطِ مثالاً عملياً يوضح علاقة «${points[1] ?? topic}» بموضوع الدرس${pagesPart}.`;
      const q3 = `3) (تعليل واستنتاج): لماذا يُعدّ «${points[2] ?? lesson}» عنصراً أساسياً في هذه الوحدة؟`;
      const q4 = `4) (تحقق): قارن بين نقطتين رئيسيتين من نقاط الدرس في جدول مختصر.`;
      return {
        tool: input.tool,
        title: `أسئلة تدريبية مقترحة — ${lesson}`,
        content: `${q1}\n${q2}\n${q3}\n${q4}\n\nملاحظة للمعلم: يمكنك تعديل الأرقام أو الصياغة قبل إضافتها كواجب أو نشاط.`,
        suggestedTaskTitle: `تدريبات على درس: ${lesson}`,
        suggestedInstructions: `${q1}\n${q2}\n${q3}`,
        suggestedEstimatedMinutes: 25,
        requiresTeacherReview: true,
        sourceNote,
      };
    }
    case "mini_quiz": {
      const quiz = [
        `س1 (اختيار من متعدد): ما المحور الرئيسي لدرس «${lesson}»؟`,
        `   أ) ${topic} (الإجابة المقترحة)`,
        `   ب) موضوع من وحدة أخرى`,
        `   ج) مراجعة غير مرتبطة بالدرس`,
        `س2 (صح أم خطأ): يرتبط المفهوم «${points[0] ?? topic}» مباشرة بأهداف درس «${lesson}». (الإجابة: صح)`,
        `س3 (أكمل الفراغ): يتناول درس «${lesson}» في مادة ${input.subjectName} موضوع __________.`,
        `س4 (سؤال قصير): اذكر نقطتين رئيسيتين تعلمتهما من الدرس.`,
        `س5 (تطبيق): قدّم مثالاً واحداً يثبت فهمك للدرس.`,
      ].join("\n");
      return {
        tool: input.tool,
        title: `مسودة اختبار قصير — ${lesson}`,
        content: `الزمن المقترح: 15 دقيقة | الدرجة: 10 درجات\n\n${quiz}`,
        suggestedTaskTitle: `اختبار قصير: ${lesson}`,
        suggestedInstructions: quiz,
        suggestedEstimatedMinutes: 15,
        requiresTeacherReview: true,
        sourceNote,
      };
    }
    case "class_activity": {
      const activity = [
        `اسم النشاط: «فكّر – زاوج – شارك» حول ${lesson}`,
        `الزمن داخل الحصة: 12 دقيقة`,
        `الخطوات:`,
        `1. التمهيد (دقيقتان): طرح سؤال افتتاحي حول «${topic}».`,
        `2. العمل الثنائي (5 دقائق): استخراج أهم النقاط التالية:\n${pointsList}`,
        `3. المشاركة والتقويم (5 دقائق): عرض مجموعتين للإجابة وتصحيح الفهم فوراً.`,
      ].join("\n");
      return {
        tool: input.tool,
        title: `نشاط صفي مقترح — ${lesson}`,
        content: activity,
        suggestedTaskTitle: `نشاط صفي: ${lesson}`,
        suggestedInstructions: activity,
        suggestedEstimatedMinutes: 15,
        requiresTeacherReview: true,
        sourceNote,
      };
    }
    case "lesson_summary": {
      return {
        tool: input.tool,
        title: `ملخص منظم — ${lesson}`,
        content: `ملخص درس «${lesson}»${unitPart} — ${input.subjectName}${pagesPart}\n\nالمحور الرئيسي:\n${topic}\n\nأهم النقاط:\n${pointsList}\n\nتوصية للطلاب: راجع هذا الملخص قبل حل الواجب المنزلي.`,
        suggestedTaskTitle: `ملخص ومراجعة: ${lesson}`,
        suggestedInstructions: `قراءة ملخص درس «${lesson}» وتثبيت النقاط الأساسية:\n${pointsList}`,
        suggestedEstimatedMinutes: 20,
        requiresTeacherReview: true,
        sourceNote,
      };
    }
    case "support_analysis": {
      const s = input.stats;
      const supportLines =
        s && s.supportStudents.length
          ? s.supportStudents
              .map(
                (stu, idx) =>
                  `${idx + 1}. ${stu.name} — نسبة الإنجاز: ${stu.completionRate}%${stu.overdueCount ? ` (${stu.overdueCount} مهام متأخرة)` : ""}`,
              )
              .join("\n")
          : "لا يوجد طلاب متعثرون حالياً بناءً على السجلات المتاحة.";
      return {
        tool: input.tool,
        title: `تحليل الطلاب المحتاجين للدعم — ${input.className}`,
        content: [
          `نسبة إنجاز الفصل الحالية: ${s?.completionRate ?? 0}% من إجمالي ${s?.totalStudents ?? 0} طالب.`,
          s?.avgExamScore != null ? `متوسط الاختبارات: ${s.avgExamScore}%.` : "لا توجد اختبارات مصححة كافية بعد.",
          `\nالطلاب الذين يحتاجون إلى متابعة ودعم:`,
          supportLines,
          `\nالتوصية العلاجية: تخصيص مهمة علاجية قصيرة (15–20 دقيقة) مركّزة على «${lesson}» ومتابعتهم في الحصة القادمة.`,
        ].join("\n"),
        requiresTeacherReview: true,
        sourceNote,
      };
    }
    case "weekly_report":
    default: {
      const s = input.stats;
      const topLine =
        s && s.topStudents.length
          ? s.topStudents.map((t) => `${t.name} (${t.completionRate}%)`).join("، ")
          : "لا توجد بيانات كافية بعد";
      return {
        tool: "weekly_report",
        title: `التقرير الأسبوعي للفصل — ${input.className} (${input.subjectName})`,
        content: [
          `• الدروس المسجلة والمنفذة: ${s?.executedLessonsCount ?? 0} دروس`,
          `• الواجبات والمهام المنشورة: ${s?.publishedTasksCount ?? 0} مهام`,
          `• نسبة التزام وإنجاز الطلاب: ${s?.completionRate ?? 0}% (${s?.totalStudents ?? 0} طلاب)`,
          s?.avgExamScore != null ? `• متوسط درجات الاختبارات: ${s.avgExamScore}%` : "• الاختبارات: لم تُرصد نتائج جديدة هذا الأسبوع",
          `• أبرز الطلاب الملتزمين: ${topLine}`,
          `• التوصية للأسبوع القادم: استكمال الدروس المتبقية ومتابعة الطلاب المتأخرين قبل الاختبار الأسبوعي.`,
        ].join("\n"),
        requiresTeacherReview: true,
        sourceNote,
      };
    }
  }
}
