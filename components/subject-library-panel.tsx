import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { DEMO_MODE } from "@/constants/app-mode";
import { trpc } from "@/lib/trpc";
import { pickAndUploadWebFile, resolveAttachmentHref } from "@/lib/uploads";
import type { UserRole } from "@/lib/study-store";

const navy = "#0D2747";
const sky = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const red = "#B42318";
const border = "#D7E1EC";

type ResourceType = "summary" | "worksheet" | "reference" | "file";

const RESOURCE_LABELS: Record<ResourceType, string> = {
  summary: "ملخص درس",
  worksheet: "ورقة عمل",
  reference: "مرجع إثرائي",
  file: "ملف PDF / صورة",
};

export function SubjectLibraryPanel({
  role,
  filterSubjectId,
}: {
  role: UserRole;
  filterSubjectId?: string | null;
}) {
  const isStaff = role === "teacher" || role === "admin";
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [resourceType, setResourceType] = useState<ResourceType>("summary");
  const [description, setDescription] = useState("");
  const [externalUrl, setExternalUrl] = useState("");
  const [uploadedFileId, setUploadedFileId] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [selectedSchoolId, setSelectedSchoolId] = useState<string | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const listQuery = trpc.library.list.useQuery(
    filterSubjectId ? { subjectId: filterSubjectId } : undefined,
    { enabled: !DEMO_MODE, retry: false },
  );

  const managedSchools = trpc.school.managedSchools.useQuery(undefined, {
    enabled: !DEMO_MODE && isStaff && showForm,
    retry: false,
  });
  const teacherSchools = trpc.teacher.schools.useQuery(undefined, {
    enabled: !DEMO_MODE && isStaff && showForm,
    retry: false,
  });

  const staffSchools = managedSchools.data?.length
    ? managedSchools.data
    : teacherSchools.data ?? [];
  const activeSchoolId = selectedSchoolId ?? staffSchools[0]?.id ?? null;

  const schoolSubjects = trpc.school.subjects.useQuery(
    { schoolId: activeSchoolId ?? "00000000-0000-0000-0000-000000000000" },
    { enabled: Boolean(!DEMO_MODE && isStaff && showForm && activeSchoolId), retry: false },
  );

  const activeSubjectId = selectedSubjectId ?? filterSubjectId ?? schoolSubjects.data?.[0]?.id ?? null;

  const createMutation = trpc.library.create.useMutation();
  const deleteMutation = trpc.library.delete.useMutation();

  const handleUploadFile = async () => {
    if (!activeSchoolId) {
      setFeedback("اختر المدرسة أولًا قبل رفع الملف.");
      return;
    }
    setFeedback(null);
    setUploading(true);
    try {
      const uploaded = await pickAndUploadWebFile({
        scope: "library",
        schoolId: activeSchoolId,
      });
      if (!uploaded) return;
      setUploadedFileId(uploaded.fileId);
      setUploadedFileName(uploaded.fileName);
      setResourceType("file");
      setFeedback(`تم رفع «${uploaded.fileName}» بنجاح. اضغط حفظ لإضافته إلى المكتبة.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "تعذر رفع الملف.");
    } finally {
      setUploading(false);
    }
  };

  const handleCreate = async () => {
    if (!activeSchoolId || !activeSubjectId || title.trim().length < 2) {
      setFeedback("أدخل عنوان المورد واختر المدرسة والمادة.");
      return;
    }
    setFeedback(null);
    try {
      await createMutation.mutateAsync({
        schoolId: activeSchoolId,
        subjectId: activeSubjectId,
        title: title.trim(),
        resourceType,
        description: description.trim() || null,
        externalUrl: externalUrl.trim() || null,
        fileId: uploadedFileId,
      });
      setTitle("");
      setDescription("");
      setExternalUrl("");
      setUploadedFileId(null);
      setUploadedFileName(null);
      setShowForm(false);
      setFeedback("تمت إضافة المورد إلى «مكتبتي» بنجاح.");
      await listQuery.refetch();
    } catch {
      setFeedback("تعذر حفظ المورد. تحقق من صلاحيتك والرابط المدخل.");
    }
  };

  const handleDelete = async (resourceId: string) => {
    try {
      await deleteMutation.mutateAsync({ resourceId });
      await listQuery.refetch();
    } catch {
      setFeedback("تعذر حذف المورد.");
    }
  };

  if (DEMO_MODE) return null;

  const resources = listQuery.data ?? [];

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>مكتبتي والملخصات ({resources.length})</Text>
          <Text style={styles.subtitle}>الملخصات وأوراق العمل والمراجع المرفوعة لكل مادة</Text>
        </View>
        {isStaff ? (
          <Pressable
            onPress={() => {
              setShowForm((v) => !v);
              setFeedback(null);
            }}
            style={styles.addBtn}
            accessibilityRole="button"
          >
            <MaterialIcons name={showForm ? "close" : "library-add"} size={16} color="#fff" />
            <Text style={styles.addBtnText}>{showForm ? "إغلاق" : "إضافة للمكتبة"}</Text>
          </Pressable>
        ) : null}
      </View>

      {isStaff && showForm ? (
        <View style={styles.formBox}>
          {staffSchools.length > 1 ? (
            <View style={styles.chipsRow}>
              {staffSchools.map((sc) => (
                <Pressable
                  key={sc.id}
                  onPress={() => {
                    setSelectedSchoolId(sc.id);
                    setSelectedSubjectId(null);
                  }}
                  style={[styles.chip, activeSchoolId === sc.id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, activeSchoolId === sc.id && styles.chipTextActive]}>
                    {sc.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {schoolSubjects.data?.length ? (
            <View style={styles.chipsRow}>
              {schoolSubjects.data.map((sub) => (
                <Pressable
                  key={sub.id}
                  onPress={() => setSelectedSubjectId(sub.id)}
                  style={[styles.chip, activeSubjectId === sub.id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, activeSubjectId === sub.id && styles.chipTextActive]}>
                    {sub.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          <View style={styles.chipsRow}>
            {(Object.keys(RESOURCE_LABELS) as ResourceType[]).map((t) => (
              <Pressable
                key={t}
                onPress={() => setResourceType(t)}
                style={[styles.chip, resourceType === t && styles.chipActive]}
              >
                <Text style={[styles.chipText, resourceType === t && styles.chipTextActive]}>
                  {RESOURCE_LABELS[t]}
                </Text>
              </Pressable>
            ))}
          </View>

          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="عنوان الملخص أو ورقة العمل"
            placeholderTextColor={muted}
            style={styles.input}
            textAlign="right"
          />
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="وصف مختصر (اختياري)"
            placeholderTextColor={muted}
            style={styles.input}
            textAlign="right"
          />
          <TextInput
            value={externalUrl}
            onChangeText={setExternalUrl}
            placeholder="رابط مرجع خارجي https:// (اختياري)"
            placeholderTextColor={muted}
            style={styles.input}
            textAlign="right"
            autoCapitalize="none"
          />

          <View style={styles.formActions}>
            {Platform.OS === "web" ? (
              <Pressable
                onPress={() => void handleUploadFile()}
                disabled={uploading}
                style={styles.secondaryBtn}
                accessibilityRole="button"
              >
                <MaterialIcons name="upload-file" size={16} color={sky} />
                <Text style={styles.secondaryBtnText}>
                  {uploading ? "جارٍ الرفع..." : uploadedFileName ? `مرفوع: ${uploadedFileName}` : "رفع ملف PDF / صورة (5MB)"}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void handleCreate()}
              disabled={createMutation.isPending}
              style={styles.primaryBtn}
              accessibilityRole="button"
            >
              <Text style={styles.primaryBtnText}>
                {createMutation.isPending ? "جارٍ الحفظ..." : "حفظ في المكتبة"}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {feedback ? <Text style={styles.feedback}>{feedback}</Text> : null}

      {listQuery.isLoading ? (
        <Text style={styles.empty}>جارٍ تحميل موارد المكتبة...</Text>
      ) : !resources.length ? (
        <Text style={styles.empty}>لا توجد ملخصات أو ملفات مضافة في المكتبة بعد.</Text>
      ) : (
        <View style={styles.list}>
          {resources.map((res) => {
            const href = resolveAttachmentHref(res.url);
            return (
              <View key={res.id} style={styles.resourceRow}>
                <View style={styles.resourceCopy}>
                  <View style={styles.resourceTop}>
                    <Text style={styles.resourceTitle}>{res.title}</Text>
                    <View style={styles.typePill}>
                      <Text style={styles.typePillText}>
                        {RESOURCE_LABELS[res.resourceType] ?? res.resourceType}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.resourceMeta}>
                    {res.subjectName} · {res.authorName}
                    {res.fileName ? ` · ${res.fileName}` : ""}
                  </Text>
                  {res.description ? <Text style={styles.resourceDesc}>{res.description}</Text> : null}
                </View>
                <View style={styles.resourceActions}>
                  {href ? (
                    <Pressable
                      onPress={() => void Linking.openURL(href)}
                      style={styles.openBtn}
                      accessibilityRole="link"
                    >
                      <Text style={styles.openBtnText}>فتح</Text>
                    </Pressable>
                  ) : null}
                  {isStaff ? (
                    <Pressable
                      onPress={() => void handleDelete(res.id)}
                      style={styles.delBtn}
                      accessibilityRole="button"
                    >
                      <MaterialIcons name="delete-outline" size={16} color={red} />
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 20,
    backgroundColor: "#fff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: border,
    padding: 16,
    gap: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  headerCopy: { flex: 1 },
  title: { color: navy, fontSize: 16, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: sky,
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  addBtnText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  formBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: border,
    padding: 12,
    gap: 8,
  },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: border,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  chipActive: { backgroundColor: navy, borderColor: navy },
  chipText: { color: muted, fontSize: 11, fontWeight: "700" },
  chipTextActive: { color: "#fff" },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: border,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    color: ink,
    fontSize: 12,
  },
  formActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  primaryBtn: {
    backgroundColor: navy,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#EAF3FF",
    borderWidth: 1,
    borderColor: "#AFC9E8",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  secondaryBtnText: { color: sky, fontSize: 11, fontWeight: "800" },
  feedback: { color: green, fontSize: 12, fontWeight: "800", textAlign: "right" },
  empty: { color: muted, fontSize: 12, textAlign: "center", paddingVertical: 8 },
  list: { gap: 8 },
  resourceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#EEF3F9",
  },
  resourceCopy: { flex: 1 },
  resourceTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  resourceTitle: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right", flex: 1 },
  typePill: { backgroundColor: "#EAF3FF", borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  typePillText: { color: sky, fontSize: 10, fontWeight: "800" },
  resourceMeta: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  resourceDesc: { color: ink, fontSize: 11, textAlign: "right", marginTop: 3 },
  resourceActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  openBtn: {
    backgroundColor: "#EAF3FF",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  openBtnText: { color: sky, fontSize: 11, fontWeight: "800" },
  delBtn: {
    backgroundColor: "#FFF1F2",
    borderRadius: 9,
    padding: 6,
  },
});
