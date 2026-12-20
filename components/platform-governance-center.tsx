import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { MfaSecurityCard } from "@/components/mfa-security-panel";
import { ReportPrintButton } from "@/components/report-print-button";
import { trpc } from "@/lib/trpc";
import {
  EDUCATIONAL_STAFF_ROLES,
  END_USER_ROLES,
  hasPlatformCapability,
  HIERARCHY_ROLE_DEFINITIONS,
  PLATFORM_ROLES,
  SCHOOL_ADMIN_ROLES,
  SCHOOL_PLAN_META,
  SCHOOL_STATUS_META,
  type PlatformRole,
  type SchoolPlanTier,
  type SchoolTenantStatus,
} from "@/shared/platform-hierarchy";

const navy = "#0D2747";
const sky = "#1D5FAF";
const gold = "#F5C451";
const goldInk = "#7C5200";
const ink = "#12233B";
const muted = "#4F6075";
const okGreen = "#16865A";
const danger = "#B42318";

type PlatformTab = "overview" | "schools" | "admins" | "security" | "settings";

export function PlatformGovernanceCenter() {
  const router = useRouter();
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false });
  const overviewQuery = trpc.platform.overview.useQuery(undefined, {
    enabled: Boolean(meQuery.data),
    retry: false,
  });
  const overview = overviewQuery.data;
  const actorRole = overview?.actorRole ?? null;
  const isOwner = actorRole === "system_owner";

  const canManageSchools = hasPlatformCapability(actorRole, "manage_schools");
  const canCreatePrincipals = hasPlatformCapability(actorRole, "create_principals");
  const canManageSubscriptions = hasPlatformCapability(actorRole, "manage_subscriptions");
  const canManageAdmins = hasPlatformCapability(actorRole, "manage_platform_admins");
  const canManageSettings = hasPlatformCapability(actorRole, "manage_platform_settings");
  const canSupportOrAudit =
    hasPlatformCapability(actorRole, "support_users") || hasPlatformCapability(actorRole, "security_audit");
  const canAudit = hasPlatformCapability(actorRole, "security_audit");
  const canRevoke = hasPlatformCapability(actorRole, "revoke_any_session");

  const [tab, setTab] = useState<PlatformTab>("overview");
  const [schoolSearch, setSchoolSearch] = useState("");
  const [schoolStatusFilter, setSchoolStatusFilter] = useState<SchoolTenantStatus | "all">("all");
  const [userSearch, setUserSearch] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // نموذج إنشاء مدرسة + مدير مدرسة
  const [showCreateSchool, setShowCreateSchool] = useState(false);
  const [schoolName, setSchoolName] = useState("");
  const [schoolCode, setSchoolCode] = useState("");
  const [schoolPlan, setSchoolPlan] = useState<SchoolPlanTier>("standard");
  const [principalName, setPrincipalName] = useState("");
  const [principalEmail, setPrincipalEmail] = useState("");
  const [principalPhone, setPrincipalPhone] = useState("");

  // نموذج تعيين مدير منصة (لمالك النظام فقط)
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPhone, setAdminPhone] = useState("");
  const [adminRole, setAdminRole] = useState<PlatformRole>("platform_super_admin");

  const schoolsQuery = trpc.platform.listSchools.useQuery(
    {
      search: schoolSearch.trim() || undefined,
      status: schoolStatusFilter === "all" ? undefined : schoolStatusFilter,
    },
    { enabled: Boolean(overview), retry: false },
  );
  const adminsQuery = trpc.platform.listAdmins.useQuery(undefined, {
    enabled: Boolean(overview) && (tab === "admins" || tab === "overview"),
    retry: false,
  });
  const usersQuery = trpc.platform.listUsers.useQuery(
    { search: userSearch.trim() || undefined, limit: 40 },
    { enabled: Boolean(overview) && canSupportOrAudit && tab === "security", retry: false },
  );
  const auditQuery = trpc.platform.auditLogs.useQuery(
    { limit: 40 },
    { enabled: Boolean(overview) && canAudit && tab === "security", retry: false },
  );

  const createSchoolMut = trpc.platform.createSchoolWithPrincipal.useMutation();
  const updateSchoolMut = trpc.platform.updateSchoolGovernance.useMutation();
  const upsertAdminMut = trpc.platform.upsertAdmin.useMutation();
  const revokeSessionsMut = trpc.platform.revokeUserSessions.useMutation();
  const setStatusMut = trpc.platform.setAccountStatus.useMutation();
  const updateSettingsMut = trpc.platform.updateSettings.useMutation();

  const availableTabs = useMemo(() => {
    const list: { id: PlatformTab; label: string; icon: keyof typeof MaterialIcons.glyphMap }[] = [
      { id: "overview", label: "القيادة والهرم", icon: "account-tree" },
      { id: "schools", label: "المدارس والاشتراكات", icon: "domain" },
    ];
    if (canManageAdmins) {
      list.push({ id: "admins", label: "مديرو المنصة", icon: "military-tech" });
    }
    if (canSupportOrAudit) {
      list.push({ id: "security", label: "الدعم والأمان", icon: "shield" });
    }
    list.push({ id: "settings", label: isOwner ? "الإعدادات وMFA" : "أمان حسابي MFA", icon: "tune" });
    return list;
  }, [canManageAdmins, canSupportOrAudit, isOwner]);

  const handleCreateSchool = async () => {
    if (schoolName.trim().length < 2 || schoolCode.trim().length < 3 || !principalEmail.trim()) {
      setFeedback({ type: "err", text: "أكمل اسم المدرسة ورمزها واسم وبريد مدير المدرسة." });
      return;
    }
    setFeedback(null);
    try {
      const res = await createSchoolMut.mutateAsync({
        schoolName: schoolName.trim(),
        schoolCode: schoolCode.trim(),
        planTier: schoolPlan,
        principalName: principalName.trim() || "مدير المدرسة",
        principalEmail: principalEmail.trim(),
        principalPhone: principalPhone.trim() || undefined,
      });
      setSchoolName("");
      setSchoolCode("");
      setPrincipalName("");
      setPrincipalEmail("");
      setPrincipalPhone("");
      setShowCreateSchool(false);
      setFeedback({
        type: "ok",
        text: res.temporaryPassword
          ? `تم إنشاء مدرسة «${res.schoolName}» وتعيين المدير (${res.principalEmail}). كلمة المرور المؤقتة: ${res.temporaryPassword}`
          : `تم إنشاء مدرسة «${res.schoolName}» وربطها بحساب المدير (${res.principalEmail}) بنجاح.`,
      });
      await Promise.all([schoolsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر إنشاء المدرسة." });
    }
  };

  const handleToggleSchoolStatus = async (schoolId: string, nextStatus: SchoolTenantStatus) => {
    setFeedback(null);
    try {
      await updateSchoolMut.mutateAsync({ schoolId, status: nextStatus });
      setFeedback({ type: "ok", text: `تم تحديث حالة المدرسة إلى «${SCHOOL_STATUS_META[nextStatus].label}».` });
      await Promise.all([schoolsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر تحديث حالة المدرسة." });
    }
  };

  const handleCycleSchoolPlan = async (schoolId: string, currentPlan: SchoolPlanTier) => {
    const order: SchoolPlanTier[] = ["trial", "standard", "pro", "enterprise"];
    const nextPlan = order[(order.indexOf(currentPlan) + 1) % order.length];
    setFeedback(null);
    try {
      await updateSchoolMut.mutateAsync({
        schoolId,
        planTier: nextPlan,
        maxStudents: SCHOOL_PLAN_META[nextPlan].defaultMaxStudents,
      });
      setFeedback({ type: "ok", text: `تمت ترقية باقة المدرسة إلى «${SCHOOL_PLAN_META[nextPlan].label}».` });
      await schoolsQuery.refetch();
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر تعديل الباقة." });
    }
  };

  const handleUpsertPlatformAdmin = async () => {
    if (!adminEmail.trim()) {
      setFeedback({ type: "err", text: "أدخل البريد الإلكتروني لمدير المنصة." });
      return;
    }
    setFeedback(null);
    try {
      const res = await upsertAdminMut.mutateAsync({
        name: adminName.trim() || undefined,
        email: adminEmail.trim(),
        phone: adminPhone.trim() || undefined,
        platformRole: adminRole,
      });
      setAdminName("");
      setAdminEmail("");
      setAdminPhone("");
      setFeedback({
        type: "ok",
        text: res.temporaryPassword
          ? `تم تعيين ${HIERARCHY_ROLE_DEFINITIONS[adminRole].label} بنجاح. كلمة المرور المؤقتة: ${res.temporaryPassword}`
          : `تم تحديث دور الحساب إلى ${HIERARCHY_ROLE_DEFINITIONS[adminRole].label} بنجاح.`,
      });
      await Promise.all([adminsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر تعيين مدير المنصة." });
    }
  };

  const handleRevokeAdminRole = async (userId: string) => {
    setFeedback(null);
    try {
      await upsertAdminMut.mutateAsync({ userId, platformRole: null });
      setFeedback({ type: "ok", text: "تم سحب دور إدارة المنصة من الحساب وتوثيق العملية." });
      await Promise.all([adminsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر سحب الدور." });
    }
  };

  const handleToggleGlobalSetting = async (
    key: "requireMfaForSensitiveRoles" | "maintenanceMode" | "enforceStrongPasswords",
    currentValue: boolean,
  ) => {
    setFeedback(null);
    try {
      await updateSettingsMut.mutateAsync({ [key]: !currentValue });
      setFeedback({ type: "ok", text: "تم تحديث الإعدادات العامة للمنصة وتوثيقها في السجل الأمني." });
      await overviewQuery.refetch();
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر حفظ الإعدادات." });
    }
  };

  if (meQuery.isLoading || (meQuery.data && overviewQuery.isLoading)) {
    return (
      <View style={styles.emptyBox}>
        <Text style={styles.emptyTitle}>جارٍ تحميل مركز قيادة المنصة...</Text>
      </View>
    );
  }

  if (!meQuery.data) {
    return (
      <View style={styles.emptyBox}>
        <MaterialIcons name="admin-panel-settings" size={38} color={navy} />
        <Text style={styles.emptyTitle}>تسجيل الدخول مطلوب لمركز قيادة المنصة</Text>
        <Text style={styles.emptySub}>
          يرجى تسجيل الدخول بحساب مالك النظام أو إدارة المنصة لعرض المدارس والاشتراكات وإعدادات الأمان.
        </Text>
        <View style={styles.emptyActions}>
          <Pressable
            onPress={() => router.push("/login?portal=admin" as Href)}
            style={styles.emptyPrimaryBtn}
            accessibilityRole="button"
          >
            <MaterialIcons name="login" size={16} color="#FFFFFF" />
            <Text style={styles.emptyPrimaryText}>تسجيل الدخول</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push("/" as Href)}
            style={styles.emptyGhostBtn}
            accessibilityRole="button"
          >
            <Text style={styles.emptyGhostText}>العودة للرئيسية</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (overviewQuery.error || !overview) {
    return (
      <View style={styles.emptyBox}>
        <MaterialIcons name="lock" size={34} color={navy} />
        <Text style={styles.emptyTitle}>وصول مقصور على إدارة المنصة</Text>
        <Text style={styles.emptySub}>
          هذه اللوحة مخصصة لمالك النظام ومدير المنصة وفريق العمليات والدعم والأمان فقط. مديرو المدارس يديرون مدارسهم من تبويب «إدارة المدرسة».
        </Text>
        <Pressable
          onPress={() => router.push("/" as Href)}
          style={[styles.emptyPrimaryBtn, { marginTop: 8 }]}
          accessibilityRole="button"
        >
          <Text style={styles.emptyPrimaryText}>العودة إلى بوابتي</Text>
        </Pressable>
      </View>
    );
  }

  const securityPolicy = (overview.settings.security_policy ?? {}) as Record<string, unknown>;
  const platformDefaults = (overview.settings.platform_defaults ?? {}) as Record<string, unknown>;
  const requireMfa = Boolean(securityPolicy.requireMfaForSensitiveRoles);
  const maintenanceMode = Boolean(platformDefaults.maintenanceMode);
  const strongPasswords = securityPolicy.enforceStrongPasswords !== false;

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      {/* الهيدر الملكي الأزرق والذهبي */}
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <View style={{ gap: 6, alignItems: "flex-start" }}>
            <View style={styles.goldPill}>
              <MaterialIcons name={isOwner ? "workspace-premium" : "admin-panel-settings"} size={15} color={navy} />
              <Text style={styles.goldPillText}>{overview.actorRoleLabel}</Text>
            </View>
            <ReportPrintButton
              label="تصدير تقرير المنصة PDF"
              buildSpec={() => ({
                title: "التقرير التنفيذي لحوكمة المنصة والمدارس",
                subtitle: "ملخص المدارس المتعددة، الاشتراكات، توزيع الحسابات، وحالة الأمان والمصادقة الثنائية",
                organizationName: "إدارة منصة مساري التعليمي",
                badgeText: overview.actorRoleLabel,
                kpis: [
                  { label: "إجمالي المدارس", value: overview.schools.totalSchools, hint: `${overview.schools.activeSchools} نشطة` },
                  { label: "إجمالي الحسابات", value: overview.users.totalUsers, hint: `${overview.users.students} طالب • ${overview.users.teachers} معلم` },
                  { label: "قيادة المنصة", value: overview.users.platformAdmins, hint: `${overview.users.schoolAdmins} إدارة مدرسة` },
                  { label: "تفعيل MFA للحسابات الحساسة", value: `${overview.security.sensitiveWithMfa}/${overview.security.sensitiveTotal}` },
                ],
                tables: [
                  {
                    title: "دليل المدارس المشتركة وحالة الاشتراكات",
                    columns: ["المدرسة", "الرمز", "الباقة", "الحالة", "الطلاب", "المعلمون", "مدير المدرسة"],
                    rows: (schoolsQuery.data ?? []).map((s) => [
                      s.name,
                      s.code,
                      SCHOOL_PLAN_META[s.planTier]?.label ?? s.planTier,
                      SCHOOL_STATUS_META[s.status]?.label ?? s.status,
                      `${s.studentsCount}/${s.maxStudents}`,
                      s.teachersCount,
                      s.principalName || "—",
                    ]),
                  },
                ],
              })}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroTitle}>
              {isOwner ? "لوحة مالك النظام — قيادة المنصة" : "لوحة إدارة المنصة المتكاملة"}
            </Text>
            <Text style={styles.heroSub}>
              حوكمة هرمية متعددة المدارس (Multi-Tenant) • عزل تام للبيانات • سجل تدقيق وأمان مركزي
            </Text>
          </View>
        </View>

        <View style={styles.kpiRow}>
          <Pressable onPress={() => setTab("schools")} style={styles.kpiCard}>
            <Text style={styles.kpiVal}>{overview.schools.totalSchools}</Text>
            <Text style={styles.kpiLbl}>إجمالي المدارس</Text>
            <Text style={styles.kpiHint}>{overview.schools.activeSchools} نشطة • {overview.schools.suspendedSchools} موقوفة</Text>
          </Pressable>
          <Pressable onPress={() => canSupportOrAudit && setTab("security")} style={styles.kpiCard}>
            <Text style={styles.kpiVal}>{overview.users.totalUsers}</Text>
            <Text style={styles.kpiLbl}>إجمالي الحسابات</Text>
            <Text style={styles.kpiHint}>{overview.users.students} طالب • {overview.users.teachers} معلم</Text>
          </Pressable>
          <Pressable onPress={() => canManageAdmins && setTab("admins")} style={styles.kpiCard}>
            <Text style={[styles.kpiVal, { color: gold }]}>{overview.users.platformAdmins}</Text>
            <Text style={styles.kpiLbl}>قيادة المنصة</Text>
            <Text style={styles.kpiHint}>{overview.users.schoolAdmins} إدارة مدرسة</Text>
          </Pressable>
          <Pressable onPress={() => setTab("settings")} style={styles.kpiCard}>
            <Text style={styles.kpiVal}>
              {overview.security.sensitiveWithMfa}/{overview.security.sensitiveTotal}
            </Text>
            <Text style={styles.kpiLbl}>حماية MFA</Text>
            <Text style={styles.kpiHint}>{overview.security.activeDelegations} تفويض نشط</Text>
          </Pressable>
        </View>
      </View>

      {/* شريط التبويبات */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabBar}>
        {availableTabs.map((t) => {
          const active = tab === t.id;
          return (
            <Pressable
              key={t.id}
              onPress={() => setTab(t.id)}
              style={[styles.tabPill, active && styles.tabPillActive]}
            >
              <MaterialIcons name={t.icon} size={16} color={active ? navy : muted} />
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {feedback ? (
        <View style={[styles.feedback, feedback.type === "ok" ? styles.feedbackOk : styles.feedbackErr]}>
          <Text style={[styles.feedbackText, { color: feedback.type === "ok" ? okGreen : danger }]}>
            {feedback.text}
          </Text>
        </View>
      ) : null}

      {/* التبويب 1: الهيكل الهرمي والعمليات الأخيرة */}
      {tab === "overview" ? (
        <View style={{ gap: 12 }}>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>التسلسل الهرمي المعتمد للحوكمة (4 مستويات • 20 دوراً)</Text>
            <Text style={styles.sectionSub}>
              مالك النظام ← مدير المنصة ← مدير المدرسة ← الإداريون والمعلمون ← الطلاب وأولياء الأمور
            </Text>

            {[
              { title: "المستوى الأول: إدارة المنصة (نطاق المنصة)", ids: PLATFORM_ROLES, accent: "#FEF5DB", inkColor: goldInk },
              { title: "المستوى الثاني: إدارة المدارس (عزل تام لكل مدرسة)", ids: SCHOOL_ADMIN_ROLES, accent: "#EBF4FF", inkColor: navy },
              { title: "المستوى الثالث: الكادر التعليمي", ids: EDUCATIONAL_STAFF_ROLES, accent: "#E7F8F0", inkColor: okGreen },
              { title: "المستوى الرابع: المستفيدون", ids: END_USER_ROLES, accent: "#F3F5F9", inkColor: ink },
            ].map((tier) => (
              <View key={tier.title} style={styles.tierBox}>
                <Text style={styles.tierTitle}>{tier.title}</Text>
                <View style={styles.chipWrap}>
                  {tier.ids.map((id) => {
                    const def = HIERARCHY_ROLE_DEFINITIONS[id];
                    return (
                      <View key={id} style={[styles.roleChip, { backgroundColor: tier.accent }]}>
                        <Text style={[styles.roleChipText, { color: tier.inkColor }]}>{def.label}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>أحدث العمليات الموثقة على مستوى المنصة</Text>
            {overview.recentAuditLogs.length === 0 ? (
              <Text style={styles.sectionSub}>لا توجد عمليات مسجلة بعد.</Text>
            ) : (
              overview.recentAuditLogs.slice(0, 8).map((log) => (
                <View key={log.id} style={styles.auditRow}>
                  <Text style={styles.auditDate}>{log.createdAt.slice(0, 16).replace("T", " ")}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.auditAction}>{log.action}</Text>
                    <Text style={styles.auditMeta}>
                      المنفذ: {log.actorName || log.actorOpenId || "النظام"}
                      {log.schoolName ? ` • المدرسة: ${log.schoolName}` : " • نطاق المنصة"}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>
        </View>
      ) : null}

      {/* التبويب 2: المدارس المتعددة والاشتراكات */}
      {tab === "schools" ? (
        <View style={{ gap: 12 }}>
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              {canCreatePrincipals ? (
                <Pressable
                  onPress={() => setShowCreateSchool((v) => !v)}
                  style={styles.goldBtn}
                >
                  <MaterialIcons name="add-business" size={16} color={navy} />
                  <Text style={styles.goldBtnText}>
                    {showCreateSchool ? "إغلاق النموذج" : "إضافة مدرسة وتعيين مديرها"}
                  </Text>
                </Pressable>
              ) : null}
              <Text style={styles.sectionTitle}>إدارة المدارس المتعددة ({schoolsQuery.data?.length ?? 0})</Text>
            </View>

            {showCreateSchool && canCreatePrincipals ? (
              <View style={styles.formBox}>
                <Text style={styles.formHeader}>تسجيل مدرسة جديدة (Tenant) مع مدير مدرسة</Text>
                <TextInput
                  value={schoolName}
                  onChangeText={setSchoolName}
                  placeholder="اسم المدرسة (مثال: مدارس النور الأهلية)"
                  style={styles.input}
                  textAlign="right"
                />
                <TextInput
                  value={schoolCode}
                  onChangeText={setSchoolCode}
                  placeholder="رمز المدرسة الإنجليزي الفريد (مثال: alnoor-2026)"
                  autoCapitalize="none"
                  style={styles.input}
                  textAlign="right"
                />
                <View style={styles.chipWrap}>
                  {(["trial", "standard", "pro", "enterprise"] as SchoolPlanTier[]).map((p) => (
                    <Pressable
                      key={p}
                      onPress={() => setSchoolPlan(p)}
                      style={[styles.filterChip, schoolPlan === p && styles.filterChipActive]}
                    >
                      <Text style={[styles.filterChipText, schoolPlan === p && { color: "#fff" }]}>
                        {SCHOOL_PLAN_META[p].label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <TextInput
                  value={principalName}
                  onChangeText={setPrincipalName}
                  placeholder="اسم مدير المدرسة"
                  style={styles.input}
                  textAlign="right"
                />
                <TextInput
                  value={principalEmail}
                  onChangeText={setPrincipalEmail}
                  placeholder="البريد الإلكتروني لمدير المدرسة"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  style={styles.input}
                  textAlign="right"
                />
                <TextInput
                  value={principalPhone}
                  onChangeText={setPrincipalPhone}
                  placeholder="هاتف مدير المدرسة (اختياري)"
                  style={styles.input}
                  textAlign="right"
                />
                <Pressable
                  onPress={handleCreateSchool}
                  disabled={createSchoolMut.isPending}
                  style={styles.navyBtn}
                >
                  <Text style={styles.navyBtnText}>
                    {createSchoolMut.isPending ? "جارٍ الإنشاء..." : "إنشاء المدرسة وتفعيل حساب المدير"}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <TextInput
              value={schoolSearch}
              onChangeText={setSchoolSearch}
              placeholder="ابحث باسم المدرسة أو الرمز..."
              placeholderTextColor="#8B9BB0"
              style={styles.input}
              textAlign="right"
            />
            <View style={styles.chipWrap}>
              {(["all", "active", "trial", "suspended"] as const).map((st) => (
                <Pressable
                  key={st}
                  onPress={() => setSchoolStatusFilter(st)}
                  style={[styles.filterChip, schoolStatusFilter === st && styles.filterChipActive]}
                >
                  <Text style={[styles.filterChipText, schoolStatusFilter === st && { color: "#fff" }]}>
                    {st === "all" ? "الكل" : SCHOOL_STATUS_META[st].label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {(schoolsQuery.data ?? []).map((s) => {
            const stMeta = SCHOOL_STATUS_META[s.status] ?? SCHOOL_STATUS_META.active;
            const plMeta = SCHOOL_PLAN_META[s.planTier] ?? SCHOOL_PLAN_META.standard;
            return (
              <View key={s.id} style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <View style={[styles.statusBadge, { backgroundColor: stMeta.bg }]}>
                      <Text style={[styles.statusBadgeText, { color: stMeta.color }]}>{stMeta.label}</Text>
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: plMeta.bg }]}>
                      <Text style={[styles.statusBadgeText, { color: plMeta.color }]}>{plMeta.label}</Text>
                    </View>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.schoolTitle}>{s.name}</Text>
                    <Text style={styles.sectionSub}>
                      الرمز: {s.code} • المدير: {s.principalName || "غير معيّن"} {s.principalEmail ? `(${s.principalEmail})` : ""}
                    </Text>
                  </View>
                </View>

                <View style={styles.statsStrip}>
                  <Text style={styles.statItem}>الطلاب: {s.studentsCount}/{s.maxStudents}</Text>
                  <Text style={styles.statItem}>المعلمون: {s.teachersCount}</Text>
                  <Text style={styles.statItem}>أولياء الأمور: {s.parentsCount}</Text>
                  <Text style={styles.statItem}>الفصول: {s.classesCount}</Text>
                  <Text style={styles.statItem}>المهام: {s.tasksCount}</Text>
                </View>

                <View style={styles.actionsRow}>
                  {canManageSubscriptions ? (
                    <Pressable
                      onPress={() => handleCycleSchoolPlan(s.id, s.planTier)}
                      style={styles.outlineBtn}
                    >
                      <Text style={styles.outlineBtnText}>تغيير الباقة</Text>
                    </Pressable>
                  ) : null}
                  {canManageSchools ? (
                    s.status === "suspended" ? (
                      <Pressable
                        onPress={() => handleToggleSchoolStatus(s.id, "active")}
                        style={[styles.outlineBtn, { borderColor: okGreen }]}
                      >
                        <Text style={[styles.outlineBtnText, { color: okGreen }]}>تفعيل المدرسة</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        onPress={() => handleToggleSchoolStatus(s.id, "suspended")}
                        style={[styles.outlineBtn, { borderColor: danger }]}
                      >
                        <Text style={[styles.outlineBtnText, { color: danger }]}>إيقاف مؤقت</Text>
                      </Pressable>
                    )
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      {/* التبويب 3: إدارة مديري المنصة (مالك النظام فقط) */}
      {tab === "admins" && canManageAdmins ? (
        <View style={{ gap: 12 }}>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>تعيين أو ترقية قيادة المنصة (حصرياً لمالك النظام)</Text>
            <TextInput
              value={adminName}
              onChangeText={setAdminName}
              placeholder="الاسم الكامل (مطلوب للحسابات الجديدة)"
              style={styles.input}
              textAlign="right"
            />
            <TextInput
              value={adminEmail}
              onChangeText={setAdminEmail}
              placeholder="البريد الإلكتروني"
              autoCapitalize="none"
              keyboardType="email-address"
              style={styles.input}
              textAlign="right"
            />
            <TextInput
              value={adminPhone}
              onChangeText={setAdminPhone}
              placeholder="رقم الهاتف (اختياري)"
              style={styles.input}
              textAlign="right"
            />
            <View style={styles.chipWrap}>
              {PLATFORM_ROLES.map((r) => (
                <Pressable
                  key={r}
                  onPress={() => setAdminRole(r)}
                  style={[styles.filterChip, adminRole === r && styles.filterChipActive]}
                >
                  <Text style={[styles.filterChipText, adminRole === r && { color: "#fff" }]}>
                    {HIERARCHY_ROLE_DEFINITIONS[r].label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              onPress={handleUpsertPlatformAdmin}
              disabled={upsertAdminMut.isPending}
              style={styles.navyBtn}
            >
              <Text style={styles.navyBtnText}>
                {upsertAdminMut.isPending ? "جارٍ الحفظ..." : "حفظ وتعيين دور المنصة"}
              </Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>فريق إدارة المنصة الحالي ({adminsQuery.data?.length ?? 0})</Text>
            {(adminsQuery.data ?? []).map((a) => (
              <View key={a.id} style={styles.auditRow}>
                {a.platformRole !== "system_owner" ? (
                  <Pressable onPress={() => handleRevokeAdminRole(a.id)} style={styles.smallDangerBtn}>
                    <Text style={styles.smallDangerText}>سحب الدور</Text>
                  </Pressable>
                ) : (
                  <View style={[styles.statusBadge, { backgroundColor: "#FEF5DB" }]}>
                    <Text style={[styles.statusBadgeText, { color: goldInk }]}>محمي</Text>
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.schoolTitle}>{a.name || a.openId}</Text>
                  <Text style={styles.sectionSub}>
                    {a.roleLabel} • {a.email || "—"} • MFA: {a.mfaEnabled ? "مفعّلة" : "غير مفعّلة"}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* التبويب 4: مسار الدعم الفني والأمان وسجل العمليات */}
      {tab === "security" && canSupportOrAudit ? (
        <View style={{ gap: 12 }}>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>دليل المستخدمين الشامل وإدارة الجلسات</Text>
            <TextInput
              value={userSearch}
              onChangeText={setUserSearch}
              placeholder="بحث بالاسم أو البريد أو اسم المستخدم..."
              placeholderTextColor="#8B9BB0"
              style={styles.input}
              textAlign="right"
            />
            {(usersQuery.data ?? []).map((u) => (
              <View key={u.id} style={styles.userRow}>
                <View style={styles.actionsRow}>
                  {canRevoke ? (
                    <Pressable
                      onPress={async () => {
                        try {
                          await revokeSessionsMut.mutateAsync({ targetUserId: u.id });
                          setFeedback({ type: "ok", text: `تم إلغاء جلسات ${u.name || u.openId} بنجاح.` });
                        } catch (err) {
                          setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر إلغاء الجلسات." });
                        }
                      }}
                      style={styles.outlineBtn}
                    >
                      <Text style={styles.outlineBtnText}>إنهاء الجلسات</Text>
                    </Pressable>
                  ) : null}
                  {u.platformRole !== "system_owner" ? (
                    <Pressable
                      onPress={async () => {
                        const next = u.accountStatus === "suspended" ? "active" : "suspended";
                        try {
                          await setStatusMut.mutateAsync({ targetUserId: u.id, status: next });
                          setFeedback({
                            type: "ok",
                            text: next === "suspended" ? "تم إيقاف الحساب." : "تم تفعيل الحساب.",
                          });
                          await usersQuery.refetch();
                        } catch (err) {
                          setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر تحديث الحالة." });
                        }
                      }}
                      style={[
                        styles.outlineBtn,
                        { borderColor: u.accountStatus === "suspended" ? okGreen : danger },
                      ]}
                    >
                      <Text
                        style={[
                          styles.outlineBtnText,
                          { color: u.accountStatus === "suspended" ? okGreen : danger },
                        ]}
                      >
                        {u.accountStatus === "suspended" ? "تفعيل" : "إيقاف"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.schoolTitle}>
                    {u.name || u.openId} {u.mfaEnabled ? "🛡️" : ""}
                  </Text>
                  <Text style={styles.sectionSub}>
                    {u.email || u.openId} • {u.platformRoleLabel || u.schoolSummary || "مستخدم"}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          {canAudit ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>سجل العمليات الأمنية والإدارية (Audit Trail)</Text>
              {(auditQuery.data ?? []).map((log) => (
                <View key={log.id} style={styles.auditRow}>
                  <Text style={styles.auditDate}>{log.createdAt.slice(0, 16).replace("T", " ")}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.auditAction}>{log.action}</Text>
                    <Text style={styles.auditMeta}>
                      {log.actorName || log.actorOpenId || "النظام"}
                      {log.schoolName ? ` • ${log.schoolName}` : " • المنصة"}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* التبويب 5: الإعدادات العامة (لمالك النظام) + MFA الشخصي */}
      {tab === "settings" ? (
        <View style={{ gap: 12 }}>
          {canManageSettings ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>سياسات المنصة والأمان العام (مالك النظام)</Text>
              {[
                {
                  key: "requireMfaForSensitiveRoles" as const,
                  title: "إلزام المصادقة متعددة العوامل للحسابات الحساسة",
                  sub: "توجيه وتنبيه مالك النظام ومديري المنصة ومديري المدارس لتفعيل TOTP MFA",
                  val: requireMfa,
                },
                {
                  key: "enforceStrongPasswords" as const,
                  title: "فرض سياسة كلمات المرور القوية",
                  sub: "منع كلمات المرور الضعيفة وإلزام تغيير كلمة المرور المؤقتة عند أول دخول",
                  val: strongPasswords,
                },
                {
                  key: "maintenanceMode" as const,
                  title: "وضع الصيانة الشامل للمنصة",
                  sub: "تفعيل إشعار الصيانة الوقائية على مستوى المنصة",
                  val: maintenanceMode,
                },
              ].map((item) => (
                <Pressable
                  key={item.key}
                  onPress={() => handleToggleGlobalSetting(item.key, item.val)}
                  style={styles.settingRow}
                >
                  <View style={[styles.togglePill, item.val && styles.togglePillOn]}>
                    <Text style={[styles.toggleText, item.val && { color: "#fff" }]}>
                      {item.val ? "مفعّل" : "معطّل"}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.schoolTitle}>{item.title}</Text>
                    <Text style={styles.sectionSub}>{item.sub}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}

          <MfaSecurityCard />
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 40, gap: 12 },
  hero: {
    backgroundColor: navy,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: "#1E3F6B",
    gap: 14,
  },
  heroTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  goldPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: gold,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  goldPillText: { color: navy, fontSize: 11, fontWeight: "900" },
  heroTitle: { color: "#fff", fontSize: 18, fontWeight: "900", textAlign: "right" },
  heroSub: { color: "#B8D3F4", fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 3 },
  kpiRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kpiCard: {
    flexGrow: 1,
    minWidth: 130,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(245,196,81,0.25)",
    borderRadius: 14,
    padding: 11,
    alignItems: "flex-end",
  },
  kpiVal: { color: "#fff", fontSize: 20, fontWeight: "900" },
  kpiLbl: { color: "#DCEBFF", fontSize: 11, fontWeight: "800", marginTop: 2 },
  kpiHint: { color: "#9CBBE3", fontSize: 10, fontWeight: "600", marginTop: 2 },
  tabBar: { gap: 8, paddingVertical: 2 },
  tabPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  tabPillActive: { backgroundColor: gold, borderColor: gold },
  tabText: { color: muted, fontSize: 12, fontWeight: "800" },
  tabTextActive: { color: navy, fontWeight: "900" },
  feedback: { borderRadius: 12, padding: 11, borderWidth: 1 },
  feedbackOk: { backgroundColor: "#E7F8F0", borderColor: "#B7E4CE" },
  feedbackErr: { backgroundColor: "#FFF1F2", borderColor: "#F2C6C2" },
  feedbackText: { fontSize: 12, fontWeight: "800", textAlign: "right" },
  card: {
    backgroundColor: "#fff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    padding: 15,
    gap: 10,
  },
  sectionTitle: { color: ink, fontSize: 14, fontWeight: "900", textAlign: "right" },
  sectionSub: { color: muted, fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 2 },
  tierBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2ECF7",
    padding: 10,
    gap: 6,
  },
  tierTitle: { color: navy, fontSize: 12, fontWeight: "900", textAlign: "right" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" },
  roleChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  roleChipText: { fontSize: 11, fontWeight: "800" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  goldBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: gold,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  goldBtnText: { color: navy, fontSize: 11, fontWeight: "900" },
  navyBtn: {
    backgroundColor: navy,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: "center",
  },
  navyBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  formBox: {
    backgroundColor: "#F5F9FF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#D5E3F5",
    padding: 12,
    gap: 8,
  },
  formHeader: { color: navy, fontSize: 13, fontWeight: "900", textAlign: "right" },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#CBD8E8",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: ink,
    fontSize: 13,
  },
  filterChip: {
    backgroundColor: "#F1F5FA",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  filterChipActive: { backgroundColor: sky, borderColor: sky },
  filterChipText: { color: ink, fontSize: 11, fontWeight: "800" },
  schoolTitle: { color: ink, fontSize: 14, fontWeight: "900", textAlign: "right" },
  statusBadge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  statusBadgeText: { fontSize: 10, fontWeight: "900" },
  statsStrip: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: 10,
    backgroundColor: "#F7FAFE",
    borderRadius: 10,
    padding: 9,
  },
  statItem: { color: ink, fontSize: 11, fontWeight: "800" },
  actionsRow: { flexDirection: "row", gap: 8, justifyContent: "flex-start", flexWrap: "wrap" },
  outlineBtn: {
    borderWidth: 1,
    borderColor: sky,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  outlineBtnText: { color: sky, fontSize: 11, fontWeight: "800" },
  smallDangerBtn: {
    backgroundColor: "#FFF1F2",
    borderWidth: 1,
    borderColor: "#F2C6C2",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  smallDangerText: { color: danger, fontSize: 10, fontWeight: "900" },
  auditRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#EEF3F9",
  },
  auditAction: { color: navy, fontSize: 12, fontWeight: "900", textAlign: "right" },
  auditMeta: { color: muted, fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 2 },
  auditDate: { color: muted, fontSize: 10, fontWeight: "700" },
  userRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#EEF3F9",
  },
  settingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: "#EEF3F9",
  },
  togglePill: {
    backgroundColor: "#E8EFF7",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  togglePillOn: { backgroundColor: okGreen },
  toggleText: { color: ink, fontSize: 11, fontWeight: "900" },
  emptyBox: {
    margin: 20,
    backgroundColor: "#fff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    padding: 24,
    alignItems: "center",
    gap: 8,
  },
  emptyTitle: { color: navy, fontSize: 16, fontWeight: "900", textAlign: "center" },
  emptySub: { color: muted, fontSize: 12, fontWeight: "600", textAlign: "center", lineHeight: 19 },
  emptyActions: { flexDirection: "row", gap: 10, marginTop: 10, justifyContent: "center" },
  emptyPrimaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: navy,
    borderRadius: 11,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  emptyPrimaryText: { color: "#FFFFFF", fontSize: 12, fontWeight: "900" },
  emptyGhostBtn: {
    backgroundColor: "#EEF4FB",
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  emptyGhostText: { color: navy, fontSize: 12, fontWeight: "800" },
});
