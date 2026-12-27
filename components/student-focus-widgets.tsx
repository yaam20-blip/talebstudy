import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import type { OfflineStudyPack } from "@/lib/offline-study-pack";
import type { StudentBadge, StudyStreakSummary, UpcomingExamReadiness } from "@/shared/student-focus";

const deepNavy = "#0A1E38";
const navy = "#0D2747";
const sky = "#1D5FAF";
const gold = "#F5C451";
const green = "#16865A";
const amber = "#B54708";
const red = "#B42318";
const muted = "#52657D";

const POMODORO_PRESETS = [
  { id: "classic", label: "25 / 5 د", focusMin: 25, breakMin: 5 },
  { id: "deep", label: "45 / 10 د", focusMin: 45, breakMin: 10 },
  { id: "sprint", label: "15 / 3 د", focusMin: 15, breakMin: 3 },
] as const;

function formatClock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const m = String(Math.floor(s / 60)).padStart(2, "0");
  const r = String(s % 60).padStart(2, "0");
  return `${m}:${r}`;
}

export function StudentPomodoroModal({
  visible,
  taskTitle,
  subjectName,
  onClose,
  onCompleteSession,
}: {
  visible: boolean;
  taskTitle: string;
  subjectName: string;
  onClose: () => void;
  onCompleteSession: (focusedSeconds: number, markCompleted: boolean) => void;
}) {
  const [presetIdx, setPresetIdx] = useState(0);
  const [timer, setTimer] = useState<{
    phase: "focus" | "break";
    running: boolean;
    remainingSec: number;
    focusedTotalSec: number;
    roundsDone: number;
  }>({
    phase: "focus",
    running: false,
    remainingSec: POMODORO_PRESETS[0].focusMin * 60,
    focusedTotalSec: 0,
    roundsDone: 0,
  });

  const { phase, running, remainingSec, focusedTotalSec, roundsDone } = timer;
  const setRunning = (next: boolean | ((prev: boolean) => boolean)) =>
    setTimer((t) => ({ ...t, running: typeof next === "function" ? next(t.running) : next }));

  const preset = POMODORO_PRESETS[presetIdx];

  useEffect(() => {
    if (!visible || !running) return;
    const id = setInterval(() => {
      setTimer((t) => {
        const nextFocused = t.phase === "focus" ? t.focusedTotalSec + 1 : t.focusedTotalSec;
        if (t.remainingSec <= 1) {
          if (t.phase === "focus") {
            return {
              phase: "break",
              running: false,
              remainingSec: preset.breakMin * 60,
              focusedTotalSec: nextFocused,
              roundsDone: t.roundsDone + 1,
            };
          }
          return {
            ...t,
            phase: "focus",
            running: false,
            remainingSec: preset.focusMin * 60,
            focusedTotalSec: nextFocused,
          };
        }
        return {
          ...t,
          remainingSec: t.remainingSec - 1,
          focusedTotalSec: nextFocused,
        };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [preset.breakMin, preset.focusMin, running, visible]);

  const selectPreset = (idx: number) => {
    setPresetIdx(idx);
    setTimer((t) => ({
      ...t,
      running: false,
      phase: "focus",
      remainingSec: POMODORO_PRESETS[idx].focusMin * 60,
    }));
  };

  const handleFinish = (markCompleted: boolean) => {
    const saved = focusedTotalSec;
    setTimer((t) => ({ ...t, running: false, focusedTotalSec: 0 }));
    onCompleteSession(saved, markCompleted);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.focusSheet}>
          <View style={styles.focusHeader}>
            <Pressable onPress={onClose} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="إغلاق وضع التركيز">
              <MaterialIcons name="close" size={20} color="#CFE2FF" />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={styles.focusEyebrow}>وضع التركيز العميق · Pomodoro</Text>
              <Text style={styles.focusTaskTitle} numberOfLines={1}>{taskTitle}</Text>
              <Text style={styles.focusSub}>{subjectName} · جولات مكتملة: {roundsDone}</Text>
            </View>
          </View>

          <View style={styles.presetsRow}>
            {POMODORO_PRESETS.map((p, idx) => (
              <Pressable
                key={p.id}
                onPress={() => selectPreset(idx)}
                style={[styles.presetChip, presetIdx === idx && styles.presetChipActive]}
              >
                <Text style={[styles.presetText, presetIdx === idx && styles.presetTextActive]}>
                  {p.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={[styles.clockRing, phase === "break" && { borderColor: "#34D399" }]}>
            <Text style={styles.phaseTag}>
              {phase === "focus" ? "وقت المذاكرة المركّزة" : "استراحة قصيرة مريحة"}
            </Text>
            <Text style={styles.clockDigits}>{formatClock(remainingSec)}</Text>
            <Text style={styles.clockMeta}>
              الوقت المركّز المسجّل: {Math.floor(focusedTotalSec / 60)} د {focusedTotalSec % 60} ث
            </Text>
          </View>

          <View style={styles.focusBtnsRow}>
            <Pressable
              onPress={() => setRunning((r) => !r)}
              style={[styles.goldActionBtn, { flex: 1 }]}
              accessibilityRole="button"
            >
              <MaterialIcons name={running ? "pause" : "play-arrow"} size={20} color={deepNavy} />
              <Text style={styles.goldActionText}>{running ? "إيقاف مؤقت" : "بدء التركيز"}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setTimer((t) => {
                  const nextPhase = t.phase === "focus" ? "break" : "focus";
                  return {
                    ...t,
                    running: false,
                    phase: nextPhase,
                    remainingSec: (nextPhase === "focus" ? preset.focusMin : preset.breakMin) * 60,
                  };
                });
              }}
              style={styles.ghostBtn}
              accessibilityRole="button"
            >
              <Text style={styles.ghostBtnText}>{phase === "focus" ? "بدء استراحة" : "عودة للمذاكرة"}</Text>
            </Pressable>
          </View>

          <View style={styles.focusBtnsRow}>
            <Pressable
              onPress={() => handleFinish(false)}
              style={[styles.ghostBtn, { flex: 1 }]}
              accessibilityRole="button"
            >
              <Text style={styles.ghostBtnText}>حفظ الوقت وإغلاق</Text>
            </Pressable>
            <Pressable
              onPress={() => handleFinish(true)}
              style={[styles.completeFocusBtn, { flex: 1 }]}
              accessibilityRole="button"
            >
              <MaterialIcons name="check-circle" size={18} color="#FFFFFF" />
              <Text style={styles.completeFocusText}>إتمام المهمة وحفظ الوقت</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function StudentStreakAndReadinessCard({
  streak,
  badges,
  examReadiness,
}: {
  streak: StudyStreakSummary;
  badges: StudentBadge[];
  examReadiness: UpcomingExamReadiness | null;
}) {
  const router = useRouter();
  const earnedBadges = badges.filter((b) => b.earned);

  return (
    <View style={styles.widgetCard}>
      {/* سلسلة الالتزام والشارات */}
      <View style={styles.streakRow}>
        <View style={styles.streakFireBox}>
          <MaterialIcons name="local-fire-department" size={24} color="#D97706" />
          <Text style={styles.streakCount}>{streak.streakDays}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.widgetTitle}>
            {streak.streakDays > 0
              ? `سلسلة التزامك: ${streak.streakDays} ${streak.streakDays === 1 ? "يوم" : "أيام"} متواصلة`
              : "ابدأ سلسلة التزامك اليوم"}
          </Text>
          <Text style={styles.widgetSub}>
            أنجزت {streak.completedTotal} مهمة إجمالاً · {earnedBadges.length} من {badges.length} شارات مكتسبة
          </Text>
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.badgesRow}>
        {badges.map((b) => (
          <View
            key={b.id}
            style={[
              styles.badgeChip,
              b.earned
                ? { backgroundColor: `${b.color}16`, borderColor: `${b.color}55` }
                : styles.badgeChipLocked,
            ]}
          >
            <MaterialIcons
              name={b.icon as keyof typeof MaterialIcons.glyphMap}
              size={14}
              color={b.earned ? b.color : "#94A3B8"}
            />
            <Text style={[styles.badgeChipText, b.earned ? { color: b.color } : { color: "#94A3B8" }]}>
              {b.title}
            </Text>
          </View>
        ))}
      </ScrollView>

      {/* العد التنازلي للاختبار القادم ومؤشر الجاهزية */}
      {examReadiness ? (
        <View style={styles.examBox}>
          <View style={styles.examHead}>
            <View style={styles.daysBadge}>
              <Text style={styles.daysBadgeText}>
                {examReadiness.daysRemaining === 0
                  ? "اليوم!"
                  : examReadiness.daysRemaining === 1
                    ? "غداً"
                    : `بعد ${examReadiness.daysRemaining} أيام`}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.examTitle} numberOfLines={1}>
                الاختبار القادم: {examReadiness.title}
              </Text>
              <Text style={styles.examSub}>
                {examReadiness.subjectName} · الجاهزية {examReadiness.readinessPercent}% ({examReadiness.relatedTasksCompleted}/{examReadiness.relatedTasksTotal} مهام)
              </Text>
            </View>
          </View>
          <View style={styles.readinessTrack}>
            <View
              style={[
                styles.readinessFill,
                {
                  width: `${Math.max(examReadiness.readinessPercent, 6)}%`,
                  backgroundColor: examReadiness.readinessPercent >= 75 ? green : amber,
                },
              ]}
            />
          </View>
          <Pressable
            onPress={() =>
              router.push(
                `/ai-tutor?service=review&subjectName=${encodeURIComponent(examReadiness.subjectName)}&lessonTitle=${encodeURIComponent(examReadiness.nextLessonToReview || examReadiness.title)}` as Href,
              )
            }
            style={styles.examCta}
            accessibilityRole="button"
          >
            <MaterialIcons name="auto-awesome" size={15} color={navy} />
            <Text style={styles.examCtaText}>راجع للاختبار الآن مع المعلم الذكي</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export function StudentMistakeNotebookCard({
  confirmedWeakTopics,
  watchTopics,
  masteredCount,
}: {
  confirmedWeakTopics: { topic: string; occurrences: number }[];
  watchTopics: { topic: string; occurrences: number }[];
  masteredCount: number;
}) {
  const router = useRouter();
  const hasItems = confirmedWeakTopics.length > 0 || watchTopics.length > 0;

  return (
    <View style={styles.widgetCard}>
      <View style={styles.notebookHead}>
        <View style={styles.notebookIcon}>
          <MaterialIcons name="menu-book" size={20} color={red} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.widgetTitle}>دفتر الأخطاء والمراجعة العلاجية</Text>
          <Text style={styles.widgetSub}>
            يجمع تلقائياً الموضوعات التي أخطأت فيها بالاختبارات أو المعلم الذكي · دروس متقنة: {masteredCount}
          </Text>
        </View>
      </View>

      {!hasItems ? (
        <View style={styles.cleanNotebook}>
          <MaterialIcons name="check-circle-outline" size={20} color={green} />
          <Text style={styles.cleanNotebookText}>
            دفتر أخطائك نظيف حالياً! كل سؤال تخطئ فيه مستقبلاً في الاختبارات سيُحفظ هنا تلقائياً لمراجعته قبل الامتحان.
          </Text>
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          {confirmedWeakTopics.slice(0, 4).map((item) => (
            <View key={item.topic} style={styles.mistakeRow}>
              <Pressable
                onPress={() =>
                  router.push(`/ai-tutor?service=mastery_loop&lessonTitle=${encodeURIComponent(item.topic)}` as Href)
                }
                style={styles.practicePill}
              >
                <Text style={styles.practicePillText}>أتقنها الآن</Text>
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={styles.mistakeTitle} numberOfLines={1}>{item.topic}</Text>
                <Text style={styles.mistakeMeta}>تكرر الخطأ {item.occurrences} مرات · أولوية مراجعة</Text>
              </View>
            </View>
          ))}
          {watchTopics.slice(0, 2).map((item) => (
            <View key={item.topic} style={[styles.mistakeRow, { backgroundColor: "#FFFBEB", borderColor: "#FDE68A" }]}>
              <Pressable
                onPress={() =>
                  router.push(`/ai-tutor?service=explain&lessonTitle=${encodeURIComponent(item.topic)}` as Href)
                }
                style={[styles.practicePill, { backgroundColor: "#FEF3C7" }]}
              >
                <Text style={[styles.practicePillText, { color: amber }]}>راجعها</Text>
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={styles.mistakeTitle} numberOfLines={1}>{item.topic}</Text>
                <Text style={[styles.mistakeMeta, { color: amber }]}>خطأ واحد حديث — يُنصح بمراجعة سريعة</Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

export function StudentEveningWrapUpCard({
  completedCount,
  remainingCount,
  studiedMinutesToday,
  tomorrowDateKey,
  busy,
  statusMessage,
  onDeferRemainingToTomorrow,
}: {
  completedCount: number;
  remainingCount: number;
  studiedMinutesToday: number;
  tomorrowDateKey: string;
  busy: boolean;
  statusMessage: string | null;
  onDeferRemainingToTomorrow: () => void;
}) {
  return (
    <View style={styles.eveningCard}>
      <View style={styles.eveningHead}>
        <View style={styles.eveningIcon}>
          <MaterialIcons name="nights-stay" size={20} color={gold} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.eveningTitle}>مراجعة نهاية اليوم</Text>
          <Text style={styles.eveningSub}>
            أنجزت {completedCount} مهمة ({studiedMinutesToday} دقيقة) · متبقٍ {remainingCount} مهمة
          </Text>
        </View>
      </View>

      {remainingCount > 0 ? (
        <Pressable
          onPress={onDeferRemainingToTomorrow}
          disabled={busy}
          style={[styles.eveningBtn, busy && { opacity: 0.65 }]}
          accessibilityRole="button"
        >
          <MaterialIcons name="event-repeat" size={16} color={deepNavy} />
          <Text style={styles.eveningBtnText}>
            {busy
              ? "جارٍ ترحيل المهام..."
              : `ترحيل المهام المتبقية (${remainingCount}) إلى الغد (${tomorrowDateKey})`}
          </Text>
        </Pressable>
      ) : (
        <View style={styles.eveningDonePill}>
          <MaterialIcons name="verified" size={16} color="#34D399" />
          <Text style={styles.eveningDoneText}>يوم مكتمل! لا توجد مهام متبقية للترحيل</Text>
        </View>
      )}
      <Text style={styles.eveningNote}>
        لا يغيّر الترحيل الموعد الرسمي للمعلم، بل ينظّم خطتك المنزلية الشخصية فقط.
      </Text>
      {statusMessage ? <Text style={styles.eveningStatus}>{statusMessage}</Text> : null}
    </View>
  );
}

export function StudentOfflinePackCard({
  pack,
  isOfflineMode = false,
  refreshing = false,
  onRefresh,
}: {
  pack: OfflineStudyPack | null;
  isOfflineMode?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const [expanded, setExpanded] = useState(isOfflineMode);

  const savedLabel = pack?.savedAtIso
    ? (() => {
        try {
          return new Intl.DateTimeFormat("ar-SA", {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }).format(new Date(pack.savedAtIso));
        } catch {
          return pack.savedAtIso.slice(0, 16).replace("T", " ");
        }
      })()
    : null;

  return (
    <View style={[styles.widgetCard, isOfflineMode && styles.offlineBannerCard]}>
      <View style={styles.offlineHead}>
        <View style={[styles.offlineIcon, isOfflineMode && { backgroundColor: "#FEF3C7" }]}>
          <MaterialIcons
            name={isOfflineMode ? "cloud-off" : "download-done"}
            size={20}
            color={isOfflineMode ? amber : sky}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.widgetTitle}>
            {isOfflineMode ? "وضع عدم الاتصال — حقيبة المذاكرة المحفوظة" : "حقيبة المذاكرة دون اتصال"}
          </Text>
          <Text style={styles.widgetSub}>
            {pack
              ? `محفوظة: ${pack.taskCount} مهام · ${pack.subjectCount} مواد${savedLabel ? ` · آخر تحديث ${savedLabel}` : ""}`
              : "لم تُحفظ نسخة محلية بعد — ستُحفظ تلقائياً عند توفر الاتصال"}
          </Text>
        </View>
      </View>

      <View style={styles.offlineActions}>
        {onRefresh ? (
          <Pressable
            onPress={onRefresh}
            disabled={refreshing}
            style={[styles.offlineBtn, refreshing && { opacity: 0.65 }]}
            accessibilityRole="button"
          >
            <MaterialIcons name="sync" size={15} color="#FFFFFF" />
            <Text style={styles.offlineBtnText}>{refreshing ? "جارٍ الحفظ..." : "تحديث الحقيبة الآن"}</Text>
          </Pressable>
        ) : null}
        {pack && pack.tasks.length > 0 ? (
          <Pressable
            onPress={() => setExpanded((v) => !v)}
            style={styles.offlineGhostBtn}
            accessibilityRole="button"
          >
            <Text style={styles.offlineGhostText}>
              {expanded ? "إخفاء القائمة المحفوظة" : `عرض المهام (${pack.tasks.length})`}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {expanded && pack && pack.tasks.length > 0 ? (
        <View style={{ gap: 7, marginTop: 4 }}>
          {pack.tasks.slice(0, 12).map((t) => (
            <View key={t.id} style={styles.offlineTaskRow}>
              <Text
                style={[
                  styles.offlineTaskStatus,
                  t.status === "completed" ? { color: green } : { color: amber },
                ]}
              >
                {t.status === "completed" ? "مكتملة" : "متبقية"}
              </Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.offlineTaskTitle} numberOfLines={1}>
                  {t.title}
                </Text>
                <Text style={styles.offlineTaskMeta} numberOfLines={1}>
                  {t.subjectName} · {t.type} · {t.day} ({t.time})
                </Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(6, 17, 34, 0.86)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  focusSheet: {
    width: "100%",
    maxWidth: 500,
    backgroundColor: deepNavy,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(245, 196, 81, 0.4)",
    padding: 22,
    gap: 18,
  },
  focusHeader: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  focusEyebrow: { color: gold, fontSize: 11, fontWeight: "800", textAlign: "right" },
  focusTaskTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "900", textAlign: "right", marginTop: 2 },
  focusSub: { color: "#AFC9E8", fontSize: 12, textAlign: "right", marginTop: 2 },
  presetsRow: { flexDirection: "row", gap: 8, justifyContent: "center" },
  presetChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  presetChipActive: { backgroundColor: gold, borderColor: gold },
  presetText: { color: "#CFE2FF", fontSize: 12, fontWeight: "800" },
  presetTextActive: { color: deepNavy },
  clockRing: {
    alignSelf: "center",
    width: 224,
    height: 224,
    borderRadius: 112,
    borderWidth: 8,
    borderColor: gold,
    backgroundColor: "#10294B",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    padding: 16,
  },
  phaseTag: { color: "#B8D3F4", fontSize: 11, fontWeight: "800" },
  clockDigits: { color: "#FFFFFF", fontSize: 44, fontWeight: "900" },
  clockMeta: { color: "#9CC0E8", fontSize: 11, fontWeight: "700", textAlign: "center" },
  focusBtnsRow: { flexDirection: "row", gap: 10 },
  goldActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: gold,
    borderRadius: 13,
    paddingVertical: 13,
  },
  goldActionText: { color: deepNavy, fontSize: 14, fontWeight: "900" },
  ghostBtn: {
    borderRadius: 13,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  ghostBtnText: { color: "#E2EEFD", fontSize: 12, fontWeight: "800" },
  completeFocusBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: green,
    borderRadius: 13,
    paddingVertical: 12,
  },
  completeFocusText: { color: "#FFFFFF", fontSize: 12, fontWeight: "900" },

  widgetCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#DCE6F2",
    padding: 15,
    gap: 12,
    marginBottom: 14,
    ...(Platform.OS === "web" ? ({ boxShadow: "0 6px 18px rgba(13,39,71,0.04)" } as object) : {}),
  },
  streakRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  streakFireBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    backgroundColor: "#FFF7ED",
    borderWidth: 1,
    borderColor: "#FED7AA",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  streakCount: { color: "#C2410C", fontSize: 18, fontWeight: "900" },
  widgetTitle: { color: navy, fontSize: 14, fontWeight: "900", textAlign: "right" },
  widgetSub: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2, lineHeight: 17 },
  badgesRow: { gap: 7, paddingVertical: 2 },
  badgeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  badgeChipLocked: { backgroundColor: "#F8FAFC", borderColor: "#E2E8F0" },
  badgeChipText: { fontSize: 11, fontWeight: "800" },
  examBox: {
    backgroundColor: "#F8FBFF",
    borderWidth: 1,
    borderColor: "#D6E5F7",
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  examHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  daysBadge: {
    backgroundColor: navy,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  daysBadgeText: { color: gold, fontSize: 11, fontWeight: "900" },
  examTitle: { color: navy, fontSize: 13, fontWeight: "900", textAlign: "right" },
  examSub: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  readinessTrack: { height: 7, borderRadius: 99, backgroundColor: "#DCE8F6", overflow: "hidden" },
  readinessFill: { height: 7, borderRadius: 99 },
  examCta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#FFF8E1",
    borderWidth: 1,
    borderColor: gold,
    borderRadius: 10,
    paddingVertical: 8,
  },
  examCtaText: { color: navy, fontSize: 12, fontWeight: "900" },
  notebookHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  notebookIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "#FEF2F2",
    alignItems: "center",
    justifyContent: "center",
  },
  cleanNotebook: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#ECFDF5",
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: "#A7F3D0",
  },
  cleanNotebookText: { flex: 1, color: "#065F46", fontSize: 12, fontWeight: "700", textAlign: "right", lineHeight: 18 },
  mistakeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 12,
    padding: 10,
  },
  mistakeTitle: { color: navy, fontSize: 13, fontWeight: "800", textAlign: "right" },
  mistakeMeta: { color: red, fontSize: 11, fontWeight: "700", textAlign: "right", marginTop: 2 },
  practicePill: {
    backgroundColor: sky,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  practicePillText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  eveningCard: {
    backgroundColor: deepNavy,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(245, 196, 81, 0.35)",
    padding: 15,
    gap: 10,
    marginBottom: 14,
  },
  eveningHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  eveningIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "rgba(245, 196, 81, 0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  eveningTitle: { color: "#FFFFFF", fontSize: 14, fontWeight: "900", textAlign: "right" },
  eveningSub: { color: "#CFE2FF", fontSize: 11, textAlign: "right", marginTop: 2 },
  eveningBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: gold,
    borderRadius: 11,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  eveningBtnText: { color: deepNavy, fontSize: 12, fontWeight: "900" },
  eveningDonePill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "rgba(52, 211, 153, 0.14)",
    borderRadius: 10,
    paddingVertical: 8,
  },
  eveningDoneText: { color: "#6EE7B7", fontSize: 12, fontWeight: "800" },
  eveningNote: { color: "#9CC0E8", fontSize: 10, textAlign: "right" },
  eveningStatus: { color: gold, fontSize: 11, fontWeight: "800", textAlign: "right" },
  offlineBannerCard: { backgroundColor: "#FFFBEB", borderColor: "#FCD34D" },
  offlineHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  offlineIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "#EAF3FF",
    alignItems: "center",
    justifyContent: "center",
  },
  offlineActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  offlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: navy,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  offlineBtnText: { color: "#FFFFFF", fontSize: 11, fontWeight: "800" },
  offlineGhostBtn: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  offlineGhostText: { color: navy, fontSize: 11, fontWeight: "800" },
  offlineTaskRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    padding: 9,
  },
  offlineTaskTitle: { color: navy, fontSize: 12, fontWeight: "800", textAlign: "right" },
  offlineTaskMeta: { color: muted, fontSize: 10, textAlign: "right", marginTop: 2 },
  offlineTaskStatus: { fontSize: 10, fontWeight: "900" },
});
