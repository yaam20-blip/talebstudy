import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { trpc } from "@/lib/trpc";

const ink = "#12233B";
const muted = "#4F6075";
const navy = "#0D2747";
const sky = "#1D5FAF";
const border = "#D7E1EC";
const emptySchoolId = "00000000-0000-0000-0000-000000000000";

export default function SchoolAdminScreen() {
  const [className, setClassName] = useState("");
  const [grade, setGrade] = useState("");
  const [subjectName, setSubjectName] = useState("");
  const [memberOpenId, setMemberOpenId] = useState("");
  const [memberRole, setMemberRole] = useState<"teacher" | "student" | "parent">("student");
  const [parentOpenId, setParentOpenId] = useState("");
  const [studentOpenId, setStudentOpenId] = useState("");
  const [relationship, setRelationship] = useState("");
  const [message, setMessage] = useState("إدارة الصفوف والمواد متاحة لمدير المدرسة فقط.");
  const schoolsQuery = trpc.school.managedSchools.useQuery(undefined, { retry: false });
  const activeSchoolId = schoolsQuery.data?.[0]?.id ?? null;
  const classesQuery = trpc.school.classes.useQuery({ schoolId: activeSchoolId ?? emptySchoolId }, { enabled: Boolean(activeSchoolId), retry: false });
  const subjectsQuery = trpc.school.subjects.useQuery({ schoolId: activeSchoolId ?? emptySchoolId }, { enabled: Boolean(activeSchoolId), retry: false });
  const utils = trpc.useUtils();
  const createClass = trpc.school.createClass.useMutation();
  const createSubject = trpc.school.createSubject.useMutation();
  const setSubjectActive = trpc.school.setSubjectActive.useMutation();
  const membersQuery = trpc.memberships.members.useQuery({ schoolId: activeSchoolId ?? emptySchoolId }, { enabled: Boolean(activeSchoolId), retry: false });
  const linksQuery = trpc.memberships.parentLinks.useQuery({ schoolId: activeSchoolId ?? emptySchoolId }, { enabled: Boolean(activeSchoolId), retry: false });
  const upsertMember = trpc.memberships.upsert.useMutation();
  const setMemberActive = trpc.memberships.setActive.useMutation();
  const createLink = trpc.memberships.createParentLink.useMutation();
  const deleteLink = trpc.memberships.deleteParentLink.useMutation();

  const refresh = async () => {
    await Promise.all([classesQuery.refetch(), subjectsQuery.refetch(), schoolsQuery.refetch()]);
  };

  const submitClass = async () => {
    if (!activeSchoolId || !className.trim()) return;
    try {
      await createClass.mutateAsync({ schoolId: activeSchoolId, name: className, grade, academicYear: "2026-2027" });
      setClassName("");
      setGrade("");
      setMessage("تم إنشاء الصف وتحديث القائمة.");
      await refresh();
    } catch {
      setMessage("تعذر إنشاء الصف. تحقق من عضوية مدير المدرسة.");
    }
  };

  const submitSubject = async () => {
    if (!activeSchoolId || !subjectName.trim()) return;
    try {
      await createSubject.mutateAsync({ schoolId: activeSchoolId, name: subjectName, color: "#1D5FAF" });
      setSubjectName("");
      setMessage("تمت إضافة المادة إلى المدرسة.");
      await refresh();
    } catch {
      setMessage("تعذر إضافة المادة حاليًا.");
    }
  };

  const submitMember = async () => { if (!activeSchoolId || !memberOpenId.trim()) return; try { await upsertMember.mutateAsync({ schoolId: activeSchoolId, openId: memberOpenId.trim(), role: memberRole }); setMemberOpenId(""); setMessage("تم حفظ العضوية وتفعيلها."); await membersQuery.refetch(); } catch { setMessage("تعذر حفظ العضوية."); } };
  const submitLink = async () => { if (!activeSchoolId || !parentOpenId.trim() || !studentOpenId.trim()) return; try { await createLink.mutateAsync({ schoolId: activeSchoolId, parentOpenId: parentOpenId.trim(), studentOpenId: studentOpenId.trim(), relationship: relationship.trim() || undefined }); setParentOpenId(""); setStudentOpenId(""); setRelationship(""); setMessage("تم ربط ولي الأمر بالطالب."); await linksQuery.refetch(); } catch { setMessage("تعذر إنشاء الرابط. تأكد من العضويات الفعالة."); } };

  const toggleSubject = async (subject: { id: string; active: boolean }) => {
    if (!activeSchoolId) return;
    try {
      await setSubjectActive.mutateAsync({ schoolId: activeSchoolId, subjectId: subject.id, active: !subject.active });
      await utils.school.subjects.invalidate({ schoolId: activeSchoolId });
    } catch {
      setMessage("تعذر تحديث حالة المادة.");
    }
  };

  if (schoolsQuery.isLoading) return <ScreenContainer safeAreaClassName="bg-[#F8FBFF]"><View style={styles.center}><Text style={styles.muted}>جارٍ تحميل مدارس الإدارة...</Text></View></ScreenContainer>;
  if (schoolsQuery.isError || !schoolsQuery.data?.length) return <ScreenContainer safeAreaClassName="bg-[#F8FBFF]"><View style={styles.center}><MaterialIcons name="admin-panel-settings" size={36} color={sky} /><Text style={styles.emptyTitle}>لا توجد صلاحية إدارة مدرسة</Text><Text style={styles.emptyText}>تظهر هذه الشاشة بعد ربط حسابك بعضوية school_admin في PostgreSQL.</Text></View></ScreenContainer>;

  return <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <View style={styles.header}><View style={styles.headerCopy}><Text style={styles.title}>إدارة المدرسة</Text><Text style={styles.subtitle}>أنشئ الصفوف والمواد من مصدر مركزي آمن</Text></View><View style={styles.headerIcon}><MaterialIcons name="domain" size={24} color={sky} /></View></View>
      <View style={styles.schoolPicker}><Text style={styles.label}>المدرسة الحالية</Text><View style={styles.schoolName}><MaterialIcons name="school" size={19} color={sky} /><Text style={styles.schoolText}>{schoolsQuery.data.find((school) => school.id === activeSchoolId)?.name}</Text></View></View>
      <View style={styles.stats}><Stat label="الصفوف" value={String(schoolsQuery.data.find((school) => school.id === activeSchoolId)?.classCount ?? 0)} icon="class" /><Stat label="المواد" value={String(schoolsQuery.data.find((school) => school.id === activeSchoolId)?.subjectCount ?? 0)} icon="menu-book" /></View>
      <SectionTitle title="إدارة العضويات" icon="group-add" />
      <View style={styles.card}><TextInput value={memberOpenId} onChangeText={setMemberOpenId} placeholder="معرّف Manus للمستخدم openId" placeholderTextColor={muted} style={styles.input} textAlign="right" /><View style={styles.roleRow}>{(["student", "teacher", "parent"] as const).map((item) => <Pressable key={item} onPress={() => setMemberRole(item)} style={[styles.roleChip, memberRole === item && styles.roleChipActive]}><Text style={[styles.roleText, memberRole === item && styles.roleTextActive]}>{item === "teacher" ? "معلم" : item === "parent" ? "ولي أمر" : "طالب"}</Text></Pressable>)}</View><PrimaryButton label={upsertMember.isPending ? "جارٍ الحفظ..." : "إضافة أو تفعيل العضوية"} onPress={submitMember} disabled={!memberOpenId.trim() || upsertMember.isPending} /></View>
      <View style={styles.card}>{membersQuery.data?.length ? membersQuery.data.map((member) => <View key={member.membershipId} style={styles.listRow}><View style={styles.rowCopy}><Text style={styles.rowTitle}>{member.name || member.openId}</Text><Text style={styles.rowMeta}>{member.role} · {member.active ? "فعالة" : "معطلة"}</Text></View><Pressable onPress={() => setMemberActive.mutate({ schoolId: activeSchoolId!, membershipId: member.membershipId, active: !member.active }, { onSuccess: () => membersQuery.refetch() })} style={styles.smallButton}><Text style={styles.smallButtonText}>{member.active ? "تعطيل" : "تفعيل"}</Text></Pressable></View>) : <Text style={styles.muted}>لا توجد عضويات بعد.</Text>}</View>
      <SectionTitle title="ربط ولي الأمر بالطالب" icon="family-restroom" />
      <View style={styles.card}><TextInput value={parentOpenId} onChangeText={setParentOpenId} placeholder="openId ولي الأمر" placeholderTextColor={muted} style={styles.input} textAlign="right" /><TextInput value={studentOpenId} onChangeText={setStudentOpenId} placeholder="openId الطالب" placeholderTextColor={muted} style={styles.input} textAlign="right" /><TextInput value={relationship} onChangeText={setRelationship} placeholder="صلة القرابة، مثال: الأب" placeholderTextColor={muted} style={styles.input} textAlign="right" /><PrimaryButton label={createLink.isPending ? "جارٍ الربط..." : "حفظ الرابط"} onPress={submitLink} disabled={!parentOpenId.trim() || !studentOpenId.trim() || createLink.isPending} /></View>
      <View style={styles.card}>{linksQuery.data?.length ? linksQuery.data.map((link) => <View key={`${link.parentId}-${link.studentId}`} style={styles.listRow}><View style={styles.rowCopy}><Text style={styles.rowTitle}>{link.parentName || link.parentOpenId} ← {link.studentName || link.studentOpenId}</Text><Text style={styles.rowMeta}>{link.relationship || "ولي أمر"}</Text></View><Pressable onPress={() => deleteLink.mutate({ schoolId: activeSchoolId!, parentOpenId: link.parentOpenId, studentOpenId: link.studentOpenId }, { onSuccess: () => linksQuery.refetch() })} style={styles.smallButton}><Text style={styles.smallButtonText}>حذف</Text></Pressable></View>) : <Text style={styles.muted}>لا توجد روابط أسرية بعد.</Text>}</View>
      <SectionTitle title="إنشاء صف" icon="add-business" />
      <View style={styles.card}><TextInput value={className} onChangeText={setClassName} placeholder="اسم الصف، مثال: الخامس أ" placeholderTextColor={muted} style={styles.input} textAlign="right" /><TextInput value={grade} onChangeText={setGrade} placeholder="المرحلة أو الصف" placeholderTextColor={muted} style={styles.input} textAlign="right" /><PrimaryButton label={createClass.isPending ? "جارٍ الإنشاء..." : "إضافة الصف"} onPress={submitClass} disabled={!className.trim() || createClass.isPending} /></View>
      <SectionTitle title="الصفوف الحالية" icon="class" />
      <View style={styles.card}>{classesQuery.data?.length ? classesQuery.data.map((item) => <View key={item.id} style={styles.listRow}><View style={styles.rowIcon}><MaterialIcons name="groups" size={18} color={sky} /></View><View style={styles.rowCopy}><Text style={styles.rowTitle}>{item.name}</Text><Text style={styles.rowMeta}>{item.grade || "بدون مرحلة"} · {item.studentCount} طلاب</Text></View></View>) : <Text style={styles.muted}>لم تتم إضافة صفوف بعد.</Text>}</View>
      <SectionTitle title="إضافة مادة" icon="menu-book" />
      <View style={styles.card}><TextInput value={subjectName} onChangeText={setSubjectName} placeholder="اسم المادة" placeholderTextColor={muted} style={styles.input} textAlign="right" /><PrimaryButton label={createSubject.isPending ? "جارٍ الإضافة..." : "إضافة المادة"} onPress={submitSubject} disabled={!subjectName.trim() || createSubject.isPending} /></View>
      <SectionTitle title="المواد الحالية" icon="library-books" />
      <View style={styles.card}>{subjectsQuery.data?.length ? subjectsQuery.data.map((subject) => <View key={subject.id} style={styles.listRow}><View style={[styles.colorDot, { backgroundColor: subject.color || sky }]} /><View style={styles.rowCopy}><Text style={styles.rowTitle}>{subject.name}</Text><Text style={styles.rowMeta}>{subject.active ? "نشطة" : "مؤرشفة"}</Text></View><Pressable onPress={() => toggleSubject(subject)} style={styles.smallButton} accessibilityRole="button"><Text style={styles.smallButtonText}>{subject.active ? "أرشفة" : "تفعيل"}</Text></Pressable></View>) : <Text style={styles.muted}>لم تتم إضافة مواد بعد.</Text>}</View>
      <Text style={styles.message}>{message}</Text>
    </ScrollView>
  </ScreenContainer>;
}

function SectionTitle({ title, icon }: { title: string; icon: keyof typeof MaterialIcons.glyphMap }) { return <View style={styles.sectionTitle}><MaterialIcons name={icon} size={19} color={sky} /><Text style={styles.sectionText}>{title}</Text></View>; }
function PrimaryButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) { return <Pressable onPress={onPress} disabled={disabled} style={[styles.primary, disabled && styles.disabled]}><Text style={styles.primaryText}>{label}</Text></Pressable>; }
function Stat({ label, value, icon }: { label: string; value: string; icon: keyof typeof MaterialIcons.glyphMap }) { return <View style={styles.stat}><MaterialIcons name={icon} size={19} color={sky} /><Text style={styles.statValue}>{value}</Text><Text style={styles.statLabel}>{label}</Text></View>; }

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 38, writingDirection: "rtl" }, header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 18 }, headerCopy: { flex: 1 }, title: { color: ink, fontSize: 26, fontWeight: "900", textAlign: "right" }, subtitle: { color: muted, fontSize: 12, marginTop: 5, textAlign: "right" }, headerIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" }, schoolPicker: { backgroundColor: navy, borderRadius: 18, padding: 16, marginBottom: 12 }, label: { color: "#B5CCE7", fontSize: 11, textAlign: "right" }, schoolName: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 }, schoolText: { color: "#fff", fontSize: 16, fontWeight: "900" }, stats: { flexDirection: "row", gap: 9, marginBottom: 22 }, stat: { flex: 1, backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: border, padding: 13, alignItems: "center" }, statValue: { color: ink, fontSize: 21, fontWeight: "900", marginTop: 5 }, statLabel: { color: muted, fontSize: 10, marginTop: 2 }, sectionTitle: { flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 9, marginTop: 4 }, sectionText: { color: ink, fontSize: 16, fontWeight: "900" }, card: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: border, padding: 14, marginBottom: 18 }, input: { height: 46, borderWidth: 1, borderColor: "#AEBCCD", borderRadius: 12, paddingHorizontal: 12, color: ink, marginBottom: 9, fontSize: 12 }, primary: { backgroundColor: sky, borderRadius: 12, paddingVertical: 12, alignItems: "center", marginTop: 2 }, primaryText: { color: "#fff", fontSize: 12, fontWeight: "900" }, disabled: { opacity: 0.45 }, listRow: { flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: "#EDF1F6", paddingVertical: 10, gap: 9 }, rowIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" }, colorDot: { width: 12, height: 12, borderRadius: 6 }, rowCopy: { flex: 1 }, rowTitle: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" }, rowMeta: { color: muted, fontSize: 10, marginTop: 3, textAlign: "right" }, smallButton: { borderRadius: 9, paddingHorizontal: 9, paddingVertical: 7, backgroundColor: "#F5F8FC" }, smallButtonText: { color: sky, fontSize: 10, fontWeight: "800" }, message: { color: muted, textAlign: "center", fontSize: 11, lineHeight: 17 }, center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 30 }, emptyTitle: { color: ink, fontSize: 16, fontWeight: "900", marginTop: 10, textAlign: "center" }, emptyText: { color: muted, fontSize: 12, lineHeight: 19, marginTop: 6, textAlign: "center" }, roleRow: { flexDirection: "row", gap: 7, marginBottom: 9 }, roleChip: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#C3CFDC" }, roleChipActive: { backgroundColor: "#EAF3FF", borderColor: sky }, roleText: { color: muted, fontSize: 11, fontWeight: "700" }, roleTextActive: { color: sky }, muted: { color: muted, fontSize: 11, textAlign: "right" },
});
