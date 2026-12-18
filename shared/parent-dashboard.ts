export type AchievementLevel = "excellent" | "very_good" | "good" | "needs_improvement";

export type AchievementMeta = {
  level: AchievementLevel;
  label: string;
  color: string;
  bg: string;
};

export function classifyAchievementLevel(scorePercent: number): AchievementMeta {
  const safe = Math.max(0, Math.min(100, Math.round(scorePercent)));
  if (safe >= 90) {
    return { level: "excellent", label: "ممتاز", color: "#16865A", bg: "#E7F8F0" };
  }
  if (safe >= 80) {
    return { level: "very_good", label: "جيد جداً", color: "#1D5FAF", bg: "#EAF3FF" };
  }
  if (safe >= 70) {
    return { level: "good", label: "جيد", color: "#0E7490", bg: "#ECFEFF" };
  }
  return { level: "needs_improvement", label: "يحتاج إلى تحسين", color: "#B54708", bg: "#FFF4E5" };
}

export type ParentSubjectReportRow = {
  subjectName: string;
  totalTasks: number;
  completedTasks: number;
  overdueCount: number;
  taskRate: number;
  examCount: number;
  examAvg: number | null;
  combinedScore: number;
  achievement: AchievementMeta;
};

export function buildParentSubjectReport(
  tasks: { subjectName: string; status: string; isOverdue: boolean }[],
  exams: { subjectName: string; percent: number | null; status: string }[],
): ParentSubjectReportRow[] {
  const map = new Map<
    string,
    {
      totalTasks: number;
      completedTasks: number;
      overdueCount: number;
      examScores: number[];
    }
  >();

  for (const t of tasks) {
    const key = t.subjectName.trim() || "عام";
    const cur = map.get(key) ?? { totalTasks: 0, completedTasks: 0, overdueCount: 0, examScores: [] };
    cur.totalTasks += 1;
    if (t.status === "completed") cur.completedTasks += 1;
    if (t.isOverdue) cur.overdueCount += 1;
    map.set(key, cur);
  }

  for (const ex of exams) {
    if (ex.percent == null || ex.status === "in_progress") continue;
    const key = ex.subjectName.trim() || "عام";
    const cur = map.get(key) ?? { totalTasks: 0, completedTasks: 0, overdueCount: 0, examScores: [] };
    cur.examScores.push(ex.percent);
    map.set(key, cur);
  }

  return Array.from(map.entries())
    .map(([subjectName, s]) => {
      const taskRate = s.totalTasks ? Math.round((s.completedTasks / s.totalTasks) * 100) : 0;
      const examAvg = s.examScores.length
        ? Math.round(s.examScores.reduce((acc, v) => acc + v, 0) / s.examScores.length)
        : null;
      // إذا توفرت درجات اختبارات ومهام نمزجها (60% اختبار + 40% التزام واجبات)، وإلا نعتمد المتوفر.
      const combinedScore =
        examAvg !== null && s.totalTasks > 0
          ? Math.round(examAvg * 0.6 + taskRate * 0.4)
          : examAvg !== null
            ? examAvg
            : taskRate;

      return {
        subjectName,
        totalTasks: s.totalTasks,
        completedTasks: s.completedTasks,
        overdueCount: s.overdueCount,
        taskRate,
        examCount: s.examScores.length,
        examAvg,
        combinedScore,
        achievement: classifyAchievementLevel(combinedScore),
      };
    })
    .sort((a, b) => b.combinedScore - a.combinedScore);
}

export type ParentWeeklyTrendPoint = {
  weekIndex: number; // 0 = الأسبوع الحالي، 1 = الأسبوع الماضي...
  label: string;
  completedTasks: number;
  totalTasks: number;
  completionRate: number;
  studiedMinutes: number;
};

export function summarizeParentWeeklyTrend(points: ParentWeeklyTrendPoint[]) {
  const ordered = [...points].sort((a, b) => b.weekIndex - a.weekIndex); // الأقدم -> الأحدث
  const current = points.find((p) => p.weekIndex === 0) ?? null;
  const previous = points.find((p) => p.weekIndex === 1) ?? null;
  const deltaRate =
    current && previous ? current.completionRate - previous.completionRate : 0;
  const direction: "up" | "steady" | "down" =
    deltaRate >= 5 ? "up" : deltaRate <= -5 ? "down" : "steady";
  return { points: ordered, deltaRate, direction };
}

export type ParentGuidanceInsights = {
  strengths: string[];
  attentionItems: string[];
  homeTips: string[];
};

export function buildParentGuidanceInsights(input: {
  studentName: string;
  subjectReport: ParentSubjectReportRow[];
  overdueTasksCount: number;
  returnedForRevisionCount: number;
  recentAbsences: number;
  recentLates: number;
  studiedMinutesToday: number;
  dailyStudyGoalMinutes: number;
  trendDirection: "up" | "steady" | "down";
  trendDelta: number;
}): ParentGuidanceInsights {
  const strengths: string[] = [];
  const attentionItems: string[] = [];
  const homeTips: string[] = [];

  const topSubjects = input.subjectReport.filter((s) => s.combinedScore >= 85).slice(0, 3);
  if (topSubjects.length) {
    strengths.push(
      `يتفوق ${input.studentName} في: ${topSubjects.map((s) => `${s.subjectName} (${s.combinedScore}%)`).join("، ")}.`,
    );
  }
  if (input.trendDirection === "up") {
    strengths.push(`تحسّن ملحوظ في نسبة الإنجاز بمقدار +${input.trendDelta}% مقارنة بالأسبوع الماضي.`);
  }
  if (input.studiedMinutesToday >= input.dailyStudyGoalMinutes && input.dailyStudyGoalMinutes > 0) {
    strengths.push(`حقق هدف المذاكرة اليومي (${input.studiedMinutesToday} دقيقة).`);
  }

  const weakSubjects = input.subjectReport.filter(
    (s) => s.combinedScore < 70 || s.overdueCount > 0,
  );
  if (weakSubjects.length) {
    attentionItems.push(
      `مواد تحتاج دعماً ومتابعة منزلية: ${weakSubjects
        .slice(0, 3)
        .map((s) => `${s.subjectName} (${s.combinedScore}%)`)
        .join("، ")}.`,
    );
  }
  if (input.overdueTasksCount > 0) {
    attentionItems.push(`توجد ${input.overdueTasksCount} واجبات متأخرة يُنصح بإنهائها قبل تراكمها.`);
  }
  if (input.returnedForRevisionCount > 0) {
    attentionItems.push(`أرجع المعلم ${input.returnedForRevisionCount} واجباً للمراجعة واستكمال النقاط الناقصة.`);
  }
  if (input.recentAbsences > 0 || input.recentLates > 0) {
    attentionItems.push(
      `سجل الحضور (آخر 14 يوماً): ${input.recentAbsences} غياب و${input.recentLates} تأخر.`,
    );
  }

  if (weakSubjects.length) {
    homeTips.push(
      `خصص 20–30 دقيقة هادئة اليوم لمراجعة «${weakSubjects[0].subjectName}» باستخدام المعلم الذكي AI داخل حساب الطالب.`,
    );
  } else {
    homeTips.push("شجّع الطالب على الالتزام بمراجعة دروس اليوم نفسه لمدة 30–45 دقيقة ثم أخذ استراحة كافية.");
  }
  if (input.overdueTasksCount > 0) {
    homeTips.push("ابدأ بالمهمة المتأخرة الأعلى أولوية مع تقسيمها إلى خطوات قصيرة دون ضغط مفرط.");
  }

  return { strengths, attentionItems, homeTips };
}
