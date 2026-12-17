/**
 * مولّد ملفات CSV الآمن بالعربية (UTF-8 BOM) لتقارير المدرسة (Audit Phase D2).
 * يحمي من CSV Formula Injection (=, +, -, @) ويضمن فتح العربية بشكل سليم في Excel.
 */

export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function rowsToCsv(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export type SchoolReportCsvInput = {
  schoolName: string;
  days: number;
  generatedAt: string;
  overview: {
    studentsCount: number;
    teachersCount: number;
    classesCount: number;
    approvedLessonsCount: number;
    taskCompletionRate: number;
    avgExamPercent: number | null;
    attendanceRate: number;
  };
  classes: Array<{
    className: string;
    studentsCount: number;
    completionRate: number;
    avgExamPercent: number | null;
    attendanceRate: number;
    overdueTasks: number;
  }>;
  teachers: Array<{
    teacherName: string;
    scheduledSlots: number;
    lessonsRecorded: number;
    lessonsApproved: number;
    examsPublished: number;
  }>;
  atRiskStudents: Array<{
    studentName: string;
    className: string | null;
    overdueTasks: number;
    absences: number;
    avgExamPercent: number | null;
    completionRate: number;
  }>;
};

export function buildSchoolReportCsv(report: SchoolReportCsvInput): string {
  const sections: string[] = [];

  sections.push(
    rowsToCsv(
      ["التقرير", "المدرسة", "الفترة (أيام)", "تاريخ التوليد", "الطلاب", "المعلمون", "الفصول", "الدروس المعتمدة", "نسبة إنجاز المهام %", "متوسط الاختبارات %", "نسبة الحضور %"],
      [
        [
          "ملخص المدرسة التنفيذي",
          report.schoolName,
          report.days,
          report.generatedAt,
          report.overview.studentsCount,
          report.overview.teachersCount,
          report.overview.classesCount,
          report.overview.approvedLessonsCount,
          report.overview.taskCompletionRate,
          report.overview.avgExamPercent ?? "-",
          report.overview.attendanceRate,
        ],
      ],
    ).trimEnd(),
  );

  sections.push(
    rowsToCsv(
      ["الفصل", "عدد الطلاب", "نسبة إنجاز المهام %", "متوسط الاختبارات %", "نسبة الحضور %", "المهام المتأخرة"],
      report.classes.map((c) => [
        c.className,
        c.studentsCount,
        c.completionRate,
        c.avgExamPercent ?? "-",
        c.attendanceRate,
        c.overdueTasks,
      ]),
    )
      .replace(/^\uFEFF/, "")
      .trimEnd(),
  );

  sections.push(
    rowsToCsv(
      ["المعلم", "الحصص المجدولة", "الدروس المسجّلة", "الدروس المعتمدة", "الاختبارات المنشورة"],
      report.teachers.map((t) => [
        t.teacherName,
        t.scheduledSlots,
        t.lessonsRecorded,
        t.lessonsApproved,
        t.examsPublished,
      ]),
    )
      .replace(/^\uFEFF/, "")
      .trimEnd(),
  );

  sections.push(
    rowsToCsv(
      ["الطالب المتعثر", "الفصل", "المهام المتأخرة", "مرات الغياب", "متوسط الاختبارات %", "نسبة الإنجاز %"],
      report.atRiskStudents.map((s) => [
        s.studentName,
        s.className ?? "-",
        s.overdueTasks,
        s.absences,
        s.avgExamPercent ?? "-",
        s.completionRate,
      ]),
    )
      .replace(/^\uFEFF/, "")
      .trimEnd(),
  );

  return `${sections.join("\r\n\r\n")}\r\n`;
}
