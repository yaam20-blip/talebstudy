import { MaterialIcons } from "@expo/vector-icons";
import { useMemo, useRef, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { SelectDropdown } from "@/components/select-dropdown";
import { pickAndUploadWebFile } from "@/lib/uploads";
import { trpc } from "@/lib/trpc";
import { formatClassDisplayName } from "@/shared/learning";
import {
  SUBMISSION_METHODS,
  TEACHER_TASK_KINDS,
  TEACHER_TASK_KIND_MAP,
  validateTeacherTaskDraft,
  type PublishStatus,
  type SubmissionMethod,
  type TeacherTaskKind,
} from "@/shared/teacher-dashboard";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

export type TeacherComposerPrefill = {
  taskKind?: TeacherTaskKind;
  classId?: string | null;
  subjectId?: string | null;
  lessonTitle?: string;
  title?: string;
  description?: string;
  estimatedMinutes?: number;
};

export function TeacherTaskComposer({
  schoolId,
  selectedDate,
  prefill,
  onClearPrefill,
  onCreated,
  recentLessons,
}: {
  schoolId: string | null;
  selectedDate: string;
  prefill?: TeacherComposerPrefill | null;
  onClearPrefill?: () => void;
  onCreated: () => Promise<void> | void;
  recentLessons?: {
    id: string;
    classId: string;
    subjectId: string;
    unitNumber: string | null;
    unitName: string | null;
    lessonNumber: string | null;
    lessonTitle: string;
    lessonDate: string;
  }[];
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [taskKind, setTaskKind] = useState<TeacherTaskKind>("homework");
  const [classId, setClassId] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [linkedLessonId, setLinkedLessonId] = useState<string | null>(null);
  const [unitNumber, setUnitNumber] = useState("");
  const [unitName, setUnitName] = useState("");
  const [lessonNumber, setLessonNumber] = useState("");
  const [lessonTitle, setLessonTitle] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [executionDate, setExecutionDate] = useState(selectedDate);
  const [dueDate, setDueDate] = useState(selectedDate);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [estimatedMinutes, setEstimatedMinutes] = useState("30");
  const [priority, setPriority] = useState<"عالية" | "متوسطة" | "منخفضة">("متوسطة");
  const [submissionMethod, setSubmissionMethod] = useState<SubmissionMethod>("app");
  const [maxScore, setMaxScore] = useState("10");
  const [attachmentUrl, setAttachmentUrl] = useState("");
  const [selectedStudentOpenIds, setSelectedStudentOpenIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const idempotencyKeyRef = useRef<string | null>(null);

  const classesQuery = trpc.teacher.classes.useQuery(
    { schoolId: schoolId! },
    { enabled: Boolean(schoolId), retry: false },
  );
  const subjectsQuery = trpc.teacher.subjects.useQuery(
    { schoolId: schoolId!, classId: classId! },
    { enabled: Boolean(schoolId && classId), retry: false },
  );
  const studentsQuery = trpc.teacher.students.useQuery(
    { schoolId: schoolId!, classId: classId! },
    { enabled: Boolean(schoolId && classId), retry: false },
  );
  const loadQuery = trpc.teacher.checkClassLoad.useQuery(
    {
      schoolId: schoolId!,
      classId: classId!,
      targetDate: executionDate,
      estimatedMinutes: Math.max(5, Number(estimatedMinutes) || 30),
    },
    {
      enabled: Boolean(modalOpen && schoolId && classId && /^\d{4}-\d{2}-\d{2}$/.test(executionDate)),
      retry: false,
    },
  );
  const createTaskMutation = trpc.tasks.create.useMutation();

  const kindMeta = TEACHER_TASK_KIND_MAP[taskKind];

  const matchingLessons = useMemo(
    () =>
      (recentLessons ?? []).filter(
        (l) => (!classId || l.classId === classId) && (!subjectId || l.subjectId === subjectId),
      ),
    [classId, recentLessons, subjectId],
  );

  const openForKind = (kind: TeacherTaskKind, custom?: TeacherComposerPrefill | null) => {
    idempotencyKeyRef.current = null;
    setTaskKind(custom?.taskKind ?? kind);
    if (custom?.classId) setClassId(custom.classId);
    if (custom?.subjectId) setSubjectId(custom.subjectId);
    if (custom?.lessonTitle) setLessonTitle(custom.lessonTitle);
    if (custom?.title) setTitle(custom.title);
    if (custom?.description) setDescription(custom.description);
    if (custom?.estimatedMinutes) setEstimatedMinutes(String(custom.estimatedMinutes));
    setExecutionDate(selectedDate);
    setDueDate(selectedDate);
    setValidationErrors([]);
    setStatusMessage(null);
    setPreviewOpen(false);
    setModalOpen(true);
  };

  // دعم استقبال مسودة جاهزة من مساعد المعلم الذكي
  const handleApplyPrefill = () => {
    if (!prefill) return;
    openForKind(prefill.taskKind ?? "homework", prefill);
    onClearPrefill?.();
  };

  const selectAllClassStudents = () => {
    const all = (studentsQuery.data ?? []).map((s) => s.openId);
    setSelectedStudentOpenIds(all);
  };

  const toggleStudent = (openId: string) => {
    idempotencyKeyRef.current = null;
    setSelectedStudentOpenIds((cur) =>
      cur.includes(openId) ? cur.filter((id) => id !== openId) : [...cur, openId],
    );
  };

  const handleLinkLesson = (lessonId: string) => {
    setLinkedLessonId(lessonId === "__none__" ? null : lessonId);
    const found = matchingLessons.find((l) => l.id === lessonId);
    if (!found) return;
    setUnitNumber(found.unitNumber ?? "");
    setUnitName(found.unitName ?? "");
    setLessonNumber(found.lessonNumber ?? "");
    setLessonTitle(found.lessonTitle);
    if (!title.trim()) {
      setTitle(`${kindMeta.shortLabel}: ${found.lessonTitle}`);
    }
  };

  const submit = async (publishStatus: PublishStatus) => {
    if (!schoolId) {
      setValidationErrors(["لا توجد مدرسة مفعّلة لحساب المعلم."]);
      return;
    }
    const mins = Math.max(5, Math.min(600, Number(estimatedMinutes) || 30));
    const check = validateTeacherTaskDraft({
      classId,
      subjectId,
      title,
      lessonTitle,
      executionDate,
      dueDate: dueDate.trim() || null,
      startTime: startTime.trim() || null,
      endTime: endTime.trim() || null,
      estimatedMinutes: mins,
      studentCount: selectedStudentOpenIds.length,
      publishStatus,
    });
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    setValidationErrors([]);
    setStatusMessage(null);

    const resolvedTitle = title.trim() || `${kindMeta.shortLabel}: ${lessonTitle.trim()}`;
    const dueIso = dueDate.trim()
      ? new Date(`${dueDate.trim()}T${endTime.trim() || startTime.trim() || "23:59"}:00+03:00`)
      : new Date(`${executionDate}T${endTime.trim() || startTime.trim() || "23:59"}:00+03:00`);
    const parsedScore = kindMeta.supportsScore && maxScore.trim() ? Number(maxScore) : null;
    const idempotencyKey =
      idempotencyKeyRef.current ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    idempotencyKeyRef.current = idempotencyKey;

    try {
      await createTaskMutation.mutateAsync({
        schoolId,
        classId: classId!,
        subjectId: subjectId!,
        title: resolvedTitle,
        type: kindMeta.legacyType,
        taskKind,
        category: kindMeta.defaultCategory,
        publishStatus: publishStatus === "draft" ? "draft" : "published",
        description: description.trim() || undefined,
        lessonRecordId: linkedLessonId,
        unitNumber: unitNumber.trim() || null,
        unitName: unitName.trim() || null,
        lessonNumber: lessonNumber.trim() || null,
        lessonTitle: lessonTitle.trim() || null,
        assignedDate: selectedDate,
        executionDate,
        startTime: startTime.trim() || null,
        endTime: endTime.trim() || null,
        attachmentUrl: attachmentUrl.trim() || null,
        maxScore: parsedScore != null && Number.isFinite(parsedScore) ? parsedScore : null,
        submissionMethod: kindMeta.supportsSubmission ? submissionMethod : "none",
        dueAt: dueIso,
        estimatedMinutes: mins,
        priority,
        studentIds: selectedStudentOpenIds,
        idempotencyKey,
      });
      idempotencyKeyRef.current = null;
      await onCreated();
      setTitle("");
      setDescription("");
      setLessonTitle("");
      setUnitNumber("");
      setUnitName("");
      setLessonNumber("");
      setStartTime("");
      setEndTime("");
      setAttachmentUrl("");
      setLinkedLessonId(null);
      setModalOpen(false);
      setStatusMessage(
        publishStatus === "draft"
          ? `تم حفظ «${resolvedTitle}» كمسودة خاصة بك (لن تظهر للطلاب حتى تنشرها).`
          : `تم نشر «${resolvedTitle}» تلقائياً في تقويم ${selectedStudentOpenIds.length} طالب لتاريخ ${executionDate}.`,
      );
    } catch (err) {
      setValidationErrors([
        err instanceof Error ? err.message : "تعذر حفظ المهمة. تحقق من صلاحيتك والبيانات المدخلة.",
      ]);
    }
  };

  const selectedClass = (classesQuery.data ?? []).find((c) => c.id === classId);
  const selectedSubject = (subjectsQuery.data ?? []).find((s) => s.id === subjectId);

  return (
    <View style={styles.entryCard}>
      <View style={styles.entryHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.entryTitle}>إضافة نشاط أو تكليف تعليمي جديد</Text>
          <Text style={styles.entrySub}>
            اختر نوع النشاط لتحديد الصف والشعبة والمادة والدرس وموعد التنفيذ بدقة دون قيم افتراضية مضللة.
          </Text>
        </View>
      </View>

      {prefill ? (
        <Pressable onPress={handleApplyPrefill} style={styles.prefillBanner}>
          <MaterialIcons name="auto-awesome" size={18} color={skyText} />
          <Text style={styles.prefillText}>
            لديك مسودة جاهزة من مساعد المعلم الذكي («{prefill.title || prefill.lessonTitle}») — اضغط لمراجعتها ونشرها
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.kindsGrid}>
        {TEACHER_TASK_KINDS.map((kind) => (
          <Pressable
            key={kind.id}
            onPress={() => openForKind(kind.id)}
            style={styles.kindChip}
            accessibilityRole="button"
          >
            <MaterialIcons name={kind.icon as never} size={18} color={skyText} />
            <Text style={styles.kindChipText}>{kind.label}</Text>
          </Pressable>
        ))}
      </View>

      {statusMessage ? <Text style={styles.successBanner}>{statusMessage}</Text> : null}

      <Modal visible={modalOpen} animationType="slide" transparent onRequestClose={() => setModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>إنشاء {kindMeta.label}</Text>
              <Pressable onPress={() => setModalOpen(false)} style={styles.closeBtn}>
                <MaterialIcons name="close" size={20} color={navy} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.modalBody}>
              <Text style={styles.label}>نوع المهمة</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
                {TEACHER_TASK_KINDS.map((k) => (
                  <Pressable
                    key={k.id}
                    onPress={() => setTaskKind(k.id)}
                    style={[styles.pill, taskKind === k.id && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, taskKind === k.id && styles.pillTextActive]}>{k.shortLabel}</Text>
                  </Pressable>
                ))}
              </ScrollView>

              <SelectDropdown
                label="الصف والشعبة (مطلوب)"
                placeholder="اختر الصف والشعبة المسندة إليك..."
                searchable
                value={classId}
                onChange={(val) => {
                  setClassId(val);
                  setSubjectId(null);
                  setSelectedStudentOpenIds([]);
                  setLinkedLessonId(null);
                }}
                options={(classesQuery.data ?? []).map((c) => ({
                  value: c.id,
                  label: formatClassDisplayName(c.name, c.section),
                  subtitle: `${c.studentCount} طالب`,
                }))}
                emptyText="لا توجد صفوف مسندة إليك في هذه المدرسة."
              />

              <SelectDropdown
                label="المادة الدراسية (مطلوب)"
                placeholder="اختر المادة..."
                searchable
                value={subjectId}
                onChange={(val) => {
                  setSubjectId(val);
                  setLinkedLessonId(null);
                }}
                options={(subjectsQuery.data ?? []).map((s) => ({
                  value: s.id,
                  label: s.name,
                  color: s.color ?? undefined,
                }))}
                emptyText="اختر الصف أولاً لعرض المواد المسندة إليك."
              />

              {matchingLessons.length > 0 ? (
                <SelectDropdown
                  label="ربط بدرس مسجّل (اختياري)"
                  placeholder="اختر درساً من سجل دروسك..."
                  searchable
                  value={linkedLessonId ?? "__none__"}
                  onChange={handleLinkLesson}
                  options={[
                    { value: "__none__", label: "بدون ربط بدرس مسجل" },
                    ...matchingLessons.map((l) => ({
                      value: l.id,
                      label: l.lessonTitle,
                      subtitle: `${l.lessonDate}${l.unitNumber ? ` · الوحدة ${l.unitNumber}` : ""}`,
                    })),
                  ]}
                />
              ) : null}

              <View style={styles.twoCol}>
                <TextInput
                  value={unitNumber}
                  onChangeText={setUnitNumber}
                  placeholder="رقم الوحدة (مثال: 2)"
                  placeholderTextColor={muted}
                  style={[styles.input, { flex: 1 }]}
                  textAlign="right"
                />
                <TextInput
                  value={lessonNumber}
                  onChangeText={setLessonNumber}
                  placeholder="رقم الدرس (مثال: 4)"
                  placeholderTextColor={muted}
                  style={[styles.input, { flex: 1 }]}
                  textAlign="right"
                />
              </View>
              <TextInput
                value={unitName}
                onChangeText={setUnitName}
                placeholder="اسم الوحدة الدراسية (اختياري)"
                placeholderTextColor={muted}
                style={styles.input}
                textAlign="right"
              />
              <TextInput
                value={lessonTitle}
                onChangeText={setLessonTitle}
                placeholder="اسم الدرس المرتبط (مثال: قوانين نيوتن للحركة)"
                placeholderTextColor={muted}
                style={styles.input}
                textAlign="right"
              />
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder="عنوان المهمة الظاهر للطلاب (مثال: حل 5 مسائل تطبيقية)"
                placeholderTextColor={muted}
                style={styles.input}
                textAlign="right"
              />
              <TextInput
                value={description}
                onChangeText={setDescription}
                placeholder="الوصف وتعليمات المعلم الخاصة للطلاب..."
                placeholderTextColor={muted}
                multiline
                style={[styles.input, { minHeight: 74, textAlignVertical: "top" }]}
                textAlign="right"
              />

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>تاريخ التنفيذ (YYYY-MM-DD)</Text>
                  <TextInput
                    value={executionDate}
                    onChangeText={setExecutionDate}
                    placeholder="2026-12-18"
                    placeholderTextColor={muted}
                    style={styles.input}
                    textAlign="center"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>موعد التسليم (YYYY-MM-DD)</Text>
                  <TextInput
                    value={dueDate}
                    onChangeText={setDueDate}
                    placeholder="2026-12-19"
                    placeholderTextColor={muted}
                    style={styles.input}
                    textAlign="center"
                  />
                </View>
              </View>

              {/* التوزيع الذكي للواجبات */}
              {loadQuery.data ? (
                <View
                  style={[
                    styles.loadBanner,
                    loadQuery.data.severity === "heavy"
                      ? { backgroundColor: "#FFF1F2", borderColor: "#FECACA" }
                      : loadQuery.data.severity === "moderate"
                        ? { backgroundColor: "#FFF4E5", borderColor: "#FED7AA" }
                        : { backgroundColor: "#E7F8F0", borderColor: "#BBF7D0" },
                  ]}
                >
                  <Text
                    style={[
                      styles.loadText,
                      {
                        color:
                          loadQuery.data.severity === "heavy"
                            ? red
                            : loadQuery.data.severity === "moderate"
                              ? orange
                              : green,
                      },
                    ]}
                  >
                    {loadQuery.data.message}
                  </Text>
                  {loadQuery.data.suggestedDate ? (
                    <Pressable
                      onPress={() => {
                        setExecutionDate(loadQuery.data!.suggestedDate!);
                        if (dueDate < loadQuery.data!.suggestedDate!) {
                          setDueDate(loadQuery.data!.suggestedDate!);
                        }
                      }}
                      style={styles.suggestDateBtn}
                    >
                      <Text style={styles.suggestDateBtnText}>
                        اعتماد الموعد المقترح ({loadQuery.data.suggestedDate})
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>وقت البداية (اختياري HH:MM)</Text>
                  <TextInput
                    value={startTime}
                    onChangeText={setStartTime}
                    placeholder="مثال: 16:00"
                    placeholderTextColor={muted}
                    style={styles.input}
                    textAlign="center"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>وقت النهاية (اختياري HH:MM)</Text>
                  <TextInput
                    value={endTime}
                    onChangeText={setEndTime}
                    placeholder="مثال: 16:45"
                    placeholderTextColor={muted}
                    style={styles.input}
                    textAlign="center"
                  />
                </View>
              </View>

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>المدة المتوقعة (دقيقة)</Text>
                  <TextInput
                    value={estimatedMinutes}
                    onChangeText={setEstimatedMinutes}
                    keyboardType="numeric"
                    style={styles.input}
                    textAlign="center"
                  />
                </View>
                {kindMeta.supportsScore ? (
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>درجة التكليف (اختياري)</Text>
                    <TextInput
                      value={maxScore}
                      onChangeText={setMaxScore}
                      keyboardType="numeric"
                      placeholder="10"
                      placeholderTextColor={muted}
                      style={styles.input}
                      textAlign="center"
                    />
                  </View>
                ) : null}
              </View>

              <Text style={styles.label}>درجة الأولوية</Text>
              <View style={styles.rowGap}>
                {(["عالية", "متوسطة", "منخفضة"] as const).map((p) => (
                  <Pressable
                    key={p}
                    onPress={() => setPriority(p)}
                    style={[styles.pill, priority === p && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, priority === p && styles.pillTextActive]}>{p}</Text>
                  </Pressable>
                ))}
              </View>

              {kindMeta.supportsSubmission ? (
                <>
                  <Text style={styles.label}>طريقة التسليم</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
                    {SUBMISSION_METHODS.map((m) => (
                      <Pressable
                        key={m.id}
                        onPress={() => setSubmissionMethod(m.id)}
                        style={[styles.pill, submissionMethod === m.id && styles.pillActive]}
                      >
                        <Text style={[styles.pillText, submissionMethod === m.id && styles.pillTextActive]}>
                          {m.label}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </>
              ) : null}

              <Text style={styles.label}>مرفق تعليمي (رابط أو ملف)</Text>
              <View style={styles.twoCol}>
                <TextInput
                  value={attachmentUrl}
                  onChangeText={setAttachmentUrl}
                  placeholder="https://... أو ارفع ملفاً"
                  placeholderTextColor={muted}
                  style={[styles.input, { flex: 1 }]}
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
                    style={styles.uploadBtn}
                  >
                    <Text style={styles.uploadBtnText}>{uploading ? "رفع..." : "رفع ملف"}</Text>
                  </Pressable>
                ) : null}
              </View>

              {/* اختيار الطلاب المستهدفين */}
              <View style={styles.studentsHeader}>
                <Text style={styles.label}>
                  الطلاب المستهدفون ({selectedStudentOpenIds.length} / {studentsQuery.data?.length ?? 0})
                </Text>
                {(studentsQuery.data?.length ?? 0) > 0 ? (
                  <View style={styles.rowGap}>
                    <Pressable onPress={selectAllClassStudents} style={styles.miniActionBtn}>
                      <Text style={styles.miniActionText}>تحديد الكل</Text>
                    </Pressable>
                    {selectedStudentOpenIds.length > 0 ? (
                      <Pressable onPress={() => setSelectedStudentOpenIds([])} style={styles.miniActionBtn}>
                        <Text style={styles.miniActionText}>مسح</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>
              {!classId ? (
                <Text style={styles.mutedHint}>اختر الصف أولاً لعرض طلابه.</Text>
              ) : !(studentsQuery.data?.length ?? 0) ? (
                <Text style={styles.mutedHint}>لا يوجد طلاب مسجلون في هذا الصف حالياً.</Text>
              ) : (
                <View style={styles.studentsList}>
                  {studentsQuery.data!.map((stu) => {
                    const checked = selectedStudentOpenIds.includes(stu.openId);
                    return (
                      <Pressable
                        key={stu.id}
                        onPress={() => toggleStudent(stu.openId)}
                        style={[styles.studentItem, checked && styles.studentItemActive]}
                      >
                        <Text style={styles.studentItemText}>{stu.name || stu.openId}</Text>
                        <MaterialIcons
                          name={checked ? "check-box" : "check-box-outline-blank"}
                          size={20}
                          color={checked ? skyText : muted}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              )}

              {/* معاينة المهمة */}
              {previewOpen ? (
                <View style={styles.previewBox}>
                  <Text style={styles.previewHeading}>معاينة كما ستظهر في واجهة الطالب:</Text>
                  <Text style={styles.previewLine}>
                    • النوع: {kindMeta.label} | الصف: {selectedClass ? formatClassDisplayName(selectedClass.name, selectedClass.section) : "غير محدد"}
                  </Text>
                  <Text style={styles.previewLine}>
                    • المادة: {selectedSubject?.name ?? "غير محددة"} | الدرس: {lessonTitle || "—"}
                  </Text>
                  <Text style={styles.previewLine}>
                    • العنوان: {title.trim() || lessonTitle.trim() || "—"}
                  </Text>
                  <Text style={styles.previewLine}>
                    • التنفيذ: {executionDate} {startTime ? `(${startTime}${endTime ? `–${endTime}` : ""})` : ""} · المدة: {estimatedMinutes} د · الأولوية: {priority}
                  </Text>
                  <Text style={styles.previewLine}>
                    • الطلاب المستهدفون: {selectedStudentOpenIds.length} طالب
                  </Text>
                  {description.trim() ? <Text style={styles.previewDesc}>{description.trim()}</Text> : null}
                </View>
              ) : null}

              {validationErrors.length > 0 ? (
                <View style={styles.errorBox}>
                  {validationErrors.map((err) => (
                    <Text key={err} style={styles.errorText}>
                      • {err}
                    </Text>
                  ))}
                </View>
              ) : null}

              <View style={styles.footerBtns}>
                <Pressable onPress={() => setPreviewOpen((v) => !v)} style={styles.outlineBtn}>
                  <Text style={styles.outlineBtnText}>{previewOpen ? "إخفاء المعاينة" : "معاينة"}</Text>
                </Pressable>
                <Pressable
                  onPress={() => void submit("draft")}
                  disabled={createTaskMutation.isPending}
                  style={styles.outlineBtn}
                >
                  <Text style={styles.outlineBtnText}>حفظ كمسودة</Text>
                </Pressable>
                <Pressable
                  onPress={() => void submit("published")}
                  disabled={createTaskMutation.isPending}
                  style={[styles.primaryBtn, { flex: 1 }]}
                >
                  <MaterialIcons name="send" size={16} color="#fff" />
                  <Text style={styles.primaryBtnText}>
                    {createTaskMutation.isPending ? "جارٍ النشر..." : "نشر للطلاب"}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  entryCard: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    marginBottom: 14,
  },
  entryHeader: { flexDirection: "row-reverse", alignItems: "center", gap: 8, marginBottom: 10 },
  entryTitle: { fontSize: 16, fontWeight: "800", color: navy, textAlign: "right" },
  entrySub: { fontSize: 12, color: muted, textAlign: "right", marginTop: 2, lineHeight: 18 },
  prefillBanner: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#EAF3FF",
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "#BFDBFE",
  },
  prefillText: { flex: 1, fontSize: 12, fontWeight: "700", color: navy, textAlign: "right" },
  kindsGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8 },
  kindChip: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#F4F8FD",
    borderWidth: 1,
    borderColor: "#D6E4F5",
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  kindChipText: { fontSize: 12, fontWeight: "700", color: navy },
  successBanner: {
    marginTop: 10,
    backgroundColor: "#E7F8F0",
    color: green,
    fontSize: 12,
    fontWeight: "700",
    padding: 10,
    borderRadius: 10,
    textAlign: "right",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(13,39,71,0.45)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: "92%",
    paddingTop: 14,
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  modalHeader: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#E6EEF8",
  },
  modalTitle: { fontSize: 16, fontWeight: "800", color: navy },
  closeBtn: { padding: 6, borderRadius: 10, backgroundColor: "#F2F6FC" },
  modalBody: { paddingVertical: 12, gap: 8 },
  label: { fontSize: 12, fontWeight: "700", color: ink, textAlign: "right", marginTop: 4 },
  input: {
    backgroundColor: "#F8FBFF",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: ink,
  },
  twoCol: { flexDirection: "row-reverse", gap: 8, alignItems: "flex-end" },
  rowGap: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6, alignItems: "center" },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: "#F2F6FC",
    borderWidth: 1,
    borderColor: "#DCE7F5",
  },
  pillActive: { backgroundColor: navy, borderColor: navy },
  pillText: { fontSize: 12, fontWeight: "700", color: ink },
  pillTextActive: { color: "#fff" },
  loadBanner: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 6 },
  loadText: { fontSize: 12, fontWeight: "700", textAlign: "right", lineHeight: 18 },
  suggestDateBtn: {
    alignSelf: "flex-end",
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  suggestDateBtnText: { fontSize: 11, fontWeight: "800", color: navy },
  uploadBtn: {
    backgroundColor: "#EAF3FF",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: "#BFDBFE",
  },
  uploadBtnText: { fontSize: 12, fontWeight: "800", color: skyText },
  studentsHeader: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 6,
  },
  miniActionBtn: {
    backgroundColor: "#EAF3FF",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  miniActionText: { fontSize: 11, fontWeight: "700", color: skyText },
  studentsList: { gap: 6 },
  studentItem: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#F8FBFF",
    borderWidth: 1,
    borderColor: "#E1EAF4",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  studentItemActive: { backgroundColor: "#EAF3FF", borderColor: "#93C5FD" },
  studentItemText: { fontSize: 13, fontWeight: "600", color: ink },
  mutedHint: { fontSize: 12, color: muted, textAlign: "right" },
  previewBox: {
    backgroundColor: "#F4F8FD",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    borderRadius: 12,
    padding: 12,
    gap: 4,
    marginTop: 6,
  },
  previewHeading: { fontSize: 13, fontWeight: "800", color: navy, textAlign: "right", marginBottom: 4 },
  previewLine: { fontSize: 12, color: ink, textAlign: "right" },
  previewDesc: { fontSize: 12, color: muted, textAlign: "right", marginTop: 4 },
  errorBox: {
    backgroundColor: "#FFF1F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 12,
    padding: 10,
    gap: 3,
  },
  errorText: { fontSize: 12, fontWeight: "700", color: red, textAlign: "right" },
  footerBtns: { flexDirection: "row-reverse", gap: 8, marginTop: 10 },
  outlineBtn: {
    borderWidth: 1,
    borderColor: "#CBD8EA",
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  outlineBtnText: { fontSize: 12, fontWeight: "800", color: navy },
  primaryBtn: {
    flexDirection: "row-reverse",
    gap: 6,
    backgroundColor: navy,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { fontSize: 13, fontWeight: "800", color: "#fff" },
});
