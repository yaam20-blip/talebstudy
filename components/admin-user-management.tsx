import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import {
  BulkUserProvisioningPanel,
  CustomRolesRbacPanel,
} from "@/components/admin-users-rbac-bulk";
import { SchoolDelegationPanel } from "@/components/mfa-security-panel";
import { SelectDropdown } from "@/components/select-dropdown";
import { trpc } from "@/lib/trpc";
import { ADMIN_SUB_ROLES, type AdminSubRole } from "@/shared/admin-dashboard";
import { formatClassDisplayName } from "@/shared/learning";
import {
  ACCOUNT_STATUS_META,
  SCHOOL_ROLE_ARABIC_LABELS,
  USER_CREATION_KINDS,
  type AccountStatus,
  type UserCreationKind,
} from "@/shared/user-management";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

type SectionNav =
  | "all"
  | "student"
  | "teacher"
  | "parent"
  | "school_admin"
  | "roles"
  | "delegations"
  | "bulk";

export function AdminUserManagementCenter({ schoolId }: { schoolId: string }) {
  const [section, setSection] = useState<SectionNav>("all");
  const [statusFilter, setStatusFilter] = useState<AccountStatus | undefined>(undefined);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"name" | "createdAt" | "lastSignedIn">("name");
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [banner, setBanner] = useState<string | null>(null);

  // نافذة إضافة مستخدم جديد ديناميكية
  const [createOpen, setCreateOpen] = useState(false);
  const [createKind, setCreateKind] = useState<UserCreationKind>("student");
  const [extraRoles, setExtraRoles] = useState<("student" | "teacher" | "parent" | "school_admin")[]>([]);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newOpenId, setNewOpenId] = useState("");
  const [newIdentityNumber, setNewIdentityNumber] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newSpecialization, setNewSpecialization] = useState("");
  const [newClassId, setNewClassId] = useState<string | null>(null);
  const [newSubjectId, setNewSubjectId] = useState<string | null>(null);
  const [newCustomRoleId, setNewCustomRoleId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [createdCredentials, setCreatedCredentials] = useState<{ email: string; password: string } | null>(null);

  // نافذة الملف الشخصي للمستخدم
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [transferClassId, setTransferClassId] = useState<string | null>(null);
  const [resetTempPass, setResetTempPass] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [editSubRole, setEditSubRole] = useState<AdminSubRole>("principal");
  const [editCustomRoleId, setEditCustomRoleId] = useState<string | null>(null);

  const pageSize = 20;
  const activeRoleFilter =
    section === "student" || section === "teacher" || section === "parent" || section === "school_admin"
      ? section
      : undefined;

  const statsQuery = trpc.userManagement.stats.useQuery({ schoolId }, { retry: false });
  const classesQuery = trpc.school.classes.useQuery({ schoolId }, { retry: false });
  const subjectsQuery = trpc.school.subjects.useQuery({ schoolId }, { retry: false });
  const rolesQuery = trpc.userManagement.listRoles.useQuery({ schoolId }, { retry: false });
  const listQuery = trpc.userManagement.list.useQuery(
    {
      schoolId,
      search: search.trim() || undefined,
      role: activeRoleFilter,
      status: statusFilter,
      sortBy,
      sortDir: sortBy === "name" ? "asc" : "desc",
      limit: pageSize,
      offset: page * pageSize,
    },
    { enabled: section !== "roles" && section !== "bulk", retry: false },
  );
  const profileQuery = trpc.userManagement.profile.useQuery(
    { schoolId, userId: profileUserId! },
    { enabled: Boolean(profileUserId), retry: false },
  );

  const createMutation = trpc.userManagement.create.useMutation();
  const updateMutation = trpc.userManagement.update.useMutation();
  const statusMutation = trpc.userManagement.setStatus.useMutation();
  const resetPwdMutation = trpc.userManagement.resetPassword.useMutation();
  const resetMfaMutation = trpc.userManagement.resetMfa.useMutation();
  const revokeMutation = trpc.userManagement.revokeSessions.useMutation();
  const transferMutation = trpc.userManagement.transferStudentClass.useMutation();
  const exportMutation = trpc.userManagement.exportCsv.useMutation();

  const refreshAll = async () => {
    await Promise.all([statsQuery.refetch(), listQuery.refetch()]);
    if (profileUserId) await profileQuery.refetch();
  };

  const handleCreateUser = async () => {
    if (newName.trim().length < 2 || !newEmail.trim().includes("@")) {
      setBanner("أدخل الاسم الكامل وبريداً إلكترونياً صالحاً.");
      return;
    }
    setBanner(null);
    try {
      const res = await createMutation.mutateAsync({
        schoolId,
        kind: createKind,
        extraRoles: extraRoles.length ? extraRoles : undefined,
        name: newName.trim(),
        email: newEmail.trim(),
        openId: newOpenId.trim() || null,
        identityNumber: newIdentityNumber.trim() || null,
        phone: newPhone.trim() || null,
        specialization: newSpecialization.trim() || null,
        initialPassword: newPassword.trim() || null,
        mustChangePassword: true,
        classId: newClassId,
        subjectId: newSubjectId,
        customRoleId: newCustomRoleId,
      });
      setCreatedCredentials({ email: res.email, password: res.initialPassword });
      setNewName("");
      setNewEmail("");
      setNewOpenId("");
      setNewIdentityNumber("");
      setNewPhone("");
      setNewSpecialization("");
      setNewPassword("");
      setExtraRoles([]);
      setBanner(`تم إنشاء حساب «${res.email}» بنجاح وربطه بالأدوار والبيانات المدرسية.`);
      await refreshAll();
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "تعذر إنشاء الحساب.");
    }
  };

  const handleBulkStatus = async (status: AccountStatus) => {
    if (!selectedIds.length) return;
    setBanner(null);
    try {
      const res = await statusMutation.mutateAsync({ schoolId, userIds: selectedIds, status });
      setSelectedIds([]);
      setBanner(`تم تحديث حالة ${res.updatedCount} حساب إلى «${ACCOUNT_STATUS_META[status].label}».`);
      await refreshAll();
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "تعذر تحديث حالة الحسابات.");
    }
  };

  const handleExport = async () => {
    try {
      const res = await exportMutation.mutateAsync({
        schoolId,
        role: activeRoleFilter,
        status: statusFilter,
        search: search.trim() || undefined,
      });
      if (Platform.OS === "web" && typeof document !== "undefined") {
        const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = res.filename;
        a.click();
        URL.revokeObjectURL(url);
      }
      setBanner(`تم تصدير ${res.count} مستخدم إلى ملف ${res.filename}.`);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "تعذر تصدير قائمة المستخدمين.");
    }
  };

  const stats = statsQuery.data;
  const totalPages = Math.max(1, Math.ceil((listQuery.data?.total ?? 0) / pageSize));

  return (
    <View style={styles.container}>
      {/* 1) لوحة الإحصائيات التفاعلية (8 بطاقات تضغط لتصفية القائمة تلقائياً) */}
      <View style={styles.statsCard}>
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroTitle}>مركز إدارة المستخدمين والهوية</Text>
            <Text style={styles.heroSub}>
              حساب موحد لكل مستخدم يدعم تعدد الأدوار والصلاحيات الدقيقة والإنشاء بالجملة.
            </Text>
          </View>
          <Pressable
            onPress={() => {
              setCreatedCredentials(null);
              setCreateOpen(true);
            }}
            style={styles.goldBtn}
          >
            <MaterialIcons name="person-add" size={16} color={navy} />
            <Text style={styles.goldBtnText}>مستخدم جديد</Text>
          </Pressable>
        </View>

        <View style={styles.statsGrid}>
          {[
            { label: "الإجمالي", val: stats?.totalUsers ?? 0, onTap: () => { setSection("all"); setStatusFilter(undefined); setPage(0); } },
            { label: "الطلاب", val: stats?.studentsCount ?? 0, onTap: () => { setSection("student"); setStatusFilter(undefined); setPage(0); } },
            { label: "المعلمون", val: stats?.teachersCount ?? 0, onTap: () => { setSection("teacher"); setStatusFilter(undefined); setPage(0); } },
            { label: "أولياء الأمور", val: stats?.parentsCount ?? 0, onTap: () => { setSection("parent"); setStatusFilter(undefined); setPage(0); } },
            { label: "الإدارة", val: stats?.adminsCount ?? 0, onTap: () => { setSection("school_admin"); setStatusFilter(undefined); setPage(0); } },
            { label: "نشط", val: stats?.activeCount ?? 0, color: "#86EFAC", onTap: () => { setSection("all"); setStatusFilter("active"); setPage(0); } },
            { label: "موقوف", val: stats?.suspendedCount ?? 0, color: "#FCA5A5", onTap: () => { setSection("all"); setStatusFilter("suspended"); setPage(0); } },
            { label: "بانتظار التفعيل", val: stats?.pendingCount ?? 0, color: "#FCD34D", onTap: () => { setSection("all"); setStatusFilter("pending_activation"); setPage(0); } },
          ].map((tile) => (
            <Pressable key={tile.label} onPress={tile.onTap} style={styles.statTile}>
              <Text style={[styles.statVal, tile.color ? { color: tile.color } : null]}>{tile.val}</Text>
              <Text style={styles.statLbl}>{tile.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* شريط الأقسام المقترحة */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
        {(
          [
            { id: "all", label: "جميع المستخدمين", icon: "people" },
            { id: "student", label: "الطلاب", icon: "school" },
            { id: "teacher", label: "المعلمون", icon: "cast-for-education" },
            { id: "parent", label: "أولياء الأمور", icon: "family-restroom" },
            { id: "school_admin", label: "الإدارة والموظفون", icon: "admin-panel-settings" },
            { id: "roles", label: "الأدوار والصلاحيات", icon: "verified-user" },
            { id: "delegations", label: "تفويض الصلاحيات", icon: "assignment-ind" },
            { id: "bulk", label: "إنشاء بالجملة (Excel)", icon: "upload-file" },
          ] as const
        ).map((tab) => (
          <Pressable
            key={tab.id}
            onPress={() => {
              setSection(tab.id);
              setPage(0);
              setSelectedIds([]);
            }}
            style={[styles.tabChip, section === tab.id && styles.tabChipActive]}
          >
            <MaterialIcons name={tab.icon} size={15} color={section === tab.id ? "#fff" : navy} />
            <Text style={[styles.tabChipText, section === tab.id && styles.tabChipTextActive]}>
              {tab.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {banner ? <Text style={styles.infoBanner}>{banner}</Text> : null}

      {section === "roles" ? (
        <CustomRolesRbacPanel schoolId={schoolId} />
      ) : section === "delegations" ? (
        <SchoolDelegationPanel
          schoolId={schoolId}
          users={(listQuery.data?.items ?? []).map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            roles: u.roles,
          }))}
        />
      ) : section === "bulk" ? (
        <BulkUserProvisioningPanel
          schoolId={schoolId}
          classes={classesQuery.data ?? []}
          onImported={() => void refreshAll()}
        />
      ) : (
        <View style={styles.card}>
          {/* البحث الذكي + التصفية + الترتيب + التصدير */}
          <TextInput
            value={search}
            onChangeText={(txt) => {
              setSearch(txt);
              setPage(0);
            }}
            placeholder="بحث ذكي بالاسم أو البريد أو اسم المستخدم أو الرقم التعريفي أو الهاتف..."
            placeholderTextColor={muted}
            style={styles.input}
            textAlign="right"
          />

          <View style={styles.rowGap}>
            {(
              [
                { id: undefined, label: "كل الحالات" },
                { id: "active" as const, label: "نشط" },
                { id: "suspended" as const, label: "موقوف" },
                { id: "pending_activation" as const, label: "ينتظر التفعيل" },
              ]
            ).map((s) => (
              <Pressable
                key={s.label}
                onPress={() => {
                  setStatusFilter(s.id);
                  setPage(0);
                }}
                style={[styles.pill, statusFilter === s.id && styles.pillActive]}
              >
                <Text style={[styles.pillText, statusFilter === s.id && styles.pillTextActive]}>{s.label}</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() =>
                setSortBy((c) => (c === "name" ? "createdAt" : c === "createdAt" ? "lastSignedIn" : "name"))
              }
              style={styles.outlineMiniBtn}
            >
              <Text style={styles.outlineMiniText}>
                ترتيب: {sortBy === "name" ? "الاسم" : sortBy === "createdAt" ? "تاريخ الإنشاء" : "آخر دخول"}
              </Text>
            </Pressable>
            <Pressable onPress={() => void handleExport()} style={styles.outlineMiniBtn}>
              <Text style={styles.outlineMiniText}>تصدير Excel/CSV</Text>
            </Pressable>
          </View>

          {/* شريط الإجراءات الجماعية عند تحديد مستخدمين */}
          {selectedIds.length > 0 ? (
            <View style={styles.bulkBar}>
              <Text style={styles.bulkBarText}>محدد: {selectedIds.length} مستخدم</Text>
              <View style={styles.rowGap}>
                <Pressable onPress={() => void handleBulkStatus("active")} style={styles.outlineMiniBtn}>
                  <Text style={[styles.outlineMiniText, { color: green }]}>تفعيل</Text>
                </Pressable>
                <Pressable onPress={() => void handleBulkStatus("suspended")} style={styles.outlineMiniBtn}>
                  <Text style={[styles.outlineMiniText, { color: red }]}>إيقاف</Text>
                </Pressable>
                <Pressable onPress={() => setSelectedIds([])} style={styles.outlineMiniBtn}>
                  <Text style={styles.outlineMiniText}>إلغاء التحديد</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {listQuery.isLoading ? (
            <Text style={styles.emptyText}>جارٍ تحميل قائمة المستخدمين...</Text>
          ) : !(listQuery.data?.items.length ?? 0) ? (
            <Text style={styles.emptyText}>لا يوجد مستخدمون مطابقون للبحث أو التصفية الحالية.</Text>
          ) : (
            <View style={{ gap: 8 }}>
              {listQuery.data!.items.map((u) => {
                const stMeta =
                  ACCOUNT_STATUS_META[(u.accountStatus as AccountStatus) ?? "active"] ??
                  ACCOUNT_STATUS_META.active;
                const checked = selectedIds.includes(u.userId);
                return (
                  <View key={u.userId} style={styles.userCard}>
                    <View style={styles.userTop}>
                      <Pressable
                        onPress={() =>
                          setSelectedIds((cur) =>
                            checked ? cur.filter((id) => id !== u.userId) : [...cur, u.userId],
                          )
                        }
                        style={{ padding: 4 }}
                      >
                        <MaterialIcons
                          name={checked ? "check-box" : "check-box-outline-blank"}
                          size={20}
                          color={checked ? skyText : muted}
                        />
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setResetTempPass(null);
                          setProfileUserId(u.userId);
                        }}
                        style={{ flex: 1 }}
                      >
                        <Text style={styles.userName}>{u.name}</Text>
                        <Text style={styles.userMeta}>
                          @{u.openId}
                          {u.email ? ` · ${u.email}` : ""}
                          {u.identityNumber ? ` · رقم: ${u.identityNumber}` : ""}
                        </Text>
                        <Text style={styles.userMeta}>
                          الأدوار: {(u.roles as string[]).map((r) => SCHOOL_ROLE_ARABIC_LABELS[r] ?? r).join(" + ")}
                          {u.customRoleName ? ` (${u.customRoleName})` : ""}
                          {u.classNames?.length ? ` · ${u.classNames.join("، ")}` : ""}
                          {u.specialization ? ` · تخصص: ${u.specialization}` : ""}
                        </Text>
                      </Pressable>
                      <View style={[styles.badge, { backgroundColor: stMeta.bg }]}>
                        <Text style={[styles.badgeText, { color: stMeta.color }]}>{stMeta.label}</Text>
                      </View>
                    </View>
                    <View style={styles.userFooter}>
                      <Text style={styles.userMeta}>
                        {u.phone ? `هاتف: ${u.phone} · ` : ""}
                        آخر دخول: {u.lastSignedIn ? new Date(u.lastSignedIn).toLocaleDateString("ar-SA") : "—"}
                      </Text>
                      <Pressable
                        onPress={() => {
                          setResetTempPass(null);
                          setProfileUserId(u.userId);
                        }}
                        style={styles.outlineMiniBtn}
                      >
                        <Text style={styles.outlineMiniText}>الملف والإجراءات</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}

              {/* ترقيم الصفحات */}
              <View style={styles.pagerRow}>
                <Pressable
                  disabled={page === 0}
                  onPress={() => setPage((p) => Math.max(0, p - 1))}
                  style={[styles.outlineMiniBtn, page === 0 && { opacity: 0.4 }]}
                >
                  <Text style={styles.outlineMiniText}>السابق</Text>
                </Pressable>
                <Text style={styles.userMeta}>
                  صفحة {page + 1} من {totalPages} ({listQuery.data?.total ?? 0} مستخدم)
                </Text>
                <Pressable
                  disabled={page + 1 >= totalPages}
                  onPress={() => setPage((p) => p + 1)}
                  style={[styles.outlineMiniBtn, page + 1 >= totalPages && { opacity: 0.4 }]}
                >
                  <Text style={styles.outlineMiniText}>التالي</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      )}

      {/* نافذة إضافة مستخدم جديد ديناميكية */}
      <Modal visible={createOpen} animationType="slide" transparent onRequestClose={() => setCreateOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.headerRow}>
              <Text style={styles.title}>إضافة مستخدم جديد</Text>
              <Pressable onPress={() => setCreateOpen(false)} style={styles.outlineMiniBtn}>
                <Text style={styles.outlineMiniText}>إغلاق</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ gap: 8, paddingVertical: 10 }}>
              <Text style={styles.label}>نوع الحساب الأساسي</Text>
              <View style={styles.rowGap}>
                {USER_CREATION_KINDS.map((k) => (
                  <Pressable
                    key={k.id}
                    onPress={() => setCreateKind(k.id)}
                    style={[styles.pill, createKind === k.id && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, createKind === k.id && styles.pillTextActive]}>{k.label}</Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.label}>أدوار إضافية لنفس الحساب الموحّد (اختياري — مثل معلم + وكيل)</Text>
              <View style={styles.rowGap}>
                {(["teacher", "school_admin", "parent", "student"] as const).map((r) => {
                  const active = extraRoles.includes(r);
                  return (
                    <Pressable
                      key={r}
                      onPress={() =>
                        setExtraRoles((cur) => (active ? cur.filter((x) => x !== r) : [...cur, r]))
                      }
                      style={[styles.pill, active && styles.pillActive]}
                    >
                      <Text style={[styles.pillText, active && styles.pillTextActive]}>
                        + {SCHOOL_ROLE_ARABIC_LABELS[r]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <TextInput value={newName} onChangeText={setNewName} placeholder="الاسم الكامل (مطلوب)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <TextInput value={newEmail} onChangeText={setNewEmail} placeholder="البريد الإلكتروني الفريد (مطلوب)" placeholderTextColor={muted} style={styles.input} textAlign="right" autoCapitalize="none" />
              <View style={styles.twoCol}>
                <TextInput value={newOpenId} onChangeText={setNewOpenId} placeholder="اسم المستخدم (تلقائي إذا ترك فارغاً)" placeholderTextColor={muted} style={[styles.input, { flex: 1 }]} textAlign="right" autoCapitalize="none" />
                <TextInput value={newIdentityNumber} onChangeText={setNewIdentityNumber} placeholder="الرقم التعريفي (اختياري)" placeholderTextColor={muted} style={[styles.input, { flex: 1 }]} textAlign="right" />
              </View>
              <TextInput value={newPhone} onChangeText={setNewPhone} placeholder="رقم الهاتف (اختياري)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              <TextInput value={newPassword} onChangeText={setNewPassword} placeholder="كلمة المرور الأولية (تُولد تلقائياً عند الترك فارغاً)" placeholderTextColor={muted} style={styles.input} textAlign="right" autoCapitalize="none" />

              {createKind === "teacher" ? (
                <TextInput value={newSpecialization} onChangeText={setNewSpecialization} placeholder="التخصص الدراسي (مثال: الرياضيات)" placeholderTextColor={muted} style={styles.input} textAlign="right" />
              ) : null}

              {createKind === "student" || createKind === "teacher" ? (
                <SelectDropdown
                  label="الصف والشعبة (اختياري)"
                  placeholder="اختر الصف..."
                  searchable
                  value={newClassId ?? "__none__"}
                  onChange={(v) => setNewClassId(v === "__none__" ? null : v)}
                  options={[
                    { value: "__none__", label: "تحديد لاحقاً" },
                    ...(classesQuery.data ?? []).map((c) => ({
                      value: c.id,
                      label: formatClassDisplayName(c.name, c.section),
                    })),
                  ]}
                />
              ) : null}

              {createKind === "teacher" ? (
                <SelectDropdown
                  label="المادة المسندة (اختياري)"
                  placeholder="اختر المادة..."
                  searchable
                  value={newSubjectId ?? "__none__"}
                  onChange={(v) => setNewSubjectId(v === "__none__" ? null : v)}
                  options={[
                    { value: "__none__", label: "تحديد لاحقاً" },
                    ...(subjectsQuery.data ?? []).map((s) => ({ value: s.id, label: s.name })),
                  ]}
                />
              ) : null}

              {(rolesQuery.data?.length ?? 0) > 0 ? (
                <SelectDropdown
                  label="إسناد دور مخصص (RBAC)"
                  placeholder="افتراضي حسب نوع الحساب"
                  value={newCustomRoleId ?? "__none__"}
                  onChange={(v) => setNewCustomRoleId(v === "__none__" ? null : v)}
                  options={[
                    { value: "__none__", label: "افتراضي حسب الدور" },
                    ...(rolesQuery.data ?? []).map((r) => ({ value: r.id, label: r.name })),
                  ]}
                />
              ) : null}

              {createdCredentials ? (
                <View style={styles.credBanner}>
                  <Text style={styles.credTitle}>بيانات الدخول الأولية (احفظها الآن — لن تظهر مجدداً):</Text>
                  <Text style={styles.credText}>البريد: {createdCredentials.email}</Text>
                  <Text style={styles.credText}>كلمة المرور المؤقتة: {createdCredentials.password}</Text>
                </View>
              ) : null}

              <Pressable onPress={() => void handleCreateUser()} disabled={createMutation.isPending} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>
                  {createMutation.isPending ? "جارٍ الإنشاء..." : "إنشاء الحساب وتفعيله"}
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* نافذة الملف الشخصي المتكامل للمستخدم */}
      <Modal
        visible={Boolean(profileUserId)}
        animationType="slide"
        transparent
        onRequestClose={() => setProfileUserId(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.headerRow}>
              <Text style={styles.title}>الملف الشخصي والتحكم بالحساب</Text>
              <Pressable
                onPress={() => {
                  setProfileUserId(null);
                  setResetTempPass(null);
                  setProfileNotice(null);
                }}
                style={styles.outlineMiniBtn}
              >
                <Text style={styles.outlineMiniText}>إغلاق</Text>
              </Pressable>
            </View>
            {profileQuery.isLoading || !profileQuery.data ? (
              <Text style={styles.emptyText}>جارٍ تحميل تفاصيل المستخدم...</Text>
            ) : (
              <ScrollView contentContainerStyle={{ gap: 10, paddingVertical: 10 }}>
                <View style={styles.profileBox}>
                  <Text style={styles.userName}>{profileQuery.data.user.name}</Text>
                  <Text style={styles.userMeta}>
                    @{profileQuery.data.user.openId} · {profileQuery.data.user.email ?? "—"}
                  </Text>
                  <Text style={styles.userMeta}>
                    الرقم التعريفي: {profileQuery.data.user.identityNumber ?? "—"} · الهاتف:{" "}
                    {profileQuery.data.user.phone ?? "—"}
                  </Text>
                  <Text style={styles.userMeta}>
                    الحالة:{" "}
                    {ACCOUNT_STATUS_META[(profileQuery.data.user.accountStatus as AccountStatus) ?? "active"]?.label}
                    {profileQuery.data.user.mustChangePassword ? " · يُطلب تغيير كلمة المرور عند الدخول" : ""}
                  </Text>
                </View>

                {/* إجراءات الحساب والأمان */}
                <View style={styles.rowGap}>
                  <Pressable
                    disabled={statusMutation.isPending}
                    onPress={async () => {
                      const next: AccountStatus =
                        profileQuery.data!.user.accountStatus === "active" ? "suspended" : "active";
                      setProfileNotice(null);
                      try {
                        await statusMutation.mutateAsync({
                          schoolId,
                          userIds: [profileQuery.data!.user.userId],
                          status: next,
                        });
                        const msg = `تم تحديث حالة الحساب إلى ${ACCOUNT_STATUS_META[next].label}.`;
                        setBanner(msg);
                        setProfileNotice({ kind: "success", text: msg });
                        await refreshAll();
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : "تعذر تغيير حالة الحساب.";
                        setBanner(msg);
                        setProfileNotice({ kind: "error", text: msg });
                      }
                    }}
                    style={[styles.outlineMiniBtn, statusMutation.isPending && { opacity: 0.6 }]}
                  >
                    <Text
                      style={[
                        styles.outlineMiniText,
                        { color: profileQuery.data.user.accountStatus === "active" ? red : green },
                      ]}
                    >
                      {profileQuery.data.user.accountStatus === "active" ? "إيقاف الحساب" : "إعادة التفعيل"}
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={resetPwdMutation.isPending}
                    onPress={async () => {
                      setProfileNotice(null);
                      setResetTempPass(null);
                      try {
                        const res = await resetPwdMutation.mutateAsync({
                          schoolId,
                          userId: profileQuery.data!.user.userId,
                          forceChangeOnLogin: true,
                        });
                        setResetTempPass(res.temporaryPassword);
                        setProfileNotice({
                          kind: "success",
                          text: "تمت إعادة تعيين كلمة المرور بنجاح وإلغاء الجلسات السابقة.",
                        });
                        await refreshAll();
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : "تعذر إعادة تعيين كلمة المرور.";
                        setBanner(msg);
                        setProfileNotice({ kind: "error", text: msg });
                      }
                    }}
                    style={[styles.outlineMiniBtn, resetPwdMutation.isPending && { opacity: 0.6 }]}
                  >
                    <Text style={styles.outlineMiniText}>
                      {resetPwdMutation.isPending ? "جارٍ إعادة التعيين..." : "إعادة تعيين كلمة المرور"}
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={resetMfaMutation.isPending}
                    onPress={async () => {
                      setProfileNotice(null);
                      try {
                        await resetMfaMutation.mutateAsync({
                          schoolId,
                          userId: profileQuery.data!.user.userId,
                        });
                        const msg = "تمت إعادة ضبط المصادقة متعددة العوامل (MFA) لهذا المستخدم بنجاح.";
                        setBanner(msg);
                        setProfileNotice({ kind: "success", text: msg });
                        await refreshAll();
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : "تعذر إعادة ضبط MFA للمستخدم.";
                        setBanner(msg);
                        setProfileNotice({ kind: "error", text: msg });
                      }
                    }}
                    style={[styles.outlineMiniBtn, resetMfaMutation.isPending && { opacity: 0.6 }]}
                  >
                    <Text style={styles.outlineMiniText}>
                      {resetMfaMutation.isPending ? "جارٍ ضبط MFA..." : "إعادة ضبط MFA"}
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={revokeMutation.isPending}
                    onPress={async () => {
                      setProfileNotice(null);
                      try {
                        await revokeMutation.mutateAsync({ schoolId, userId: profileQuery.data!.user.userId });
                        const msg = "تم إلغاء جميع الجلسات النشطة لهذا المستخدم.";
                        setBanner(msg);
                        setProfileNotice({ kind: "success", text: msg });
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : "تعذر إلغاء جلسات المستخدم.";
                        setBanner(msg);
                        setProfileNotice({ kind: "error", text: msg });
                      }
                    }}
                    style={[styles.outlineMiniBtn, revokeMutation.isPending && { opacity: 0.6 }]}
                  >
                    <Text style={[styles.outlineMiniText, { color: orange }]}>
                      {revokeMutation.isPending ? "جارٍ الإلغاء..." : "إلغاء الجلسات"}
                    </Text>
                  </Pressable>
                </View>

                {profileNotice ? (
                  <View
                    style={[
                      styles.credBanner,
                      profileNotice.kind === "error"
                        ? { backgroundColor: "#FEF3F2", borderColor: "#FECDCA" }
                        : { backgroundColor: "#ECFDF3", borderColor: "#ABEFC6" },
                    ]}
                  >
                    <Text
                      style={[
                        styles.credTitle,
                        { color: profileNotice.kind === "error" ? red : green },
                      ]}
                    >
                      {profileNotice.text}
                    </Text>
                  </View>
                ) : null}

                {resetTempPass ? (
                  <View style={styles.credBanner}>
                    <Text style={styles.credTitle}>كلمة المرور المؤقتة الجديدة (تُعرض مرة واحدة):</Text>
                    <Text style={styles.credText}>{resetTempPass}</Text>
                  </View>
                ) : null}

                {/* نقل الطالب بين الشعب */}
                {profileQuery.data.memberships.some((m) => m.role === "student") ? (
                  <View style={styles.profileBox}>
                    <Text style={styles.label}>
                      الصف الحالي:{" "}
                      {profileQuery.data.classes.length
                        ? profileQuery.data.classes.map((c) => formatClassDisplayName(c.className, c.section)).join("، ")
                        : "غير مسكن"}
                    </Text>
                    <SelectDropdown
                      label="نقل الطالب إلى صف / شعبة أخرى"
                      placeholder="اختر الصف الجديد..."
                      value={transferClassId}
                      onChange={setTransferClassId}
                      options={(classesQuery.data ?? []).map((c) => ({
                        value: c.id,
                        label: formatClassDisplayName(c.name, c.section),
                      }))}
                    />
                    {transferClassId ? (
                      <Pressable
                        onPress={async () => {
                          await transferMutation.mutateAsync({
                            schoolId,
                            studentId: profileQuery.data!.user.userId,
                            toClassId: transferClassId,
                          });
                          setTransferClassId(null);
                          setBanner("تم نقل الطالب إلى الصف الجديد بنجاح.");
                          await refreshAll();
                        }}
                        style={styles.primaryBtn}
                      >
                        <Text style={styles.primaryBtnText}>تأكيد نقل الطالب</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}

                {/* إسناد الدور الإداري الفرعي أو الدور المخصص */}
                <View style={styles.profileBox}>
                  <Text style={styles.label}>تحديث الصلاحية الفرعية / الدور المخصص</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
                    {ADMIN_SUB_ROLES.map((sr) => (
                      <Pressable
                        key={sr.id}
                        onPress={() => setEditSubRole(sr.id)}
                        style={[styles.pill, editSubRole === sr.id && styles.pillActive]}
                      >
                        <Text style={[styles.pillText, editSubRole === sr.id && styles.pillTextActive]}>
                          {sr.label}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                  {(rolesQuery.data?.length ?? 0) > 0 ? (
                    <SelectDropdown
                      label="الدور المخصص (RBAC)"
                      placeholder="بدون دور مخصص"
                      value={editCustomRoleId ?? "__none__"}
                      onChange={(v) => setEditCustomRoleId(v === "__none__" ? null : v)}
                      options={[
                        { value: "__none__", label: "بدون دور مخصص" },
                        ...(rolesQuery.data ?? []).map((r) => ({ value: r.id, label: r.name })),
                      ]}
                    />
                  ) : null}
                  <Pressable
                    onPress={async () => {
                      try {
                        await updateMutation.mutateAsync({
                          schoolId,
                          userId: profileQuery.data!.user.userId,
                          adminSubRole: editSubRole,
                          customRoleId: editCustomRoleId,
                        });
                        setBanner("تم تحديث الصلاحيات وحفظها في السجل.");
                        await refreshAll();
                      } catch (err) {
                        setBanner(err instanceof Error ? err.message : "تعذر تعديل الصلاحيات.");
                      }
                    }}
                    style={styles.outlineMiniBtn}
                  >
                    <Text style={styles.outlineMiniText}>حفظ الصلاحيات</Text>
                  </Pressable>
                </View>

                {/* العلاقات المدرسية وسجل النشاط */}
                {profileQuery.data.linkedParents.length > 0 ? (
                  <View style={styles.profileBox}>
                    <Text style={styles.label}>أولياء الأمور المرتبطون:</Text>
                    {profileQuery.data.linkedParents.map((p) => (
                      <Text key={p.parentId} style={styles.userMeta}>
                        • {p.parentName} ({p.relationship || "ولي أمر"}) {p.phone ? `· ${p.phone}` : ""}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {profileQuery.data.linkedChildren.length > 0 ? (
                  <View style={styles.profileBox}>
                    <Text style={styles.label}>الأبناء المرتبطون بهذا الحساب:</Text>
                    {profileQuery.data.linkedChildren.map((c) => (
                      <Text key={c.studentId} style={styles.userMeta}>
                        • {c.studentName} {c.className ? `(${formatClassDisplayName(c.className, c.section)})` : ""}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {profileQuery.data.activityLog.length > 0 ? (
                  <View style={styles.profileBox}>
                    <Text style={styles.label}>آخر العمليات المسجلة في سجل النشاطات:</Text>
                    {profileQuery.data.activityLog.slice(0, 8).map((a) => (
                      <Text key={a.id} style={styles.userMeta}>
                        • {a.action} · {new Date(a.createdAt).toLocaleString("ar-SA")}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  statsCard: { backgroundColor: navy, borderRadius: 20, padding: 16, gap: 12 },
  headerRow: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 8 },
  heroTitle: { fontSize: 17, fontWeight: "800", color: "#fff", textAlign: "right" },
  heroSub: { fontSize: 11, color: "#D6E6FF", textAlign: "right", marginTop: 2 },
  goldBtn: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#F5C451",
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  goldBtnText: { fontSize: 12, fontWeight: "800", color: navy },
  statsGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 7 },
  statTile: {
    width: "23%",
    backgroundColor: "rgba(255,255,255,0.09)",
    borderRadius: 12,
    paddingVertical: 9,
    alignItems: "center",
  },
  statVal: { fontSize: 16, fontWeight: "800", color: "#fff" },
  statLbl: { fontSize: 10, color: "#CFE2FF", fontWeight: "700", marginTop: 2, textAlign: "center" },
  rowGap: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6, alignItems: "center" },
  tabChip: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  tabChipActive: { backgroundColor: navy, borderColor: navy },
  tabChipText: { fontSize: 12, fontWeight: "800", color: navy },
  tabChipTextActive: { color: "#fff" },
  infoBanner: {
    backgroundColor: "#EAF3FF",
    color: navy,
    fontSize: 12,
    fontWeight: "700",
    padding: 10,
    borderRadius: 10,
    textAlign: "right",
  },
  card: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 10,
  },
  input: {
    backgroundColor: "#F8FBFF",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13,
    color: ink,
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: "#F2F6FC",
    borderWidth: 1,
    borderColor: "#DCE7F5",
  },
  pillActive: { backgroundColor: navy, borderColor: navy },
  pillText: { fontSize: 11, fontWeight: "700", color: ink },
  pillTextActive: { color: "#fff" },
  outlineMiniBtn: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#CBD8EA",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: "center",
  },
  outlineMiniText: { fontSize: 11, fontWeight: "700", color: navy },
  bulkBar: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#EAF3FF",
    borderRadius: 11,
    padding: 9,
  },
  bulkBarText: { fontSize: 12, fontWeight: "800", color: navy },
  userCard: {
    backgroundColor: "#F8FBFF",
    borderRadius: 13,
    padding: 11,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 6,
  },
  userTop: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 8 },
  userName: { fontSize: 14, fontWeight: "800", color: navy, textAlign: "right" },
  userMeta: { fontSize: 11, color: muted, textAlign: "right", marginTop: 1 },
  userFooter: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: "#E6EEF8",
    paddingTop: 6,
  },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  pagerRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", marginTop: 4 },
  emptyText: { fontSize: 12, color: muted, textAlign: "center", paddingVertical: 14 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(13,39,71,0.45)", justifyContent: "flex-end" },
  modalSheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: "92%",
    padding: 16,
  },
  title: { fontSize: 16, fontWeight: "800", color: navy, textAlign: "right" },
  label: { fontSize: 12, fontWeight: "700", color: ink, textAlign: "right", marginTop: 2 },
  twoCol: { flexDirection: "row-reverse", gap: 8 },
  primaryBtn: {
    backgroundColor: navy,
    borderRadius: 11,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
  },
  primaryBtnText: { fontSize: 12, fontWeight: "800", color: "#fff" },
  credBanner: {
    backgroundColor: "#E7F8F0",
    borderWidth: 1,
    borderColor: "#BBF7D0",
    borderRadius: 12,
    padding: 10,
    gap: 3,
  },
  credTitle: { fontSize: 12, fontWeight: "800", color: green, textAlign: "right" },
  credText: { fontSize: 12, fontWeight: "700", color: navy, textAlign: "right" },
  profileBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 6,
  },
});
