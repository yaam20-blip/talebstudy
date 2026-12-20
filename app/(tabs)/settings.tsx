import { MaterialIcons } from "@expo/vector-icons";
import * as Notifications from "expo-notifications";
import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { MfaSecurityCard } from "@/components/mfa-security-panel";
import { ScreenContainer } from "@/components/screen-container";
import * as Api from "@/lib/_core/api";
import * as Auth from "@/lib/_core/auth";
import { cancelLocalStudyNotifications, scheduleTodayStudyNotifications } from "@/lib/local-notifications";
import { getCurrentExpoPushToken } from "@/lib/push-registration";
import { useStudy } from "@/lib/study-store";
import { useThemeContext } from "@/lib/theme-provider";
import { trpc } from "@/lib/trpc";

const ink = "#12233B";
const muted = "#4F6075";
const navy = "#0D2747";
const sky = "#1D5FAF";
const danger = "#B42318";
const minutesOptions = [5, 10, 15, 30, 60] as const;
const summaryTimes = ["18:30", "20:30", "21:00", "21:30"] as const;
const quietStartOptions = ["21:00", "22:00", "23:00", "00:00"] as const;
const quietEndOptions = ["06:00", "07:00", "08:00", "09:00"] as const;

function nextOption<T extends readonly string[]>(options: T, current: string): string {
  const index = options.indexOf(current);
  return options[(index + 1) % options.length];
}

export default function NotificationSettingsScreen() {
  const router = useRouter();
  const { tasks } = useStudy();
  const { colorScheme, setColorScheme, fontScale, setFontScale } = useThemeContext();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [newSchoolName, setNewSchoolName] = useState("");
  const [newSchoolCode, setNewSchoolCode] = useState("");
  const [draft, setDraft] = useState<{
    enabled?: boolean;
    minutesBeforeTask?: number;
    dailySummaryEnabled?: boolean;
    dailySummaryTime?: string;
    quietHoursStart?: string;
    quietHoursEnd?: string;
  }>({});
  const [message, setMessage] = useState("يمكنك تخصيص التنبيهات من هذه الشاشة.");
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false });
  const preferencesQuery = trpc.notifications.getPreferences.useQuery(undefined, {
    enabled: Boolean(meQuery.data),
    retry: false,
  });
  const updateMutation = trpc.notifications.updatePreferences.useMutation();
  const registerMutation = trpc.notifications.registerDevice.useMutation();
  const testMutation = trpc.notifications.sendTest.useMutation();
  const logoutMutation = trpc.auth.logout.useMutation();
  const deleteAccountMutation = trpc.auth.deleteAccount.useMutation();
  const redeemInviteMutation = trpc.school.redeemInviteCode.useMutation();
  const createSchoolMutation = trpc.school.createSchool.useMutation();
  const utils = trpc.useUtils();

  const preferences = preferencesQuery.data;
  const enabled = draft.enabled ?? preferences?.enabled ?? true;
  const minutesBeforeTask = draft.minutesBeforeTask ?? preferences?.minutesBeforeTask ?? 30;
  const dailySummaryEnabled = draft.dailySummaryEnabled ?? preferences?.dailySummaryEnabled ?? true;
  const dailySummaryTime = draft.dailySummaryTime ?? preferences?.dailySummaryTime ?? "20:30";
  const quietHoursStart = draft.quietHoursStart ?? preferences?.quietHoursStart ?? "22:00";
  const quietHoursEnd = draft.quietHoursEnd ?? preferences?.quietHoursEnd ?? "07:00";

  const setEnabled = (value: boolean) => setDraft((current) => ({ ...current, enabled: value }));
  const setMinutesBeforeTask = (value: number) => setDraft((current) => ({ ...current, minutesBeforeTask: value }));
  const setDailySummaryEnabled = (value: boolean) => setDraft((current) => ({ ...current, dailySummaryEnabled: value }));
  const setDailySummaryTime = (value: string) => setDraft((current) => ({ ...current, dailySummaryTime: value }));
  const setQuietHoursStart = (value: string) => setDraft((current) => ({ ...current, quietHoursStart: value }));
  const setQuietHoursEnd = (value: string) => setDraft((current) => ({ ...current, quietHoursEnd: value }));

  const save = async () => {
    try {
      await updateMutation.mutateAsync({
        enabled,
        minutesBeforeTask: minutesBeforeTask as 5 | 10 | 15 | 30 | 60,
        dailySummaryEnabled,
        dailySummaryTime,
        quietHoursStart,
        quietHoursEnd,
      });
      if (enabled && Platform.OS !== "web") {
        const permission = await Notifications.requestPermissionsAsync();
        if (permission.granted) {
          const device = await getCurrentExpoPushToken();
          if (device) {
            await registerMutation.mutateAsync({
              expoPushToken: device.token,
              platform: device.platform,
              deviceName: device.deviceName,
              appVersion: device.appVersion,
            });
          }
          await scheduleTodayStudyNotifications(tasks, false, {
            enabled,
            minutesBeforeTask,
            dailySummaryEnabled,
            dailySummaryTime,
          });
        }
      } else if (!enabled) {
        await cancelLocalStudyNotifications();
      }
      setMessage("تم حفظ التفضيلات وتحديث جهازك لدى خادم الإشعارات.");
      setDraft({});
      await preferencesQuery.refetch();
    } catch {
      setMessage("تعذر الحفظ. تأكد من تسجيل الدخول وإعداد خادم PostgreSQL.");
    }
  };

  const sendTest = async () => {
    try {
      const result = await testMutation.mutateAsync();
      setMessage(result.devices ? `تم إرسال اختبار إلى ${result.sent} جهاز.` : "لم يتم تسجيل جهاز Push لهذا الحساب بعد.");
    } catch {
      setMessage("تعذر إرسال إشعار الاختبار حاليًا.");
    }
  };

  const handleLogout = async () => {
    try {
      await logoutMutation.mutateAsync();
    } catch {
      // نستكمل تنظيف الجلسة المحلية حتى لو تعذر الوصول للخادم.
    } finally {
      await Auth.removeSessionToken();
      await Auth.clearUserInfo();
      await utils.auth.me.invalidate();
      await utils.tasks.myTasks.invalidate();
      await utils.roles.profile.invalidate();
      setConfirmDelete(false);
      setMessage("تم تسجيل الخروج من حسابك بنجاح.");
    }
  };

  const handleCreateSchool = async () => {
    if (newSchoolName.trim().length < 2 || newSchoolCode.trim().length < 3) {
      setMessage("يرجى إدخال اسم المدرسة ورمز إنجليزي من 3 أحرف على الأقل.");
      return;
    }
    try {
      const created = await createSchoolMutation.mutateAsync({
        name: newSchoolName.trim(),
        code: newSchoolCode.trim(),
      });
      setNewSchoolName("");
      setNewSchoolCode("");
      await Promise.all([
        utils.roles.profile.invalidate(),
        utils.school.managedSchools.invalidate(),
      ]);
      setMessage(`تم إنشاء مدرسة «${created.name}» وتعيينك مديرًا لها بنجاح. افتح تبويب «إدارة المدرسة».`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر إنشاء المدرسة حاليًا.");
    }
  };

  const handleRedeemInvite = async () => {
    const trimmed = inviteCode.trim();
    if (trimmed.length < 6) {
      setMessage("يرجى إدخال رمز الدعوة المدرسي بشكل صحيح.");
      return;
    }
    try {
      const result = await redeemInviteMutation.mutateAsync({ code: trimmed });
      setInviteCode("");
      await Promise.all([
        utils.roles.profile.invalidate(),
        utils.tasks.myTasks.invalidate(),
        utils.school.managedSchools.invalidate(),
      ]);
      const roleLabel =
        result.role === "teacher" ? "معلم" : result.role === "parent" ? "ولي أمر" : "طالب";
      const classSuffix = result.className ? ` (${result.className})` : "";
      setMessage(`تم انضمامك إلى ${result.schoolName} بدور ${roleLabel}${classSuffix} بنجاح.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر استخدام رمز الدعوة.");
    }
  };

  const handleChangePassword = async () => {
    if (newPassword.length < 8) {
      setMessage("كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.");
      return;
    }
    setChangingPassword(true);
    try {
      const result = await Api.changePassword({
        currentPassword: currentPassword || undefined,
        newPassword,
      });
      if (Platform.OS !== "web" && result.sessionToken) {
        await Auth.setSessionToken(result.sessionToken);
      }
      setCurrentPassword("");
      setNewPassword("");
      setShowChangePassword(false);
      setMessage("تم تحديث كلمة المرور وتجديد جلستك بنجاح.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر تحديث كلمة المرور حاليًا.");
    } finally {
      setChangingPassword(false);
    }
  };

  const handleDeleteAccount = async () => {
    try {
      await deleteAccountMutation.mutateAsync();
      await cancelLocalStudyNotifications();
      await Auth.removeSessionToken();
      await Auth.clearUserInfo();
      await utils.auth.me.invalidate();
      await utils.tasks.myTasks.invalidate();
      await utils.roles.profile.invalidate();
      setConfirmDelete(false);
      setMessage("تم حذف حسابك وبياناتك الشخصية نهائيًا.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر حذف الحساب حاليًا.");
    }
  };

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>إعدادات التنبيهات</Text>
            <Text style={styles.subtitle}>اختر ما يناسب وقت مذاكرتك وهدوء منزلك</Text>
          </View>
          <View style={styles.icon}>
            <MaterialIcons name="notifications-active" size={24} color={sky} />
          </View>
        </View>

        <View style={styles.statusCard}>
          <View style={styles.statusIcon}>
            <MaterialIcons name={meQuery.data ? "verified-user" : "cloud-done"} size={22} color="#16865A" />
          </View>
          <View style={styles.statusCopy}>
            <Text style={styles.statusTitle}>
              {meQuery.data ? meQuery.data.name || meQuery.data.email || "حساب مسجل" : "خادم الإشعارات الطرفية"}
            </Text>
            <Text style={styles.statusText}>
              {meQuery.data?.email
                ? `${meQuery.data.email} — تُزامَن تفضيلاتك ومهامك تلقائيًا.`
                : preferencesQuery.isLoading
                  ? "جارٍ قراءة التفضيلات..."
                  : "سجّل دخولك لمزامنة تفضيلاتك ومهامك بين جميع أجهزتك."}
            </Text>
          </View>
        </View>

        {meQuery.data ? <MfaSecurityCard /> : null}

        {!meQuery.data ? (
          <Pressable
            onPress={() => router.push("/login" as Href)}
            style={styles.loginCardBtn}
            accessibilityRole="button"
            accessibilityLabel="تسجيل الدخول أو إنشاء حساب"
          >
            <MaterialIcons name="login" size={19} color="#fff" />
            <Text style={styles.primaryText}>تسجيل الدخول أو إنشاء حساب</Text>
          </Pressable>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>المظهر وراحة العين (الوضع الليلي وحجم الخط)</Text>
          <Text style={styles.cardHint}>تُحفظ تفضيلاتك تلقائياً وتُطبّق فوراً في جلسات المذاكرة المسائية</Text>
          <View style={styles.chips}>
            <Pressable
              onPress={() => setColorScheme("light")}
              style={[styles.chip, colorScheme === "light" && styles.chipActive]}
              accessibilityRole="button"
            >
              <Text style={[styles.chipText, colorScheme === "light" && styles.chipTextActive]}>نهاري واضح</Text>
            </Pressable>
            <Pressable
              onPress={() => setColorScheme("dark")}
              style={[styles.chip, colorScheme === "dark" && styles.chipActive]}
              accessibilityRole="button"
            >
              <Text style={[styles.chipText, colorScheme === "dark" && styles.chipTextActive]}>ليلي مريح للعين</Text>
            </Pressable>
          </View>
          <View style={styles.chips}>
            {(
              [
                { id: "normal", label: "خط عادي" },
                { id: "medium", label: "خط متوسط (+6%)" },
                { id: "large", label: "خط كبير (+13%)" },
              ] as const
            ).map((opt) => (
              <Pressable
                key={opt.id}
                onPress={() => setFontScale(opt.id)}
                style={[styles.chip, fontScale === opt.id && styles.chipActive]}
                accessibilityRole="button"
              >
                <Text style={[styles.chipText, fontScale === opt.id && styles.chipTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <SettingRow
          title="تفعيل إشعارات المذاكرة"
          description="استقبل تذكيرات المهام والملخص اليومي"
          value={enabled}
          onChange={setEnabled}
        />

        <View style={styles.card}>
          <Text style={styles.cardTitle}>التذكير قبل المهمة</Text>
          <Text style={styles.cardHint}>اختر المدة المناسبة للاستعداد</Text>
          <View style={styles.chips}>
            {minutesOptions.map((value) => (
              <Pressable
                key={value}
                onPress={() => setMinutesBeforeTask(value)}
                style={[styles.chip, minutesBeforeTask === value && styles.chipActive]}
              >
                <Text style={[styles.chipText, minutesBeforeTask === value && styles.chipTextActive]}>
                  {value} دقيقة
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <SettingRow
          title="الملخص اليومي"
          description="ملخص إنجاز الطالب في نهاية اليوم"
          value={dailySummaryEnabled}
          onChange={setDailySummaryEnabled}
        />

        <View style={styles.card}>
          <Text style={styles.cardTitle}>وقت الملخص اليومي</Text>
          <View style={styles.chips}>
            {summaryTimes.map((value) => (
              <Pressable
                key={value}
                onPress={() => setDailySummaryTime(value)}
                style={[styles.chip, dailySummaryTime === value && styles.chipActive]}
              >
                <Text style={[styles.chipText, dailySummaryTime === value && styles.chipTextActive]}>{value}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>ساعات الهدوء</Text>
          <Text style={styles.cardHint}>اضغط على الوقت للتبديل بين الساعات المتاحة</Text>
          <View style={styles.quietRow}>
            <Pressable
              onPress={() => setQuietHoursStart(nextOption(quietStartOptions, quietHoursStart))}
              style={styles.timeButton}
              accessibilityRole="button"
              accessibilityLabel={`بداية ساعات الهدوء: ${quietHoursStart}`}
            >
              <Text style={styles.timeText}>{quietHoursStart}</Text>
              <Text style={styles.timeLabel}>بداية الهدوء</Text>
            </Pressable>
            <MaterialIcons name="arrow-back" size={19} color="#AEBCCD" />
            <Pressable
              onPress={() => setQuietHoursEnd(nextOption(quietEndOptions, quietHoursEnd))}
              style={styles.timeButton}
              accessibilityRole="button"
              accessibilityLabel={`نهاية ساعات الهدوء: ${quietHoursEnd}`}
            >
              <Text style={styles.timeText}>{quietHoursEnd}</Text>
              <Text style={styles.timeLabel}>نهاية الهدوء</Text>
            </Pressable>
          </View>
        </View>

        <Pressable onPress={save} disabled={updateMutation.isPending} style={styles.primary} accessibilityRole="button">
          <MaterialIcons name="save" size={19} color="#fff" />
          <Text style={styles.primaryText}>
            {updateMutation.isPending ? "جارٍ الحفظ..." : "حفظ التفضيلات وتسجيل الجهاز"}
          </Text>
        </Pressable>

        <Pressable onPress={sendTest} disabled={testMutation.isPending} style={styles.secondary} accessibilityRole="button">
          <MaterialIcons name="send" size={18} color={sky} />
          <Text style={styles.secondaryText}>
            {testMutation.isPending ? "جارٍ الإرسال..." : "إرسال إشعار اختبار"}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => router.push("/privacy" as Href)}
          style={styles.secondary}
          accessibilityRole="button"
          accessibilityLabel="عرض سياسة الخصوصية"
        >
          <MaterialIcons name="privacy-tip" size={18} color={sky} />
          <Text style={styles.secondaryText}>سياسة الخصوصية</Text>
        </Pressable>

        {meQuery.data ? (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>الانضمام إلى مدرسة برمز دعوة</Text>
              <Text style={styles.cardHint}>أدخل الرمز الذي حصلت عليه من إدارة المدرسة للانضمام الفوري</Text>
              <TextInput
                value={inviteCode}
                onChangeText={setInviteCode}
                placeholder="مثال: ABCD-2345"
                placeholderTextColor="#8B9BB0"
                autoCapitalize="characters"
                autoCorrect={false}
                textAlign="right"
                style={styles.passwordInput}
              />
              <Pressable
                onPress={handleRedeemInvite}
                disabled={redeemInviteMutation.isPending || inviteCode.trim().length < 6}
                style={[
                  styles.primary,
                  { marginTop: 10, paddingVertical: 11 },
                  (redeemInviteMutation.isPending || inviteCode.trim().length < 6) && { opacity: 0.6 },
                ]}
                accessibilityRole="button"
              >
                <MaterialIcons name="vpn-key" size={18} color="#fff" />
                <Text style={styles.primaryText}>
                  {redeemInviteMutation.isPending ? "جارٍ الانضمام..." : "تفعيل رمز الدعوة"}
                </Text>
              </Pressable>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>إنشاء مدرسة جديدة (لمدير المدرسة)</Text>
              <Text style={styles.cardHint}>أنشئ مدرستك من الويب مباشرةً لتبدأ إعداد الصفوف والجداول ورموز الدعوة</Text>
              <TextInput
                value={newSchoolName}
                onChangeText={setNewSchoolName}
                placeholder="اسم المدرسة (مثال: ثانوية المستقبل الأهلية)"
                placeholderTextColor="#8B9BB0"
                textAlign="right"
                style={styles.passwordInput}
              />
              <TextInput
                value={newSchoolCode}
                onChangeText={setNewSchoolCode}
                placeholder="رمز مختصر بالإنجليزية (مثال: future-high)"
                placeholderTextColor="#8B9BB0"
                autoCapitalize="none"
                autoCorrect={false}
                textAlign="right"
                style={styles.passwordInput}
              />
              <Pressable
                onPress={handleCreateSchool}
                disabled={createSchoolMutation.isPending || newSchoolName.trim().length < 2 || newSchoolCode.trim().length < 3}
                style={[
                  styles.secondary,
                  { marginTop: 10 },
                  (createSchoolMutation.isPending || newSchoolName.trim().length < 2 || newSchoolCode.trim().length < 3) && { opacity: 0.6 },
                ]}
                accessibilityRole="button"
              >
                <MaterialIcons name="domain-add" size={18} color={sky} />
                <Text style={styles.secondaryText}>
                  {createSchoolMutation.isPending ? "جارٍ إنشاء المدرسة..." : "إنشاء المدرسة وتفعيل لوحة الإدارة"}
                </Text>
              </Pressable>
            </View>

            {showChangePassword ? (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>تغيير كلمة المرور</Text>
                <TextInput
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  placeholder="كلمة المرور الحالية (إن وُجدت)"
                  placeholderTextColor="#8B9BB0"
                  secureTextEntry
                  textAlign="right"
                  style={styles.passwordInput}
                />
                <TextInput
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="كلمة المرور الجديدة (8 أحرف على الأقل)"
                  placeholderTextColor="#8B9BB0"
                  secureTextEntry
                  textAlign="right"
                  style={styles.passwordInput}
                />
                <View style={styles.dangerActions}>
                  <Pressable
                    onPress={handleChangePassword}
                    disabled={changingPassword}
                    style={[styles.primary, { flex: 1, paddingVertical: 11 }]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryText}>
                      {changingPassword ? "جارٍ التحديث..." : "حفظ كلمة المرور"}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setShowChangePassword(false);
                      setCurrentPassword("");
                      setNewPassword("");
                    }}
                    style={styles.dangerCancelBtn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.dangerCancelText}>إلغاء</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                onPress={() => setShowChangePassword(true)}
                style={styles.secondary}
                accessibilityRole="button"
                accessibilityLabel="تغيير كلمة المرور"
              >
                <MaterialIcons name="lock-reset" size={18} color={sky} />
                <Text style={styles.secondaryText}>تغيير كلمة المرور</Text>
              </Pressable>
            )}

            <Pressable
              onPress={handleLogout}
              disabled={logoutMutation.isPending}
              style={styles.logoutButton}
              accessibilityRole="button"
              accessibilityLabel="تسجيل الخروج من الحساب"
            >
              <MaterialIcons name="logout" size={18} color={danger} />
              <Text style={styles.logoutText}>
                {logoutMutation.isPending ? "جارٍ تسجيل الخروج..." : "تسجيل الخروج"}
              </Text>
            </Pressable>

            {confirmDelete ? (
              <View style={styles.dangerCard}>
                <Text style={styles.dangerTitle}>تأكيد حذف الحساب نهائيًا</Text>
                <Text style={styles.dangerHint}>
                  سيتم حذف بياناتك الشخصية وأجهزتك وعضوياتك فورًا ولا يمكن التراجع عن هذا الإجراء.
                </Text>
                <View style={styles.dangerActions}>
                  <Pressable
                    onPress={handleDeleteAccount}
                    disabled={deleteAccountMutation.isPending}
                    style={styles.dangerConfirmBtn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.dangerConfirmText}>
                      {deleteAccountMutation.isPending ? "جارٍ الحذف..." : "نعم، احذف حسابي"}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setConfirmDelete(false)}
                    style={styles.dangerCancelBtn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.dangerCancelText}>إلغاء</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                onPress={() => setConfirmDelete(true)}
                style={styles.deleteLink}
                accessibilityRole="button"
                accessibilityLabel="حذف الحساب نهائيًا"
              >
                <Text style={styles.deleteLinkText}>حذف الحساب نهائيًا</Text>
              </Pressable>
            )}
          </>
        ) : null}

        <Text style={styles.message}>{message}</Text>
      </ScrollView>
    </ScreenContainer>
  );
}

function SettingRow({
  title,
  description,
  value,
  onChange,
}: {
  title: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <Pressable
      onPress={() => onChange(!value)}
      style={styles.settingRow}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={title}
    >
      <View style={styles.settingCopy}>
        <Text style={styles.settingTitle}>{title}</Text>
        <Text style={styles.settingDescription}>{description}</Text>
      </View>
      <View style={[styles.toggle, value && styles.toggleActive]}>
        <View style={[styles.toggleKnob, value && styles.toggleKnobActive]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 38, writingDirection: "rtl" },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 20 },
  title: { color: ink, fontSize: 26, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 13, marginTop: 5, textAlign: "right" },
  icon: { width: 48, height: 48, borderRadius: 16, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  statusCard: { flexDirection: "row", alignItems: "center", backgroundColor: "#E7F8F0", borderRadius: 18, padding: 14, marginBottom: 13 },
  statusIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: "#D4F2E2", alignItems: "center", justifyContent: "center", marginLeft: 11 },
  statusCopy: { flex: 1 },
  statusTitle: { color: "#126844", fontSize: 13, fontWeight: "900", textAlign: "right" },
  statusText: { color: "#39785B", fontSize: 11, lineHeight: 17, marginTop: 3, textAlign: "right" },
  settingRow: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 15, marginBottom: 13 },
  settingCopy: { flex: 1 },
  settingTitle: { color: ink, fontSize: 14, fontWeight: "900", textAlign: "right" },
  settingDescription: { color: muted, fontSize: 11, marginTop: 4, textAlign: "right" },
  toggle: { width: 50, height: 29, borderRadius: 99, backgroundColor: "#C8D4E2", padding: 3, justifyContent: "center" },
  toggleActive: { backgroundColor: sky },
  toggleKnob: { width: 23, height: 23, borderRadius: 12, backgroundColor: "#fff", alignSelf: "flex-end" },
  toggleKnobActive: { alignSelf: "flex-start" },
  card: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 15, marginBottom: 13 },
  cardTitle: { color: ink, fontSize: 14, fontWeight: "900", textAlign: "right" },
  cardHint: { color: muted, fontSize: 11, marginTop: 4, textAlign: "right" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 13 },
  chip: { borderRadius: 11, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#C3CFDC" },
  chipActive: { backgroundColor: "#EAF3FF", borderColor: sky },
  chipText: { color: muted, fontSize: 11, fontWeight: "700" },
  chipTextActive: { color: sky, fontWeight: "900" },
  quietRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 14 },
  timeButton: { flex: 1, backgroundColor: "#F5F8FC", borderRadius: 12, padding: 10, alignItems: "center" },
  timeText: { color: ink, fontSize: 16, fontWeight: "900" },
  timeLabel: { color: muted, fontSize: 9, marginTop: 3 },
  primary: { flexDirection: "row", gap: 7, alignItems: "center", justifyContent: "center", backgroundColor: navy, borderRadius: 14, paddingVertical: 14 },
  loginCardBtn: { flexDirection: "row", gap: 7, alignItems: "center", justifyContent: "center", backgroundColor: sky, borderRadius: 14, paddingVertical: 13, marginBottom: 13 },
  passwordInput: { backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#D7E1EC", borderRadius: 11, paddingHorizontal: 12, paddingVertical: 10, color: ink, fontSize: 13, marginTop: 10 },
  primaryText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  secondary: { flexDirection: "row", gap: 7, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#AFC9E8", borderRadius: 14, paddingVertical: 13, marginTop: 9 },
  secondaryText: { color: sky, fontSize: 12, fontWeight: "900" },
  logoutButton: { flexDirection: "row", gap: 7, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#F2C6C2", backgroundColor: "#FFF5F5", borderRadius: 14, paddingVertical: 13, marginTop: 14 },
  logoutText: { color: danger, fontSize: 12, fontWeight: "900" },
  deleteLink: { alignItems: "center", paddingVertical: 10, marginTop: 4 },
  deleteLinkText: { color: danger, fontSize: 11, fontWeight: "700", textDecorationLine: "underline" },
  dangerCard: { backgroundColor: "#FFF5F5", borderRadius: 16, borderWidth: 1, borderColor: "#F2C6C2", padding: 14, marginTop: 12 },
  dangerTitle: { color: danger, fontSize: 13, fontWeight: "900", textAlign: "right" },
  dangerHint: { color: "#7A271A", fontSize: 11, lineHeight: 17, marginTop: 4, textAlign: "right" },
  dangerActions: { flexDirection: "row", gap: 8, marginTop: 12 },
  dangerConfirmBtn: { flex: 1, backgroundColor: danger, borderRadius: 10, paddingVertical: 10, alignItems: "center" },
  dangerConfirmText: { color: "#fff", fontSize: 11, fontWeight: "900" },
  dangerCancelBtn: { flex: 1, backgroundColor: "#fff", borderWidth: 1, borderColor: "#D7E1EC", borderRadius: 10, paddingVertical: 10, alignItems: "center" },
  dangerCancelText: { color: ink, fontSize: 11, fontWeight: "800" },
  message: { color: muted, fontSize: 11, lineHeight: 17, textAlign: "center", marginTop: 12 },
});
