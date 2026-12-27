import { MaterialIcons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import * as Api from "@/lib/_core/api";
import * as Auth from "@/lib/_core/auth";
import { useBrand } from "@/lib/branding-provider";
import { trpc } from "@/lib/trpc";
import { isOAuthConfigured, startOAuthLogin } from "@/constants/oauth";
import { isValidUserRole, ROLE_PORTALS, ROLE_PORTAL_ORDER } from "@/shared/role-portals";
import { useStudy, type UserRole } from "@/lib/study-store";

const ink = "#121C2D";
const muted = "#4A586E";
const navy = "#102A5C";
const sky = "#8A6200";
const danger = "#B42318";

type AuthMode = "login" | "register" | "reset";

export default function LoginScreen() {
  const router = useRouter();
  const { setRole } = useStudy();
  const { brand, logoSource } = useBrand();
  const params = useLocalSearchParams<{ portal?: string }>();
  const utils = trpc.useUtils();
  const [selectedPortal, setSelectedPortal] = useState<UserRole>(() =>
    isValidUserRole(params.portal) ? params.portal : "student",
  );
  const portal = ROLE_PORTALS[selectedPortal];
  const [mode, setMode] = useState<AuthMode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [resetCodeSent, setResetCodeSent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleOAuthLogin = async () => {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      await startOAuthLogin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر فتح بوابة تسجيل الدخول الموحد.");
    } finally {
      setLoading(false);
    }
  };

  const handleRequestReset = async () => {
    setError(null);
    setNotice(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError("يرجى إدخال بريدك الإلكتروني أولًا.");
      return;
    }
    setLoading(true);
    try {
      const result = await Api.requestPasswordReset(trimmedEmail);
      setResetCodeSent(true);
      setNotice(result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر إرسال رمز الاستعادة حاليًا.");
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmReset = async () => {
    setError(null);
    setNotice(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || resetCode.trim().length < 8) {
      setError("يرجى إدخال البريد الإلكتروني ورمز الاستعادة كاملًا.");
      return;
    }
    if (password.length < 8) {
      setError("كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.");
      return;
    }
    setLoading(true);
    try {
      const result = await Api.resetPassword({
        email: trimmedEmail,
        code: resetCode.trim(),
        newPassword: password,
      });
      setMode("login");
      setResetCode("");
      setResetCodeSent(false);
      setPassword("");
      setNotice(result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر إعادة تعيين كلمة المرور.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    setError(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("يرجى إدخال البريد الإلكتروني وكلمة المرور.");
      return;
    }
    if (mode === "register" && name.trim().length < 2) {
      setError("يرجى إدخال الاسم الكامل (حرفان على الأقل).");
      return;
    }
    if (mode === "register" && password.length < 8) {
      setError("كلمة المرور يجب أن لا تقل عن 8 أحرف.");
      return;
    }

    setLoading(true);
    try {
      const result =
        mode === "register"
          ? await Api.registerWithEmail({ name: name.trim(), email: trimmedEmail, password })
          : await Api.loginWithEmail({
              email: trimmedEmail,
              password,
              mfaCode: mfaRequired && mfaCode.trim() ? mfaCode.trim() : undefined,
            });

      if (Platform.OS !== "web" && result.sessionToken) {
        await Auth.setSessionToken(result.sessionToken);
      }
      await Auth.setUserInfo({
        id: result.user.id,
        openId: result.user.openId,
        name: result.user.name,
        email: result.user.email,
        loginMethod: result.user.loginMethod,
        lastSignedIn: new Date(result.user.lastSignedIn),
      });

      await Promise.all([
        utils.auth.me.invalidate(),
        utils.roles.profile.invalidate(),
        utils.tasks.myTasks.invalidate(),
        utils.notifications.inbox.invalidate(),
      ]);

      setRole(selectedPortal);
      router.replace("/(tabs)" as Href);
    } catch (err) {
      if (err instanceof Api.ApiHttpError && err.mfaRequired) {
        setMfaRequired(true);
      }
      setError(err instanceof Error ? err.message : "تعذر إتمام العملية حاليًا.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right", "bottom"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.topRow}>
            <Pressable
              onPress={() => router.back()}
              style={styles.backBtn}
              accessibilityRole="button"
              accessibilityLabel="العودة"
            >
              <MaterialIcons name="arrow-forward" size={22} color={ink} />
            </Pressable>
            <Text style={styles.brand}>{brand.displayName}</Text>
            <View style={{ width: 40 }} />
          </View>

          <View style={styles.portalSelectorRow}>
            {ROLE_PORTAL_ORDER.map((r) => {
              const p = ROLE_PORTALS[r];
              const active = r === selectedPortal;
              return (
                <Pressable
                  key={r}
                  onPress={() => setSelectedPortal(r)}
                  style={[
                    styles.portalChip,
                    active && { backgroundColor: p.accent, borderColor: p.accent },
                  ]}
                  accessibilityRole="button"
                >
                  <MaterialIcons
                    name={p.icon as keyof typeof MaterialIcons.glyphMap}
                    size={15}
                    color={active ? "#FFFFFF" : p.accent}
                  />
                  <Text style={[styles.portalChipText, active && { color: "#FFFFFF" }]}>
                    {p.shortName}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={[styles.heroCard, { backgroundColor: brand.primaryColor, borderColor: `${brand.accentColor}66`, borderWidth: 1.5 }]}>
            <View style={styles.heroBrandRow}>
              <View style={[styles.crestWrap, { borderColor: brand.accentColor }]}>
                <Image source={logoSource} style={styles.crestImg} resizeMode="cover" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.schoolEyebrow, { color: brand.accentColor }]}>{brand.displayName}</Text>
                <Text style={styles.title}>
                  {mode === "login"
                    ? `دخول ${portal.portalName}`
                    : mode === "register"
                      ? `إنشاء حساب جديد — ${portal.shortName}`
                      : "استعادة كلمة المرور"}
                </Text>
                <Text style={styles.subtitle}>
                  {mode === "login"
                    ? `${portal.tagline} · ${brand.slogan}`
                    : mode === "register"
                      ? "أنشئ حسابًا مستقلاً للطالب أو المعلم أو ولي الأمر في ثوانٍ."
                      : "أدخل بريدك الإلكتروني لتلقي رمز الاستعادة وتعيين كلمة مرور جديدة."}
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.modeSwitch}>
            <Pressable
              onPress={() => {
                setMode("login");
                setError(null);
                setNotice(null);
              }}
              style={[styles.modeTab, mode === "login" && styles.modeTabActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === "login" }}
            >
              <Text style={[styles.modeTabText, mode === "login" && styles.modeTabTextActive]}>
                تسجيل الدخول
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setMode("register");
                setError(null);
                setNotice(null);
              }}
              style={[styles.modeTab, mode === "register" && styles.modeTabActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === "register" }}
            >
              <Text style={[styles.modeTabText, mode === "register" && styles.modeTabTextActive]}>
                حساب جديد
              </Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            {mode === "register" ? (
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>الاسم الكامل</Text>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder="مثال: أحمد محمد"
                  placeholderTextColor="#8B9BB0"
                  style={styles.input}
                  textAlign="right"
                  autoComplete="name"
                />
              </View>
            ) : null}

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>البريد الإلكتروني</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="name@example.com"
                placeholderTextColor="#8B9BB0"
                style={styles.input}
                textAlign="right"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                autoComplete="email"
              />
            </View>

            {mode === "reset" && resetCodeSent ? (
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>رمز الاستعادة</Text>
                <TextInput
                  value={resetCode}
                  onChangeText={setResetCode}
                  placeholder="XXXX-XXXX-XXXX"
                  placeholderTextColor="#8B9BB0"
                  style={styles.input}
                  textAlign="right"
                  autoCapitalize="characters"
                  autoCorrect={false}
                />
              </View>
            ) : null}

            {mode !== "reset" || resetCodeSent ? (
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>
                  {mode === "reset" ? "كلمة المرور الجديدة" : "كلمة المرور"}
                </Text>
                <View style={styles.passwordWrap}>
                  <Pressable
                    onPress={() => setShowPassword((prev) => !prev)}
                    style={styles.eyeBtn}
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                  >
                    <MaterialIcons
                      name={showPassword ? "visibility-off" : "visibility"}
                      size={20}
                      color={muted}
                    />
                  </Pressable>
                  <TextInput
                    value={password}
                    onChangeText={setPassword}
                    placeholder={
                      mode === "register" || mode === "reset" ? "8 أحرف على الأقل" : "أدخل كلمة المرور"
                    }
                    placeholderTextColor="#8B9BB0"
                    style={styles.passwordInput}
                    textAlign="right"
                    secureTextEntry={!showPassword}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    onSubmitEditing={mode === "reset" ? handleConfirmReset : handleSubmit}
                  />
                </View>
              </View>
            ) : null}

            {mode === "login" && mfaRequired ? (
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>رمز المصادقة متعددة العوامل (6 أرقام أو رمز استعادة)</Text>
                <TextInput
                  value={mfaCode}
                  onChangeText={setMfaCode}
                  placeholder="000000"
                  placeholderTextColor="#8B9BB0"
                  style={styles.input}
                  textAlign="center"
                  autoCapitalize="characters"
                  autoCorrect={false}
                  onSubmitEditing={handleSubmit}
                />
              </View>
            ) : null}

            {notice ? (
              <View style={styles.noticeBox}>
                <MaterialIcons name="check-circle-outline" size={18} color="#126844" />
                <Text style={styles.noticeText}>{notice}</Text>
              </View>
            ) : null}

            {error ? (
              <View style={styles.errorBox}>
                <MaterialIcons name="error-outline" size={18} color={danger} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            {mode === "reset" ? (
              <>
                <Pressable
                  onPress={resetCodeSent ? handleConfirmReset : handleRequestReset}
                  disabled={loading}
                  style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
                  accessibilityRole="button"
                >
                  <MaterialIcons name="lock-reset" size={19} color="#fff" />
                  <Text style={styles.primaryBtnText}>
                    {loading
                      ? "جارٍ المعالجة..."
                      : resetCodeSent
                        ? "تأكيد كلمة المرور الجديدة"
                        : "إرسال رمز الاستعادة"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    if (resetCodeSent) {
                      void handleRequestReset();
                    } else {
                      setMode("login");
                    }
                  }}
                  style={styles.forgotLink}
                  accessibilityRole="button"
                >
                  <Text style={styles.forgotLinkText}>
                    {resetCodeSent ? "إعادة إرسال الرمز" : "العودة لتسجيل الدخول"}
                  </Text>
                </Pressable>
              </>
            ) : (
              <>
                {mode === "login" && isOAuthConfigured ? (
                  <Pressable
                    onPress={handleOAuthLogin}
                    disabled={loading}
                    style={[styles.ssoBtn, loading && { opacity: 0.7 }]}
                    accessibilityRole="button"
                    accessibilityLabel="تسجيل الدخول عبر بوابة الدخول الموحد"
                  >
                    <MaterialIcons name="verified-user" size={19} color={navy} />
                    <Text style={styles.ssoBtnText}>تسجيل الدخول عبر بوابة موحدة</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={handleSubmit}
                  disabled={loading}
                  style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
                  accessibilityRole="button"
                >
                  <MaterialIcons name={mode === "login" ? "login" : "person-add"} size={19} color="#fff" />
                  <Text style={styles.primaryBtnText}>
                    {loading
                      ? "جارٍ المعالجة..."
                      : mode === "login"
                        ? "تسجيل الدخول"
                        : "إنشاء الحساب"}
                  </Text>
                </Pressable>
                {mode === "login" ? (
                  <Pressable
                    onPress={() => {
                      setMode("reset");
                      setResetCodeSent(false);
                      setError(null);
                      setNotice(null);
                    }}
                    style={styles.forgotLink}
                    accessibilityRole="button"
                  >
                    <Text style={styles.forgotLinkText}>نسيت كلمة المرور؟</Text>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>

          <Pressable
            onPress={() => router.push("/privacy" as Href)}
            style={styles.privacyLink}
            accessibilityRole="link"
          >
            <Text style={styles.privacyLinkText}>بالاستمرار فإنك توافق على سياسة الخصوصية</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 36, writingDirection: "rtl" },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 16 },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    alignItems: "center",
    justifyContent: "center",
  },
  brand: { color: navy, fontSize: 16, fontWeight: "900" },
  heroCard: {
    backgroundColor: navy,
    borderRadius: 20,
    padding: 20,
    marginBottom: 16,
  },
  heroBrandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  crestWrap: {
    width: 74,
    height: 74,
    borderRadius: 18,
    borderWidth: 2,
    overflow: "hidden",
    backgroundColor: "#102A5C",
  },
  crestImg: {
    width: "100%",
    height: "100%",
  },
  schoolEyebrow: {
    fontSize: 12,
    fontWeight: "900",
    textAlign: "right",
    marginBottom: 2,
  },
  heroIcon: {
    width: 48,
    height: 48,
    borderRadius: 15,
    backgroundColor: sky,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  title: { color: "#fff", fontSize: 21, fontWeight: "900", textAlign: "right" },
  subtitle: { color: "#C8DAF0", fontSize: 12, lineHeight: 19, marginTop: 6, textAlign: "right" },
  modeSwitch: {
    flexDirection: "row",
    backgroundColor: "#E8EFF7",
    borderRadius: 14,
    padding: 4,
    marginBottom: 14,
  },
  modeTab: { flex: 1, paddingVertical: 10, borderRadius: 11, alignItems: "center" },
  modeTabActive: { backgroundColor: "#fff" },
  modeTabText: { color: muted, fontSize: 13, fontWeight: "700" },
  modeTabTextActive: { color: navy, fontWeight: "900" },
  card: {
    backgroundColor: "#fff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    padding: 16,
  },
  fieldGroup: { marginBottom: 14 },
  label: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right", marginBottom: 6 },
  input: {
    backgroundColor: "#F5F8FC",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 12,
    color: ink,
    fontSize: 14,
  },
  passwordWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F5F8FC",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 12,
    paddingHorizontal: 8,
  },
  passwordInput: { flex: 1, paddingVertical: 12, paddingHorizontal: 6, color: ink, fontSize: 14 },
  eyeBtn: { padding: 6 },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FFF5F5",
    borderWidth: 1,
    borderColor: "#F2C6C2",
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  errorText: { flex: 1, color: danger, fontSize: 12, fontWeight: "700", textAlign: "right" },
  noticeBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#E7F8F0",
    borderWidth: 1,
    borderColor: "#B7E4CE",
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  noticeText: { flex: 1, color: "#126844", fontSize: 12, fontWeight: "700", textAlign: "right" },
  forgotLink: { alignItems: "center", marginTop: 12, paddingVertical: 4 },
  forgotLinkText: { color: sky, fontSize: 12, fontWeight: "800" },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: navy,
    borderRadius: 14,
    paddingVertical: 14,
    marginTop: 4,
  },
  primaryBtnText: { color: "#fff", fontSize: 13, fontWeight: "900" },
  ssoBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#F4F8FC",
    borderWidth: 1,
    borderColor: "#BFD0E3",
    borderRadius: 14,
    paddingVertical: 14,
    marginBottom: 10,
  },
  ssoBtnText: { color: navy, fontSize: 13, fontWeight: "900" },
  privacyLink: { alignItems: "center", marginTop: 16, paddingVertical: 8 },
  privacyLinkText: { color: sky, fontSize: 11, fontWeight: "700", textDecorationLine: "underline" },
  portalSelectorRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 14,
  },
  portalChip: {
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  portalChipText: { color: ink, fontSize: 12, fontWeight: "800" },
});
