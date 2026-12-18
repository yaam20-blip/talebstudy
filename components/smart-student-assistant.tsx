import { MaterialIcons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy, type StudyTask } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import {
  buildSmartStudentRecommendations,
  findConflictFreeSlot,
  type AssistantRecommendation,
  type RescheduleSuggestion,
} from "@/shared/smart-assistant";
import { DEFAULT_STUDY_ROUTINE } from "@/shared/smart-scheduler";

const navy = "#0D2747";
const sky = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const border = "#D7E1EC";
const green = "#16865A";
const amber = "#B54708";
const red = "#B42318";

function recIcon(kind: AssistantRecommendation["kind"]): keyof typeof MaterialIcons.glyphMap {
  if (kind === "reschedule_overdue") return "event-repeat";
  if (kind === "exam_alert") return "quiz";
  if (kind === "start_next_task") return "play-circle-outline";
  if (kind === "spaced_review") return "autorenew";
  return "auto-awesome";
}

function recAccent(kind: AssistantRecommendation["kind"]): string {
  if (kind === "reschedule_overdue") return red;
  if (kind === "exam_alert") return amber;
  if (kind === "start_next_task") return sky;
  if (kind === "spaced_review") return "#6E43B8";
  return green;
}

export function SmartStudentAssistantCard({
  tasks,
  todayKey,
  onStartTaskTimer,
  onJumpToDate,
}: {
  tasks: StudyTask[];
  todayKey: string;
  onStartTaskTimer: (taskId: string) => void;
  onJumpToDate?: (dateKey: string) => void;
}) {
  const { getSubject, rescheduleDemoTask } = useStudy();
  const utils = trpc.useUtils();
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  const prefsQuery = trpc.learning.getSchedulePreferences.useQuery(undefined, {
    enabled: !DEMO_MODE,
    retry: false,
  });
  const applyMutation = trpc.learning.applyReschedule.useMutation();

  const recommendations = useMemo(() => {
    const now = new Date();
    const minStartToday = now.getHours() * 60 + now.getMinutes() + 10;
    return buildSmartStudentRecommendations({
      tasks,
      todayKey,
      preferences: prefsQuery.data ?? DEFAULT_STUDY_ROUTINE,
      subjectNameById: (id) => getSubject(id).name,
      minStartMinuteToday: minStartToday,
    }).filter((r) => !dismissedIds.includes(r.id));
  }, [dismissedIds, getSubject, prefsQuery.data, tasks, todayKey]);

  const acceptSuggestion = async (rec: AssistantRecommendation) => {
    setStatusMsg(null);
    if (rec.kind === "reschedule_overdue" && rec.suggestion) {
      const s: RescheduleSuggestion = rec.suggestion;
      if (DEMO_MODE) {
        rescheduleDemoTask({
          taskId: s.taskId,
          plannedDate: s.plannedDate,
          plannedStartTime: s.plannedStartTime,
          plannedEndTime: s.plannedEndTime,
          status: "rescheduled",
        });
        setStatusMsg(`تم قبول إعادة الجدولة الشخصية (${s.dayLabel} ${s.startLabel}) مع بقاء موعد المعلم كما هو.`);
        onJumpToDate?.(s.plannedDate);
        return;
      }
      try {
        await applyMutation.mutateAsync({
          taskId: s.taskId,
          plannedDate: s.plannedDate,
          plannedStartTime: s.plannedStartTime,
          plannedEndTime: s.plannedEndTime,
          status: "rescheduled",
          reason: s.reason,
        });
        await Promise.all([
          utils.tasks.myTasks.invalidate(),
          utils.learning.dailyStudyPlan.invalidate(),
        ]);
        setStatusMsg(`تم حفظ الموعد الشخصي (${s.dayLabel} ${s.startLabel}) دون تغيير الموعد الرسمي للمعلم.`);
        onJumpToDate?.(s.plannedDate);
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : "تعذر تطبيق إعادة الجدولة.");
      }
      return;
    }

    if (rec.taskId) {
      onStartTaskTimer(rec.taskId);
    }
  };

  if (!recommendations.length && !statusMsg) return null;

  const visible = collapsed ? [] : recommendations.slice(0, 3);

  return (
    <View style={styles.card}>
      <Pressable
        onPress={() => setCollapsed((v) => !v)}
        style={styles.headerRow}
        accessibilityRole="button"
        accessibilityState={{ expanded: !collapsed }}
      >
        <MaterialIcons name={collapsed ? "expand-more" : "expand-less"} size={20} color={sky} />
        <View style={styles.headerCopy}>
          <View style={styles.titleLine}>
            <Text style={styles.title}>مساعد الطالب الذكي</Text>
            <View style={styles.pill}>
              <Text style={styles.pillText}>{recommendations.length} توصيات</Text>
            </View>
          </View>
          <Text style={styles.subtitle}>
            توصيات مبنية على جدولك ومهامك الفعلية (تنظيم شخصي دون تغيير مواعيد المعلم)
          </Text>
        </View>
        <View style={styles.iconCircle} accessible={false}>
          <MaterialIcons name="psychology" size={20} color="#fff" />
        </View>
      </Pressable>

      {statusMsg ? (
        <View style={styles.noticeBox}>
          <MaterialIcons name="check-circle" size={16} color={green} />
          <Text style={styles.noticeText}>{statusMsg}</Text>
        </View>
      ) : null}

      {visible.map((rec) => {
        const accent = recAccent(rec.kind);
        return (
          <View key={rec.id} style={styles.recItem}>
            <View style={styles.recTop}>
              <View style={[styles.recIconWrap, { backgroundColor: `${accent}16` }]}>
                <MaterialIcons name={recIcon(rec.kind)} size={18} color={accent} />
              </View>
              <View style={styles.recCopy}>
                <Text style={styles.recTitle}>{rec.title}</Text>
                <Text style={styles.recBody}>{rec.body}</Text>
              </View>
            </View>
            {rec.actionLabel ? (
              <View style={styles.recActions}>
                <Pressable
                  onPress={() => void acceptSuggestion(rec)}
                  disabled={applyMutation.isPending}
                  style={[styles.acceptBtn, { backgroundColor: accent }]}
                  accessibilityRole="button"
                >
                  <Text style={styles.acceptBtnText}>
                    {applyMutation.isPending && rec.kind === "reschedule_overdue"
                      ? "جارٍ الحفظ..."
                      : rec.actionLabel}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setDismissedIds((prev) => [...prev, rec.id])}
                  style={styles.dismissBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.dismissBtnText}>لاحقاً</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

export function RescheduleTaskModal({
  task,
  allTasks,
  todayKey,
  onClose,
  onSaved,
}: {
  task: StudyTask | null;
  allTasks: StudyTask[];
  todayKey: string;
  onClose: () => void;
  onSaved: (plannedDate: string) => void;
}) {
  const { rescheduleDemoTask } = useStudy();
  const utils = trpc.useUtils();
  const suggestQuery = trpc.learning.suggestReschedule.useQuery(
    { taskId: task?.id ?? "00000000-0000-0000-0000-000000000000" },
    { enabled: Boolean(task) && !DEMO_MODE, retry: false },
  );
  const applyMutation = trpc.learning.applyReschedule.useMutation();

  const localSuggestion = useMemo(() => {
    if (!task || !DEMO_MODE) return null;
    const busy = allTasks
      .filter((t) => t.id !== task.id && t.status !== "completed" && t.plannedDate && t.plannedStartTime && t.plannedEndTime)
      .map((t) => ({
        date: t.plannedDate!,
        startTime: t.plannedStartTime!,
        endTime: t.plannedEndTime!,
      }));
    return findConflictFreeSlot({
      taskId: task.id,
      durationMinutes: task.duration,
      todayKey,
      busyIntervals: busy,
    });
  }, [allTasks, task, todayKey]);

  const suggestion = DEMO_MODE ? localSuggestion : suggestQuery.data?.suggestion ?? null;

  const [customDate, setCustomDate] = useState("");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!task) return null;

  const effectiveDate = customDate.trim() || suggestion?.plannedDate || todayKey;
  const effectiveStart = customStart.trim() || suggestion?.plannedStartTime || "16:00";
  const effectiveEnd = customEnd.trim() || suggestion?.plannedEndTime || "16:45";

  const saveSchedule = async () => {
    setErrorMsg(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
      setErrorMsg("التاريخ يجب أن يكون بصيغة YYYY-MM-DD.");
      return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(effectiveStart) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(effectiveEnd)) {
      setErrorMsg("الوقت يجب أن يكون بصيغة HH:MM مثل 16:30.");
      return;
    }

    if (DEMO_MODE) {
      rescheduleDemoTask({
        taskId: task.id,
        plannedDate: effectiveDate,
        plannedStartTime: effectiveStart,
        plannedEndTime: effectiveEnd,
        status: "deferred",
      });
      onSaved(effectiveDate);
      onClose();
      return;
    }

    try {
      await applyMutation.mutateAsync({
        taskId: task.id,
        plannedDate: effectiveDate,
        plannedStartTime: effectiveStart,
        plannedEndTime: effectiveEnd,
        status: "deferred",
        reason: suggestion?.reason ?? "إعادة جدولة شخصية من الطالب",
      });
      await Promise.all([
        utils.tasks.myTasks.invalidate(),
        utils.learning.dailyStudyPlan.invalidate(),
      ]);
      onSaved(effectiveDate);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "تعذر حفظ إعادة الجدولة.");
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>
          <View style={styles.modalHeader}>
            <Pressable onPress={onClose} style={styles.closeBtn} accessibilityRole="button">
              <MaterialIcons name="close" size={20} color={ink} />
            </Pressable>
            <Text style={styles.modalTitle}>إعادة جدولة شخصية للمهمة</Text>
          </View>

          <Text style={styles.modalTaskTitle}>{task.title}</Text>
          <Text style={styles.modalNote}>
            إعادة الجدولة تنظّم وقت مذاكرتك الشخصي دون تعديل الموعد الرسمي المعتمد من المعلم.
          </Text>

          {suggestion ? (
            <View style={styles.suggestionBox}>
              <MaterialIcons name="auto-awesome" size={16} color={sky} />
              <Text style={styles.suggestionText}>{suggestion.reason}</Text>
            </View>
          ) : null}

          <Text style={styles.fieldLabel}>تاريخ التنفيذ المقترح (YYYY-MM-DD)</Text>
          <TextInput
            value={customDate || effectiveDate}
            onChangeText={setCustomDate}
            placeholder="2026-12-19"
            style={styles.input}
            textAlign="center"
          />
          <View style={styles.timeRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>وقت النهاية (HH:MM)</Text>
              <TextInput
                value={customEnd || effectiveEnd}
                onChangeText={setCustomEnd}
                placeholder="16:45"
                style={styles.input}
                textAlign="center"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>وقت البداية (HH:MM)</Text>
              <TextInput
                value={customStart || effectiveStart}
                onChangeText={setCustomStart}
                placeholder="16:00"
                style={styles.input}
                textAlign="center"
              />
            </View>
          </View>

          {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

          <View style={styles.modalActions}>
            <Pressable
              onPress={() => void saveSchedule()}
              disabled={applyMutation.isPending}
              style={[styles.acceptBtn, { backgroundColor: navy, flex: 1 }]}
              accessibilityRole="button"
            >
              <Text style={styles.acceptBtnText}>
                {applyMutation.isPending ? "جارٍ الحفظ..." : "حفظ الموعد الشخصي"}
              </Text>
            </Pressable>
            <Pressable onPress={onClose} style={styles.dismissBtn} accessibilityRole="button">
              <Text style={styles.dismissBtnText}>إلغاء</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#F4F8FE",
    borderRadius: 18,
    padding: 14,
    marginTop: 14,
    borderWidth: 1,
    borderColor: "#CFE1F8",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: navy,
    alignItems: "center",
    justifyContent: "center",
  },
  headerCopy: { flex: 1 },
  titleLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
  },
  title: { color: navy, fontSize: 14, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 10, textAlign: "right", marginTop: 2 },
  pill: {
    backgroundColor: "#DCEBFF",
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pillText: { color: sky, fontSize: 10, fontWeight: "800" },
  noticeBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#E7F8F0",
    borderRadius: 11,
    padding: 9,
    marginTop: 10,
  },
  noticeText: { flex: 1, color: green, fontSize: 11, fontWeight: "800", textAlign: "right" },
  recItem: {
    backgroundColor: "#fff",
    borderRadius: 14,
    padding: 11,
    marginTop: 10,
    borderWidth: 1,
    borderColor: border,
  },
  recTop: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  recIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  recCopy: { flex: 1 },
  recTitle: { color: ink, fontSize: 12, fontWeight: "900", textAlign: "right" },
  recBody: { color: muted, fontSize: 11, lineHeight: 17, textAlign: "right", marginTop: 3 },
  recActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 9,
  },
  acceptBtn: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  acceptBtnText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  dismissBtn: {
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    backgroundColor: "#EEF3F9",
    alignItems: "center",
    justifyContent: "center",
  },
  dismissBtnText: { color: muted, fontSize: 11, fontWeight: "800" },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(13, 39, 71, 0.48)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: border,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "#F1F5F9",
    alignItems: "center",
    justifyContent: "center",
  },
  modalTitle: { color: navy, fontSize: 15, fontWeight: "900" },
  modalTaskTitle: { color: ink, fontSize: 14, fontWeight: "800", textAlign: "right", marginBottom: 4 },
  modalNote: { color: muted, fontSize: 11, textAlign: "right", marginBottom: 10 },
  suggestionBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#EAF3FF",
    borderRadius: 11,
    padding: 10,
    marginBottom: 10,
  },
  suggestionText: { flex: 1, color: sky, fontSize: 11, fontWeight: "700", textAlign: "right" },
  fieldLabel: { color: ink, fontSize: 11, fontWeight: "800", textAlign: "right", marginBottom: 5 },
  input: {
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: border,
    backgroundColor: "#F8FBFF",
    paddingHorizontal: 10,
    color: ink,
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 10,
  },
  timeRow: { flexDirection: "row", gap: 10 },
  errorText: { color: red, fontSize: 11, fontWeight: "800", textAlign: "right", marginBottom: 8 },
  modalActions: { flexDirection: "row", gap: 8, marginTop: 4 },
});
