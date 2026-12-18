import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { SelectDropdown } from "@/components/select-dropdown";
import { trpc } from "@/lib/trpc";
import { formatClassDisplayName } from "@/shared/learning";
import {
  buildBulkImportTemplateCsv,
  RBAC_ACTIONS,
  RBAC_MODULES,
  SCHOOL_ROLE_ARABIC_LABELS,
  type BulkImportPreviewResult,
  type RbacAction,
  type RbacModule,
  type RbacPermissionMatrix,
} from "@/shared/user-management";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const red = "#B42318";

function downloadWebCsv(filename: string, csv: string) {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/* ============================================================================
 * 1. مركز الأدوار والصلاحيات المخصصة (15 وحدة × 7 عمليات)
 * ========================================================================== */

export function CustomRolesRbacPanel({ schoolId }: { schoolId: string }) {
  const [editingRoleId, setEditingRoleId] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [baseRole, setBaseRole] = useState<"school_admin" | "teacher" | "student" | "parent">("school_admin");
  const [matrix, setMatrix] = useState<RbacPermissionMatrix>({
    dashboard: ["view"],
    students: ["view"],
  });
  const [showEditor, setShowEditor] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const rolesQuery = trpc.userManagement.listRoles.useQuery({ schoolId }, { retry: false });
  const upsertMutation = trpc.userManagement.upsertRole.useMutation();
  const cloneMutation = trpc.userManagement.cloneRole.useMutation();
  const deleteMutation = trpc.userManagement.deleteRole.useMutation();

  const togglePerm = (mod: RbacModule, act: RbacAction) => {
    setMatrix((cur) => {
      const prev = cur[mod] ?? [];
      const exists = prev.includes(act);
      const next = exists ? prev.filter((a) => a !== act) : [...prev, act];
      return { ...cur, [mod]: next };
    });
  };

  const saveRole = async () => {
    if (name.trim().length < 2) {
      setMsg("أدخل اسم الدور المخصص (حرفان على الأقل).");
      return;
    }
    setMsg(null);
    try {
      await upsertMutation.mutateAsync({
        schoolId,
        roleId: editingRoleId,
        name: name.trim(),
        description: description.trim() || null,
        baseRole,
        permissions: matrix,
      });
      setShowEditor(false);
      setEditingRoleId(undefined);
      setName("");
      setDescription("");
      setMsg("تم حفظ الدور والصلاحيات في قاعدة البيانات وتفعيلها على الخادم.");
      await rolesQuery.refetch();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "تعذر حفظ الدور.");
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>مركز إدارة الأدوار والصلاحيات (RBAC)</Text>
          <Text style={styles.sub}>
            أنشئ أدواراً مخصصة وحدد الصلاحيات بدقة (عرض / إضافة / تعديل / حذف / اعتماد / تصدير / إدارة) عبر 15 وحدة.
          </Text>
        </View>
        <Pressable
          onPress={() => {
            setEditingRoleId(undefined);
            setName("");
            setDescription("");
            setMatrix({ dashboard: ["view"] });
            setShowEditor((v) => !v);
          }}
          style={styles.primaryMiniBtn}
        >
          <MaterialIcons name={showEditor ? "close" : "add"} size={16} color="#fff" />
          <Text style={styles.primaryMiniText}>{showEditor ? "إغلاق" : "دور جديد"}</Text>
        </Pressable>
      </View>

      {msg ? <Text style={styles.infoBanner}>{msg}</Text> : null}

      {showEditor ? (
        <View style={styles.formBox}>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="اسم الدور (مثال: مشرف المرحلة الثانوية)"
            placeholderTextColor={muted}
            style={styles.input}
            textAlign="right"
          />
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="وصف الدور ومهامه..."
            placeholderTextColor={muted}
            style={styles.input}
            textAlign="right"
          />
          <View style={styles.rowGap}>
            {(["school_admin", "teacher", "student", "parent"] as const).map((r) => (
              <Pressable
                key={r}
                onPress={() => setBaseRole(r)}
                style={[styles.pill, baseRole === r && styles.pillActive]}
              >
                <Text style={[styles.pillText, baseRole === r && styles.pillTextActive]}>
                  {SCHOOL_ROLE_ARABIC_LABELS[r]}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>مصفوفة الصلاحيات حسب وحدات النظام:</Text>
          <View style={{ gap: 6 }}>
            {RBAC_MODULES.map((mod) => (
              <View key={mod.id} style={styles.matrixRow}>
                <Text style={styles.matrixModule}>{mod.label}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
                  {RBAC_ACTIONS.map((act) => {
                    const checked = Boolean(matrix[mod.id]?.includes(act.id));
                    return (
                      <Pressable
                        key={act.id}
                        onPress={() => togglePerm(mod.id, act.id)}
                        style={[styles.permChip, checked && styles.permChipActive]}
                      >
                        <Text style={[styles.permChipText, checked && styles.permChipTextActive]}>
                          {act.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ))}
          </View>

          <Pressable onPress={() => void saveRole()} disabled={upsertMutation.isPending} style={styles.primaryBtn}>
            <Text style={styles.primaryBtnText}>
              {upsertMutation.isPending ? "جارٍ الحفظ..." : editingRoleId ? "تحديث الدور" : "إنشاء الدور المخصص"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {!rolesQuery.data?.length ? (
        <Text style={styles.emptyText}>لا توجد أدوار مخصصة مضافة بعد. اضغط «دور جديد» لإنشاء أول دور.</Text>
      ) : (
        rolesQuery.data.map((role) => (
          <View key={role.id} style={styles.roleCard}>
            <View style={styles.headerRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleName}>{role.name}</Text>
                <Text style={styles.roleMeta}>
                  الأساس: {SCHOOL_ROLE_ARABIC_LABELS[role.baseRole] ?? role.baseRole} · مسند لـ {role.assignedCount} مستخدم
                </Text>
                {role.description ? <Text style={styles.roleMeta}>{role.description}</Text> : null}
              </View>
            </View>
            <View style={styles.rowGap}>
              <Pressable
                onPress={() => {
                  setEditingRoleId(role.id);
                  setName(role.name);
                  setDescription(role.description ?? "");
                  setBaseRole(role.baseRole as "school_admin" | "teacher" | "student" | "parent");
                  setMatrix((role.permissions as RbacPermissionMatrix) ?? {});
                  setShowEditor(true);
                }}
                style={styles.outlineMiniBtn}
              >
                <Text style={styles.outlineMiniText}>تعديل الصلاحيات</Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  await cloneMutation.mutateAsync({
                    schoolId,
                    sourceRoleId: role.id,
                    newName: `نسخة من ${role.name} (${Date.now().toString().slice(-3)})`,
                  });
                  setMsg("تم نسخ الدور بنجاح.");
                  await rolesQuery.refetch();
                }}
                style={styles.outlineMiniBtn}
              >
                <Text style={styles.outlineMiniText}>نسخ الدور</Text>
              </Pressable>
              {role.assignedCount === 0 && !role.isSystem ? (
                <Pressable
                  onPress={async () => {
                    await deleteMutation.mutateAsync({ schoolId, roleId: role.id });
                    setMsg("تم حذف الدور غير المستخدم.");
                    await rolesQuery.refetch();
                  }}
                  style={[styles.outlineMiniBtn, { borderColor: "#FECACA", backgroundColor: "#FFF1F2" }]}
                >
                  <Text style={[styles.outlineMiniText, { color: red }]}>حذف</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ))
      )}
    </View>
  );
}

/* ============================================================================
 * 2. إنشاء المستخدمين بالجملة (استيراد Excel/CSV + معاينة الأخطاء + تقرير الحسابات)
 * ========================================================================== */

export function BulkUserProvisioningPanel({
  schoolId,
  classes,
  onImported,
}: {
  schoolId: string;
  classes: { id: string; name: string; section: string | null }[];
  onImported: () => void;
}) {
  const [defaultRole, setDefaultRole] = useState<"student" | "teacher" | "parent">("student");
  const [defaultClassId, setDefaultClassId] = useState<string | null>(null);
  const [csvText, setCsvText] = useState("");
  const [preview, setPreview] = useState<BulkImportPreviewResult | null>(null);
  const [report, setReport] = useState<{
    createdCount: number;
    createdParentsCount: number;
    errorCount: number;
    created: { name: string; email: string; openId: string; initialPassword: string; parentEmail: string | null }[];
  } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const previewMutation = trpc.userManagement.previewBulkImport.useMutation();
  const commitMutation = trpc.userManagement.commitBulkImport.useMutation();

  const handleLoadSample = () => {
    setCsvText(buildBulkImportTemplateCsv(defaultRole).replace(/^\uFEFF/, ""));
    setPreview(null);
    setReport(null);
  };

  const handleDownloadTemplate = () => {
    downloadWebCsv(`talebstudy-template-${defaultRole}.csv`, buildBulkImportTemplateCsv(defaultRole));
    setMsg("تم تنزيل نموذج Excel/CSV الجاهز.");
  };

  const handlePreview = async () => {
    if (!csvText.trim()) {
      setMsg("الصق بيانات CSV أو حمّل النموذج الجاهز أولاً.");
      return;
    }
    setMsg(null);
    setReport(null);
    try {
      const res = await previewMutation.mutateAsync({ schoolId, csvText, defaultRole });
      setPreview(res);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "تعذر فحص ملف الاستيراد.");
    }
  };

  const handleCommit = async () => {
    setMsg(null);
    try {
      const res = await commitMutation.mutateAsync({
        schoolId,
        csvText,
        defaultRole,
        defaultClassId: defaultRole === "student" ? defaultClassId : null,
      });
      setReport(res);
      setPreview(null);
      setMsg(
        `اكتمل الإنشاء بالجملة: تم إنشاء ${res.createdCount} حساب${res.createdParentsCount ? ` وربط ${res.createdParentsCount} ولي أمر جديد` : ""} (${res.errorCount} أخطاء تم استبعادها بأمان).`,
      );
      onImported();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "تعذر تنفيذ الاستيراد.");
    }
  };

  const exportCredentialsReport = () => {
    if (!report?.created.length) return;
    const csv =
      "\uFEFF" +
      [
        "الاسم,البريد الإلكتروني,اسم المستخدم,كلمة المرور الأولية,بريد ولي الأمر",
        ...report.created.map(
          (r) => `"${r.name}","${r.email}","${r.openId}","${r.initialPassword}","${r.parentEmail ?? ""}"`,
        ),
      ].join("\n");
    downloadWebCsv(`created-users-report-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>إنشاء المستخدمين بالجملة (Excel / CSV)</Text>
      <Text style={styles.sub}>
        ارفع أو الصق بيانات الطلاب أو المعلمين أو أولياء الأمور — يفحص النظام كل سجل ويكتشف التكرارات والأخطاء قبل اعتماد الإنشاء، ويولّد بيانات دخول أولية آمنة.
      </Text>

      <View style={styles.rowGap}>
        {(
          [
            { id: "student", label: "استيراد طلاب" },
            { id: "teacher", label: "استيراد معلمين" },
            { id: "parent", label: "استيراد أولياء أمور" },
          ] as const
        ).map((item) => (
          <Pressable
            key={item.id}
            onPress={() => {
              setDefaultRole(item.id);
              setPreview(null);
            }}
            style={[styles.pill, defaultRole === item.id && styles.pillActive]}
          >
            <Text style={[styles.pillText, defaultRole === item.id && styles.pillTextActive]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>

      {defaultRole === "student" ? (
        <SelectDropdown
          label="الصف والشعبة الافتراضية (عند عدم تحديدها في الصف)"
          placeholder="اختر الصف الافتراضي (اختياري)..."
          searchable
          value={defaultClassId ?? "__none__"}
          onChange={(v) => setDefaultClassId(v === "__none__" ? null : v)}
          options={[
            { value: "__none__", label: "تحديد الصف من عمود الملف" },
            ...classes.map((c) => ({
              value: c.id,
              label: formatClassDisplayName(c.name, c.section),
            })),
          ]}
        />
      ) : null}

      <View style={styles.rowGap}>
        {Platform.OS === "web" ? (
          <Pressable onPress={handleDownloadTemplate} style={styles.outlineMiniBtn}>
            <Text style={styles.outlineMiniText}>تنزيل نموذج Excel/CSV</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={handleLoadSample} style={styles.outlineMiniBtn}>
          <Text style={styles.outlineMiniText}>إدراج مثال جاهز</Text>
        </Pressable>
      </View>

      <TextInput
        value={csvText}
        onChangeText={(t) => {
          setCsvText(t);
          setPreview(null);
        }}
        placeholder="الصق صفوف CSV هنا (الاسم، البريد، اسم المستخدم، الرقم التعريفي، الهاتف، الصف/التخصص، بيانات ولي الأمر)..."
        placeholderTextColor={muted}
        multiline
        style={[styles.input, { minHeight: 120, textAlignVertical: "top" }]}
        textAlign="right"
      />

      <Pressable
        onPress={() => void handlePreview()}
        disabled={previewMutation.isPending}
        style={styles.primaryBtn}
      >
        <Text style={styles.primaryBtnText}>
          {previewMutation.isPending ? "جارٍ فحص البيانات..." : "فحص ومعاينة السجلات قبل الاستيراد"}
        </Text>
      </Pressable>

      {msg ? <Text style={styles.infoBanner}>{msg}</Text> : null}

      {preview ? (
        <View style={styles.previewBox}>
          <Text style={styles.roleName}>
            نتيجة الفحص: {preview.validRows.length} سجل صالح · {preview.errors.length} أخطاء مكتشفة (من إجمالي{" "}
            {preview.totalRows})
          </Text>
          {preview.errors.length > 0 ? (
            <View style={styles.errBox}>
              {preview.errors.slice(0, 12).map((e, i) => (
                <Text key={`${e.rowNumber}-${i}`} style={styles.errLine}>
                  • صف {e.rowNumber} ({e.rawName}): {e.message}
                </Text>
              ))}
            </View>
          ) : null}
          {preview.validRows.length > 0 ? (
            <Pressable
              onPress={() => void handleCommit()}
              disabled={commitMutation.isPending}
              style={[styles.primaryBtn, { backgroundColor: green }]}
            >
              <Text style={styles.primaryBtnText}>
                {commitMutation.isPending
                  ? "جارٍ إنشاء الحسابات..."
                  : `اعتماد إنشاء ${preview.validRows.length} حساب صالح الآن`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {report && report.created.length > 0 ? (
        <View style={styles.previewBox}>
          <View style={styles.headerRow}>
            <Text style={styles.roleName}>بيانات الدخول الأولية (تُعرض مرة واحدة للأمان)</Text>
            {Platform.OS === "web" ? (
              <Pressable onPress={exportCredentialsReport} style={styles.outlineMiniBtn}>
                <Text style={styles.outlineMiniText}>تصدير التقرير CSV</Text>
              </Pressable>
            ) : null}
          </View>
          {report.created.slice(0, 15).map((r) => (
            <Text key={r.openId} style={styles.credLine}>
              • {r.name} | {r.email} | كلمة المرور: {r.initialPassword}
              {r.parentEmail ? ` | ولي الأمر: ${r.parentEmail}` : ""}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 10,
  },
  headerRow: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { fontSize: 15, fontWeight: "800", color: navy, textAlign: "right" },
  sub: { fontSize: 12, color: muted, textAlign: "right", lineHeight: 18 },
  label: { fontSize: 12, fontWeight: "700", color: ink, textAlign: "right" },
  primaryMiniBtn: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 4,
    backgroundColor: navy,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  primaryMiniText: { fontSize: 11, fontWeight: "800", color: "#fff" },
  infoBanner: {
    backgroundColor: "#EAF3FF",
    color: navy,
    fontSize: 12,
    fontWeight: "700",
    padding: 10,
    borderRadius: 10,
    textAlign: "right",
  },
  formBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#D8E5F4",
    gap: 8,
  },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13,
    color: ink,
  },
  rowGap: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6, alignItems: "center" },
  pill: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: "#F2F6FC",
    borderWidth: 1,
    borderColor: "#DCE7F5",
  },
  pillActive: { backgroundColor: navy, borderColor: navy },
  pillText: { fontSize: 11, fontWeight: "700", color: ink },
  pillTextActive: { color: "#fff" },
  matrixRow: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 8,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 5,
  },
  matrixModule: { fontSize: 12, fontWeight: "800", color: navy, textAlign: "right" },
  permChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    backgroundColor: "#F2F6FC",
    borderWidth: 1,
    borderColor: "#DCE7F5",
  },
  permChipActive: { backgroundColor: skyText, borderColor: skyText },
  permChipText: { fontSize: 10, fontWeight: "700", color: ink },
  permChipTextActive: { color: "#fff" },
  primaryBtn: {
    backgroundColor: navy,
    borderRadius: 11,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { fontSize: 12, fontWeight: "800", color: "#fff" },
  roleCard: {
    backgroundColor: "#F8FBFF",
    borderRadius: 13,
    padding: 11,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 6,
  },
  roleName: { fontSize: 13, fontWeight: "800", color: navy, textAlign: "right" },
  roleMeta: { fontSize: 11, color: muted, textAlign: "right" },
  outlineMiniBtn: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#CBD8EA",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  outlineMiniText: { fontSize: 11, fontWeight: "700", color: navy },
  emptyText: { fontSize: 12, color: muted, textAlign: "center", paddingVertical: 10 },
  previewBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: "#BFDBFE",
    gap: 8,
  },
  errBox: {
    backgroundColor: "#FFF1F2",
    borderRadius: 10,
    padding: 9,
    borderWidth: 1,
    borderColor: "#FECACA",
    gap: 3,
  },
  errLine: { fontSize: 11, fontWeight: "700", color: red, textAlign: "right" },
  credLine: { fontSize: 11, color: ink, textAlign: "right", lineHeight: 17 },
});
