import { MaterialIcons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { SlotAttendancePanel } from "@/components/attendance-panel";
import { SelectDropdown } from "@/components/select-dropdown";
import {
  LessonApprovalPanel,
  TeacherTaskTrackingCard,
  TodayTimetableCard,
  type TimetableSlotView,
} from "@/components/smart-today-panels";
import { DEMO_MODE } from "@/constants/app-mode";
import { type TaskType, type useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import {
  CLASS_SECTIONS,
  HOMEWORK_CATEGORIES,
  SCHOOL_GRADE_LEVELS,
  formatClassDisplayName,
} from "@/shared/learning";
import { DataStateCard, TaskCard } from "./home-shared";
import { muted, navy, skyText, styles } from "./home-styles";

export function TeacherPanel({
  tasks,
  subjects,
  getSubject,
  newTitle,
  setNewTitle,
  newType,
  setNewType,
  demoSubjectId,
  setDemoSubjectId,
  demoGrade,
  setDemoGrade,
  demoSection,
  setDemoSection,
  unitNumber,
  setUnitNumber,
  lessonNumber,
  setLessonNumber,
  lessonTitle,
  setLessonTitle,
  submitTask,
}: {
  tasks: ReturnType<typeof useStudy>["tasks"];
  subjects: ReturnType<typeof useStudy>["subjects"];
  getSubject: ReturnType<typeof useStudy>["getSubject"];
  newTitle: string;
  setNewTitle: (value: string) => void;
  newType: TaskType;
  setNewType: (value: TaskType) => void;
  demoSubjectId: string;
  setDemoSubjectId: (value: string) => void;
  demoGrade: string;
  setDemoGrade: (value: string) => void;
  demoSection: string;
  setDemoSection: (value: string) => void;
  unitNumber: string;
  setUnitNumber: (value: string) => void;
  lessonNumber: string;
  setLessonNumber: (value: string) => void;
  lessonTitle: string;
  setLessonTitle: (value: string) => void;
  submitTask: () => void;
}) {
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false });
  const teacherSchools = trpc.teacher.schools.useQuery(undefined, { enabled: Boolean(meQuery.data), retry: false });
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [classId, setClassId] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [cloudMessage, setCloudMessage] = useState("");
  const activeSchoolId = schoolId ?? teacherSchools.data?.[0]?.id ?? null;
  const teacherClasses = trpc.teacher.classes.useQuery({ schoolId: activeSchoolId! }, { enabled: Boolean(meQuery.data && activeSchoolId), retry: false });
  const activeClassId = classId ?? teacherClasses.data?.[0]?.id ?? null;
  const teacherSubjects = trpc.teacher.subjects.useQuery({ schoolId: activeSchoolId!, classId: activeClassId! }, { enabled: Boolean(meQuery.data && activeSchoolId && activeClassId), retry: false });
  const teacherStudents = trpc.teacher.students.useQuery({ schoolId: activeSchoolId!, classId: activeClassId! }, { enabled: Boolean(meQuery.data && activeSchoolId && activeClassId), retry: false });
  const createCloudTask = trpc.tasks.create.useMutation();
  const updateCloudTask = trpc.tasks.update.useMutation();
  const deleteCloudTask = trpc.tasks.delete.useMutation();
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [trackingTaskId, setTrackingTaskId] = useState<string | null>(null);
  const [teacherDay, setTeacherDay] = useState<number>(() => Math.min(4, new Date().getDay()));
  const [selectedSlot, setSelectedSlot] = useState<TimetableSlotView | null>(null);
  const teacherTimetable = trpc.learning.todayTimetable.useQuery(
    { dayOfWeek: teacherDay, asRole: "teacher" },
    { enabled: Boolean(meQuery.data) && !DEMO_MODE, retry: false },
  );
  const utils = trpc.useUtils();
  // مفتاح ثابت لكل محاولة نشر: النقر المزدوج أو إعادة المحاولة لا تنشئ نسخة ثانية.
  const idempotencyKeyRef = useRef<string | null>(null);
  const recent = tasks.slice(-4).reverse();
  const cloudReady = Boolean(meQuery.data);

  const saveTaskEdit = async (taskId: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed.length < 2) return;
    try {
      await updateCloudTask.mutateAsync({ taskId, title: trimmed });
      setEditingTaskId(null);
      setEditingTitle("");
      setCloudMessage("تم تحديث المهمة بنجاح.");
      await utils.tasks.myTasks.invalidate();
    } catch {
      setCloudMessage("تعذر تعديل المهمة.");
    }
  };

  const removeTask = async (taskId: string) => {
    try {
      await deleteCloudTask.mutateAsync({ taskId });
      setCloudMessage("تم حذف المهمة.");
      await utils.tasks.myTasks.invalidate();
    } catch {
      setCloudMessage("تعذر حذف المهمة.");
    }
  };
  const submitCloudTask = async () => {
    const resolvedTitle = newTitle.trim() || lessonTitle.trim();
    if (!activeSchoolId || !activeClassId || !subjectId || !resolvedTitle || !studentIds.length) {
      setCloudMessage("اختر المدرسة والصف والمادة وأدخل اسم الدرس أو العنوان وحدد طالبًا واحدًا على الأقل.");
      return;
    }
    const idempotencyKey = idempotencyKeyRef.current ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    idempotencyKeyRef.current = idempotencyKey;
    try {
      await createCloudTask.mutateAsync({
        schoolId: activeSchoolId,
        classId: activeClassId,
        subjectId,
        title: resolvedTitle,
        type: newType,
        unitNumber: unitNumber.trim() || null,
        lessonNumber: lessonNumber.trim() || null,
        lessonTitle: lessonTitle.trim() || null,
        studentIds,
        idempotencyKey,
      });
      idempotencyKeyRef.current = null;
      await utils.tasks.myTasks.invalidate();
      setNewTitle("");
      setUnitNumber("");
      setLessonNumber("");
      setLessonTitle("");
      setStudentIds([]);
      setCloudMessage("تم نشر المهمة للطلاب المحددين.");
    } catch {
      setCloudMessage("تعذر نشر المهمة. تحقق من تكليفك بالصف والمادة؛ إعادة المحاولة آمنة ولن تكرر المهمة.");
    }
  };
  const toggleStudent = (id: string) => { idempotencyKeyRef.current = null; setStudentIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]); };
  return <>
    <View style={styles.roleHero}>
      <View style={styles.roleHeroIcon} accessible={false}><MaterialIcons accessible={false} name="edit-note" size={28} color="#9CC7FF" /></View>
      <View style={styles.roleHeroCopy}><Text style={styles.roleHeroTitle}>لوحة المعلم الذكية</Text><Text style={styles.roleHeroText}>اختر حصتك اليومية وسجّل الدرس لاعتماد المهمة المنزلية تلقائياً لطلاب الصف.</Text></View>
    </View>
    {cloudReady && !DEMO_MODE ? (
      <>
        <TodayTimetableCard
          title="جدول حصصي اليوم"
          selectedDay={teacherDay}
          onSelectDay={(d) => { setTeacherDay(d); setSelectedSlot(null); }}
          slots={(teacherTimetable.data?.slots ?? []) as TimetableSlotView[]}
          loading={teacherTimetable.isLoading}
          selectedSlotId={selectedSlot?.slotId ?? null}
          onSelectSlot={(slot) => setSelectedSlot(selectedSlot?.slotId === slot.slotId ? null : slot)}
          actionHint="اضغط على الحصة لتسجيل موضوع الدرس واعتماده"
        />
        {selectedSlot ? (
          <>
            <LessonApprovalPanel
              key={`${selectedSlot.slotId}-${selectedSlot.lessonDate}`}
              slot={selectedSlot}
              onSuccess={async () => {
                await Promise.all([teacherTimetable.refetch(), utils.tasks.myTasks.invalidate()]);
              }}
            />
            <SlotAttendancePanel
              key={`att-${selectedSlot.slotId}-${selectedSlot.lessonDate}`}
              slot={selectedSlot}
              onSaved={async () => {
                await utils.tasks.myTasks.invalidate();
              }}
            />
          </>
        ) : null}
      </>
    ) : null}
    <View style={styles.formCard}>
      <Text style={styles.cardTitle}>إضافة مهمة جديدة</Text>
      {cloudReady ? (
        <>
          <Text style={styles.formLabel}>المدرسة</Text>
          <View style={styles.selectorRow}>{teacherSchools.data?.map((school) => <Pressable key={school.id} onPress={() => { idempotencyKeyRef.current = null; setSchoolId(school.id); setClassId(null); setSubjectId(null); setStudentIds([]); }} style={[styles.selectorChip, activeSchoolId === school.id && styles.selectorChipActive]}><Text style={[styles.selectorText, activeSchoolId === school.id && styles.selectorTextActive]}>{school.name}</Text></Pressable>)}</View>
          <SelectDropdown
            label="الصف والشعبة"
            placeholder="اختر الصف والشعبة..."
            searchable
            value={activeClassId}
            onChange={(val) => { idempotencyKeyRef.current = null; setClassId(val); setSubjectId(null); setStudentIds([]); }}
            options={(teacherClasses.data ?? []).map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            emptyText="لا توجد صفوف مكلّف بها بعد."
          />
          <SelectDropdown
            label="المادة الدراسية"
            placeholder="اختر المادة الدراسية من القائمة..."
            searchable
            value={subjectId}
            onChange={(val) => { idempotencyKeyRef.current = null; setSubjectId(val); }}
            options={(teacherSubjects.data ?? []).map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            emptyText="اختر الصف أولاً لعرض المواد الدراسية."
          />
        </>
      ) : (
        <>
          <SelectDropdown
            label="الصف الدراسي (الأول الأساسي – الثالث الثانوي)"
            placeholder="اختر الصف الدراسي..."
            searchable
            value={demoGrade}
            onChange={setDemoGrade}
            options={SCHOOL_GRADE_LEVELS.map((g) => ({
              value: g.label,
              label: g.label,
              subtitle: `المرحلة: ${g.stage}`,
            }))}
          />
          <SelectDropdown
            label="الشعبة (أ – ز)"
            placeholder="اختر الشعبة..."
            value={demoSection}
            onChange={setDemoSection}
            options={CLASS_SECTIONS.map((sec) => ({
              value: sec,
              label: `الشعبة ${sec}`,
            }))}
          />
          <SelectDropdown
            label="المادة الدراسية"
            placeholder="اختر المادة الدراسية من القائمة..."
            searchable
            value={demoSubjectId}
            onChange={setDemoSubjectId}
            options={subjects.map((sub) => ({
              value: sub.id,
              label: sub.name,
              color: sub.color,
            }))}
          />
        </>
      )}

      <View style={styles.unitLessonRow}>
        <TextInput
          value={unitNumber}
          onChangeText={(value) => { idempotencyKeyRef.current = null; setUnitNumber(value); }}
          placeholder="رقم الوحدة (مثال: 1)"
          placeholderTextColor="#52657A"
          style={[styles.input, styles.halfInput]}
          textAlign="right"
          accessibilityLabel="رقم الوحدة"
        />
        <TextInput
          value={lessonNumber}
          onChangeText={(value) => { idempotencyKeyRef.current = null; setLessonNumber(value); }}
          placeholder="رقم الدرس (مثال: 3)"
          placeholderTextColor="#52657A"
          style={[styles.input, styles.halfInput]}
          textAlign="right"
          accessibilityLabel="رقم الدرس"
        />
      </View>
      <TextInput
        value={lessonTitle}
        onChangeText={(value) => { idempotencyKeyRef.current = null; setLessonTitle(value); }}
        placeholder="اسم الدرس (مثال: قوانين الحركة لنيوتن)"
        placeholderTextColor="#52657A"
        style={styles.input}
        textAlign="right"
        accessibilityLabel="اسم الدرس"
      />
      <TextInput
        value={newTitle}
        onChangeText={(value) => { idempotencyKeyRef.current = null; setNewTitle(value); }}
        onSubmitEditing={cloudReady ? () => void submitCloudTask() : submitTask}
        returnKeyType="done"
        placeholder="عنوان المهمة (اختياري إذا كتبت اسم الدرس — مثال: حل تدريبات الدرس)"
        placeholderTextColor="#52657A"
        style={styles.input}
        textAlign="right"
        accessibilityLabel="عنوان المهمة الجديدة"
        accessibilityHint="اكتب عنوان الدرس أو الواجب أو الامتحان ثم اضغط إضافة إلى خطة اليوم"
      />
      <View style={styles.typeRow} accessibilityRole="radiogroup">
        {(["درس", "واجب", "امتحان"] as TaskType[]).map((type) => (
          <Pressable
            key={type}
            onPress={() => { idempotencyKeyRef.current = null; setNewType(type); }}
            accessibilityRole="radio"
            accessibilityLabel={`نوع المهمة: ${type}`}
            accessibilityState={{ selected: newType === type }}
            style={[styles.typeChip, newType === type && styles.typeChipActive]}
          >
            <Text style={[styles.typeText, newType === type && styles.typeTextActive]}>{type}</Text>
          </Pressable>
        ))}
      </View>
      {cloudReady && <>
        <Text style={styles.formLabel}>الطلاب ({studentIds.length} محدد)</Text>
        <View style={styles.studentList}>{teacherStudents.data?.map((item) => <Pressable key={item.id} onPress={() => toggleStudent(item.openId)} style={[styles.studentRow, studentIds.includes(item.openId) && styles.studentRowActive]} accessibilityRole="checkbox" accessibilityState={{ checked: studentIds.includes(item.openId) }}><Text style={styles.studentName}>{item.name || item.openId}</Text><MaterialIcons name={studentIds.includes(item.openId) ? "check-box" : "check-box-outline-blank"} size={20} color={studentIds.includes(item.openId) ? skyText : muted} /></Pressable>)}</View>
        {cloudMessage ? <Text style={styles.formMessage}>{cloudMessage}</Text> : null}
      </>}
      <Pressable
        onPress={cloudReady ? submitCloudTask : submitTask}
        disabled={!(newTitle.trim() || lessonTitle.trim()) || (cloudReady && (!activeSchoolId || !activeClassId || !subjectId || !studentIds.length)) || createCloudTask.isPending}
        accessibilityRole="button"
        accessibilityLabel="إضافة المهمة إلى خطة اليوم"
        accessibilityState={{ disabled: !(newTitle.trim() || lessonTitle.trim()) }}
        style={[styles.primaryButton, !(newTitle.trim() || lessonTitle.trim()) && styles.primaryButtonDisabled]}
      >
        <MaterialIcons accessible={false} name="add" size={19} color="#fff" />
        <Text style={styles.primaryButtonText}>{cloudReady ? (createCloudTask.isPending ? "جارٍ النشر..." : "نشر المهمة للطلاب") : "إضافة إلى خطة اليوم"}</Text>
      </Pressable>
      <Text style={styles.formHint}>{cloudReady ? "اختر الصف والمادة من القوائم المنسدلة وأدخل رقم الوحدة ورقم الدرس واسم الدرس قبل النشر." : `ستُضاف المهمة لـ ${formatClassDisplayName(demoGrade, demoSection)} ومادة ${getSubject(demoSubjectId).name} مباشرة.`}</Text>
    </View>
    <View style={styles.sectionHeader}>
      <View><Text style={styles.sectionTitle}>آخر المهام المضافة</Text><Text style={styles.sectionSubtitle}>أحدث المهام المنشورة لطلابك</Text></View>
    </View>
    <View style={styles.taskList}>
      {recent.map((task) => (
        <View key={task.id}>
          <TaskCard task={task} subject={getSubject(task.subjectId)} />
          {cloudReady ? (
            editingTaskId === task.id ? (
              <View style={styles.inlineEditRow}>
                <TextInput
                  value={editingTitle}
                  onChangeText={setEditingTitle}
                  style={styles.inlineEditInput}
                  textAlign="right"
                  placeholder="عنوان المهمة المعدّل"
                  placeholderTextColor={muted}
                />
                <Pressable onPress={() => void saveTaskEdit(task.id)} disabled={updateCloudTask.isPending} style={styles.timerPrimaryBtn}>
                  <Text style={styles.timerPrimaryText}>حفظ</Text>
                </Pressable>
                <Pressable onPress={() => setEditingTaskId(null)} style={styles.timerSecondaryBtn}>
                  <Text style={styles.timerSecondaryText}>إلغاء</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.taskManageRow}>
                <Pressable
                  onPress={() => setTrackingTaskId(trackingTaskId === task.id ? null : task.id)}
                  style={styles.timerPrimaryBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.timerPrimaryText}>
                    {trackingTaskId === task.id ? "إخفاء المتابعة" : "متابعة الطلاب"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => { setEditingTaskId(task.id); setEditingTitle(task.title); }}
                  style={styles.timerSecondaryBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.timerSecondaryText}>تعديل</Text>
                </Pressable>
                <Pressable
                  onPress={() => void removeTask(task.id)}
                  disabled={deleteCloudTask.isPending}
                  style={styles.deleteTaskBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.deleteTaskText}>حذف</Text>
                </Pressable>
              </View>
            )
          ) : null}
          {cloudReady && trackingTaskId === task.id ? (
            <TeacherTaskTrackingCard taskId={task.id} />
          ) : null}
        </View>
      ))}
    </View>
  </>;
}

