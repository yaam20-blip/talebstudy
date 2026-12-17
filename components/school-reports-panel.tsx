import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { trpc } from "@/lib/trpc";
import { buildSchoolReportCsv } from "@/shared/csv-export";

const navy = "#0D2747";
const sky = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";
const border = "#D7E1EC";

const PERIOD_OPTIONS = [
  { days: 7, label: "آخر 7 أيام" },
  { days: 30, label: "آخر 30 يومًا" },
  { days: 90, label: "آخر 90 يومًا" },
] as const;

export function SchoolReportsPanel({ schoolId }: { schoolId: string | null }) {
  const [days, setDays] = useState<number>(30);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const reportQuery = trpc.analytics.schoolReport.useQuery(
    { schoolId: schoolId ?? "00000000-0000-0000-0000-000000000000", days },
    { enabled: Boolean(schoolId), retry: false },
  );

  const report = reportQuery.data;

  const handleExportCsv = () => {
    if (!report) return;
    const csv = buildSchoolReportCsv(report);
    if (Platform.OS === "web" && typeof document !== "undefined" && typeof URL !== "undefined") {
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const dateStamp = new Date().toISOString().slice(0, 10);
      a.download = `talebstudy-school-report-${days}d-${dateStamp}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setExportMsg("تم تنزيل ملف التقرير بصيغة CSV (متوافق مع Excel بالعربية).");
    } else {
      setExportMsg("تصدير CSV والطباعة متاحان مباشرة من نسخة الويب لمدير المدرسة.");
    }
  };

  const handlePrint = () => {
    if (Platform.OS === "web" && typeof window !== "undefined" && typeof window.print === "function") {
      window.print();
    } else {
      setExportMsg("الطباعة وحفظ PDF متاحان من متصفح الويب.");
    }
  };

  if (!schoolId) {
    return (
      <View style={styles.card}>
        <Text style={styles.empty}>اختر مدرسة لعرض التقارير التنفيذية.</Text>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.toolbar}>
        <View style={styles.periodRow}>
          {PERIOD_OPTIONS.map((opt) => (
            <Pressable
              key={opt.days}
              onPress={() => {
                setDays(opt.days);
                setExportMsg(null);
              }}
              style={[styles.chip, days === opt.days && styles.chipActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: days === opt.days }}
            >
              <Text style={[styles.chipText, days === opt.days && styles.chipTextActive]}>
                {opt.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.actionRow}>
          <Pressable
            onPress={handleExportCsv}
            disabled={!report}
            style={[styles.primaryBtn, !report && styles.disabledBtn]}
            accessibilityRole="button"
          >
            <MaterialIcons name="download" size={16} color="#fff" />
            <Text style={styles.primaryBtnText}>تصدير CSV</Text>
          </Pressable>
          <Pressable
            onPress={handlePrint}
            disabled={!report}
            style={[styles.secondaryBtn, !report && styles.disabledBtn]}
            accessibilityRole="button"
          >
            <MaterialIcons name="print" size={16} color={sky} />
            <Text style={styles.secondaryBtnText}>طباعة / PDF</Text>
          </Pressable>
        </View>
      </View>

      {exportMsg ? <Text style={styles.feedback}>{exportMsg}</Text> : null}

      {reportQuery.isLoading ? (
        <View style={styles.card}>
          <Text style={styles.empty}>جارٍ إعداد التقرير التنفيذي للمدرسة...</Text>
        </View>
      ) : reportQuery.isError || !report ? (
        <View style={styles.card}>
          <Text style={styles.empty}>تعذر تحميل تقرير المدرسة. تحقق من صلاحية مدير المدرسة.</Text>
        </View>
      ) : (
        <>
          <View style={styles.kpiGrid}>
            <View style={styles.kpiCard}>
              <Text style={[styles.kpiValue, { color: navy }]}>{report.overview.studentsCount}</Text>
              <Text style={styles.kpiLabel}>الطلاب النشطون</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={[styles.kpiValue, { color: sky }]}>{report.overview.approvedLessonsCount}</Text>
              <Text style={styles.kpiLabel}>دروس معتمدة</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={[styles.kpiValue, { color: green }]}>{report.overview.taskCompletionRate}%</Text>
              <Text style={styles.kpiLabel}>إنجاز المهام</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={[styles.kpiValue, { color: sky }]}>
                {report.overview.avgExamPercent !== null ? `${report.overview.avgExamPercent}%` : "—"}
              </Text>
              <Text style={styles.kpiLabel}>متوسط الاختبارات</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={[styles.kpiValue, { color: green }]}>{report.overview.attendanceRate}%</Text>
              <Text style={styles.kpiLabel}>نسبة الحضور</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={[styles.kpiValue, { color: report.overview.overdueAssignedTasks > 0 ? red : green }]}>
                {report.overview.overdueAssignedTasks}
              </Text>
              <Text style={styles.kpiLabel}>مهام متأخرة</Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>التزام المعلمين بإدخال الدروس والاختبارات ({report.teachers.length})</Text>
            {report.teachers.length ? (
              report.teachers.map((t) => (
                <View key={t.teacherId} style={styles.row}>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowTitle}>{t.teacherName}</Text>
                    <Text style={styles.rowMeta}>
                      {t.scheduledSlots} حصص مجدولة · {t.lessonsRecorded} درس مسجّل · {t.examsPublished} اختبار
                    </Text>
                  </View>
                  <View style={[styles.pill, { backgroundColor: t.lessonsApproved > 0 ? "#E7F8F0" : "#FFF4E5" }]}>
                    <Text style={[styles.pillText, { color: t.lessonsApproved > 0 ? green : orange }]}>
                      {t.lessonsApproved} معتمد
                    </Text>
                  </View>
                </View>
              ))
            ) : (
              <Text style={styles.empty}>لا يوجد معلمون نشطون في هذه المدرسة بعد.</Text>
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>أداء الفصول الدراسية ({report.classes.length})</Text>
            {report.classes.length ? (
              report.classes.map((c) => (
                <View key={c.classId} style={styles.row}>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowTitle}>
                      {c.className} {c.section ? `(${c.section})` : ""}
                    </Text>
                    <Text style={styles.rowMeta}>
                      {c.studentsCount} طالب · إنجاز {c.completionRate}% · حضور {c.attendanceRate}%
                      {c.overdueTasks > 0 ? ` · ${c.overdueTasks} متأخرة` : ""}
                    </Text>
                  </View>
                  <View style={[styles.pill, { backgroundColor: "#EAF3FF" }]}>
                    <Text style={[styles.pillText, { color: sky }]}>
                      اختبارات: {c.avgExamPercent !== null ? `${c.avgExamPercent}%` : "—"}
                    </Text>
                  </View>
                </View>
              ))
            ) : (
              <Text style={styles.empty}>لا توجد فصول دراسية مسجلة بعد.</Text>
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>المواد حسب مستوى التحصيل ({report.subjects.length})</Text>
            {report.subjects.length ? (
              report.subjects.map((s) => (
                <View key={s.subjectId} style={styles.row}>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowTitle}>{s.subjectName}</Text>
                    <Text style={styles.rowMeta}>
                      إنجاز الواجبات {s.completionRate}% · {s.examAttempts} محاولة اختبار
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.pill,
                      {
                        backgroundColor:
                          s.avgExamPercent === null
                            ? "#EEF3F9"
                            : s.avgExamPercent < 70
                              ? "#FFF1F2"
                              : "#E7F8F0",
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        {
                          color:
                            s.avgExamPercent === null
                              ? muted
                              : s.avgExamPercent < 70
                                ? red
                                : green,
                        },
                      ]}
                    >
                      {s.avgExamPercent !== null ? `${s.avgExamPercent}%` : "بدون اختبارات"}
                    </Text>
                  </View>
                </View>
              ))
            ) : (
              <Text style={styles.empty}>لا توجد مواد نشطة في هذه المدرسة بعد.</Text>
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>طلاب يحتاجون إلى متابعة ودعم ({report.atRiskStudents.length})</Text>
            {report.atRiskStudents.length ? (
              report.atRiskStudents.map((st) => (
                <View key={st.studentId} style={styles.row}>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowTitle}>
                      {st.studentName} {st.className ? `· ${st.className}` : ""}
                    </Text>
                    <Text style={styles.rowMeta}>
                      إنجاز {st.completionRate}%
                      {st.avgExamPercent !== null ? ` · متوسط اختبارات ${st.avgExamPercent}%` : ""}
                      {st.absences > 0 ? ` · ${st.absences} غياب` : ""}
                    </Text>
                  </View>
                  <View style={[styles.pill, { backgroundColor: "#FFF1F2" }]}>
                    <Text style={[styles.pillText, { color: red }]}>
                      {st.overdueTasks > 0 ? `${st.overdueTasks} متأخرة` : `${st.absences} غياب`}
                    </Text>
                  </View>
                </View>
              ))
            ) : (
              <Text style={styles.empty}>ممتاز! لا توجد حالات تعثر أو تأخر بارزة خلال الفترة المحددة.</Text>
            )}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  toolbar: { gap: 10 },
  periodRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipActive: { backgroundColor: navy, borderColor: navy },
  chipText: { color: muted, fontSize: 12, fontWeight: "800" },
  chipTextActive: { color: "#fff" },
  actionRow: { flexDirection: "row", gap: 8 },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: sky,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  primaryBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#EAF3FF",
    borderWidth: 1,
    borderColor: "#AFC9E8",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  secondaryBtnText: { color: sky, fontSize: 12, fontWeight: "900" },
  disabledBtn: { opacity: 0.5 },
  feedback: { color: green, fontSize: 12, fontWeight: "800", textAlign: "right" },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kpiCard: {
    flexGrow: 1,
    minWidth: "30%",
    backgroundColor: "#fff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: border,
    padding: 12,
    alignItems: "center",
  },
  kpiValue: { fontSize: 20, fontWeight: "900" },
  kpiLabel: { color: muted, fontSize: 11, fontWeight: "700", marginTop: 3, textAlign: "center" },
  card: {
    backgroundColor: "#fff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: border,
    padding: 14,
    gap: 8,
  },
  sectionTitle: { color: navy, fontSize: 14, fontWeight: "900", textAlign: "right", marginBottom: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: "#EEF3F9",
  },
  rowCopy: { flex: 1 },
  rowTitle: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" },
  rowMeta: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  pill: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 5 },
  pillText: { fontSize: 11, fontWeight: "800" },
  empty: { color: muted, fontSize: 12, textAlign: "center", paddingVertical: 8 },
});
