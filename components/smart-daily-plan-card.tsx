import { MaterialIcons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import {
  buildSmartDailyPlan,
  DEFAULT_STUDY_ROUTINE,
  type SchedulableTask,
  type StudyRoutinePreferences,
} from "@/shared/smart-scheduler";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function SmartDailyPlanCard({
  compact = false,
  selectedDate,
  onStartTaskTimer,
}: {
  compact?: boolean;
  selectedDate?: string;
  onStartTaskTimer?: (taskId: string) => void;
}) {
  const { tasks, getSubject, toggleTask } = useStudy();
  const [showPrefs, setShowPrefs] = useState(false);
  const [demoPrefs, setDemoPrefs] = useState<StudyRoutinePreferences>(DEFAULT_STUDY_ROUTINE);
  const [notice, setNotice] = useState<string | null>(null);

  const cloudPlanQuery = trpc.learning.dailyStudyPlan.useQuery(
    selectedDate ? { date: selectedDate } : undefined,
    {
      enabled: !DEMO_MODE,
      retry: false,
    },
  );
  const updatePrefsMutation = trpc.learning.updateSchedulePreferences.useMutation();

  const demoPlan = useMemo(() => {
    if (!DEMO_MODE) return null;
    const targetDateStr = selectedDate ?? new Date().toISOString().slice(0, 10);
    const schedulable: SchedulableTask[] = tasks.map((t) => {
      const sub = getSubject(t.subjectId);
      return {
        id: t.id,
        title: t.title,
        subjectName: sub.name,
        subjectColor: sub.color,
        category: t.category ?? "واجب مدرسي",
        lessonTopic: t.lessonTopic ?? null,
        priority: t.priority,
        estimatedMinutes: t.duration,
        minutesSpent: t.minutesSpent ?? 0,
        dueAt: t.dueDate ? `${t.dueDate}T18:00:00.000Z` : null,
        isOverdue: Boolean(t.isOverdue),
        isTodayLesson: (t.dueDate ? t.dueDate === targetDateStr : t.day === "اليوم") && t.type === "درس",
        reviewCycleDay: t.reviewCycleDay ?? null,
        status: t.status,
      };
    });
    return buildSmartDailyPlan(schedulable, demoPrefs, targetDateStr);
  }, [demoPrefs, getSubject, selectedDate, tasks]);

  const plan = DEMO_MODE ? demoPlan : cloudPlanQuery.data ?? null;
  const currentPrefs = plan?.preferences ?? demoPrefs;

  const [schoolEndTime, setSchoolEndTime] = useState(currentPrefs.schoolEndTime);
  const [lunchRestMinutes, setLunchRestMinutes] = useState(String(currentPrefs.lunchRestMinutes));
  const [eveningBreakStart, setEveningBreakStart] = useState(currentPrefs.eveningBreakStart);
  const [eveningBreakMinutes, setEveningBreakMinutes] = useState(String(currentPrefs.eveningBreakMinutes));
  const [sleepTime, setSleepTime] = useState(currentPrefs.sleepTime);
  const [maxSessionMinutes, setMaxSessionMinutes] = useState(String(currentPrefs.maxSessionMinutes));
  const [maxDailyStudyMinutes, setMaxDailyStudyMinutes] = useState(String(currentPrefs.maxDailyStudyMinutes));

  const openPrefs = () => {
    setSchoolEndTime(currentPrefs.schoolEndTime);
    setLunchRestMinutes(String(currentPrefs.lunchRestMinutes));
    setEveningBreakStart(currentPrefs.eveningBreakStart);
    setEveningBreakMinutes(String(currentPrefs.eveningBreakMinutes));
    setSleepTime(currentPrefs.sleepTime);
    setMaxSessionMinutes(String(currentPrefs.maxSessionMinutes));
    setMaxDailyStudyMinutes(String(currentPrefs.maxDailyStudyMinutes));
    setNotice(null);
    setShowPrefs((prev) => !prev);
  };

  const savePrefs = async () => {
    if (!HHMM_RE.test(schoolEndTime.trim()) || !HHMM_RE.test(sleepTime.trim()) || !HHMM_RE.test(eveningBreakStart.trim())) {
      setNotice("يرجى كتابة الأوقات بصيغة HH:MM مثل 13:30 و21:30.");
      return;
    }
    const next: StudyRoutinePreferences = {
      schoolEndTime: schoolEndTime.trim(),
      lunchRestMinutes: Math.max(0, Math.min(180, Number(lunchRestMinutes) || 60)),
      eveningBreakStart: eveningBreakStart.trim(),
      eveningBreakMinutes: Math.max(0, Math.min(120, Number(eveningBreakMinutes) || 60)),
      sleepTime: sleepTime.trim(),
      maxSessionMinutes: Math.max(20, Math.min(60, Number(maxSessionMinutes) || 50)),
      shortBreakMinutes: currentPrefs.shortBreakMinutes,
      maxDailyStudyMinutes: Math.max(30, Math.min(360, Number(maxDailyStudyMinutes) || 225)),
    };

    if (DEMO_MODE) {
      setDemoPrefs(next);
      setShowPrefs(false);
      setNotice("تم تحديث جدولك اليومي الذكي فورًا.");
      return;
    }

    try {
      await updatePrefsMutation.mutateAsync(next);
      await cloudPlanQuery.refetch();
      setShowPrefs(false);
      setNotice("تم حفظ روتينك اليومي وإعادة توزيع الجدول تلقائيًا.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "تعذر حفظ إعدادات الجدول.");
    }
  };

  if (!DEMO_MODE && cloudPlanQuery.isLoading) {
    return (
      <View style={styles.card}>
        <Text style={styles.muted}>جارٍ توليد خطة المذاكرة الذكية بالساعة...</Text>
      </View>
    );
  }

  if (!plan) return null;

  const visibleBlocks = compact ? plan.blocks.slice(0, 5) : plan.blocks;

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>الجدول المنزلي الذكي بالساعة</Text>
          <Text style={styles.subtitle}>
            يبدأ {plan.studyStartLabel} · النوم {plan.sleepTimeLabel} · {plan.totalPlannedMinutes} / {plan.maxDailyStudyMinutes} دقيقة
          </Text>
        </View>
        {!compact ? (
          <Pressable onPress={openPrefs} style={styles.tuneBtn} accessibilityRole="button">
            <MaterialIcons name="tune" size={16} color={skyText} />
            <Text style={styles.tuneBtnText}>{showPrefs ? "إغلاق" : "تخصيص الروتين"}</Text>
          </Pressable>
        ) : null}
      </View>

      {showPrefs ? (
        <View style={styles.prefsCard}>
          <Text style={styles.prefsTitle}>إعدادات الروتين اليومي ومنع الإرهاق</Text>
          <View style={styles.gridRow}>
            <View style={styles.fieldCol}>
              <Text style={styles.label}>العودة من المدرسة</Text>
              <TextInput value={schoolEndTime} onChangeText={setSchoolEndTime} placeholder="13:30" style={styles.input} textAlign="center" />
            </View>
            <View style={styles.fieldCol}>
              <Text style={styles.label}>الغداء والراحة (د)</Text>
              <TextInput value={lunchRestMinutes} onChangeText={setLunchRestMinutes} keyboardType="numeric" style={styles.input} textAlign="center" />
            </View>
          </View>
          <View style={styles.gridRow}>
            <View style={styles.fieldCol}>
              <Text style={styles.label}>استراحة المساء/الصلاة</Text>
              <TextInput value={eveningBreakStart} onChangeText={setEveningBreakStart} placeholder="18:00" style={styles.input} textAlign="center" />
            </View>
            <View style={styles.fieldCol}>
              <Text style={styles.label}>مدة المساء (د)</Text>
              <TextInput value={eveningBreakMinutes} onChangeText={setEveningBreakMinutes} keyboardType="numeric" style={styles.input} textAlign="center" />
            </View>
          </View>
          <View style={styles.gridRow}>
            <View style={styles.fieldCol}>
              <Text style={styles.label}>موعد النوم</Text>
              <TextInput value={sleepTime} onChangeText={setSleepTime} placeholder="21:30" style={styles.input} textAlign="center" />
            </View>
            <View style={styles.fieldCol}>
              <Text style={styles.label}>حد الجلسة (≤60د)</Text>
              <TextInput value={maxSessionMinutes} onChangeText={setMaxSessionMinutes} keyboardType="numeric" style={styles.input} textAlign="center" />
            </View>
            <View style={styles.fieldCol}>
              <Text style={styles.label}>الحد اليومي (د)</Text>
              <TextInput value={maxDailyStudyMinutes} onChangeText={setMaxDailyStudyMinutes} keyboardType="numeric" style={styles.input} textAlign="center" />
            </View>
          </View>
          <Pressable onPress={() => void savePrefs()} disabled={updatePrefsMutation.isPending} style={styles.saveBtn}>
            <Text style={styles.saveBtnText}>
              {updatePrefsMutation.isPending ? "جارٍ الحفظ..." : "حفظ وإعادة توزيع الجدول"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      {!visibleBlocks.length ? (
        <View style={styles.card}>
          <MaterialIcons name="check-circle-outline" size={22} color={green} />
          <Text style={styles.muted}>لا توجد مهام غير مكتملة لجدولتها اليوم — أحسنت!</Text>
        </View>
      ) : (
        visibleBlocks.map((block) => {
          if (block.kind !== "study") {
            return (
              <View key={block.id} style={styles.breakRow}>
                <MaterialIcons
                  name={block.kind === "evening_break" ? "nights-stay" : "free-breakfast"}
                  size={16}
                  color={skyText}
                />
                <Text style={styles.breakTime}>
                  {block.startLabel} – {block.endLabel}
                </Text>
                <Text style={styles.breakLabel}>
                  {block.label} ({block.durationMinutes} د)
                </Text>
              </View>
            );
          }

          return (
            <View key={block.id} style={styles.blockCard}>
              <View style={[styles.colorBar, { backgroundColor: block.subjectColor || skyText }]} />
              <View style={styles.timeCol}>
                <Text style={styles.timeMain}>{block.startLabel}</Text>
                <Text style={styles.timeSub}>{block.endLabel}</Text>
                <Text style={styles.timeDur}>{block.durationMinutes} د</Text>
              </View>
              <View style={styles.blockCopy}>
                <Text style={styles.blockTitle}>{block.label}</Text>
                <Text style={styles.blockMeta}>
                  {block.subjectName} · {block.category}
                  {block.isTodayLesson ? " · درس اليوم" : ""}
                  {block.isOverdue ? " · متأخرة" : ""}
                </Text>
                {block.lessonTopic ? (
                  <Text style={styles.blockTopic} numberOfLines={1}>
                    الموضوع: {block.lessonTopic}
                  </Text>
                ) : null}
              </View>
              {block.taskId ? (
                <View style={styles.blockActions}>
                  {onStartTaskTimer ? (
                    <Pressable
                      onPress={() => onStartTaskTimer(block.taskId!)}
                      style={styles.playBtn}
                      accessibilityRole="button"
                      accessibilityLabel={`بدء مؤقت ${block.label}`}
                    >
                      <MaterialIcons name="play-arrow" size={18} color="#fff" />
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() => toggleTask(block.taskId!)}
                      style={styles.doneBtn}
                      accessibilityRole="button"
                    >
                      <MaterialIcons name="check" size={16} color={green} />
                    </Pressable>
                  )}
                </View>
              ) : null}
            </View>
          );
        })
      )}

      {plan.overloadPrevented ? (
        <View style={styles.overloadCard}>
          <View style={styles.overloadHeader}>
            <MaterialIcons name="shield" size={18} color={orange} />
            <Text style={styles.overloadTitle}>
              حماية من تكديس المهام: تم ترحيل {plan.deferredTasks.length} مهمة تلقائيًا
            </Text>
          </View>
          {plan.deferredTasks.map((item) => (
            <Text key={item.taskId} style={styles.overloadItem}>
              • {item.title} ({item.subjectName} · {item.remainingMinutes} د) ← {item.suggestedDayLabel}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 14, marginBottom: 16 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 },
  title: { color: ink, fontSize: 16, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  tuneBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#EAF3FF", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  tuneBtnText: { color: skyText, fontSize: 11, fontWeight: "800" },
  prefsCard: { backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#D7E1EC", padding: 13, marginBottom: 10 },
  prefsTitle: { color: navy, fontSize: 13, fontWeight: "900", textAlign: "right", marginBottom: 10 },
  gridRow: { flexDirection: "row", gap: 8, marginBottom: 8 },
  fieldCol: { flex: 1 },
  label: { color: muted, fontSize: 10, fontWeight: "800", textAlign: "right", marginBottom: 4 },
  input: { backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#D7E1EC", borderRadius: 10, paddingVertical: 8, paddingHorizontal: 8, color: ink, fontSize: 12, fontWeight: "700" },
  saveBtn: { backgroundColor: navy, borderRadius: 11, paddingVertical: 11, alignItems: "center", marginTop: 4 },
  saveBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  notice: { color: green, fontSize: 11, fontWeight: "800", textAlign: "right", marginBottom: 8 },
  card: { backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#D7E1EC", padding: 16, alignItems: "center", gap: 6 },
  muted: { color: muted, fontSize: 12, textAlign: "center" },
  breakRow: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#EEF5FF", borderRadius: 11, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 7 },
  breakTime: { color: skyText, fontSize: 11, fontWeight: "800" },
  breakLabel: { flex: 1, color: navy, fontSize: 11, fontWeight: "700", textAlign: "right" },
  blockCard: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 15, borderWidth: 1, borderColor: "#D7E1EC", padding: 11, marginBottom: 8, gap: 10 },
  colorBar: { width: 4, alignSelf: "stretch", borderRadius: 99 },
  timeCol: { width: 64, alignItems: "center" },
  timeMain: { color: navy, fontSize: 11, fontWeight: "900" },
  timeSub: { color: muted, fontSize: 10, marginTop: 1 },
  timeDur: { color: skyText, fontSize: 10, fontWeight: "800", marginTop: 2 },
  blockCopy: { flex: 1 },
  blockTitle: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" },
  blockMeta: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  blockTopic: { color: skyText, fontSize: 11, fontWeight: "700", textAlign: "right", marginTop: 3 },
  blockActions: { justifyContent: "center" },
  playBtn: { width: 34, height: 34, borderRadius: 10, backgroundColor: navy, alignItems: "center", justifyContent: "center" },
  doneBtn: { width: 34, height: 34, borderRadius: 10, backgroundColor: "#E7F8F0", borderWidth: 1, borderColor: "#B7E4CE", alignItems: "center", justifyContent: "center" },
  overloadCard: { backgroundColor: "#FFF7ED", borderWidth: 1, borderColor: "#FED7AA", borderRadius: 14, padding: 12, marginTop: 6 },
  overloadHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  overloadTitle: { color: orange, fontSize: 12, fontWeight: "900", flex: 1, textAlign: "right" },
  overloadItem: { color: red, fontSize: 11, fontWeight: "700", textAlign: "right", marginTop: 3 },
});
