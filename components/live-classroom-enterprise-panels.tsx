import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { trpc } from "@/lib/trpc";
import { formatClassDisplayName } from "@/shared/learning";
import { LIVE_STATUS_META } from "@/shared/live-classroom";

const emerald = "#064E3B";
const teal = "#0F766E";
const gold = "#EAB308";
const ink = "#0E241E";
const muted = "#4A635B";
const okGreen = "#15803D";
const amber = "#B45309";
const danger = "#B42318";

const ATTENDANCE_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  present: { label: "حاضر", color: okGreen, bg: "#ECFDF5" },
  late: { label: "متأخر", color: amber, bg: "#FFFBEB" },
  partial: { label: "حضور جزئي", color: teal, bg: "#F0FDFA" },
  absent: { label: "غائب", color: danger, bg: "#FEF2F2" },
};

const EVENT_LABELS: Record<string, string> = {
  participant_joined: "دخول مشارك",
  participant_reconnected: "إعادة اتصال مشارك",
  session_cancelled: "إلغاء الحصة",
  admin_policy_updated: "تحديث صلاحيات الإدارة",
  ai_summary_generated: "توليد ملخص بالمعلم الذكي AI",
  homework_created: "إنشاء واجب منزلي من الحصة",
};

export function LiveSessionReportAndAiModal({
  sessionId,
  visible,
  onClose,
}: {
  sessionId: string | null;
  visible: boolean;
  onClose: () => void;
}) {
  const reportQuery = trpc.liveClassroom.sessionReport.useQuery(
    { sessionId: sessionId ?? "00000000-0000-0000-0000-000000000000" },
    { enabled: visible && Boolean(sessionId), retry: false },
  );
  const aiSummaryMut = trpc.liveClassroom.generateAiSummary.useMutation();
  const createHwMut = trpc.liveClassroom.createHomeworkFromSession.useMutation();

  const [hwTitle, setHwTitle] = useState("");
  const [hwDesc, setHwDesc] = useState("");
  const [hwDate, setHwDate] = useState(() => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
  const [hwMinutes, setHwMinutes] = useState("30");
  const [aiResult, setAiResult] = useState<{ summary: string; provider: string } | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const report = reportQuery.data;

  const handleGenerateAi = async () => {
    if (!sessionId) return;
    setFeedback(null);
    try {
      const res = await aiSummaryMut.mutateAsync({ sessionId });
      setAiResult({ summary: res.summary, provider: res.provider });
      if (!hwTitle.trim()) setHwTitle(res.suggestedHomeworkTitle);
      if (!hwDesc.trim()) setHwDesc(res.suggestedHomeworkDescription);
      await reportQuery.refetch();
      setFeedback({
        type: "ok",
        text: `تم توليد ملخص الحصة وأسئلة المراجعة بنجاح (${res.provider === "gemini" ? "Google Gemini" : "محرك المنهج"}).`,
      });
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر توليد الملخص." });
    }
  };

  const handlePublishHomework = async (publishStatus: "published" | "draft") => {
    if (!sessionId) return;
    const resolvedTitle = hwTitle.trim() || `واجب مراجعة: ${report?.session.lessonTitle || report?.session.title || "الدرس"}`;
    setFeedback(null);
    try {
      const res = await createHwMut.mutateAsync({
        sessionId,
        title: resolvedTitle,
        description: hwDesc.trim() || undefined,
        executionDate: /^\d{4}-\d{2}-\d{2}$/.test(hwDate.trim()) ? hwDate.trim() : undefined,
        durationMinutes: Math.max(10, Number.parseInt(hwMinutes, 10) || 30),
        publishStatus,
      });
      await reportQuery.refetch();
      setFeedback({
        type: "ok",
        text:
          publishStatus === "published"
            ? `تم اعتماد ونشر الواجب المنزلي لـ ${res.assignedStudents} طالب بنجاح وظهر تلقائياً في خططهم!`
            : "تم حفظ الواجب كمسودة للمراجعة قبل النشر.",
      });
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر إنشاء الواجب." });
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.sheetHead}>
            <Pressable onPress={onClose} style={styles.closeBtn} accessibilityRole="button">
              <MaterialIcons name="close" size={20} color="#FFFFFF" />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={styles.sheetEyebrow}>تقرير الحصة المباشرة والتكامل الذكي</Text>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                {report?.session.title ?? "جارٍ التحميل..."}
              </Text>
              {report ? (
                <Text style={styles.sheetSub}>
                  {report.session.subjectName} · {formatClassDisplayName(report.session.className, report.session.section)} · المعلم: {report.session.teacherName}
                </Text>
              ) : null}
            </View>
          </View>

          <ScrollView contentContainerStyle={styles.sheetBody} showsVerticalScrollIndicator={false}>
            {feedback ? (
              <View style={[styles.feedback, feedback.type === "ok" ? styles.feedbackOk : styles.feedbackErr]}>
                <Text style={[styles.feedbackText, { color: feedback.type === "ok" ? okGreen : danger }]}>
                  {feedback.text}
                </Text>
              </View>
            ) : null}

            {report ? (
              <>
                {/* ملخص الحضور */}
                <View style={styles.kpiRow}>
                  <View style={styles.kpiBox}>
                    <Text style={[styles.kpiNum, { color: okGreen }]}>{report.summary.presentCount}</Text>
                    <Text style={styles.kpiLbl}>حاضرون</Text>
                  </View>
                  <View style={styles.kpiBox}>
                    <Text style={[styles.kpiNum, { color: danger }]}>{report.summary.absentCount}</Text>
                    <Text style={styles.kpiLbl}>غائبون</Text>
                  </View>
                  <View style={styles.kpiBox}>
                    <Text style={[styles.kpiNum, { color: emerald }]}>{report.summary.attendanceRate}%</Text>
                    <Text style={styles.kpiLbl}>نسبة الحضور</Text>
                  </View>
                </View>

                {/* تلخيص الحصة بالمعلم الذكي AI */}
                <View style={styles.card}>
                  <View style={styles.rowBetween}>
                    <Pressable
                      onPress={() => void handleGenerateAi()}
                      disabled={aiSummaryMut.isPending}
                      style={[styles.goldBtn, aiSummaryMut.isPending && { opacity: 0.6 }]}
                    >
                      <MaterialIcons name="auto-awesome" size={16} color={emerald} />
                      <Text style={styles.goldBtnText}>
                        {aiSummaryMut.isPending ? "جارٍ التلخيص..." : "تلخيص الحصة بـ Gemini AI"}
                      </Text>
                    </Pressable>
                    <Text style={styles.cardTitle}>ملخص الحصة وأسئلة المراجعة (AI)</Text>
                  </View>
                  {aiResult?.summary || report.session.postClassSummary ? (
                    <View style={styles.summaryBox}>
                      <Text style={styles.summaryText}>
                        {aiResult?.summary || report.session.postClassSummary}
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.hint}>
                      اضغط لتلخيص ما كُتب على السبورة الذكية وأسئلة الطلاب واقتراح أسئلة مراجعة وواجب منزلي.
                    </Text>
                  )}
                </View>

                {/* إنشاء واجب منزلي بمراجعة المعلم */}
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>إنشاء واجب منزلي من الدرس المشروح (بمراجعة المعلم)</Text>
                  <Text style={styles.hint}>
                    لا يُنشر أي واجب تلقائياً دون مراجعتك واعتمادك أدناه.
                  </Text>
                  {report.session.postClassTaskId ? (
                    <View style={styles.linkedPill}>
                      <MaterialIcons name="check-circle" size={16} color={okGreen} />
                      <Text style={styles.linkedPillText}>تم ربط واجب منزلي بهذه الحصة مسبقاً (يمكنك إنشاء واجب إضافي عند الحاجة)</Text>
                    </View>
                  ) : null}
                  <TextInput
                    value={hwTitle}
                    onChangeText={setHwTitle}
                    placeholder={`واجب مراجعة: ${report.session.lessonTitle || report.session.title}`}
                    placeholderTextColor="#7D948C"
                    style={styles.input}
                    textAlign="right"
                  />
                  <TextInput
                    value={hwDesc}
                    onChangeText={setHwDesc}
                    placeholder="تعليمات الواجب أو أسئلة المراجعة للطلاب..."
                    placeholderTextColor="#7D948C"
                    multiline
                    style={[styles.input, { minHeight: 62 }]}
                    textAlign="right"
                  />
                  <View style={styles.rowGap}>
                    <TextInput
                      value={hwMinutes}
                      onChangeText={setHwMinutes}
                      placeholder="المدة (د)"
                      keyboardType="number-pad"
                      style={[styles.input, { width: 90 }]}
                      textAlign="center"
                    />
                    <TextInput
                      value={hwDate}
                      onChangeText={setHwDate}
                      placeholder="YYYY-MM-DD"
                      style={[styles.input, { flex: 1 }]}
                      textAlign="center"
                    />
                  </View>
                  <View style={styles.rowGap}>
                    <Pressable
                      onPress={() => void handlePublishHomework("draft")}
                      disabled={createHwMut.isPending}
                      style={styles.outlineBtn}
                    >
                      <Text style={styles.outlineBtnText}>حفظ كمسودة</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void handlePublishHomework("published")}
                      disabled={createHwMut.isPending}
                      style={[styles.primaryBtn, { flex: 1 }]}
                    >
                      <MaterialIcons name="assignment-turned-in" size={16} color="#FFFFFF" />
                      <Text style={styles.primaryBtnText}>
                        {createHwMut.isPending ? "جارٍ النشر..." : "اعتماد ونشر الواجب للطلاب"}
                      </Text>
                    </Pressable>
                  </View>
                </View>

                {/* سجل الحضور الكامل للشعبة */}
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>كشف الحضور والانضباط ({report.attendance.length} طالب)</Text>
                  {report.attendance.map((a) => {
                    const meta = ATTENDANCE_LABELS[a.status] ?? ATTENDANCE_LABELS.absent;
                    return (
                      <View key={a.studentId} style={styles.attRow}>
                        <View style={[styles.badge, { backgroundColor: meta.bg }]}>
                          <Text style={[styles.badgeText, { color: meta.color }]}>{meta.label}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.itemTitle}>{a.studentName}</Text>
                          <Text style={styles.itemMeta}>
                            اتصال: {Math.round(a.connectedSeconds / 60)} د · تفاعل: {a.interactionCount} · إعادة اتصال: {a.reconnectCount}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>

                {/* سجل أحداث الجلسة */}
                {report.events.length > 0 ? (
                  <View style={styles.card}>
                    <Text style={styles.cardTitle}>سجل أحداث الجلسة ({report.events.length})</Text>
                    {report.events.slice(0, 12).map((ev) => (
                      <View key={ev.id} style={styles.eventRow}>
                        <Text style={styles.eventTime}>{ev.createdAt.slice(11, 19)}</Text>
                        <Text style={styles.eventText}>
                          {EVENT_LABELS[ev.eventType] ?? ev.eventType}
                          {ev.actorName ? ` · ${ev.actorName}` : ""}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </>
            ) : (
              <Text style={styles.hint}>جارٍ تحميل تفاصيل التقرير...</Text>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function AdminLiveSupervisionPanel({
  onEnterSession,
  onOpenReport,
}: {
  onEnterSession: (sessionId: string) => void;
  onOpenReport: (sessionId: string) => void;
}) {
  const overviewQuery = trpc.liveClassroom.adminOverview.useQuery(undefined, { retry: false });
  const policyMut = trpc.liveClassroom.updatePolicy.useMutation();
  const [notice, setNotice] = useState<string | null>(null);

  const data = overviewQuery.data;

  const togglePolicy = async (
    sessionId: string,
    field: "recordingAllowed" | "studentInteractionAllowed",
    currentValue: boolean,
  ) => {
    setNotice(null);
    try {
      await policyMut.mutateAsync({ sessionId, [field]: !currentValue });
      await overviewQuery.refetch();
      setNotice("تم تحديث سياسة الفصل المباشر وتوثيقها في سجل الأحداث.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "تعذر تحديث السياسة.");
    }
  };

  if (overviewQuery.isLoading) {
    return (
      <View style={styles.card}>
        <Text style={styles.hint}>جارٍ تحميل مركز الإشراف الإداري للفصول المباشرة...</Text>
      </View>
    );
  }

  if (!data) {
    return (
      <View style={styles.card}>
        <Text style={styles.hint}>مركز الإشراف الإداري متاح لحسابات إدارة المدرسة.</Text>
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      {notice ? (
        <View style={[styles.feedback, styles.feedbackOk]}>
          <Text style={[styles.feedbackText, { color: okGreen }]}>{notice}</Text>
        </View>
      ) : null}

      <View style={styles.adminKpiGrid}>
        <View style={styles.adminKpiTile}>
          <Text style={[styles.kpiNum, { color: danger }]}>{data.kpis.activeLiveCount}</Text>
          <Text style={styles.kpiLbl}>فصول نشطة الآن</Text>
        </View>
        <View style={styles.adminKpiTile}>
          <Text style={[styles.kpiNum, { color: teal }]}>{data.kpis.scheduledCount}</Text>
          <Text style={styles.kpiLbl}>مجدولة</Text>
        </View>
        <View style={styles.adminKpiTile}>
          <Text style={[styles.kpiNum, { color: emerald }]}>{data.kpis.endedCount}</Text>
          <Text style={styles.kpiLbl}>منتهية</Text>
        </View>
        <View style={styles.adminKpiTile}>
          <Text style={[styles.kpiNum, { color: amber }]}>{data.kpis.cancelledCount}</Text>
          <Text style={styles.kpiLbl}>ملغاة</Text>
        </View>
        <View style={styles.adminKpiTile}>
          <Text style={[styles.kpiNum, { color: okGreen }]}>{data.kpis.avgAttendanceRate}%</Text>
          <Text style={styles.kpiLbl}>متوسط الحضور</Text>
        </View>
        <View style={styles.adminKpiTile}>
          <Text style={[styles.kpiNum, { color: emerald }]}>{data.kpis.recordingsCount}</Text>
          <Text style={styles.kpiLbl}>تسجيلات محفوظة</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>إشراف الفصول المباشرة وضوابط التسجيل والتفاعل ({data.sessions.length})</Text>
        {data.sessions.map((s) => {
          const st = LIVE_STATUS_META[s.status];
          return (
            <View key={s.id} style={styles.sessionCard}>
              <View style={styles.rowBetween}>
                <View style={[styles.badge, { backgroundColor: st.bg }]}>
                  <Text style={[styles.badgeText, { color: st.color }]}>{st.label}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle}>{s.title}</Text>
                  <Text style={styles.itemMeta}>
                    {s.subjectName} · {formatClassDisplayName(s.className, s.section)} · المعلم: {s.teacherName}
                  </Text>
                  <Text style={styles.itemMeta}>
                    الحضور: {s.attendeesCount}/{s.enrolledCount} ({s.attendanceRate}%) · المدة: {s.durationMinutes} د · متوسط البقاء: {s.avgConnectedMinutes} د
                  </Text>
                </View>
              </View>

              <View style={styles.policyRow}>
                <Pressable
                  onPress={() => void togglePolicy(s.id, "recordingAllowed", s.recordingAllowed)}
                  style={[styles.policyChip, s.recordingAllowed && styles.policyChipOn]}
                >
                  <Text style={[styles.policyChipText, s.recordingAllowed && { color: "#FFFFFF" }]}>
                    التسجيل: {s.recordingAllowed ? "مسموح" : "ممنوع"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void togglePolicy(s.id, "studentInteractionAllowed", s.studentInteractionAllowed)}
                  style={[styles.policyChip, s.studentInteractionAllowed && styles.policyChipOn]}
                >
                  <Text style={[styles.policyChipText, s.studentInteractionAllowed && { color: "#FFFFFF" }]}>
                    التفاعل: {s.studentInteractionAllowed ? "مسموح" : "مغلق"}
                  </Text>
                </Pressable>
                <Pressable onPress={() => onOpenReport(s.id)} style={styles.outlineBtn}>
                  <Text style={styles.outlineBtnText}>التقرير والأحداث</Text>
                </Pressable>
                <Pressable onPress={() => onEnterSession(s.id)} style={styles.primaryBtn}>
                  <Text style={styles.primaryBtnText}>مراقبة الفصل</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>

      {data.recentEvents.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>سجل أحداث الفصول المباشرة بالمدرسة</Text>
          {data.recentEvents.slice(0, 10).map((ev) => (
            <View key={ev.id} style={styles.eventRow}>
              <Text style={styles.eventTime}>{ev.createdAt.slice(5, 16).replace("T", " ")}</Text>
              <Text style={styles.eventText} numberOfLines={1}>
                {EVENT_LABELS[ev.eventType] ?? ev.eventType} — {ev.sessionTitle}
                {ev.actorName ? ` (${ev.actorName})` : ""}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function ParentLiveClassesPanel({ studentId }: { studentId: string }) {
  const liveQuery = trpc.liveClassroom.listForParent.useQuery({ studentId }, { retry: false });
  const sessions = liveQuery.data ?? [];

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>سجل الفصول المباشرة للأبناء ({sessions.length})</Text>
      {liveQuery.isLoading ? (
        <Text style={styles.hint}>جارٍ تحميل حصص البث المباشر...</Text>
      ) : !sessions.length ? (
        <Text style={styles.hint}>لا توجد فصول مباشرة مسجلة لهذا الطالب حالياً.</Text>
      ) : (
        sessions.slice(0, 10).map((s) => {
          const st = LIVE_STATUS_META[s.status];
          return (
            <View key={`${s.sessionId}-${s.studentId}`} style={styles.sessionCard}>
              <View style={styles.rowBetween}>
                <View style={[styles.badge, { backgroundColor: st.bg }]}>
                  <Text style={[styles.badgeText, { color: st.color }]}>{s.attendanceLabel}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle}>{s.title}</Text>
                  <Text style={styles.itemMeta}>
                    {s.subjectName} · المعلم: {s.teacherName} · {s.scheduledStart.slice(0, 16).replace("T", " ")}
                  </Text>
                  <Text style={styles.itemMeta}>
                    مدة الحضور: {Math.round(s.connectedSeconds / 60)} د · المشاركات: {s.interactionCount} · الملفات: {s.filesCount}
                    {s.recordingUrl ? " · التسجيل متاح" : ""}
                  </Text>
                </View>
              </View>
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(4, 32, 24, 0.78)",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  sheet: {
    width: "100%",
    maxWidth: 760,
    maxHeight: "90%",
    backgroundColor: "#F3F8F5",
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: 1.5,
    borderColor: gold,
  },
  sheetHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: emerald,
    padding: 15,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  sheetEyebrow: { color: gold, fontSize: 11, fontWeight: "800", textAlign: "right" },
  sheetTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "900", textAlign: "right" },
  sheetSub: { color: "#D1FAE5", fontSize: 11, textAlign: "right", marginTop: 2 },
  sheetBody: { padding: 14, gap: 12 },
  kpiRow: { flexDirection: "row", gap: 8 },
  kpiBox: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#CDE0D8",
    padding: 11,
    alignItems: "center",
  },
  adminKpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  adminKpiTile: {
    flexGrow: 1,
    minWidth: 115,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#CDE0D8",
    padding: 11,
    alignItems: "center",
  },
  kpiNum: { fontSize: 20, fontWeight: "900" },
  kpiLbl: { color: muted, fontSize: 10, fontWeight: "800", marginTop: 2 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#CDE0D8",
    padding: 14,
    gap: 9,
  },
  cardTitle: { color: emerald, fontSize: 14, fontWeight: "900", textAlign: "right" },
  hint: { color: muted, fontSize: 11, textAlign: "right", lineHeight: 17 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  rowGap: { flexDirection: "row", gap: 8, alignItems: "center" },
  goldBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: gold,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  goldBtnText: { color: emerald, fontSize: 11, fontWeight: "900" },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: emerald,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  outlineBtn: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#BFD6CC",
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 11,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  outlineBtnText: { color: emerald, fontSize: 11, fontWeight: "800" },
  summaryBox: {
    backgroundColor: "#F3F8F5",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#CDE0D8",
    padding: 11,
  },
  summaryText: { color: ink, fontSize: 12, lineHeight: 20, textAlign: "right" },
  input: {
    backgroundColor: "#F6FBF8",
    borderWidth: 1,
    borderColor: "#C5DBD2",
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    color: ink,
    fontSize: 12,
  },
  linkedPill: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#ECFDF5",
    borderRadius: 10,
    padding: 8,
  },
  linkedPillText: { flex: 1, color: okGreen, fontSize: 11, fontWeight: "800", textAlign: "right" },
  attRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#F8FCFA",
    borderRadius: 11,
    borderWidth: 1,
    borderColor: "#DCEAE4",
    padding: 9,
  },
  itemTitle: { color: ink, fontSize: 12, fontWeight: "900", textAlign: "right" },
  itemMeta: { color: muted, fontSize: 10, textAlign: "right", marginTop: 2 },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  badgeText: { fontSize: 10, fontWeight: "900" },
  eventRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 5,
    borderTopWidth: 1,
    borderTopColor: "#ECF3F0",
  },
  eventTime: { color: muted, fontSize: 10, fontWeight: "700" },
  eventText: { flex: 1, color: ink, fontSize: 11, fontWeight: "700", textAlign: "right" },
  sessionCard: {
    backgroundColor: "#F8FCFA",
    borderRadius: 13,
    borderWidth: 1,
    borderColor: "#D6E6DF",
    padding: 11,
    gap: 8,
  },
  policyRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" },
  policyChip: {
    borderRadius: 9,
    borderWidth: 1,
    borderColor: "#BFD6CC",
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  policyChipOn: { backgroundColor: teal, borderColor: teal },
  policyChipText: { color: ink, fontSize: 10, fontWeight: "800" },
  feedback: { borderRadius: 11, padding: 10, borderWidth: 1 },
  feedbackOk: { backgroundColor: "#ECFDF5", borderColor: "#A7F3D0" },
  feedbackErr: { backgroundColor: "#FEF2F2", borderColor: "#FECACA" },
  feedbackText: { fontSize: 11, fontWeight: "800", textAlign: "right" },
});
