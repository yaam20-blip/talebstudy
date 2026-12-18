export type AdminSubRole =
  | "principal"
  | "vice_principal"
  | "supervisor"
  | "student_affairs"
  | "exams_officer"
  | "timetable_officer";

export type AdminCapability =
  | "view_command_center"
  | "supervise_teachers"
  | "supervise_curriculum"
  | "supervise_students"
  | "supervise_parents"
  | "manage_exams_oversight"
  | "manage_timetable_oversight"
  | "manage_actions"
  | "publish_announcements"
  | "manage_sub_roles";

export const ADMIN_SUB_ROLES: {
  id: AdminSubRole;
  label: string;
  description: string;
  capabilities: AdminCapability[];
}[] = [
  {
    id: "principal",
    label: "مدير المدرسة",
    description: "صلاحية قيادة وإشراف كاملة على جميع الأقسام والصلاحيات",
    capabilities: [
      "view_command_center",
      "supervise_teachers",
      "supervise_curriculum",
      "supervise_students",
      "supervise_parents",
      "manage_exams_oversight",
      "manage_timetable_oversight",
      "manage_actions",
      "publish_announcements",
      "manage_sub_roles",
    ],
  },
  {
    id: "vice_principal",
    label: "وكيل المدرسة",
    description: "الإشراف اليومي على المعلمين والطلاب والإجراءات والإعلانات",
    capabilities: [
      "view_command_center",
      "supervise_teachers",
      "supervise_curriculum",
      "supervise_students",
      "supervise_parents",
      "manage_exams_oversight",
      "manage_timetable_oversight",
      "manage_actions",
      "publish_announcements",
    ],
  },
  {
    id: "supervisor",
    label: "المشرف التربوي",
    description: "متابعة أداء المعلمين وتنفيذ المناهج ودفاتر التحضير والاختبارات",
    capabilities: [
      "view_command_center",
      "supervise_teachers",
      "supervise_curriculum",
      "manage_exams_oversight",
      "manage_actions",
    ],
  },
  {
    id: "student_affairs",
    label: "شؤون الطلاب",
    description: "متابعة الحضور والغياب والطلاب وأولياء الأمور والإعلانات",
    capabilities: [
      "view_command_center",
      "supervise_students",
      "supervise_parents",
      "manage_actions",
      "publish_announcements",
    ],
  },
  {
    id: "exams_officer",
    label: "مسؤول الاختبارات",
    description: "الإشراف على جداول الاختبارات ومشاركة الطلاب واعتماد النتائج",
    capabilities: ["view_command_center", "manage_exams_oversight", "manage_actions"],
  },
  {
    id: "timetable_officer",
    label: "مسؤول الجداول",
    description: "متابعة الجداول المدرسية والحصص والتعارضات وتوزيع المعلمين",
    capabilities: ["view_command_center", "manage_timetable_oversight", "supervise_teachers"],
  },
];

export const ADMIN_SUB_ROLE_LABEL_MAP: Record<AdminSubRole, string> = ADMIN_SUB_ROLES.reduce(
  (acc, item) => {
    acc[item.id] = item.label;
    return acc;
  },
  {} as Record<AdminSubRole, string>,
);

export function hasAdminCapability(
  subRole: string | null | undefined,
  capability: AdminCapability,
): boolean {
  const normalized = (subRole ?? "principal") as AdminSubRole;
  const found = ADMIN_SUB_ROLES.find((r) => r.id === normalized) ?? ADMIN_SUB_ROLES[0];
  return found.capabilities.includes(capability);
}

/**
 * يميّز بدقة بين الحصة المنفّذة والحصة الملغاة/غير المنفّذة صراحةً
 * وبين الحصة التي «لم تُحدَّث حالتها بعد» لمنع إصدار أحكام غير صحيحة على المعلمين.
 */
export type AdminPeriodState =
  | "executed"
  | "partial"
  | "not_executed"
  | "status_not_updated"
  | "upcoming";

export function classifyAdminPeriodState(input: {
  lessonRecordId: string | null;
  status: string | null;
  executionState: string | null;
  approvedAt: string | null;
  isFutureOrUpcoming: boolean;
}): { state: AdminPeriodState; label: string; color: string; bg: string } {
  if (input.status === "cancelled") {
    return { state: "not_executed", label: "لم تُنفَّذ (ملغاة)", color: "#B42318", bg: "#FFF1F2" };
  }
  if (input.executionState === "fully_taught" || Boolean(input.approvedAt)) {
    return { state: "executed", label: "منفّذة", color: "#16865A", bg: "#E7F8F0" };
  }
  if (input.executionState === "partially_taught" || input.executionState === "needs_continuation") {
    return { state: "partial", label: "شُرحت جزئياً / استكمال", color: "#B54708", bg: "#FFF4E5" };
  }
  if (input.isFutureOrUpcoming) {
    return { state: "upcoming", label: "قادمة", color: "#1D5FAF", bg: "#EAF3FF" };
  }
  return {
    state: "status_not_updated",
    label: "لم تُحدَّث حالتها بعد",
    color: "#52657A",
    bg: "#EEF3F9",
  };
}

export type AdminAlertSeverity = "low" | "medium" | "high" | "critical";

export type AdminAlertItem = {
  id: string;
  alertType: string;
  severity: AdminAlertSeverity;
  date: string;
  targetType: "school" | "teacher" | "class" | "student" | "subject" | "timetable";
  targetId: string | null;
  targetLabel: string;
  title: string;
  description: string;
  suggestedAction: string;
};

export function buildAdminAlerts(input: {
  date: string;
  unupdatedPeriodsCount: number;
  ungradedHomeworkCount: number;
  overdueTasksCount: number;
  absencesTodayCount: number;
  upcomingExamsCount: number;
  laggingCurriculum: { subjectName: string; className: string; teacherName: string; completionPercent: number }[];
  lowCompletionClasses: { classId: string; className: string; completionRate: number }[];
}): AdminAlertItem[] {
  const alerts: AdminAlertItem[] = [];

  if (input.unupdatedPeriodsCount > 0) {
    alerts.push({
      id: `alert-unupdated-${input.date}`,
      alertType: "unupdated_periods",
      severity: input.unupdatedPeriodsCount >= 5 ? "high" : "medium",
      date: input.date,
      targetType: "timetable",
      targetId: null,
      targetLabel: `حصص تاريخ ${input.date}`,
      title: `${input.unupdatedPeriodsCount} حصص لم تُحدَّث حالتها بعد`,
      description:
        "تنبيه إشرافي: عدم تحديث الحالة لا يعني بالضرورة عدم تنفيذ الحصة، لكنه يتطلب تذكير المعلمين بتسجيل التنفيذ.",
      suggestedAction: "إرسال تذكير لطيف للمعلمين المعنيين لتحديث سجل الدروس المنفّذة.",
    });
  }

  for (const lag of input.laggingCurriculum.slice(0, 3)) {
    alerts.push({
      id: `alert-curr-${lag.className}-${lag.subjectName}`,
      alertType: "curriculum_lag",
      severity: lag.completionPercent < 40 ? "high" : "medium",
      date: input.date,
      targetType: "subject",
      targetId: null,
      targetLabel: `${lag.subjectName} — ${lag.className} (${lag.teacherName})`,
      title: `تأخر ملحوظ في خطة ${lag.subjectName} (${lag.completionPercent}%)`,
      description: `وتيرة الدروس المسجلة أقل من المخطط الزمني في ${lag.className}.`,
      suggestedAction: "التنسيق مع المعلم لجدولة حصة استكمال أو مراجعة خطة الوحدة.",
    });
  }

  if (input.ungradedHomeworkCount > 0) {
    alerts.push({
      id: `alert-ungraded-${input.date}`,
      alertType: "ungraded_homework",
      severity: input.ungradedHomeworkCount >= 10 ? "high" : "medium",
      date: input.date,
      targetType: "school",
      targetId: null,
      targetLabel: "تسليمات الواجبات",
      title: `${input.ungradedHomeworkCount} تسليم واجب بانتظار المراجعة أو التقييم`,
      description: "توجد واجبات أنجزها الطلاب ولم تُضَف عليها ملاحظة أو درجة من المعلم بعد.",
      suggestedAction: "متابعة المعلمين لاعتماد التقييم وإرسال التغذية الراجعة للطلاب وأولياء الأمور.",
    });
  }

  if (input.overdueTasksCount > 0) {
    alerts.push({
      id: `alert-overdue-${input.date}`,
      alertType: "overdue_tasks",
      severity: input.overdueTasksCount >= 8 ? "high" : "medium",
      date: input.date,
      targetType: "school",
      targetId: null,
      targetLabel: "الواجبات المتأخرة",
      title: `${input.overdueTasksCount} مهام متأخرة على مستوى المدرسة`,
      description: "تأخر إنجاز الواجبات قد يؤدي إلى تراكم دراسي قبل الاختبارات الأسبوعية.",
      suggestedAction: "مراجعة قائمة الطلاب المتأخرين والتواصل المبكر مع أولياء الأمور.",
    });
  }

  if (input.absencesTodayCount >= 2) {
    alerts.push({
      id: `alert-absence-${input.date}`,
      alertType: "high_absence",
      severity: input.absencesTodayCount >= 5 ? "critical" : "high",
      date: input.date,
      targetType: "school",
      targetId: null,
      targetLabel: `حضور تاريخ ${input.date}`,
      title: `ارتفاع ملحوظ في الغياب (${input.absencesTodayCount} حالات)`,
      description: "تم رصد عدة حالات غياب مسجلة في هذا التاريخ.",
      suggestedAction: "متابعة شؤون الطلاب والتواصل مع أولياء الأمور للاطمئنان ومعرفة الأسباب.",
    });
  }

  for (const cls of input.lowCompletionClasses.slice(0, 2)) {
    alerts.push({
      id: `alert-low-class-${cls.classId}`,
      alertType: "low_class_completion",
      severity: "medium",
      date: input.date,
      targetType: "class",
      targetId: cls.classId,
      targetLabel: cls.className,
      title: `انخفاض إنجاز الواجبات في ${cls.className} (${cls.completionRate}%)`,
      description: "نسبة إنجاز الطلاب في هذا الصف أقل من 55% وتحتاج إلى متابعة تربوية.",
      suggestedAction: "مراجعة توزيع الواجبات الأسبوعي والتأكد من عدم تكديس المهام على الصف.",
    });
  }

  if (input.upcomingExamsCount > 0) {
    alerts.push({
      id: `alert-exams-${input.date}`,
      alertType: "upcoming_exams",
      severity: "low",
      date: input.date,
      targetType: "school",
      targetId: null,
      targetLabel: "الاختبارات القادمة",
      title: `${input.upcomingExamsCount} اختبارات مجدولة قريباً`,
      description: "يرجى التأكد من جاهزية الأسئلة ووضوح نوافذ فتح وإغلاق الاختبارات للطلاب.",
      suggestedAction: "مراجعة لوحة الاختبارات والتأكد من عدم تعارض مواعيد الاختبارات لنفس الصف.",
    });
  }

  return alerts;
}

export type AdminAiResponse = {
  question: string;
  facts: string[];
  inferences: string[];
  recommendations: string[];
  readOnly: true;
  generatedAt: string;
};

/**
 * المساعد الإداري الذكي: يميّز صراحةً بين الحقائق المسجلة والاستنتاجات والتوصيات،
 * ولا يعدّل أي بيانات رسمية أبداً (readOnly: true).
 */
export function buildAdminSmartAssistantAnswer(input: {
  question: string;
  date: string;
  kpis: {
    studentsCount: number;
    teachersCount: number;
    parentsCount: number;
    classesCount: number;
    scheduledPeriodsToday: number;
    executedPeriodsToday: number;
    notUpdatedPeriodsToday: number;
    notExecutedPeriodsToday: number;
    recordedLessonsCount: number;
    publishedTasksCount: number;
    upcomingExamsCount: number;
    overdueTasksCount: number;
    absencesTodayCount: number;
    openActionsCount: number;
  };
  unupdatedTeachers: string[];
  laggingSubjects: { subjectName: string; className: string; completionPercent: number }[];
  lowClasses: { className: string; completionRate: number }[];
}): AdminAiResponse {
  const q = input.question.trim() || "ملخص حالة المدرسة اليوم";
  const k = input.kpis;
  const facts: string[] = [
    `التاريخ المختار: ${input.date} — إجمالي ${k.studentsCount} طالب، ${k.teachersCount} معلم، ${k.parentsCount} ولي أمر مرتبط، و${k.classesCount} صف/شعبة.`,
    `الحصص في هذا التاريخ: ${k.scheduledPeriodsToday} مجدولة (${k.executedPeriodsToday} منفّذة، ${k.notUpdatedPeriodsToday} لم تُحدَّث حالتها بعد، ${k.notExecutedPeriodsToday} ملغاة).`,
    `المتابعة الأكاديمية: ${k.recordedLessonsCount} درس مسجّل، ${k.publishedTasksCount} مهمة منشورة، ${k.overdueTasksCount} متأخرة، و${k.upcomingExamsCount} اختبارات قادمة.`,
    `الحضور والإجراءات: ${k.absencesTodayCount} حالات غياب مسجلة في هذا التاريخ، و${k.openActionsCount} إجراءات إدارية مفتوحة قيد المتابعة.`,
  ];

  if (input.unupdatedTeachers.length) {
    facts.push(`معلمون لم تُحدَّث حالة بعض حصصهم بعد: ${input.unupdatedTeachers.join("، ")}.`);
  }
  if (input.laggingSubjects.length) {
    facts.push(
      `مواد متأخرة عن الخطة الزمنية: ${input.laggingSubjects
        .slice(0, 4)
        .map((s) => `${s.subjectName} (${s.className}: ${s.completionPercent}%)`)
        .join("، ")}.`,
    );
  }
  if (input.lowClasses.length) {
    facts.push(
      `فصول نسبة إنجاز واجباتها أقل من 55%: ${input.lowClasses
        .map((c) => `${c.className} (${c.completionRate}%)`)
        .join("، ")}.`,
    );
  }

  const inferences: string[] = [];
  if (k.notUpdatedPeriodsToday > 0) {
    inferences.push(
      `وجود ${k.notUpdatedPeriodsToday} حصص لم تُحدَّث حالتها لا يعني بالضرورة عدم تدريسها، بل قد يشير إلى تأخر إدخال التحديثات من المعلمين في نهاية اليوم.`,
    );
  }
  if (k.overdueTasksCount > 0 && input.lowClasses.length > 0) {
    inferences.push(
      `تزامن الواجبات المتأخرة مع انخفاض الإنجاز في بعض الفصول يرجّح حاجة الطلاب إلى تخفيف تكديس الواجبات أو دعم إضافي.`,
    );
  }
  if (!inferences.length) {
    inferences.push("مؤشرات التشغيل اليومي مستقرة ولا توجد اختناقات حرجة مسجلة في البيانات الحالية.");
  }

  const recommendations: string[] = [];
  if (input.unupdatedTeachers.length) {
    recommendations.push("إرسال تذكير إداري للمعلمين لتحديث حالة الدروس المنفّذة في نفس اليوم لضمان وصول المهام للطلاب.");
  }
  if (input.laggingSubjects.length) {
    recommendations.push(
      `فتح إجراء متابعة تربوي مع المشرف المختص لمادة «${input.laggingSubjects[0].subjectName}» وجدولة حصة استكمال.`,
    );
  }
  if (k.overdueTasksCount > 0) {
    recommendations.push("إشراك أولياء الأمور عبر تقرير المتابعة الأسبوعي لمعالجة المهام المتأخرة مبكراً.");
  }
  if (!recommendations.length) {
    recommendations.push("الاستمرار في وتيرة المتابعة الأسبوعية وتوثيق الإنجازات المتميزة لتشجيع المعلمين والطلاب.");
  }

  return {
    question: q,
    facts,
    inferences,
    recommendations,
    readOnly: true,
    generatedAt: new Date().toISOString(),
  };
}
