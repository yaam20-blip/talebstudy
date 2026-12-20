import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { ACCESS_SCOPE_LABELS, type AccessScopeType } from "@/shared/platform-hierarchy";
import { RBAC_ACTIONS, RBAC_MODULES, type RbacAction, type RbacModule, type RbacPermissionMatrix } from "@/shared/user-management";
import { trpc } from "@/lib/trpc";

const navy = "#0D2747";
const sky = "#1D5FAF";
const gold = "#D49B1A";
const goldBg = "#FEF7E0";
const ink = "#12233B";
const muted = "#4F6075";
const okGreen = "#16865A";
const danger = "#B42318";

export function MfaSecurityCard() {
  const statusQuery = trpc.platform.mfaStatus.useQuery(undefined, { retry: false });
  const beginMut = trpc.platform.beginMfaEnrollment.useMutation();
  const confirmMut = trpc.platform.confirmMfaEnrollment.useMutation();
  const disableMut = trpc.platform.disableMfa.useMutation();

  const [setupData, setSetupData] = useState<{ secret: string; otpAuthUri: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [verifyCode, setVerifyCode] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [showDisable, setShowDisable] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const status = statusQuery.data;

  const copyText = async (text: string, which: "secret" | "recovery") => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        if (which === "secret") {
          setCopiedSecret(true);
          setTimeout(() => setCopiedSecret(false), 2500);
        } else {
          setCopiedRecovery(true);
          setTimeout(() => setCopiedRecovery(false), 2500);
        }
      }
    } catch {
      // يمكن للمستخدم النسخ اليدوي لأن النص قابل للتحديد
    }
  };

  const handleBegin = async () => {
    setFeedback(null);
    setRecoveryCodes(null);
    try {
      const res = await beginMut.mutateAsync();
      setSetupData(res);
      setVerifyCode("");
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر بدء إعداد المصادقة الثنائية." });
    }
  };

  const handleConfirm = async () => {
    if (verifyCode.trim().length < 6) {
      setFeedback({ type: "err", text: "أدخل رمز التحقق المكون من 6 أرقام." });
      return;
    }
    setFeedback(null);
    try {
      const res = await confirmMut.mutateAsync({ code: verifyCode.trim() });
      setRecoveryCodes(res.recoveryCodes);
      setSetupData(null);
      setVerifyCode("");
      setFeedback({
        type: "ok",
        text: "تم تفعيل المصادقة متعددة العوامل بنجاح. احفظ رموز الاستعادة أدناه في مكان آمن.",
      });
      await statusQuery.refetch();
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "رمز التحقق غير صحيح." });
    }
  };

  const handleDisable = async () => {
    if (disableCode.trim().length < 6) {
      setFeedback({ type: "err", text: "أدخل رمز التطبيق الحالي أو أحد رموز الاستعادة للتأكيد." });
      return;
    }
    setFeedback(null);
    try {
      await disableMut.mutateAsync({ code: disableCode.trim() });
      setShowDisable(false);
      setDisableCode("");
      setRecoveryCodes(null);
      setFeedback({ type: "ok", text: "تم إيقاف المصادقة متعددة العوامل لهذا الحساب." });
      await statusQuery.refetch();
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر إيقاف المصادقة." });
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={[styles.badge, status?.mfaEnabled ? styles.badgeOk : styles.badgeWarn]}>
          <Text style={[styles.badgeText, status?.mfaEnabled ? { color: okGreen } : { color: "#B54708" }]}>
            {status?.mfaEnabled ? "مفعّلة ومحمية" : "غير مفعّلة"}
          </Text>
        </View>
        <View style={styles.titleWrap}>
          <Text style={styles.cardTitle}>المصادقة متعددة العوامل (TOTP MFA)</Text>
          <Text style={styles.cardSub}>
            حماية إضافية للحسابات الحساسة عبر Google Authenticator أو Authy
          </Text>
        </View>
        <View style={styles.iconCircle}>
          <MaterialIcons name="verified-user" size={20} color={gold} />
        </View>
      </View>

      {status?.isSensitiveRole && !status?.mfaEnabled ? (
        <View style={styles.goldBanner}>
          <MaterialIcons name="security" size={16} color={gold} />
          <Text style={styles.goldBannerText}>
            حسابك ضمن الأدوار الإدارية الحساسة — يُوصى بشدة بتفعيل المصادقة متعددة العوامل لحماية المنصة والمدرسة.
          </Text>
        </View>
      ) : null}

      {feedback ? (
        <View style={[styles.feedbackBox, feedback.type === "ok" ? styles.feedbackOk : styles.feedbackErr]}>
          <Text style={[styles.feedbackText, { color: feedback.type === "ok" ? okGreen : danger }]}>
            {feedback.text}
          </Text>
        </View>
      ) : null}

      {recoveryCodes ? (
        <View style={styles.recoveryBox}>
          <View style={styles.recoveryHeadRow}>
            <Pressable
              onPress={() => void copyText(recoveryCodes.join("\n"), "recovery")}
              style={styles.copyMiniBtn}
              accessibilityRole="button"
            >
              <MaterialIcons name={copiedRecovery ? "check" : "content-copy"} size={14} color={navy} />
              <Text style={styles.copyMiniText}>{copiedRecovery ? "تم النسخ" : "نسخ الرموز"}</Text>
            </Pressable>
            <Text style={styles.recoveryTitle}>رموز الاستعادة الاحتياطية (تُعرض مرة واحدة فقط):</Text>
          </View>
          <View style={styles.recoveryGrid}>
            {recoveryCodes.map((c) => (
              <View key={c} style={styles.recoveryChip}>
                <Text style={styles.recoveryCode}>{c}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {!status?.mfaEnabled && !setupData ? (
        <Pressable
          onPress={handleBegin}
          disabled={beginMut.isPending}
          style={styles.primaryBtn}
          accessibilityRole="button"
        >
          <MaterialIcons name="phonelink-lock" size={17} color="#fff" />
          <Text style={styles.primaryBtnText}>
            {beginMut.isPending ? "جارٍ توليد المفتاح..." : "إعداد وتفعيل المصادقة الثنائية"}
          </Text>
        </Pressable>
      ) : null}

      {setupData ? (
        <View style={styles.setupBox}>
          <Text style={styles.stepLabel}>1. افتح تطبيق Google Authenticator أو Authy على هاتفك واختر «إدخال مفتاح إعداد» (Enter a setup key) ثم الصق المفتاح التالي:</Text>
          <View style={styles.secretRow}>
            <Pressable
              onPress={() => void copyText(setupData.secret, "secret")}
              style={styles.copySecretBtn}
              accessibilityRole="button"
            >
              <MaterialIcons name={copiedSecret ? "check" : "content-copy"} size={15} color={navy} />
              <Text style={styles.copySecretText}>{copiedSecret ? "تم النسخ" : "نسخ"}</Text>
            </Pressable>
            <View style={[styles.secretBox, { flex: 1 }]}>
              <Text selectable style={styles.secretText}>{setupData.secret}</Text>
            </View>
          </View>
          <Text style={styles.stepHint}>
            اسم الحساب: مساري التعليمي · نوع المفتاح: مستند إلى الوقت (Time-based / TOTP)
          </Text>
          <Text style={styles.stepLabel}>2. أدخل الرمز المكون من 6 أرقام الظاهر في التطبيق للتفعيل:</Text>
          <TextInput
            value={verifyCode}
            onChangeText={setVerifyCode}
            placeholder="000000"
            placeholderTextColor="#8B9BB0"
            keyboardType="number-pad"
            maxLength={6}
            style={styles.input}
            textAlign="center"
          />
          <View style={styles.btnRow}>
            <Pressable
              onPress={() => setSetupData(null)}
              style={styles.ghostBtn}
              accessibilityRole="button"
            >
              <Text style={styles.ghostBtnText}>إلغاء</Text>
            </Pressable>
            <Pressable
              onPress={handleConfirm}
              disabled={confirmMut.isPending}
              style={[styles.primaryBtn, { flex: 1 }]}
              accessibilityRole="button"
            >
              <Text style={styles.primaryBtnText}>
                {confirmMut.isPending ? "جارٍ التحقق..." : "تأكيد وتفعيل الحماية"}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {status?.mfaEnabled ? (
        <View style={{ gap: 8 }}>
          <Text style={styles.metaLine}>
            رموز الاستعادة المتبقية: {status.recoveryCodesRemaining} • تفعيل منذ:{" "}
            {status.mfaEnrolledAt ? status.mfaEnrolledAt.slice(0, 10) : "—"}
          </Text>
          {!showDisable ? (
            <Pressable onPress={() => setShowDisable(true)} style={styles.dangerOutlineBtn}>
              <Text style={styles.dangerOutlineText}>إيقاف المصادقة الثنائية</Text>
            </Pressable>
          ) : (
            <View style={styles.setupBox}>
              <Text style={styles.stepLabel}>أدخل رمز التحقق الحالي أو رمز استعادة لتأكيد الإيقاف:</Text>
              <TextInput
                value={disableCode}
                onChangeText={setDisableCode}
                placeholder="رمز من 6 أرقام أو XXXX-XXXX"
                placeholderTextColor="#8B9BB0"
                style={styles.input}
                textAlign="center"
              />
              <View style={styles.btnRow}>
                <Pressable onPress={() => setShowDisable(false)} style={styles.ghostBtn}>
                  <Text style={styles.ghostBtnText}>تراجع</Text>
                </Pressable>
                <Pressable
                  onPress={handleDisable}
                  disabled={disableMut.isPending}
                  style={[styles.dangerBtn, { flex: 1 }]}
                >
                  <Text style={styles.primaryBtnText}>
                    {disableMut.isPending ? "جارٍ التنفيذ..." : "تأكيد الإيقاف"}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

/* ============================================================================
 * لوحة تفويض الصلاحيات المقيد (داخل المدرسة ضمن نطاق المفوِّض فقط)
 * ========================================================================== */

const DELEGABLE_MODULES: RbacModule[] = [
  "students",
  "teachers",
  "parents",
  "classes",
  "timetables",
  "homework",
  "exams",
  "results",
  "reports",
  "user_management",
];

const DELEGABLE_ACTIONS: RbacAction[] = ["view", "create", "edit", "approve", "export"];

export function SchoolDelegationPanel({
  schoolId,
  users,
}: {
  schoolId: string;
  users: { id: string; name: string | null; email: string | null; roles: string[] }[];
}) {
  const delegationsQuery = trpc.platform.listDelegations.useQuery(
    { schoolId },
    { enabled: Boolean(schoolId), retry: false },
  );
  const grantMut = trpc.platform.grantDelegation.useMutation();
  const revokeMut = trpc.platform.revokeDelegation.useMutation();

  const [delegateUserId, setDelegateUserId] = useState("");
  const [scopeType, setScopeType] = useState<AccessScopeType>("school");
  const [scopeRef, setScopeRef] = useState("");
  const [expiresInDays, setExpiresInDays] = useState("14");
  const [reason, setReason] = useState("");
  const [selectedMatrix, setSelectedMatrix] = useState<RbacPermissionMatrix>({
    students: ["view"],
    reports: ["view", "export"],
  });
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const togglePerm = (mod: RbacModule, action: RbacAction) => {
    setSelectedMatrix((prev) => {
      const current = new Set<RbacAction>(prev[mod] ?? []);
      if (current.has(action)) current.delete(action);
      else current.add(action);
      const next = { ...prev };
      if (current.size === 0) delete next[mod];
      else next[mod] = Array.from(current);
      return next;
    });
  };

  const handleGrant = async () => {
    if (!delegateUserId) {
      setNotice({ type: "err", text: "اختر المستخدم المستهدف للتفويض من قائمة أعضاء المدرسة." });
      return;
    }
    setNotice(null);
    try {
      const daysNum = Number.parseInt(expiresInDays, 10);
      await grantMut.mutateAsync({
        schoolId,
        delegateUserId,
        scopeType,
        scopeRef: scopeRef.trim() || undefined,
        delegatedPermissions: selectedMatrix,
        reason: reason.trim() || undefined,
        expiresInDays: Number.isFinite(daysNum) && daysNum > 0 ? daysNum : undefined,
      });
      setReason("");
      setScopeRef("");
      setNotice({ type: "ok", text: "تم تفويض الصلاحيات بنجاح ضمن النطاق المصرح به وتوثيقه في سجل العمليات." });
      await delegationsQuery.refetch();
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "تعذر إنشاء التفويض." });
    }
  };

  const handleRevoke = async (delegationId: string) => {
    setNotice(null);
    try {
      await revokeMut.mutateAsync({ delegationId });
      setNotice({ type: "ok", text: "تم إلغاء التفويض فوراً." });
      await delegationsQuery.refetch();
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "تعذر إلغاء التفويض." });
    }
  };

  const delegations = delegationsQuery.data ?? [];

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <View style={styles.titleWrap}>
            <Text style={styles.cardTitle}>تفويض الصلاحيات المقيد (Delegation)</Text>
            <Text style={styles.cardSub}>
              فوّض صلاحيات مؤقتة لأحد أعضاء المدرسة دون تجاوز صلاحياتك أو نطاق مدرستك
            </Text>
          </View>
          <View style={styles.iconCircle}>
            <MaterialIcons name="assignment-ind" size={20} color={gold} />
          </View>
        </View>

        {notice ? (
          <View style={[styles.feedbackBox, notice.type === "ok" ? styles.feedbackOk : styles.feedbackErr]}>
            <Text style={[styles.feedbackText, { color: notice.type === "ok" ? okGreen : danger }]}>
              {notice.text}
            </Text>
          </View>
        ) : null}

        <Text style={styles.stepLabel}>اختر عضو المدرسة المستهدف:</Text>
        <View style={styles.chipWrap}>
          {users.slice(0, 12).map((u) => {
            const selected = delegateUserId === u.id;
            return (
              <Pressable
                key={u.id}
                onPress={() => setDelegateUserId(u.id)}
                style={[styles.selectChip, selected && styles.selectChipActive]}
              >
                <Text style={[styles.selectChipText, selected && { color: "#fff" }]}>
                  {u.name || u.email || "مستخدم"}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.stepLabel}>نطاق التفويض:</Text>
        <View style={styles.chipWrap}>
          {(["school", "department", "class"] as AccessScopeType[]).map((sc) => {
            const active = scopeType === sc;
            return (
              <Pressable
                key={sc}
                onPress={() => setScopeType(sc)}
                style={[styles.selectChip, active && styles.selectChipActive]}
              >
                <Text style={[styles.selectChipText, active && { color: "#fff" }]}>
                  {ACCESS_SCOPE_LABELS[sc]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.twoCol}>
          <View style={{ flex: 1 }}>
            <Text style={styles.stepLabel}>مدة التفويض (أيام):</Text>
            <TextInput
              value={expiresInDays}
              onChangeText={setExpiresInDays}
              keyboardType="number-pad"
              placeholder="14"
              style={styles.input}
              textAlign="right"
            />
          </View>
          <View style={{ flex: 2 }}>
            <Text style={styles.stepLabel}>وصف النطاق / القسم (اختياري):</Text>
            <TextInput
              value={scopeRef}
              onChangeText={setScopeRef}
              placeholder="مثال: قسم العلوم أو الصف الثالث"
              style={styles.input}
              textAlign="right"
            />
          </View>
        </View>

        <Text style={styles.stepLabel}>الصلاحيات المفوّضة (تُتحقق على الخادم ضد صلاحياتك):</Text>
        <View style={{ gap: 6 }}>
          {DELEGABLE_MODULES.map((modId) => {
            const modMeta = RBAC_MODULES.find((m) => m.id === modId);
            const activeActs = selectedMatrix[modId] ?? [];
            return (
              <View key={modId} style={styles.matrixRow}>
                <View style={styles.matrixActions}>
                  {DELEGABLE_ACTIONS.map((act) => {
                    const actMeta = RBAC_ACTIONS.find((a) => a.id === act);
                    const on = activeActs.includes(act);
                    return (
                      <Pressable
                        key={act}
                        onPress={() => togglePerm(modId, act)}
                        style={[styles.permPill, on && styles.permPillOn]}
                      >
                        <Text style={[styles.permPillText, on && { color: "#fff" }]}>
                          {actMeta?.label ?? act}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.matrixModLabel}>{modMeta?.label ?? modId}</Text>
              </View>
            );
          })}
        </View>

        <TextInput
          value={reason}
          onChangeText={setReason}
          placeholder="سبب التفويض (مثال: تكليف مؤقت أثناء إجازة المدير)"
          placeholderTextColor="#8B9BB0"
          style={styles.input}
          textAlign="right"
        />

        <Pressable
          onPress={handleGrant}
          disabled={grantMut.isPending}
          style={styles.primaryBtn}
        >
          <MaterialIcons name="verified" size={17} color="#fff" />
          <Text style={styles.primaryBtnText}>
            {grantMut.isPending ? "جارٍ حفظ التفويض..." : "اعتماد التفويض المقيد"}
          </Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>سجل التفويضات ({delegations.length})</Text>
        {delegations.length === 0 ? (
          <Text style={styles.cardSub}>لا توجد تفويضات صلاحيات مسجلة لهذه المدرسة حتى الآن.</Text>
        ) : (
          delegations.map((d) => (
            <View key={d.id} style={styles.delegationItem}>
              <View style={styles.delegationTop}>
                {d.active ? (
                  <Pressable onPress={() => handleRevoke(d.id)} style={styles.revokeSmallBtn}>
                    <Text style={styles.revokeSmallText}>إلغاء التفويض</Text>
                  </Pressable>
                ) : (
                  <View style={[styles.badge, { backgroundColor: "#F1F5F9" }]}>
                    <Text style={{ fontSize: 10, fontWeight: "800", color: muted }}>ملغي</Text>
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.delegationTitle}>
                    {d.delegateName || d.delegateEmail} ← مفوَّض من {d.delegatorName || "إدارة المدرسة"}
                  </Text>
                  <Text style={styles.delegationMeta}>
                    النطاق: {ACCESS_SCOPE_LABELS[d.scopeType]}
                    {d.scopeRef ? ` (${d.scopeRef})` : ""}
                    {d.expiresAt ? ` • ينتهي: ${d.expiresAt.slice(0, 10)}` : " • دون تاريخ انتهاء"}
                  </Text>
                  {d.reason ? <Text style={styles.delegationMeta}>السبب: {d.reason}</Text> : null}
                </View>
              </View>
            </View>
          ))
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#fff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    padding: 15,
    gap: 10,
  },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  titleWrap: { flex: 1 },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: navy,
    alignItems: "center",
    justifyContent: "center",
  },
  cardTitle: { color: ink, fontSize: 15, fontWeight: "900", textAlign: "right" },
  cardSub: { color: muted, fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 2 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeOk: { backgroundColor: "#E7F8F0" },
  badgeWarn: { backgroundColor: "#FFF4E5" },
  badgeText: { fontSize: 11, fontWeight: "800" },
  goldBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: goldBg,
    borderWidth: 1,
    borderColor: "#F2D488",
    borderRadius: 12,
    padding: 10,
  },
  goldBannerText: { flex: 1, color: "#7C5200", fontSize: 11, fontWeight: "700", textAlign: "right" },
  feedbackBox: { borderRadius: 10, padding: 10, borderWidth: 1 },
  feedbackOk: { backgroundColor: "#E7F8F0", borderColor: "#B7E4CE" },
  feedbackErr: { backgroundColor: "#FFF1F2", borderColor: "#F2C6C2" },
  feedbackText: { fontSize: 12, fontWeight: "700", textAlign: "right" },
  setupBox: { gap: 8, backgroundColor: "#F6F9FD", borderRadius: 12, padding: 12, borderWidth: 1, borderColor: "#DCE7F5" },
  stepLabel: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right" },
  stepHint: { color: muted, fontSize: 11, fontWeight: "600", textAlign: "right" },
  secretRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  copySecretBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#F5C451",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  copySecretText: { color: navy, fontSize: 12, fontWeight: "900" },
  recoveryHeadRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  copyMiniBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#F5C451",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  copyMiniText: { color: navy, fontSize: 11, fontWeight: "900" },
  secretBox: { backgroundColor: navy, borderRadius: 10, padding: 10, alignItems: "center" },
  secretText: { color: "#F5C451", fontSize: 14, fontWeight: "900", letterSpacing: 1.5 },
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
  btnRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: navy,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  primaryBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  ghostBtn: {
    backgroundColor: "#E8EFF7",
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  ghostBtnText: { color: ink, fontSize: 12, fontWeight: "800" },
  dangerBtn: {
    backgroundColor: danger,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: "center",
  },
  dangerOutlineBtn: {
    borderWidth: 1,
    borderColor: "#F2C6C2",
    backgroundColor: "#FFF5F5",
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
  },
  dangerOutlineText: { color: danger, fontSize: 12, fontWeight: "800" },
  metaLine: { color: muted, fontSize: 11, fontWeight: "700", textAlign: "right" },
  recoveryBox: {
    backgroundColor: "#FFFBF0",
    borderWidth: 1,
    borderColor: "#F2D488",
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  recoveryTitle: { color: "#7C5200", fontSize: 12, fontWeight: "900", textAlign: "right" },
  recoveryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" },
  recoveryChip: { backgroundColor: navy, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  recoveryCode: { color: "#F5C451", fontSize: 12, fontWeight: "900" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" },
  selectChip: {
    backgroundColor: "#F1F5FA",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  selectChipActive: { backgroundColor: sky, borderColor: sky },
  selectChipText: { color: ink, fontSize: 11, fontWeight: "800" },
  twoCol: { flexDirection: "row", gap: 8 },
  matrixRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: "#EEF3F9",
  },
  matrixModLabel: { color: ink, fontSize: 11, fontWeight: "800", minWidth: 92, textAlign: "right" },
  matrixActions: { flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4, justifyContent: "flex-start" },
  permPill: {
    backgroundColor: "#F1F5FA",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  permPillOn: { backgroundColor: navy, borderColor: navy },
  permPillText: { color: muted, fontSize: 10, fontWeight: "800" },
  delegationItem: {
    backgroundColor: "#F8FBFF",
    borderWidth: 1,
    borderColor: "#E1EAF5",
    borderRadius: 12,
    padding: 11,
  },
  delegationTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  delegationTitle: { color: ink, fontSize: 12, fontWeight: "900", textAlign: "right" },
  delegationMeta: { color: muted, fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 2 },
  revokeSmallBtn: {
    backgroundColor: "#FFF1F2",
    borderWidth: 1,
    borderColor: "#F2C6C2",
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  revokeSmallText: { color: danger, fontSize: 10, fontWeight: "900" },
});
