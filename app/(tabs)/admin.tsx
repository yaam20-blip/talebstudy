import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { AdminUserManagementCenter } from "@/components/admin-user-management";
import { SchoolBrandingPanel } from "@/components/school-branding-panel";
import { ScreenContainer } from "@/components/screen-container";
import { SchoolReportsPanel } from "@/components/school-reports-panel";
import { SelectDropdown } from "@/components/select-dropdown";
import { trpc } from "@/lib/trpc";
import {
  ARABIC_WEEKDAYS,
  CLASS_SECTIONS,
  DEFAULT_SCHOOL_SUBJECTS,
  SCHOOL_GRADE_LEVELS,
  formatClassDisplayName,
} from "@/shared/learning";

const ink = "#12233B";
const muted = "#4F6075";
const navy = "#0D2747";
const sky = "#1D5FAF";
const border = "#D7E1EC";
const emptySchoolId = "00000000-0000-0000-0000-000000000000";
const PAGE_SIZE = 20;

type AdminTab = "users" | "branding" | "members" | "structure" | "timetable" | "assignments" | "reports" | "audit";

const ADMIN_TABS: { id: AdminTab; label: string; icon: keyof typeof MaterialIcons.glyphMap }[] = [
  { id: "users", label: "المستخدمون والصلاحيات", icon: "manage-accounts" },
  { id: "branding", label: "الهوية البصرية", icon: "palette" },
  { id: "members", label: "العضويات والدعوات", icon: "group-add" },
  { id: "structure", label: "الصفوف والمواد", icon: "class" },
  { id: "timetable", label: "الجداول والحصص", icon: "schedule" },
  { id: "assignments", label: "التكليفات", icon: "assignment-ind" },
  { id: "reports", label: "التقارير والتحليلات", icon: "analytics" },
  { id: "audit", label: "سجل التدقيق", icon: "history" },
];

export default function SchoolAdminScreen() {
  const [activeTab, setActiveTab] = useState<AdminTab>("users");
  const [membersPage, setMembersPage] = useState(0);
  const [linksPage, setLinksPage] = useState(0);
  const [assignmentsPage, setAssignmentsPage] = useState(0);
  const [auditPage, setAuditPage] = useState(0);

  const [grade, setGrade] = useState<string>(SCHOOL_GRADE_LEVELS[0].label);
  const [section, setSection] = useState<string>(CLASS_SECTIONS[0]);
  const [className, setClassName] = useState<string>(
    formatClassDisplayName(SCHOOL_GRADE_LEVELS[0].label, CLASS_SECTIONS[0]),
  );
  const [semester, setSemester] = useState("الفصل الأول");
  const [subjectName, setSubjectName] = useState("");
  const [subjectColor, setSubjectColor] = useState("#1D5FAF");
  const [ttClassId, setTtClassId] = useState("");
  const [ttSubjectId, setTtSubjectId] = useState("");
  const [ttTeacherOpenId, setTtTeacherOpenId] = useState("");
  const [ttDay, setTtDay] = useState(0);
  const [ttPeriod, setTtPeriod] = useState("1");
  const [ttStartTime, setTtStartTime] = useState("08:00");
  const [ttEndTime, setTtEndTime] = useState("08:45");
  const [ttRoom, setTtRoom] = useState("");
  const [memberOpenId, setMemberOpenId] = useState("");
  const [memberRole, setMemberRole] = useState<"teacher" | "student" | "parent">("student");
  const [parentOpenId, setParentOpenId] = useState("");
  const [studentOpenId, setStudentOpenId] = useState("");
  const [relationship, setRelationship] = useState("");
  const [message, setMessage] = useState("إدارة المدرسة متاحة لمدير المدرسة فقط.");
  const [selectedSchoolId, setSelectedSchoolId] = useState<string | null>(null);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [classMemberOpenId, setClassMemberOpenId] = useState("");
  const [bulkOpenIds, setBulkOpenIds] = useState("");
  const [assignmentTeacherOpenId, setAssignmentTeacherOpenId] = useState("");
  const [assignmentClassId, setAssignmentClassId] = useState("");
  const [assignmentSubjectId, setAssignmentSubjectId] = useState("");
  const [inviteRole, setInviteRole] = useState<"student" | "teacher" | "parent">("student");
  const [inviteClassId, setInviteClassId] = useState<string | null>(null);

  const schoolsQuery = trpc.school.managedSchools.useQuery(undefined, { retry: false });
  const activeSchoolId = selectedSchoolId ?? schoolsQuery.data?.[0]?.id ?? null;
  const utils = trpc.useUtils();

  // تحميل كسول للاستعلامات: كل استعلام يُفعَّل فقط عند فتح التبويب الذي يحتاجه.
  const classesQuery = trpc.school.classes.useQuery(
    { schoolId: activeSchoolId ?? emptySchoolId },
    {
      enabled: Boolean(
        activeSchoolId &&
          (activeTab === "members" || activeTab === "structure" || activeTab === "timetable" || activeTab === "assignments"),
      ),
      retry: false,
    },
  );
  const timetableQuery = trpc.learning.listSchoolTimetable.useQuery(
    { schoolId: activeSchoolId ?? emptySchoolId, dayOfWeek: ttDay },
    { enabled: Boolean(activeSchoolId && activeTab === "timetable"), retry: false },
  );
  const inviteCodesQuery = trpc.school.inviteCodes.useQuery(
    { schoolId: activeSchoolId ?? emptySchoolId },
    { enabled: Boolean(activeSchoolId && activeTab === "members"), retry: false },
  );
  const subjectsQuery = trpc.school.subjects.useQuery(
    { schoolId: activeSchoolId ?? emptySchoolId },
    {
      enabled: Boolean(
        activeSchoolId && (activeTab === "structure" || activeTab === "timetable" || activeTab === "assignments"),
      ),
      retry: false,
    },
  );
  const membersQuery = trpc.memberships.members.useQuery(
    {
      schoolId: activeSchoolId ?? emptySchoolId,
      limit: activeTab === "assignments" || activeTab === "timetable" ? 200 : PAGE_SIZE,
      offset: activeTab === "assignments" || activeTab === "timetable" ? 0 : membersPage * PAGE_SIZE,
    },
    {
      enabled: Boolean(
        activeSchoolId && (activeTab === "members" || activeTab === "timetable" || activeTab === "assignments"),
      ),
      retry: false,
    },
  );
  const linksQuery = trpc.memberships.parentLinks.useQuery(
    { schoolId: activeSchoolId ?? emptySchoolId, limit: PAGE_SIZE, offset: linksPage * PAGE_SIZE },
    { enabled: Boolean(activeSchoolId && activeTab === "members"), retry: false },
  );
  const schoolStudentsQuery = trpc.memberships.schoolStudents.useQuery(
    { schoolId: activeSchoolId ?? emptySchoolId },
    { enabled: Boolean(activeSchoolId && activeTab === "structure"), retry: false },
  );
  const classMembersQuery = trpc.memberships.classMembers.useQuery(
    { schoolId: activeSchoolId ?? emptySchoolId, classId: selectedClassId ?? emptySchoolId },
    { enabled: Boolean(activeSchoolId && selectedClassId && activeTab === "structure"), retry: false },
  );
  const assignmentsQuery = trpc.memberships.assignments.useQuery(
    { schoolId: activeSchoolId ?? emptySchoolId, limit: PAGE_SIZE, offset: assignmentsPage * PAGE_SIZE },
    { enabled: Boolean(activeSchoolId && activeTab === "assignments"), retry: false },
  );
  const auditQuery = trpc.audit.list.useQuery(
    { schoolId: activeSchoolId ?? emptySchoolId, limit: PAGE_SIZE, offset: auditPage * PAGE_SIZE },
    { enabled: Boolean(activeSchoolId && activeTab === "audit"), retry: false },
  );

  const createClass = trpc.school.createClass.useMutation();
  const createSubject = trpc.school.createSubject.useMutation();
  const setSubjectActive = trpc.school.setSubjectActive.useMutation();
  const createInviteCode = trpc.school.createInviteCode.useMutation();
  const revokeInviteCode = trpc.school.revokeInviteCode.useMutation();
  const upsertSlotMutation = trpc.learning.upsertTimetableSlot.useMutation();
  const deleteSlotMutation = trpc.learning.deleteTimetableSlot.useMutation();
  const upsertMember = trpc.memberships.upsert.useMutation();
  const setMemberActive = trpc.memberships.setActive.useMutation();
  const createLink = trpc.memberships.createParentLink.useMutation();
  const deleteLink = trpc.memberships.deleteParentLink.useMutation();
  const addClassMember = trpc.memberships.addClassMember.useMutation();
  const removeClassMember = trpc.memberships.removeClassMember.useMutation();
  const importClassMembers = trpc.memberships.importClassMembers.useMutation();
  const upsertAssignment = trpc.memberships.upsertAssignment.useMutation();
  const setAssignmentActive = trpc.memberships.setAssignmentActive.useMutation();

  const refreshStructure = async () => {
    await Promise.all([classesQuery.refetch(), subjectsQuery.refetch(), schoolsQuery.refetch()]);
  };

  const selectSchool = (id: string) => {
    setSelectedSchoolId(id);
    setSelectedClassId(null);
    setInviteClassId(null);
    setAssignmentClassId("");
    setAssignmentSubjectId("");
    setMembersPage(0);
    setLinksPage(0);
    setAssignmentsPage(0);
    setAuditPage(0);
  };

  const selectGradeLevel = (nextGrade: string) => {
    setGrade(nextGrade);
    setClassName(formatClassDisplayName(nextGrade, section));
  };

  const selectSectionCode = (nextSection: string) => {
    setSection(nextSection);
    setClassName(formatClassDisplayName(grade, nextSection));
  };

  const submitClass = async () => {
    const resolvedName = className.trim() || formatClassDisplayName(grade, section);
    if (!activeSchoolId || !resolvedName) return;
    try {
      const year = new Date().getFullYear();
      await createClass.mutateAsync({
        schoolId: activeSchoolId,
        name: resolvedName,
        grade: grade.trim() || undefined,
        section: section.trim() || undefined,
        semester: semester.trim() || undefined,
        academicYear: `${year}-${year + 1}`,
      });
      setClassName(formatClassDisplayName(grade, section));
      setMessage(`تم إنشاء «${resolvedName}» وتحديث قائمة الفصول.`);
      await refreshStructure();
    } catch {
      setMessage("تعذر إنشاء الصف. تحقق من عضوية مدير المدرسة أو عدم تكرار الاسم.");
    }
  };

  const submitTimetableSlot = async () => {
    if (!activeSchoolId || !ttClassId || !ttSubjectId || !ttTeacherOpenId.trim()) {
      setMessage("اختر الصف والمادة والمعلم لإضافة الحصة إلى الجدول.");
      return;
    }
    try {
      await upsertSlotMutation.mutateAsync({
        schoolId: activeSchoolId,
        classId: ttClassId,
        subjectId: ttSubjectId,
        teacherOpenId: ttTeacherOpenId.trim(),
        dayOfWeek: ttDay,
        periodNumber: Math.max(1, Math.min(12, Number(ttPeriod) || 1)),
        startTime: ttStartTime.trim(),
        endTime: ttEndTime.trim(),
        room: ttRoom.trim() || null,
      });
      setMessage("تم حفظ الحصة في الجدول المدرسي وربط تكليف المعلم تلقائياً.");
      await timetableQuery.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر حفظ الحصة في الجدول.");
    }
  };

  const submitSubject = async () => {
    if (!activeSchoolId || !subjectName.trim()) return;
    try {
      await createSubject.mutateAsync({ schoolId: activeSchoolId, name: subjectName.trim(), color: subjectColor });
      setSubjectName("");
      setSubjectColor("#1D5FAF");
      setMessage("تمت إضافة المادة إلى المدرسة.");
      await refreshStructure();
    } catch {
      setMessage("تعذر إضافة المادة. تحقق من عدم تكرار الاسم.");
    }
  };

  const submitInviteCode = async () => {
    if (!activeSchoolId) return;
    try {
      const created = await createInviteCode.mutateAsync({
        schoolId: activeSchoolId,
        role: inviteRole,
        classId: inviteRole === "student" ? inviteClassId : null,
        maxUses: 50,
        expiresInDays: 14,
      });
      setMessage(`تم إنشاء رمز الدعوة بنجاح: ${created.code}`);
      await inviteCodesQuery.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر إنشاء رمز الدعوة.");
    }
  };

  const submitMember = async () => {
    if (!activeSchoolId || !memberOpenId.trim()) return;
    try {
      await upsertMember.mutateAsync({ schoolId: activeSchoolId, openId: memberOpenId.trim(), role: memberRole });
      setMemberOpenId("");
      setMessage("تم حفظ العضوية وتفعيلها.");
      await membersQuery.refetch();
    } catch {
      setMessage("تعذر حفظ العضوية.");
    }
  };

  const submitLink = async () => {
    if (!activeSchoolId || !parentOpenId.trim() || !studentOpenId.trim()) return;
    try {
      await createLink.mutateAsync({
        schoolId: activeSchoolId,
        parentOpenId: parentOpenId.trim(),
        studentOpenId: studentOpenId.trim(),
        relationship: relationship.trim() || undefined,
      });
      setParentOpenId("");
      setStudentOpenId("");
      setRelationship("");
      setMessage("تم ربط ولي الأمر بالطالب.");
      await linksQuery.refetch();
    } catch {
      setMessage("تعذر إنشاء الرابط. تأكد من العضويات الفعالة.");
    }
  };

  const toggleSubject = async (subject: { id: string; active: boolean }) => {
    if (!activeSchoolId) return;
    try {
      await setSubjectActive.mutateAsync({ schoolId: activeSchoolId, subjectId: subject.id, active: !subject.active });
      await utils.school.subjects.invalidate({ schoolId: activeSchoolId });
    } catch {
      setMessage("تعذر تحديث حالة المادة.");
    }
  };

  const submitClassMember = async () => {
    if (!activeSchoolId || !selectedClassId || !classMemberOpenId.trim()) return;
    try {
      const result = await addClassMember.mutateAsync({
        schoolId: activeSchoolId,
        classId: selectedClassId,
        studentOpenId: classMemberOpenId.trim(),
      });
      setClassMemberOpenId("");
      setMessage(result.added ? "تمت إضافة الطالب إلى الصف." : "الطالب موجود في الصف مسبقًا.");
      await classMembersQuery.refetch();
      await classesQuery.refetch();
    } catch {
      setMessage("تعذر إضافة الطالب. تأكد من عضويته الفعالة في المدرسة.");
    }
  };

  const submitBulkMembers = async () => {
    if (!activeSchoolId || !selectedClassId) return;
    const openIds = bulkOpenIds.split(/[\n,]+/).map((value) => value.trim()).filter(Boolean);
    if (!openIds.length) return;
    try {
      const result = await importClassMembers.mutateAsync({ schoolId: activeSchoolId, classId: selectedClassId, openIds });
      setBulkOpenIds("");
      setMessage(`تمت إضافة ${result.added}، موجود مسبقًا ${result.alreadyPresent}، ومرفوض ${result.rejected.length}.`);
      await classMembersQuery.refetch();
      await classesQuery.refetch();
    } catch {
      setMessage("تعذر الاستيراد. تحقق من الصف والعضويات.");
    }
  };

  const submitAssignment = async () => {
    if (!activeSchoolId || !assignmentTeacherOpenId || !assignmentClassId || !assignmentSubjectId) return;
    try {
      await upsertAssignment.mutateAsync({
        schoolId: activeSchoolId,
        teacherOpenId: assignmentTeacherOpenId,
        classId: assignmentClassId,
        subjectId: assignmentSubjectId,
      });
      setMessage("تم حفظ تكليف المعلم بالصف والمادة.");
      await assignmentsQuery.refetch();
    } catch {
      setMessage("تعذر حفظ التكليف. تحقق من أن المعلم فعال وأن الصف والمادة لنفس المدرسة.");
    }
  };

  const toggleAssignment = async (assignment: { id: string; active: boolean }) => {
    if (!activeSchoolId) return;
    try {
      await setAssignmentActive.mutateAsync({ schoolId: activeSchoolId, assignmentId: assignment.id, active: !assignment.active });
      await assignmentsQuery.refetch();
    } catch {
      setMessage("تعذر تحديث حالة التكليف.");
    }
  };

  const classMembers = classMembersQuery.data ?? [];
  const classMemberIds = new Set(classMembers.map((member) => member.openId));
  const availableStudents = (schoolStudentsQuery.data ?? []).filter((student) => !classMemberIds.has(student.openId));
  const teacherMembers = (membersQuery.data ?? []).filter((member) => member.role === "teacher" && member.active);
  const selectedClass = classesQuery.data?.find((item) => item.id === selectedClassId) ?? null;
  const activeSchool = schoolsQuery.data?.find((school) => school.id === activeSchoolId);

  if (schoolsQuery.isLoading) {
    return (
      <ScreenContainer safeAreaClassName="bg-[#F8FBFF]">
        <View style={styles.center}>
          <Text style={styles.muted}>جارٍ تحميل مدارس الإدارة...</Text>
        </View>
      </ScreenContainer>
    );
  }

  if (schoolsQuery.isError || !schoolsQuery.data?.length) {
    return (
      <ScreenContainer safeAreaClassName="bg-[#F8FBFF]">
        <View style={styles.center}>
          <MaterialIcons name="admin-panel-settings" size={36} color={sky} />
          <Text style={styles.emptyTitle}>لا توجد صلاحية إدارة مدرسة</Text>
          <Text style={styles.emptyText}>تظهر هذه الشاشة بعد ربط حسابك بعضوية school_admin في PostgreSQL.</Text>
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>إدارة المدرسة</Text>
            <Text style={styles.subtitle}>أنشئ الصفوف والمواد والعضويات من مصدر مركزي آمن</Text>
          </View>
          <View style={styles.headerIcon}>
            <MaterialIcons name="domain" size={24} color={sky} />
          </View>
        </View>

        <View style={styles.schoolPicker}>
          <Text style={styles.label}>المدرسة الحالية</Text>
          <View style={styles.schoolName}>
            <MaterialIcons name="school" size={19} color={sky} />
            <Text style={styles.schoolText}>{activeSchool?.name}</Text>
          </View>
          {(schoolsQuery.data?.length ?? 0) > 1 ? (
            <View style={styles.roleRow}>
              {schoolsQuery.data.map((school) => (
                <Pressable
                  key={school.id}
                  onPress={() => selectSchool(school.id)}
                  style={[styles.roleChip, activeSchoolId === school.id && styles.roleChipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: activeSchoolId === school.id }}
                >
                  <Text style={[styles.roleText, activeSchoolId === school.id && styles.roleTextActive]}>{school.name}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        <View style={styles.stats}>
          <Stat label="الصفوف" value={String(activeSchool?.classCount ?? 0)} icon="class" />
          <Stat label="المواد" value={String(activeSchool?.subjectCount ?? 0)} icon="menu-book" />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.subTabBar} accessibilityRole="tablist">
          {ADMIN_TABS.map((tab) => (
            <Pressable
              key={tab.id}
              onPress={() => setActiveTab(tab.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === tab.id }}
              style={[styles.subTab, activeTab === tab.id && styles.subTabActive]}
            >
              <MaterialIcons name={tab.icon} size={16} color={activeTab === tab.id ? "#fff" : sky} />
              <Text style={[styles.subTabText, activeTab === tab.id && styles.subTabTextActive]}>{tab.label}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {activeTab === "users" && activeSchoolId ? (
          <AdminUserManagementCenter schoolId={activeSchoolId} />
        ) : null}

        {activeTab === "branding" && activeSchoolId ? (
          <SchoolBrandingPanel schoolId={activeSchoolId} />
        ) : null}

        {activeTab === "members" ? (
          <>
            <SectionTitle title="إدارة العضويات" icon="group-add" />
            <View style={styles.card}>
              <TextInput value={memberOpenId} onChangeText={setMemberOpenId} placeholder="معرّف المستخدم openId" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <View style={styles.roleRow}>
                {(["student", "teacher", "parent"] as const).map((item) => (
                  <Pressable key={item} onPress={() => setMemberRole(item)} style={[styles.roleChip, memberRole === item && styles.roleChipActive]}>
                    <Text style={[styles.roleText, memberRole === item && styles.roleTextActive]}>
                      {item === "teacher" ? "معلم" : item === "parent" ? "ولي أمر" : "طالب"}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <PrimaryButton label={upsertMember.isPending ? "جارٍ الحفظ..." : "إضافة أو تفعيل العضوية"} onPress={submitMember} disabled={!memberOpenId.trim() || upsertMember.isPending} />
            </View>
            <View style={styles.card}>
              {membersQuery.data?.length ? (
                membersQuery.data.map((member) => (
                  <View key={member.membershipId} style={styles.listRow}>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{member.name || member.openId}</Text>
                      <Text style={styles.rowMeta}>{member.role} · {member.active ? "فعالة" : "معطلة"}</Text>
                    </View>
                    <Pressable
                      onPress={() =>
                        setMemberActive.mutate(
                          { schoolId: activeSchoolId!, membershipId: member.membershipId, active: !member.active },
                          {
                            onSuccess: () => membersQuery.refetch(),
                            onError: (error) => setMessage(error.message || "تعذر تحديث حالة العضوية."),
                          },
                        )
                      }
                      style={styles.smallButton}
                    >
                      <Text style={styles.smallButtonText}>{member.active ? "تعطيل" : "تفعيل"}</Text>
                    </Pressable>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>لا توجد عضويات في هذه الصفحة.</Text>
              )}
              <PaginationBar page={membersPage} count={membersQuery.data?.length ?? 0} pageSize={PAGE_SIZE} onChange={setMembersPage} />
            </View>

            <SectionTitle title="رموز الدعوة للانضمام الذاتي" icon="vpn-key" />
            <View style={styles.card}>
              <Text style={styles.label}>دور المدعو</Text>
              <View style={styles.roleRow}>
                {(["student", "teacher", "parent"] as const).map((item) => (
                  <Pressable
                    key={item}
                    onPress={() => {
                      setInviteRole(item);
                      if (item !== "student") setInviteClassId(null);
                    }}
                    style={[styles.roleChip, inviteRole === item && styles.roleChipActive]}
                  >
                    <Text style={[styles.roleText, inviteRole === item && styles.roleTextActive]}>
                      {item === "teacher" ? "معلم" : item === "parent" ? "ولي أمر" : "طالب"}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {inviteRole === "student" && classesQuery.data?.length ? (
                <>
                  <Text style={styles.label}>إلحاق تلقائي بصف (اختياري)</Text>
                  <View style={styles.roleRow}>
                    <Pressable
                      onPress={() => setInviteClassId(null)}
                      style={[styles.roleChip, inviteClassId === null && styles.roleChipActive]}
                    >
                      <Text style={[styles.roleText, inviteClassId === null && styles.roleTextActive]}>بدون صف</Text>
                    </Pressable>
                    {classesQuery.data.map((cls) => (
                      <Pressable
                        key={cls.id}
                        onPress={() => setInviteClassId(cls.id)}
                        style={[styles.roleChip, inviteClassId === cls.id && styles.roleChipActive]}
                      >
                        <Text style={[styles.roleText, inviteClassId === cls.id && styles.roleTextActive]}>{cls.name}</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}
              <PrimaryButton
                label={createInviteCode.isPending ? "جارٍ التوليد..." : "توليد رمز دعوة جديد"}
                onPress={submitInviteCode}
                disabled={createInviteCode.isPending}
              />
            </View>
            <View style={styles.card}>
              {inviteCodesQuery.data?.length ? (
                inviteCodesQuery.data.map((inv) => (
                  <View key={inv.id} style={styles.listRow}>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{inv.code}</Text>
                      <Text style={styles.rowMeta}>
                        {inv.role === "teacher" ? "معلم" : inv.role === "parent" ? "ولي أمر" : "طالب"}
                        {inv.className ? ` · ${inv.className}` : ""} · {inv.usesCount}/{inv.maxUses} ·{" "}
                        {inv.active ? "فعّال" : "متوقف"}
                      </Text>
                    </View>
                    {inv.active ? (
                      <Pressable
                        onPress={() =>
                          revokeInviteCode.mutate(
                            { schoolId: activeSchoolId!, inviteId: inv.id },
                            {
                              onSuccess: () => {
                                setMessage(`تم إيقاف الرمز ${inv.code}.`);
                                void inviteCodesQuery.refetch();
                              },
                              onError: (error) => setMessage(error.message || "تعذر إيقاف الرمز."),
                            },
                          )
                        }
                        style={styles.smallButton}
                      >
                        <Text style={styles.smallButtonText}>إيقاف</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>لا توجد رموز دعوة بعد. أنشئ رمزًا لمشاركته مع الطلاب أو المعلمين.</Text>
              )}
            </View>

            <SectionTitle title="ربط ولي الأمر بالطالب" icon="family-restroom" />
            <View style={styles.card}>
              <TextInput value={parentOpenId} onChangeText={setParentOpenId} placeholder="openId ولي الأمر" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <TextInput value={studentOpenId} onChangeText={setStudentOpenId} placeholder="openId الطالب" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <TextInput value={relationship} onChangeText={setRelationship} placeholder="صلة القرابة، مثال: الأب" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <PrimaryButton label={createLink.isPending ? "جارٍ الربط..." : "حفظ الرابط"} onPress={submitLink} disabled={!parentOpenId.trim() || !studentOpenId.trim() || createLink.isPending} />
            </View>
            <View style={styles.card}>
              {linksQuery.data?.length ? (
                linksQuery.data.map((link) => (
                  <View key={`${link.parentId}-${link.studentId}`} style={styles.listRow}>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{link.parentName || link.parentOpenId} ← {link.studentName || link.studentOpenId}</Text>
                      <Text style={styles.rowMeta}>{link.relationship || "ولي أمر"}</Text>
                    </View>
                    <Pressable
                      onPress={() =>
                        deleteLink.mutate(
                          { schoolId: activeSchoolId!, parentOpenId: link.parentOpenId, studentOpenId: link.studentOpenId },
                          {
                            onSuccess: () => linksQuery.refetch(),
                            onError: () => setMessage("تعذر حذف الرابط الأسري."),
                          },
                        )
                      }
                      style={styles.smallButton}
                    >
                      <Text style={styles.smallButtonText}>حذف</Text>
                    </Pressable>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>لا توجد روابط أسرية في هذه الصفحة.</Text>
              )}
              <PaginationBar page={linksPage} count={linksQuery.data?.length ?? 0} pageSize={PAGE_SIZE} onChange={setLinksPage} />
            </View>
          </>
        ) : null}

        {activeTab === "structure" ? (
          <>
            <SectionTitle title="إنشاء صف وشعبة" icon="add-business" />
            <View style={styles.card}>
              <SelectDropdown
                label="الصف الدراسي (من الأول الأساسي حتى الثالث الثانوي)"
                placeholder="اختر الصف الدراسي"
                searchable
                value={grade}
                onChange={selectGradeLevel}
                options={SCHOOL_GRADE_LEVELS.map((item) => ({
                  value: item.label,
                  label: item.label,
                  subtitle: `المرحلة: ${item.stage}`,
                }))}
              />
              <Text style={styles.label}>الشعبة (أ – ز)</Text>
              <View style={styles.roleRow}>
                {CLASS_SECTIONS.map((sec) => (
                  <Pressable
                    key={sec}
                    onPress={() => selectSectionCode(sec)}
                    style={[styles.roleChip, section === sec && styles.roleChipActive]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: section === sec }}
                  >
                    <Text style={[styles.roleText, section === sec && styles.roleTextActive]}>
                      الشعبة {sec}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                value={className}
                onChangeText={setClassName}
                placeholder="اسم الفصل الظاهر (يتعبّأ تلقائياً ويمكن تخصيصه مثل: الصف الثالث الثانوي علمي - الشعبة أ)"
                placeholderTextColor={muted}
                style={styles.input}
                textAlign="right"
              />
              <TextInput value={semester} onChangeText={setSemester} placeholder="الفصل الدراسي (مثال: الفصل الأول)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <PrimaryButton label={createClass.isPending ? "جارٍ الإنشاء..." : "إضافة الصف والشعبة"} onPress={submitClass} disabled={!(className.trim() || grade.trim()) || createClass.isPending} />
            </View>

            <SectionTitle title="الصفوف الحالية" icon="class" />
            <View style={styles.card}>
              {classesQuery.data?.length ? (
                classesQuery.data.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => setSelectedClassId(item.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: selectedClassId === item.id }}
                    style={[styles.listRow, selectedClassId === item.id && styles.selectedRow]}
                  >
                    <View style={styles.rowIcon}>
                      <MaterialIcons name={selectedClassId === item.id ? "check-circle" : "groups"} size={18} color={sky} />
                    </View>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{item.name}</Text>
                      <Text style={styles.rowMeta}>{item.grade || "بدون مرحلة"} · {item.studentCount} طلاب</Text>
                    </View>
                  </Pressable>
                ))
              ) : (
                <Text style={styles.muted}>لم تتم إضافة صفوف بعد.</Text>
              )}
            </View>

            <SectionTitle title="أعضاء الصف" icon="groups" />
            <View style={styles.card}>
              <Text style={styles.rowTitle}>{selectedClass ? `الصف المحدد: ${selectedClass.name}` : "اختر صفًا من القائمة أعلاه"}</Text>
              {availableStudents.length ? (
                <>
                  <Text style={styles.subLabel}>طلاب متاحون</Text>
                  <View style={styles.roleRow}>
                    {availableStudents.map((student) => (
                      <Pressable
                        key={student.id}
                        onPress={() => setClassMemberOpenId(student.openId)}
                        style={[styles.roleChip, classMemberOpenId === student.openId && styles.roleChipActive]}
                      >
                        <Text style={[styles.roleText, classMemberOpenId === student.openId && styles.roleTextActive]}>
                          {student.name || student.openId}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}
              <TextInput value={classMemberOpenId} onChangeText={setClassMemberOpenId} placeholder="أو ألصق openId الطالب" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <PrimaryButton label={addClassMember.isPending ? "جارٍ الإضافة..." : "إضافة الطالب للصف"} onPress={submitClassMember} disabled={!selectedClassId || !classMemberOpenId.trim() || addClassMember.isPending} />
            </View>

            <View style={styles.card}>
              {classMembers.length ? (
                classMembers.map((member) => (
                  <View key={member.id} style={styles.listRow}>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{member.name || member.openId}</Text>
                      <Text style={styles.rowMeta}>{member.email || "طالب"} · {member.openId}</Text>
                    </View>
                    <Pressable
                      onPress={() =>
                        removeClassMember.mutate(
                          { schoolId: activeSchoolId!, classId: selectedClass!.id, studentOpenId: member.openId },
                          {
                            onSuccess: () => {
                              void classMembersQuery.refetch();
                              void classesQuery.refetch();
                            },
                            onError: () => setMessage("تعذر إزالة الطالب من الصف."),
                          },
                        )
                      }
                      style={styles.smallButton}
                    >
                      <Text style={styles.smallButtonText}>إزالة</Text>
                    </Pressable>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>{selectedClass ? "لا يوجد طلاب في هذا الصف بعد." : "اختر صفًا لعرض أعضائه."}</Text>
              )}
            </View>

            <View style={styles.card}>
              <TextInput value={bulkOpenIds} onChangeText={setBulkOpenIds} placeholder="استيراد جماعي: openId لكل سطر أو مفصولة بفاصلة" placeholderTextColor={muted} style={[styles.input, styles.multilineInput]} multiline textAlign="right" />
              <PrimaryButton label={importClassMembers.isPending ? "جارٍ الاستيراد..." : "استيراد الطلاب"} onPress={submitBulkMembers} disabled={!selectedClassId || !bulkOpenIds.trim() || importClassMembers.isPending} />
            </View>

            <SectionTitle title="إضافة مادة" icon="menu-book" />
            <View style={styles.card}>
              <SelectDropdown
                label="اختر مادة دراسية من القائمة المنسدلة"
                placeholder="اختر المادة الدراسية..."
                searchable
                value={DEFAULT_SCHOOL_SUBJECTS.find((s) => s.name === subjectName)?.name ?? null}
                onChange={(val) => {
                  const found = DEFAULT_SCHOOL_SUBJECTS.find((s) => s.name === val);
                  setSubjectName(val);
                  if (found) setSubjectColor(found.color);
                }}
                options={DEFAULT_SCHOOL_SUBJECTS.map((s) => ({
                  value: s.name,
                  label: s.name,
                  color: s.color,
                }))}
              />
              <TextInput value={subjectName} onChangeText={setSubjectName} placeholder="أو اكتب اسم مادة مخصصة" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <PrimaryButton label={createSubject.isPending ? "جارٍ الإضافة..." : "إضافة المادة"} onPress={submitSubject} disabled={!subjectName.trim() || createSubject.isPending} />
            </View>

            <SectionTitle title="المواد الحالية" icon="library-books" />
            <View style={styles.card}>
              {subjectsQuery.data?.length ? (
                subjectsQuery.data.map((subject) => (
                  <View key={subject.id} style={styles.listRow}>
                    <View style={[styles.colorDot, { backgroundColor: subject.color || sky }]} />
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{subject.name}</Text>
                      <Text style={styles.rowMeta}>{subject.active ? "نشطة" : "مؤرشفة"}</Text>
                    </View>
                    <Pressable onPress={() => toggleSubject(subject)} style={styles.smallButton} accessibilityRole="button">
                      <Text style={styles.smallButtonText}>{subject.active ? "أرشفة" : "تفعيل"}</Text>
                    </Pressable>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>لم تتم إضافة مواد بعد.</Text>
              )}
            </View>
          </>
        ) : null}

        {activeTab === "timetable" ? (
          <>
            <SectionTitle title="إدارة الجدول المدرسي وتوزيع الحصص" icon="schedule" />
            <View style={styles.card}>
              <Text style={styles.label}>اليوم الدراسي</Text>
              <View style={styles.roleRow}>
                {ARABIC_WEEKDAYS.slice(0, 5).map((day) => (
                  <Pressable
                    key={day.dayOfWeek}
                    onPress={() => setTtDay(day.dayOfWeek)}
                    style={[styles.roleChip, ttDay === day.dayOfWeek && styles.roleChipActive]}
                  >
                    <Text style={[styles.roleText, ttDay === day.dayOfWeek && styles.roleTextActive]}>{day.label}</Text>
                  </Pressable>
                ))}
              </View>
              <SelectDropdown
                label="الصف والشعبة"
                placeholder="اختر الصف والشعبة"
                searchable
                value={ttClassId || null}
                onChange={setTtClassId}
                options={(classesQuery.data ?? []).map((cls) => ({
                  value: cls.id,
                  label: cls.name,
                  subtitle: cls.section ? `الشعبة ${cls.section}` : cls.grade || undefined,
                }))}
                emptyText="أضف صفاً أولاً من تبويب الصفوف والمواد."
              />
              <SelectDropdown
                label="المادة الدراسية"
                placeholder="اختر المادة الدراسية"
                searchable
                value={ttSubjectId || null}
                onChange={setTtSubjectId}
                options={(subjectsQuery.data ?? [])
                  .filter((s) => s.active)
                  .map((sub) => ({
                    value: sub.id,
                    label: sub.name,
                    color: sub.color || sky,
                  }))}
                emptyText="أضف مادة دراسية أولاً من تبويب الصفوف والمواد."
              />
              <Text style={styles.label}>المعلم المكلف</Text>
              <View style={styles.roleRow}>
                {membersQuery.data
                  ?.filter((m) => m.role === "teacher" && m.active)
                  .map((t) => (
                    <Pressable
                      key={t.membershipId}
                      onPress={() => setTtTeacherOpenId(t.openId)}
                      style={[styles.roleChip, ttTeacherOpenId === t.openId && styles.roleChipActive]}
                    >
                      <Text style={[styles.roleText, ttTeacherOpenId === t.openId && styles.roleTextActive]}>
                        {t.name || t.openId}
                      </Text>
                    </Pressable>
                  ))}
              </View>
              <TextInput value={ttPeriod} onChangeText={setTtPeriod} placeholder="رقم الحصة (1 - 12)" keyboardType="numeric" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <TextInput value={ttStartTime} onChangeText={setTtStartTime} placeholder="وقت البداية (مثال: 08:00)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <TextInput value={ttEndTime} onChangeText={setTtEndTime} placeholder="وقت النهاية (مثال: 08:45)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <TextInput value={ttRoom} onChangeText={setTtRoom} placeholder="القاعة أو المختبر (اختياري)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <PrimaryButton
                label={upsertSlotMutation.isPending ? "جارٍ الحفظ..." : "إضافة أو تحديث الحصة"}
                onPress={submitTimetableSlot}
                disabled={upsertSlotMutation.isPending || !ttClassId || !ttSubjectId || !ttTeacherOpenId.trim()}
              />
            </View>
            <SectionTitle title="الحصص المجدولة لليوم المحدد" icon="event-note" />
            <View style={styles.card}>
              {timetableQuery.data?.length ? (
                timetableQuery.data.map((slot) => (
                  <View key={slot.id} style={styles.listRow}>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>
                        ح{slot.periodNumber}: {slot.subjectName} — {slot.className}{slot.section ? ` (${slot.section})` : ""}
                      </Text>
                      <Text style={styles.rowMeta}>
                        {slot.teacherName} · {slot.startTime}–{slot.endTime}{slot.room ? ` · ${slot.room}` : ""}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() =>
                        deleteSlotMutation.mutate(
                          { schoolId: activeSchoolId!, slotId: slot.id },
                          {
                            onSuccess: () => {
                              setMessage("تم حذف الحصة من الجدول.");
                              void timetableQuery.refetch();
                            },
                            onError: (err) => setMessage(err.message || "تعذر حذف الحصة."),
                          },
                        )
                      }
                      style={styles.smallButton}
                    >
                      <Text style={styles.smallButtonText}>حذف</Text>
                    </Pressable>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>لا توجد حصص مجدولة لهذا اليوم بعد.</Text>
              )}
            </View>
          </>
        ) : null}

        {activeTab === "assignments" ? (
          <>
            <SectionTitle title="تكليفات المعلمين" icon="assignment-ind" />
            <View style={styles.card}>
              <Text style={styles.subLabel}>المعلم</Text>
              <View style={styles.roleRow}>
                {teacherMembers.length ? (
                  teacherMembers.map((member) => (
                    <Pressable key={member.membershipId} onPress={() => setAssignmentTeacherOpenId(member.openId)} style={[styles.roleChip, assignmentTeacherOpenId === member.openId && styles.roleChipActive]}>
                      <Text style={[styles.roleText, assignmentTeacherOpenId === member.openId && styles.roleTextActive]}>{member.name || member.openId}</Text>
                    </Pressable>
                  ))
                ) : (
                  <Text style={styles.muted}>لا يوجد معلمون فعالون. أضف عضوية معلم أولًا.</Text>
                )}
              </View>
              <Text style={styles.subLabel}>الصف</Text>
              <View style={styles.roleRow}>
                {(classesQuery.data ?? []).map((item) => (
                  <Pressable key={item.id} onPress={() => setAssignmentClassId(item.id)} style={[styles.roleChip, assignmentClassId === item.id && styles.roleChipActive]}>
                    <Text style={[styles.roleText, assignmentClassId === item.id && styles.roleTextActive]}>{item.name}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.subLabel}>المادة</Text>
              <View style={styles.roleRow}>
                {(subjectsQuery.data ?? []).filter((subject) => subject.active).map((subject) => (
                  <Pressable key={subject.id} onPress={() => setAssignmentSubjectId(subject.id)} style={[styles.roleChip, assignmentSubjectId === subject.id && styles.roleChipActive]}>
                    <Text style={[styles.roleText, assignmentSubjectId === subject.id && styles.roleTextActive]}>{subject.name}</Text>
                  </Pressable>
                ))}
              </View>
              <PrimaryButton label={upsertAssignment.isPending ? "جارٍ الحفظ..." : "حفظ التكليف"} onPress={submitAssignment} disabled={!assignmentTeacherOpenId || !assignmentClassId || !assignmentSubjectId || upsertAssignment.isPending} />
            </View>

            <View style={styles.card}>
              {assignmentsQuery.data?.length ? (
                assignmentsQuery.data.map((assignment) => (
                  <View key={assignment.id} style={styles.listRow}>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{assignment.teacherName || assignment.teacherOpenId}</Text>
                      <Text style={styles.rowMeta}>{assignment.className} · {assignment.subjectName} · {assignment.active ? "فعال" : "موقوف"}</Text>
                    </View>
                    <Pressable onPress={() => toggleAssignment(assignment)} style={styles.smallButton} accessibilityRole="button">
                      <Text style={styles.smallButtonText}>{assignment.active ? "إيقاف" : "تفعيل"}</Text>
                    </Pressable>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>لا توجد تكليفات في هذه الصفحة.</Text>
              )}
              <PaginationBar page={assignmentsPage} count={assignmentsQuery.data?.length ?? 0} pageSize={PAGE_SIZE} onChange={setAssignmentsPage} />
            </View>
          </>
        ) : null}

        {activeTab === "reports" ? (
          <>
            <SectionTitle title="التقارير التنفيذية للمدرسة" icon="analytics" />
            <SchoolReportsPanel schoolId={activeSchoolId} />
          </>
        ) : null}

        {activeTab === "audit" ? (
          <>
            <SectionTitle title="سجل التدقيق" icon="history" />
            <View style={styles.card}>
              {auditQuery.data?.length ? (
                (auditQuery.data as { id: string; action: string; actorOpenId: string; targetType?: string | null; createdAt: string | Date }[]).map((entry) => (
                  <View key={entry.id} style={styles.listRow}>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{entry.action}</Text>
                      <Text style={styles.rowMeta}>{entry.actorOpenId} · {entry.targetType || "—"} · {new Date(entry.createdAt).toLocaleString("ar")}</Text>
                    </View>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>لا توجد أحداث مسجلة في هذه الصفحة.</Text>
              )}
              <PaginationBar page={auditPage} count={auditQuery.data?.length ?? 0} pageSize={PAGE_SIZE} onChange={setAuditPage} />
            </View>
          </>
        ) : null}

        <Text style={styles.message}>{message}</Text>
      </ScrollView>
    </ScreenContainer>
  );
}

function PaginationBar({
  page,
  count,
  pageSize,
  onChange,
}: {
  page: number;
  count: number;
  pageSize: number;
  onChange: (nextPage: number) => void;
}) {
  const hasPrev = page > 0;
  const hasNext = count >= pageSize;
  if (!hasPrev && !hasNext) return null;
  return (
    <View style={styles.paginationRow}>
      <Pressable
        disabled={!hasPrev}
        onPress={() => onChange(Math.max(0, page - 1))}
        style={[styles.pageButton, !hasPrev && styles.disabled]}
        accessibilityRole="button"
      >
        <Text style={styles.pageButtonText}>السابق</Text>
      </Pressable>
      <Text style={styles.pageIndicator}>صفحة {page + 1}</Text>
      <Pressable
        disabled={!hasNext}
        onPress={() => onChange(page + 1)}
        style={[styles.pageButton, !hasNext && styles.disabled]}
        accessibilityRole="button"
      >
        <Text style={styles.pageButtonText}>التالي</Text>
      </Pressable>
    </View>
  );
}

function SectionTitle({ title, icon }: { title: string; icon: keyof typeof MaterialIcons.glyphMap }) {
  return (
    <View style={styles.sectionTitle}>
      <MaterialIcons name={icon} size={19} color={sky} />
      <Text style={styles.sectionText}>{title}</Text>
    </View>
  );
}

function PrimaryButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.primary, disabled && styles.disabled]}>
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon: keyof typeof MaterialIcons.glyphMap }) {
  return (
    <View style={styles.stat}>
      <MaterialIcons name={icon} size={19} color={sky} />
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 38, writingDirection: "rtl" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 18 },
  headerCopy: { flex: 1 },
  title: { color: ink, fontSize: 26, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 12, marginTop: 5, textAlign: "right" },
  headerIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  schoolPicker: { backgroundColor: navy, borderRadius: 18, padding: 16, marginBottom: 12 },
  label: { color: "#B5CCE7", fontSize: 11, textAlign: "right" },
  subLabel: { color: muted, fontSize: 11, fontWeight: "800", textAlign: "right", marginTop: 6, marginBottom: 6 },
  schoolName: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  schoolText: { color: "#fff", fontSize: 16, fontWeight: "900" },
  stats: { flexDirection: "row", gap: 9, marginBottom: 16 },
  stat: { flex: 1, backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: border, padding: 13, alignItems: "center" },
  statValue: { color: ink, fontSize: 21, fontWeight: "900", marginTop: 5 },
  statLabel: { color: muted, fontSize: 10, marginTop: 2 },
  subTabBar: { gap: 8, paddingBottom: 16 },
  subTab: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#fff", borderWidth: 1, borderColor: "#C3CFDC", borderRadius: 12, paddingHorizontal: 13, paddingVertical: 9 },
  subTabActive: { backgroundColor: navy, borderColor: navy },
  subTabText: { color: ink, fontSize: 12, fontWeight: "800" },
  subTabTextActive: { color: "#fff" },
  sectionTitle: { flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 9, marginTop: 4 },
  sectionText: { color: ink, fontSize: 16, fontWeight: "900" },
  card: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: border, padding: 14, marginBottom: 18 },
  input: { height: 46, borderWidth: 1, borderColor: "#AEBCCD", borderRadius: 12, paddingHorizontal: 12, color: ink, marginBottom: 9, fontSize: 12 },
  multilineInput: { height: 84, paddingTop: 10 },
  primary: { backgroundColor: sky, borderRadius: 12, paddingVertical: 12, alignItems: "center", marginTop: 2 },
  primaryText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  disabled: { opacity: 0.45 },
  listRow: { flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: "#EDF1F6", paddingVertical: 10, gap: 9 },
  selectedRow: { backgroundColor: "#EAF3FF", borderRadius: 10, paddingHorizontal: 8 },
  rowIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  colorDot: { width: 12, height: 12, borderRadius: 6 },
  rowCopy: { flex: 1 },
  rowTitle: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" },
  rowMeta: { color: muted, fontSize: 10, marginTop: 3, textAlign: "right" },
  smallButton: { borderRadius: 9, paddingHorizontal: 9, paddingVertical: 7, backgroundColor: "#F5F8FC" },
  smallButtonText: { color: sky, fontSize: 10, fontWeight: "800" },
  paginationRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#EDF1F6" },
  pageButton: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: "#EAF3FF" },
  pageButtonText: { color: sky, fontSize: 11, fontWeight: "800" },
  pageIndicator: { color: muted, fontSize: 11, fontWeight: "700" },
  message: { color: muted, textAlign: "center", fontSize: 11, lineHeight: 17 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 30 },
  emptyTitle: { color: ink, fontSize: 16, fontWeight: "900", marginTop: 10, textAlign: "center" },
  emptyText: { color: muted, fontSize: 12, lineHeight: 19, marginTop: 6, textAlign: "center" },
  roleRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 9 },
  roleChip: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#C3CFDC" },
  roleChipActive: { backgroundColor: "#EAF3FF", borderColor: sky },
  roleText: { color: muted, fontSize: 11, fontWeight: "700" },
  roleTextActive: { color: sky },
  muted: { color: muted, fontSize: 11, textAlign: "right" },
});
