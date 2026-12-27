import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import {
  ARABIC_WEEKDAYS,
  ATTENDANCE_STATUS_LABELS,
  HOMEWORK_CATEGORIES,
  LESSON_STATUS_LABELS,
  REVIEW_ACTIVITY_LABELS,
  formatLessonMetaLabel,
  type HomeworkCategory,
  type LessonStatus,
  type ReviewActivityType,
} from "@/shared/learning";
import {
  LESSON_EXECUTION_STATES,
  type LessonExecutionState,
} from "@/shared/teacher-dashboard";
import { pickAndUploadWebFile, resolveAttachmentHref } from "@/lib/uploads";
import { trpc } from "@/lib/trpc";
import type { StudyTask } from "@/lib/study-store";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

export type TimetableSlotView = {
  slotId: string;
  schoolId: string;
  classId: string;
  className: string;
  grade: string | null;
  section: string | null;
  semester: string | null;
  subjectId: string;
  subjectName: string;
  subjectColor: string | null;
  teacherId: string;
  teacherName: string;
  dayOfWeek: number;
  periodNumber: number;
  startTime: string;
  endTime: string;
  room: string | null;
  lessonDate: string;
  lessonRecordId: string | null;
  status: LessonStatus;
  executionState?: LessonExecutionState;
  teacherNotes?: string | null;
  attachmentUrl?: string | null;
  isCurrentPeriod: boolean;
  isNextPeriod: boolean;
  unitNumber?: string | null;
  unitName: string | null;
  lessonNumber?: string | null;
  lessonTitle: string | null;
  lessonTopic: string | null;
  pagesRef: string | null;
  keyPoints: string[];
  homeworkInstructions: string | null;
  homeworkCategory: HomeworkCategory;
  homeworkPriority: string;
  homeworkEstimatedMinutes: number;
  approvedAt: string | null;
  generatedTaskId: string | null;
};

function periodStatusColor(status: LessonStatus) {
  if (status === "completed") return green;
  if (status === "in_progress") return orange;
  if (status === "cancelled") return red;
  return muted;
}

function periodStatusBg(status: LessonStatus) {
  if (status === "completed") return "#E7F8F0";
  if (status === "in_progress") return "#FFF4E5";
  if (status === "cancelled") return "#FFF1F2";
  return "#EEF3F9";
}

/* ============================================================================
 * 1. بطاقة جدول الحصص المدرسي اليومي (للطالب والمعلم والإدارة)
 * ========================================================================== */

export function TodayTimetableCard({
  title,
  selectedDay,
  onSelectDay,
  slots,
  loading,
  selectedSlotId,
  onSelectSlot,
  actionHint,
}: {
  title: string;
  selectedDay: number;
  onSelectDay: (dayOfWeek: number) => void;
  slots: TimetableSlotView[];
  loading: boolean;
  selectedSlotId?: string | null;
  onSelectSlot?: (slot: TimetableSlotView) => void;
  actionHint?: string;
}) {
  return (
    <View style={styles.sectionWrap}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{title}</Text>
        <Text style={styles.sectionSub}>{slots.length} حصص</Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayRow}>
        {ARABIC_WEEKDAYS.slice(0, 5).map((day) => (
          <Pressable
            key={day.dayOfWeek}
            onPress={() => onSelectDay(day.dayOfWeek)}
            style={[styles.dayChip, selectedDay === day.dayOfWeek && styles.dayChipActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: selectedDay === day.dayOfWeek }}
          >
            <Text style={[styles.dayChipText, selectedDay === day.dayOfWeek && styles.dayChipTextActive]}>
              {day.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {loading ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>جارٍ تحميل جدول الحصص...</Text>
        </View>
      ) : !slots.length ? (
        <View style={styles.emptyCard}>
          <MaterialIcons name="event-note" size={22} color={skyText} />
          <Text style={styles.emptyText}>لا توجد حصص مجدولة لهذا اليوم بعد.</Text>
        </View>
      ) : (
        slots.map((slot) => {
          const isSelected = selectedSlotId === slot.slotId;
          const color = periodStatusColor(slot.status);
          const bg = periodStatusBg(slot.status);
          return (
            <Pressable
              key={slot.slotId}
              onPress={onSelectSlot ? () => onSelectSlot(slot) : undefined}
              style={[
                styles.slotCard,
                slot.isCurrentPeriod && styles.slotCardCurrent,
                isSelected && styles.slotCardSelected,
              ]}
            >
              <View style={styles.slotTop}>
                <View style={styles.periodBadge}>
                  <Text style={styles.periodNum}>ح{slot.periodNumber}</Text>
                  <Text style={styles.periodTime}>{slot.startTime}–{slot.endTime}</Text>
                </View>
                <View style={styles.slotCopy}>
                  <View style={styles.slotTitleRow}>
                    <Text style={styles.slotSubject}>{slot.subjectName}</Text>
                    {slot.isCurrentPeriod ? (
                      <View style={[styles.livePill, { backgroundColor: "#FFF4E5" }]}>
                        <Text style={[styles.livePillText, { color: orange }]}>الحصة الحالية</Text>
                      </View>
                    ) : slot.isNextPeriod ? (
                      <View style={[styles.livePill, { backgroundColor: "#EAF3FF" }]}>
                        <Text style={[styles.livePillText, { color: skyText }]}>القادمة</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.slotMeta}>
                    {slot.teacherName} · {slot.className}
                    {slot.section ? ` (${slot.section})` : ""}
                    {slot.room ? ` · ${slot.room}` : ""}
                  </Text>
                  {slot.lessonTitle || slot.unitNumber || slot.lessonNumber ? (
                    <Text style={styles.slotLesson} numberOfLines={2}>
                      {formatLessonMetaLabel({
                        unitNumber: slot.unitNumber,
                        unitName: slot.unitName,
                        lessonNumber: slot.lessonNumber,
                        lessonTitle: slot.lessonTitle,
                      }) || `الدرس: ${slot.lessonTitle}`}
                      {slot.lessonTopic ? ` — ${slot.lessonTopic}` : ""}
                    </Text>
                  ) : (
                    <Text style={styles.slotNoLesson}>
                      {actionHint ?? "لم يُعتمد موضوع الدرس لهذه الحصة بعد"}
                    </Text>
                  )}
                </View>
                <View style={[styles.statusBadge, { backgroundColor: bg }]}>
                  <Text style={[styles.statusBadgeText, { color }]}>
                    {LESSON_STATUS_LABELS[slot.status]}
                  </Text>
                </View>
              </View>
              {slot.approvedAt ? (
                <View style={styles.approvedStrip}>
                  <MaterialIcons name="auto-awesome" size={14} color={green} />
                  <Text style={styles.approvedStripText}>
                    تم اعتماد الدرس وإنشاء المهمة المنزلية التلقائية للطلاب
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })
      )}
    </View>
  );
}

/* ============================================================================
 * 2. نموذج المعلم لتسجيل الدرس واعتماده + مراجعة أنشطة الدرس التلقائية
 * ========================================================================== */

export function LessonApprovalPanel({
  slot,
  onSuccess,
}: {
  slot: TimetableSlotView;
  onSuccess: () => Promise<void> | void;
}) {
  const [unitNumber, setUnitNumber] = useState(slot.unitNumber ?? "");
  const [unitName, setUnitName] = useState(slot.unitName ?? "");
  const [lessonNumber, setLessonNumber] = useState(slot.lessonNumber ?? "");
  const [lessonTitle, setLessonTitle] = useState(slot.lessonTitle ?? "");
  const [lessonTopic, setLessonTopic] = useState(slot.lessonTopic ?? "");
  const [pagesRef, setPagesRef] = useState(slot.pagesRef ?? "");
  const [keyPointsText, setKeyPointsText] = useState((slot.keyPoints ?? []).join("\n"));
  const [instructions, setInstructions] = useState(slot.homeworkInstructions ?? "");
  const [category, setCategory] = useState<HomeworkCategory>(slot.homeworkCategory ?? "مراجعة درس");
  const [priority, setPriority] = useState<"عالية" | "متوسطة" | "منخفضة">(
    slot.homeworkPriority === "عالية" || slot.homeworkPriority === "منخفضة"
      ? slot.homeworkPriority
      : "متوسطة",
  );
  const [estimatedMinutes, setEstimatedMinutes] = useState(String(slot.homeworkEstimatedMinutes ?? 30));
  const [executionState, setExecutionState] = useState<LessonExecutionState>(
    slot.executionState ?? (slot.approvedAt ? "fully_taught" : "fully_taught"),
  );
  const [teacherNotes, setTeacherNotes] = useState(slot.teacherNotes ?? "");
  const [attachmentUrl, setAttachmentUrl] = useState(slot.attachmentUrl ?? "");
  const [uploading, setUploading] = useState(false);
  const [cumulativeReview, setCumulativeReview] = useState(true);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [activeLessonRecordId, setActiveLessonRecordId] = useState<string | null>(slot.lessonRecordId);

  const approveMutation = trpc.learning.recordAndApproveLesson.useMutation();
  const activitiesQuery = trpc.learning.reviewActivities.useQuery(
    { lessonRecordId: activeLessonRecordId! },
    { enabled: Boolean(activeLessonRecordId), retry: false },
  );
  const toggleActivityMutation = trpc.learning.setReviewActivityApproval.useMutation();

  const submit = async (approve: boolean) => {
    if (lessonTitle.trim().length < 2 || lessonTopic.trim().length < 2) {
      setFeedbackMsg("يرجى إدخال عنوان الدرس وموضوع الدرس المشروح أولاً.");
      return;
    }
    setFeedbackMsg(null);
    try {
      const keyPoints = keyPointsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const res = await approveMutation.mutateAsync({
        slotId: slot.slotId,
        lessonDate: slot.lessonDate,
        unitNumber: unitNumber.trim() || null,
        unitName: unitName.trim() || null,
        lessonNumber: lessonNumber.trim() || null,
        lessonTitle: lessonTitle.trim(),
        lessonTopic: lessonTopic.trim(),
        pagesRef: pagesRef.trim() || null,
        keyPoints,
        homeworkInstructions: instructions.trim() || null,
        homeworkCategory: category,
        homeworkPriority: priority,
        homeworkEstimatedMinutes: Math.max(5, Math.min(300, Number(estimatedMinutes) || 30)),
        executionState,
        teacherNotes: teacherNotes.trim() || null,
        attachmentUrl: attachmentUrl.trim() || null,
        approve,
        autoApproveActivities: true,
        enableCumulativeReview: cumulativeReview,
      });
      setActiveLessonRecordId(res.lessonRecordId);
      setFeedbackMsg(
        approve
          ? `تم اعتماد الدرس وإنشاء المهمة المنزلية لـ ${res.assignedStudentCount} طالب مع ${res.reviewActivityCount} أنشطة مراجعة${res.cumulativeTaskIds.length ? ` و${res.cumulativeTaskIds.length} مهام مراجعة تراكمية` : ""}.`
          : "تم حفظ مسودة الدرس (لن تُنشأ المهمة المنزلية حتى تضغط اعتماد الدرس).",
      );
      await Promise.all([onSuccess(), activitiesQuery.refetch()]);
    } catch (error) {
      setFeedbackMsg(error instanceof Error ? error.message : "تعذر حفظ واعتماد الدرس.");
    }
  };

  return (
    <View style={styles.formCard}>
      <Text style={styles.formTitle}>
        تسجيل درس حصة {slot.subjectName} — {slot.className}
        {slot.section ? ` (${slot.section})` : ""}
      </Text>
      <Text style={styles.formHint}>
        لا تُنشأ المهمة المنزلية للطلاب تلقائياً إلا بعد تسجيل محتوى الدرس والضغط على «اعتماد الدرس».
      </Text>

      <View style={styles.inlineRow}>
        <TextInput value={unitNumber} onChangeText={setUnitNumber} placeholder="رقم الوحدة (مثال: 1)" placeholderTextColor={muted} style={[styles.input, { flex: 1 }]} textAlign="right" />
        <TextInput value={lessonNumber} onChangeText={setLessonNumber} placeholder="رقم الدرس (مثال: 3)" placeholderTextColor={muted} style={[styles.input, { flex: 1 }]} textAlign="right" />
      </View>
      <TextInput value={unitName} onChangeText={setUnitName} placeholder="اسم الوحدة الدراسية (مثال: أجهزة جسم الإنسان)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
      <TextInput value={lessonTitle} onChangeText={setLessonTitle} placeholder="اسم الدرس (مثال: الجهاز الهضمي)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
      <TextInput value={lessonTopic} onChangeText={setLessonTopic} placeholder="موضوع الدرس المشروح (مثال: الأجزاء الرئيسية للجهاز الهضمي)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
      <TextInput value={pagesRef} onChangeText={setPagesRef} placeholder="الصفحات المدروسة (مثال: ص 42 - 46)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
      <TextInput
        value={keyPointsText}
        onChangeText={setKeyPointsText}
        placeholder={"النقاط والمصطلحات الأساسية (سطر لكل مصطلح لتوليد أسئلة مراجعة مرتبطة بالدرس)"}
        placeholderTextColor={muted}
        multiline
        style={[styles.input, { minHeight: 70, textAlignVertical: "top" }]}
        textAlign="right"
      />
      <TextInput
        value={instructions}
        onChangeText={setInstructions}
        placeholder="المطلوب في المهمة المنزلية (اختياري — يُولّد تلقائياً عند تركه فارغاً)"
        placeholderTextColor={muted}
        multiline
        style={[styles.input, { minHeight: 62, textAlignVertical: "top" }]}
        textAlign="right"
      />

      <Text style={styles.fieldLabel}>حالة تنفيذ الدرس الفعلية</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {LESSON_EXECUTION_STATES.map((st) => (
          <Pressable
            key={st.id}
            onPress={() => setExecutionState(st.id)}
            style={[
              styles.chip,
              executionState === st.id && { backgroundColor: st.color, borderColor: st.color },
            ]}
          >
            <Text style={[styles.chipText, executionState === st.id && styles.chipTextActive]}>
              {st.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      <TextInput
        value={teacherNotes}
        onChangeText={setTeacherNotes}
        placeholder="ملاحظات المعلم حول تنفيذ الحصة أو نقاط تحتاج متابعة (اختياري)"
        placeholderTextColor={muted}
        multiline
        style={[styles.input, { minHeight: 52, textAlignVertical: "top" }]}
        textAlign="right"
      />

      <View style={styles.attachRow}>
        <TextInput
          value={attachmentUrl}
          onChangeText={setAttachmentUrl}
          placeholder="رابط ملف/مرفق تعليمي للدرس (أو ارفع ملفاً)"
          placeholderTextColor={muted}
          style={[styles.input, { flex: 1, marginBottom: 0 }]}
          textAlign="right"
          autoCapitalize="none"
        />
        {Platform.OS === "web" ? (
          <Pressable
            onPress={async () => {
              setUploading(true);
              try {
                const up = await pickAndUploadWebFile({ scope: "library" });
                if (up) setAttachmentUrl(up.url);
              } finally {
                setUploading(false);
              }
            }}
            disabled={uploading}
            style={styles.secondaryBtn}
          >
            <Text style={styles.secondaryBtnText}>{uploading ? "رفع..." : "رفع ملف"}</Text>
          </Pressable>
        ) : null}
      </View>

      <Text style={styles.fieldLabel}>تصنيف المهمة المنزلية</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {HOMEWORK_CATEGORIES.map((cat) => (
          <Pressable
            key={cat}
            onPress={() => setCategory(cat)}
            style={[styles.chip, category === cat && styles.chipActive]}
          >
            <Text style={[styles.chipText, category === cat && styles.chipTextActive]}>{cat}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <View style={styles.inlineRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.fieldLabel}>الأولوية</Text>
          <View style={styles.chipsRow}>
            {(["عالية", "متوسطة", "منخفضة"] as const).map((p) => (
              <Pressable key={p} onPress={() => setPriority(p)} style={[styles.chip, priority === p && styles.chipActive]}>
                <Text style={[styles.chipText, priority === p && styles.chipTextActive]}>{p}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={{ width: 92 }}>
          <Text style={styles.fieldLabel}>المدة (د)</Text>
          <TextInput
            value={estimatedMinutes}
            onChangeText={setEstimatedMinutes}
            keyboardType="numeric"
            style={[styles.input, { marginBottom: 0, textAlign: "center" }]}
          />
        </View>
      </View>

      <Pressable onPress={() => setCumulativeReview((v) => !v)} style={styles.checkboxRow}>
        <MaterialIcons name={cumulativeReview ? "check-box" : "check-box-outline-blank"} size={20} color={skyText} />
        <Text style={styles.checkboxText}>إنشاء خطة مراجعة متباعدة تلقائية (+1 / +3 / +7 / +14 يوماً)</Text>
      </Pressable>

      <View style={styles.btnRow}>
        <Pressable
          onPress={() => submit(true)}
          disabled={approveMutation.isPending}
          style={[styles.primaryBtn, { flex: 1 }]}
        >
          <MaterialIcons name="verified" size={18} color="#fff" />
          <Text style={styles.primaryBtnText}>
            {approveMutation.isPending ? "جارٍ الاعتماد..." : "اعتماد الدرس وإنشاء المهمة"}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => submit(false)}
          disabled={approveMutation.isPending}
          style={styles.secondaryBtn}
        >
          <Text style={styles.secondaryBtnText}>مسودة</Text>
        </Pressable>
      </View>

      {feedbackMsg ? <Text style={styles.infoNote}>{feedbackMsg}</Text> : null}

      {activitiesQuery.data?.length ? (
        <View style={styles.activitiesBox}>
          <Text style={styles.activitiesTitle}>أنشطة المراجعة التلقائية للدرس ({activitiesQuery.data.length})</Text>
          {activitiesQuery.data.map((act) => (
            <View key={act.id} style={styles.activityItem}>
              <View style={{ flex: 1 }}>
                <Text style={styles.activityType}>
                  {REVIEW_ACTIVITY_LABELS[act.activityType as ReviewActivityType] ?? act.activityType}
                </Text>
                <Text style={styles.activityPrompt}>{act.prompt}</Text>
              </View>
              <Pressable
                onPress={() =>
                  toggleActivityMutation.mutate(
                    { activityId: act.id, approved: !act.approved },
                    { onSuccess: () => void activitiesQuery.refetch() },
                  )
                }
                style={[styles.miniTag, { backgroundColor: act.approved ? "#E7F8F0" : "#EEF3F9" }]}
              >
                <Text style={[styles.miniTagText, { color: act.approved ? green : muted }]}>
                  {act.approved ? "معتمد للطلاب" : "مخفي"}
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/* ============================================================================
 * 3. تفاصيل المهمة وأنشطة المراجعة المعتمدة للطالب + إرفاق ملف/رابط
 * ========================================================================== */

export function TaskDetailAndReviewCard({
  task,
  onSaveAttachment,
}: {
  task: StudyTask;
  onSaveAttachment?: (taskId: string, attachmentUrl: string) => void | Promise<void>;
}) {
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [attachmentInput, setAttachmentInput] = useState(task.attachmentUrl ?? "");
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);

  const activitiesQuery = trpc.learning.reviewActivities.useQuery(
    { lessonRecordId: task.lessonRecordId! },
    { enabled: Boolean(task.lessonRecordId), retry: false },
  );

  const handleUploadHomeworkFile = async () => {
    setUploadMsg(null);
    setUploading(true);
    try {
      const uploaded = await pickAndUploadWebFile({ scope: "homework", taskId: task.id });
      if (!uploaded) return;
      setAttachmentInput(uploaded.url);
      await onSaveAttachment?.(task.id, uploaded.url);
      setUploadMsg(`تم رفع «${uploaded.fileName}» وربطه بالواجب بنجاح.`);
    } catch (err) {
      setUploadMsg(err instanceof Error ? err.message : "تعذر رفع الملف.");
    } finally {
      setUploading(false);
    }
  };

  const activeAttachmentHref = resolveAttachmentHref(attachmentInput || task.attachmentUrl);

  return (
    <View style={styles.detailBox}>
      {task.unitNumber || task.unitName || task.lessonNumber || task.lessonTitle || task.lessonTopic || task.pagesRef ? (
        <View style={styles.lessonMetaBox}>
          {task.unitNumber || task.unitName ? (
            <Text style={styles.lessonMetaLine}>
              {task.unitNumber ? `رقم الوحدة: ${task.unitNumber}` : ""}
              {task.unitNumber && task.unitName ? " · " : ""}
              {task.unitName ? `الوحدة: ${task.unitName}` : ""}
            </Text>
          ) : null}
          {task.lessonNumber || task.lessonTitle ? (
            <Text style={styles.lessonMetaLine}>
              {task.lessonNumber ? `رقم الدرس: ${task.lessonNumber}` : ""}
              {task.lessonNumber && task.lessonTitle ? " · " : ""}
              {task.lessonTitle ? `اسم الدرس: ${task.lessonTitle}` : ""}
            </Text>
          ) : null}
          {task.lessonTopic ? <Text style={styles.lessonMetaLine}>موضوع الدرس: {task.lessonTopic}</Text> : null}
          {task.pagesRef ? <Text style={styles.lessonMetaLine}>الصفحات: {task.pagesRef}</Text> : null}
          {task.teacherName ? <Text style={styles.lessonMetaLine}>المعلم المكلف: {task.teacherName}</Text> : null}
        </View>
      ) : null}

      {task.description ? <Text style={styles.detailDesc}>{task.description}</Text> : null}

      {task.teacherFeedback ? (
        <View style={styles.feedbackBanner}>
          <MaterialIcons name="rate-review" size={16} color={skyText} />
          <Text style={styles.feedbackBannerText}>ملاحظة المعلم: {task.teacherFeedback}</Text>
        </View>
      ) : null}

      {onSaveAttachment ? (
        <>
          <View style={styles.attachRow}>
            <TextInput
              value={attachmentInput}
              onChangeText={setAttachmentInput}
              placeholder="رابط صورة أو ملف الإجابة (أو ارفع ملفًا)"
              placeholderTextColor={muted}
              style={[styles.input, { flex: 1, marginBottom: 0 }]}
              textAlign="right"
              autoCapitalize="none"
            />
            {Platform.OS === "web" ? (
              <Pressable
                onPress={() => void handleUploadHomeworkFile()}
                disabled={uploading}
                style={styles.secondaryBtn}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryBtnText}>{uploading ? "رفع..." : "رفع ملف"}</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => {
                const url = attachmentInput.trim();
                if (!url) return;
                setUploadMsg(null);
                void Promise.resolve(onSaveAttachment(task.id, url))
                  .then(() => setUploadMsg("تم حفظ رابط المرفق بنجاح."))
                  .catch((err) => setUploadMsg(err instanceof Error ? err.message : "تعذر حفظ المرفق حاليًا."));
              }}
              style={styles.secondaryBtn}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryBtnText}>إرفاق</Text>
            </Pressable>
          </View>
          {uploadMsg ? <Text style={styles.infoNote}>{uploadMsg}</Text> : null}
          {activeAttachmentHref ? (
            <Pressable
              onPress={() => void Linking.openURL(activeAttachmentHref)}
              style={styles.revealBtn}
              accessibilityRole="link"
            >
              <Text style={styles.revealBtnText}>فتح المرفق المرفوع</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}

      {activitiesQuery.data?.length ? (
        <View style={styles.activitiesBox}>
          <Text style={styles.activitiesTitle}>أنشطة المراجعة المرتبطة بالدرس</Text>
          {activitiesQuery.data.map((act) => {
            const shown = Boolean(revealedIds[act.id]);
            return (
              <View key={act.id} style={styles.studentActCard}>
                <Text style={styles.activityType}>
                  {REVIEW_ACTIVITY_LABELS[act.activityType as ReviewActivityType] ?? act.activityType}
                </Text>
                <Text style={styles.activityPrompt}>{act.prompt}</Text>
                {Array.isArray(act.options) && act.options.length ? (
                  <View style={styles.optionsWrap}>
                    {act.options.map((opt) => (
                      <View key={opt} style={styles.optionPill}>
                        <Text style={styles.optionText}>{opt}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                {act.answer ? (
                  <Pressable
                    onPress={() => setRevealedIds((cur) => ({ ...cur, [act.id]: !cur[act.id] }))}
                    style={styles.revealBtn}
                  >
                    <Text style={styles.revealBtnText}>
                      {shown ? "إخفاء الإجابة النموذجية" : "عرض الإجابة النموذجية"}
                    </Text>
                  </Pressable>
                ) : null}
                {shown && act.answer ? <Text style={styles.answerText}>{act.answer}</Text> : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/* ============================================================================
 * 4. بطاقة متابعة المعلم لإنجاز الطلاب وإرسال التغذية الراجعة
 * ========================================================================== */

export function TeacherTaskTrackingCard({ taskId }: { taskId: string }) {
  const trackingQuery = trpc.learning.teacherTaskTracking.useQuery({ taskId }, { retry: false });
  const feedbackMutation = trpc.learning.addTeacherFeedback.useMutation();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [scores, setScores] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);

  if (trackingQuery.isLoading) {
    return <Text style={styles.emptyText}>جارٍ تحميل إنجاز الطلاب...</Text>;
  }
  const data = trackingQuery.data;
  if (!data) return null;

  const maxScoreLabel = data.task.maxScore != null ? ` / ${data.task.maxScore}` : "";

  return (
    <View style={styles.trackingBox}>
      <View style={styles.kpiRow}>
        <View style={styles.kpiPill}>
          <Text style={[styles.kpiVal, { color: navy }]}>{data.summary.completionRate}%</Text>
          <Text style={styles.kpiLbl}>نسبة الإنجاز</Text>
        </View>
        <View style={styles.kpiPill}>
          <Text style={[styles.kpiVal, { color: green }]}>{data.summary.completedCount}</Text>
          <Text style={styles.kpiLbl}>أنجزوا</Text>
        </View>
        <View style={styles.kpiPill}>
          <Text style={[styles.kpiVal, { color: orange }]}>{data.summary.inProgressCount}</Text>
          <Text style={styles.kpiLbl}>قيد التنفيذ</Text>
        </View>
        <View style={styles.kpiPill}>
          <Text style={[styles.kpiVal, { color: red }]}>{data.summary.notStartedCount}</Text>
          <Text style={styles.kpiLbl}>لم يبدأوا</Text>
        </View>
        <View style={styles.kpiPill}>
          <Text style={[styles.kpiVal, { color: data.summary.overdueCount > 0 ? red : muted }]}>
            {data.summary.overdueCount}
          </Text>
          <Text style={styles.kpiLbl}>متأخرون</Text>
        </View>
      </View>

      {data.students.map((stu) => {
        const attachmentHref = resolveAttachmentHref(stu.attachmentUrl);
        return (
          <View key={stu.studentId} style={styles.studentTrackRow}>
            <View style={styles.slotTitleRow}>
              <Text style={styles.slotSubject}>{stu.studentName}</Text>
              <Text
                style={[
                  styles.miniTagText,
                  {
                    color:
                      stu.status === "completed" ? green : stu.status === "in_progress" ? orange : red,
                  },
                ]}
              >
                {stu.status === "completed" ? "أنجز" : stu.status === "in_progress" ? "قيد التنفيذ" : "لم يبدأ"}
                {stu.isOverdue ? " · متأخر" : ""}
                {stu.returnedForRevision ? " · مُرجَع للمراجعة" : ""}
                {" · "}
                {stu.minutesSpent} د
              </Text>
            </View>
            {stu.completedAt ? (
              <Text style={styles.slotMeta}>
                وقت التسليم: {new Date(stu.completedAt).toLocaleString("ar-SA")}
                {stu.score != null ? ` · الدرجة: ${stu.score}${maxScoreLabel}` : ""}
              </Text>
            ) : stu.score != null ? (
              <Text style={styles.slotMeta}>الدرجة المرصودة: {stu.score}{maxScoreLabel}</Text>
            ) : null}
            {attachmentHref ? (
              <Pressable onPress={() => void Linking.openURL(attachmentHref)} style={styles.revealBtn}>
                <Text style={styles.revealBtnText}>فتح تسليم / مرفق الطالب</Text>
              </Pressable>
            ) : null}
            {stu.teacherFeedback ? (
              <Text style={styles.slotLesson}>آخر ملاحظة: {stu.teacherFeedback}</Text>
            ) : null}
            <View style={styles.attachRow}>
              <TextInput
                value={scores[stu.studentId] ?? (stu.score != null ? String(stu.score) : "")}
                onChangeText={(txt) => setScores((cur) => ({ ...cur, [stu.studentId]: txt }))}
                placeholder={`الدرجة${maxScoreLabel}`}
                placeholderTextColor={muted}
                keyboardType="numeric"
                style={[styles.input, { width: 78, marginBottom: 0, textAlign: "center" }]}
              />
              <TextInput
                value={drafts[stu.studentId] ?? ""}
                onChangeText={(txt) => setDrafts((cur) => ({ ...cur, [stu.studentId]: txt }))}
                placeholder="ملاحظة أو تغذية راجعة للطالب..."
                placeholderTextColor={muted}
                style={[styles.input, { flex: 1, marginBottom: 0 }]}
                textAlign="right"
              />
            </View>
            <View style={styles.btnRow}>
              <Pressable
                onPress={async () => {
                  const text = (drafts[stu.studentId] ?? "").trim() || "أحسنت، تم مراجعة تسليمك.";
                  const parsedScore = scores[stu.studentId]?.trim()
                    ? Number(scores[stu.studentId])
                    : null;
                  await feedbackMutation.mutateAsync({
                    taskId,
                    studentId: stu.studentId,
                    feedback: text,
                    score: parsedScore != null && Number.isFinite(parsedScore) ? parsedScore : null,
                    returnForRevision: false,
                  });
                  setDrafts((cur) => ({ ...cur, [stu.studentId]: "" }));
                  setNote(`تم حفظ التقييم والملاحظة لـ ${stu.studentName}.`);
                  await trackingQuery.refetch();
                }}
                style={[styles.secondaryBtn, { flex: 1 }]}
              >
                <Text style={styles.secondaryBtnText}>اعتماد وتقييم</Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  const text =
                    (drafts[stu.studentId] ?? "").trim() ||
                    "يرجى مراجعة الحل واستكمال النقاط الناقصة ثم إعادة التسليم.";
                  await feedbackMutation.mutateAsync({
                    taskId,
                    studentId: stu.studentId,
                    feedback: text,
                    returnForRevision: true,
                  });
                  setDrafts((cur) => ({ ...cur, [stu.studentId]: "" }));
                  setNote(`تم إرجاع الواجب إلى ${stu.studentName} للمراجعة مع إشعاره.`);
                  await trackingQuery.refetch();
                }}
                style={[styles.secondaryBtn, { borderColor: "#FECACA", backgroundColor: "#FFF1F2" }]}
              >
                <Text style={[styles.secondaryBtnText, { color: red }]}>إرجاع للمراجعة</Text>
              </Pressable>
            </View>
          </View>
        );
      })}
      {note ? <Text style={styles.infoNote}>{note}</Text> : null}
    </View>
  );
}

/* ============================================================================
 * 5. لوحة متابعة ولي الأمر الذكية
 * ========================================================================== */

export function ParentSmartDashboard() {
  const dashboardQuery = trpc.learning.parentDashboard.useQuery(undefined, { retry: false });
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);

  if (dashboardQuery.isLoading) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyText}>جارٍ تحميل متابعة الأبناء...</Text>
      </View>
    );
  }
  const children = dashboardQuery.data?.children ?? [];
  if (!children.length) {
    return (
      <View style={styles.emptyCard}>
        <MaterialIcons name="family-restroom" size={24} color={skyText} />
        <Text style={styles.emptyText}>لم يتم ربط أي طالب بحساب ولي الأمر بعد.</Text>
      </View>
    );
  }

  const child = children.find((c) => c.studentId === selectedChildId) ?? children[0];
  return (
    <View style={styles.sectionWrap}>
      {children.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayRow}>
          {children.map((c) => (
            <Pressable
              key={c.studentId}
              onPress={() => setSelectedChildId(c.studentId)}
              style={[styles.dayChip, child.studentId === c.studentId && styles.dayChipActive]}
            >
              <Text style={[styles.dayChipText, child.studentId === c.studentId && styles.dayChipTextActive]}>
                {c.studentName}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      <View style={styles.parentHero}>
        <Text style={styles.parentName}>{child.studentName}</Text>
        <Text style={styles.parentMeta}>
          {child.className ?? "الصف غير محدد"}
          {child.section ? ` — شعبة ${child.section}` : ""} · وقت المذاكرة اليوم: {child.studiedMinutesToday} / {child.dailyStudyGoalMinutes} د
        </Text>
        <View style={styles.kpiRow}>
          <View style={styles.kpiPill}>
            <Text style={[styles.kpiVal, { color: skyText }]}>{child.completionRate}%</Text>
            <Text style={styles.kpiLbl}>الإنجاز</Text>
          </View>
          <View style={styles.kpiPill}>
            <Text style={[styles.kpiVal, { color: green }]}>{child.completedTasks}</Text>
            <Text style={styles.kpiLbl}>مكتملة</Text>
          </View>
          <View style={styles.kpiPill}>
            <Text style={[styles.kpiVal, { color: orange }]}>{child.pendingTasks}</Text>
            <Text style={styles.kpiLbl}>متبقية</Text>
          </View>
          <View style={styles.kpiPill}>
            <Text style={[styles.kpiVal, { color: red }]}>{child.overdueTasksCount}</Text>
            <Text style={styles.kpiLbl}>متأخرة</Text>
          </View>
        </View>
      </View>

      {child.overdueTasksCount > 0 ? (
        <View style={styles.overdueAlert}>
          <MaterialIcons name="warning-amber" size={18} color={red} />
          <Text style={styles.overdueAlertText}>
            تنبيه: توجد {child.overdueTasksCount} مهمة متأخرة تتطلب المتابعة المنزلية اليوم.
          </Text>
        </View>
      ) : null}

      {child.needsAttentionSubjects.length ? (
        <View style={styles.formCard}>
          <Text style={styles.activitiesTitle}>مواد تحتاج اهتماماً إضافياً</Text>
          {child.needsAttentionSubjects.map((sub) => (
            <View key={sub.subjectName} style={styles.slotTitleRow}>
              <Text style={styles.slotSubject}>{sub.subjectName}</Text>
              <Text style={[styles.miniTagText, { color: sub.overdue > 0 ? red : orange }]}>
                إنجاز {sub.rate}% {sub.overdue > 0 ? `· ${sub.overdue} متأخرة` : ""}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {child.attendanceSummary && child.attendanceSummary.recentTotal > 0 ? (
        <View style={styles.formCard}>
          <Text style={styles.activitiesTitle}>
            الحضور والغياب (آخر 14 يوماً · {child.attendanceSummary.recentAbsences} غياب ·{" "}
            {child.attendanceSummary.recentLates} تأخر)
          </Text>
          {child.attendanceSummary.todayRecords.length ? (
            child.attendanceSummary.todayRecords.map((att) => (
              <View key={`${att.periodNumber}-${att.subjectName}`} style={styles.slotTitleRow}>
                <Text style={styles.slotSubject}>
                  ح{att.periodNumber}: {att.subjectName}
                </Text>
                <Text
                  style={[
                    styles.miniTagText,
                    {
                      color:
                        att.status === "present"
                          ? green
                          : att.status === "absent"
                            ? red
                            : att.status === "late"
                              ? orange
                              : skyText,
                    },
                  ]}
                >
                  {ATTENDANCE_STATUS_LABELS[att.status]}
                  {att.note ? ` · ${att.note}` : ""}
                </Text>
              </View>
            ))
          ) : (
            <Text style={styles.emptyText}>لا توجد سجلات حضور مسجّلة لليوم حتى الآن.</Text>
          )}
        </View>
      ) : null}

      <View style={styles.formCard}>
        <Text style={styles.activitiesTitle}>الدروس والحصص اليوم ({child.todayLessons.length})</Text>
        {child.todayLessons.length ? (
          child.todayLessons.map((les) => (
            <View key={`${les.periodNumber}-${les.subjectName}`} style={styles.studentTrackRow}>
              <Text style={styles.slotSubject}>
                ح{les.periodNumber}: {les.subjectName} ({les.teacherName})
              </Text>
              <Text style={styles.slotLesson}>
                {les.lessonTitle ? `${les.lessonTitle}${les.lessonTopic ? ` — ${les.lessonTopic}` : ""}` : "لم يُسجَّل موضوع الدرس بعد"}
              </Text>
            </View>
          ))
        ) : (
          <Text style={styles.emptyText}>لا توجد حصص مجدولة لليوم.</Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionWrap: { marginTop: 14 },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  sectionTitle: { color: ink, fontSize: 16, fontWeight: "900", textAlign: "right" },
  sectionSub: { color: muted, fontSize: 12, fontWeight: "700" },
  dayRow: { gap: 8, paddingBottom: 10 },
  dayChip: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#D7E1EC", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 },
  dayChipActive: { backgroundColor: navy, borderColor: navy },
  dayChipText: { color: muted, fontSize: 12, fontWeight: "800" },
  dayChipTextActive: { color: "#fff" },
  emptyCard: { backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#D7E1EC", padding: 16, alignItems: "center", gap: 6 },
  emptyText: { color: muted, fontSize: 12, textAlign: "center" },
  slotCard: { backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#D7E1EC", padding: 13, marginBottom: 9 },
  slotCardCurrent: { borderColor: orange, borderWidth: 1.5, backgroundColor: "#FFFDF9" },
  slotCardSelected: { borderColor: skyText, borderWidth: 2 },
  slotTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  periodBadge: { backgroundColor: "#EAF3FF", borderRadius: 11, paddingHorizontal: 8, paddingVertical: 6, alignItems: "center", minWidth: 64 },
  periodNum: { color: navy, fontSize: 12, fontWeight: "900" },
  periodTime: { color: skyText, fontSize: 10, fontWeight: "700", marginTop: 2 },
  slotCopy: { flex: 1 },
  slotTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  slotSubject: { color: ink, fontSize: 14, fontWeight: "900", textAlign: "right" },
  slotMeta: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  slotLesson: { color: navy, fontSize: 12, fontWeight: "700", textAlign: "right", marginTop: 5 },
  slotNoLesson: { color: muted, fontSize: 11, textAlign: "right", marginTop: 4 },
  livePill: { borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 },
  livePillText: { fontSize: 10, fontWeight: "900" },
  statusBadge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 5 },
  statusBadgeText: { fontSize: 10, fontWeight: "900" },
  approvedStrip: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#EEF3F9" },
  approvedStripText: { color: green, fontSize: 11, fontWeight: "800" },
  formCard: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 14, marginTop: 10 },
  formTitle: { color: navy, fontSize: 14, fontWeight: "900", textAlign: "right" },
  formHint: { color: muted, fontSize: 11, textAlign: "right", marginTop: 3, marginBottom: 10 },
  fieldLabel: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right", marginBottom: 6, marginTop: 6 },
  input: { backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#D7E1EC", borderRadius: 11, paddingHorizontal: 12, paddingVertical: 10, color: ink, fontSize: 13, marginBottom: 8 },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingBottom: 6 },
  chip: { backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#C3CFDC", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  chipActive: { backgroundColor: "#EAF3FF", borderColor: skyText },
  chipText: { color: muted, fontSize: 11, fontWeight: "700" },
  chipTextActive: { color: skyText, fontWeight: "900" },
  inlineRow: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  checkboxRow: { flexDirection: "row", alignItems: "center", gap: 6, marginVertical: 10 },
  checkboxText: { color: ink, fontSize: 12, fontWeight: "700", flex: 1, textAlign: "right" },
  btnRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  primaryBtn: { flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", backgroundColor: navy, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14 },
  primaryBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  secondaryBtn: { backgroundColor: "#EAF3FF", borderWidth: 1, borderColor: "#AFC9E8", borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  secondaryBtnText: { color: skyText, fontSize: 12, fontWeight: "900" },
  infoNote: { color: green, fontSize: 12, fontWeight: "800", textAlign: "right", marginTop: 10 },
  activitiesBox: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#E5EDF6" },
  activitiesTitle: { color: navy, fontSize: 13, fontWeight: "900", textAlign: "right", marginBottom: 8 },
  activityItem: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#F1F5FA" },
  activityType: { color: skyText, fontSize: 10, fontWeight: "900", textAlign: "right" },
  activityPrompt: { color: ink, fontSize: 12, fontWeight: "700", textAlign: "right", marginTop: 2 },
  miniTag: { borderRadius: 9, paddingHorizontal: 8, paddingVertical: 5 },
  miniTagText: { fontSize: 11, fontWeight: "800" },
  detailBox: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#E6EEF7" },
  lessonMetaBox: { backgroundColor: "#F5F9FF", borderRadius: 12, padding: 10, marginBottom: 8, gap: 3 },
  lessonMetaLine: { color: navy, fontSize: 11, fontWeight: "700", textAlign: "right" },
  detailDesc: { color: ink, fontSize: 12, lineHeight: 19, textAlign: "right", marginBottom: 8 },
  feedbackBanner: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#EAF3FF", borderRadius: 11, padding: 9, marginBottom: 8 },
  feedbackBannerText: { color: navy, fontSize: 12, fontWeight: "800", flex: 1, textAlign: "right" },
  attachRow: { flexDirection: "row", gap: 8, alignItems: "center", marginTop: 6 },
  studentActCard: { backgroundColor: "#F8FBFF", borderRadius: 12, borderWidth: 1, borderColor: "#E2ECF7", padding: 10, marginBottom: 8 },
  optionsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  optionPill: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#D7E1EC", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  optionText: { color: ink, fontSize: 11, fontWeight: "700" },
  revealBtn: { alignSelf: "flex-end", marginTop: 6 },
  revealBtnText: { color: skyText, fontSize: 11, fontWeight: "800" },
  answerText: { color: green, fontSize: 11, fontWeight: "700", textAlign: "right", marginTop: 5, backgroundColor: "#E7F8F0", padding: 8, borderRadius: 8 },
  trackingBox: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#E6EEF7" },
  kpiRow: { flexDirection: "row", gap: 8, marginVertical: 8 },
  kpiPill: { flex: 1, backgroundColor: "#F5F8FC", borderRadius: 12, paddingVertical: 8, alignItems: "center" },
  kpiVal: { fontSize: 15, fontWeight: "900" },
  kpiLbl: { color: muted, fontSize: 10, fontWeight: "700", marginTop: 2 },
  studentTrackRow: { paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: "#F1F5FA" },
  parentHero: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 14 },
  parentName: { color: navy, fontSize: 16, fontWeight: "900", textAlign: "right" },
  parentMeta: { color: muted, fontSize: 11, textAlign: "right", marginTop: 3, marginBottom: 6 },
  overdueAlert: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#FFF1F2", borderWidth: 1, borderColor: "#FECDD3", borderRadius: 14, padding: 12, marginTop: 10 },
  overdueAlertText: { color: red, fontSize: 12, fontWeight: "800", flex: 1, textAlign: "right" },
});
