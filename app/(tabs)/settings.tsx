import { MaterialIcons } from "@expo/vector-icons";
import * as Notifications from "expo-notifications";
import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { getCurrentExpoPushToken } from "@/lib/push-registration";
import { trpc } from "@/lib/trpc";

const ink = "#12233B";
const muted = "#4F6075";
const navy = "#0D2747";
const sky = "#1D5FAF";
const minutesOptions = [5, 10, 15, 30, 60] as const;
const summaryTimes = ["18:30", "20:30", "21:00", "21:30"] as const;

export default function NotificationSettingsScreen() {
  const [enabled, setEnabled] = useState(true);
  const [minutesBeforeTask, setMinutesBeforeTask] = useState<number>(30);
  const [dailySummaryEnabled, setDailySummaryEnabled] = useState(true);
  const [dailySummaryTime, setDailySummaryTime] = useState("20:30");
  const [quietHoursStart, setQuietHoursStart] = useState("22:00");
  const [quietHoursEnd, setQuietHoursEnd] = useState("07:00");
  const [message, setMessage] = useState("يمكنك تخصيص التنبيهات من هذه الشاشة.");
  const preferencesQuery = trpc.notifications.getPreferences.useQuery(undefined, { retry: false });
  const updateMutation = trpc.notifications.updatePreferences.useMutation();
  const registerMutation = trpc.notifications.registerDevice.useMutation();
  const testMutation = trpc.notifications.sendTest.useMutation();

  const save = async () => {
    try {
      await updateMutation.mutateAsync({ enabled, minutesBeforeTask: minutesBeforeTask as 5 | 10 | 15 | 30 | 60, dailySummaryEnabled, dailySummaryTime, quietHoursStart, quietHoursEnd });
      if (enabled && Platform.OS !== "web") {
        const permission = await Notifications.requestPermissionsAsync();
        if (permission.granted) {
          const device = await getCurrentExpoPushToken();
          if (device) await registerMutation.mutateAsync({ expoPushToken: device.token, platform: device.platform, deviceName: device.deviceName, appVersion: device.appVersion });
        }
      }
      setMessage("تم حفظ التفضيلات وتحديث جهازك لدى خادم الإشعارات.");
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

  return <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "left", "right"]}>
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <View style={styles.header}><View><Text style={styles.title}>إعدادات التنبيهات</Text><Text style={styles.subtitle}>اختر ما يناسب وقت مذاكرتك وهدوء منزلك</Text></View><View style={styles.icon}><MaterialIcons name="notifications-active" size={24} color={sky} /></View></View>
      <View style={styles.statusCard}><View style={styles.statusIcon}><MaterialIcons name="cloud-done" size={22} color="#16865A" /></View><View style={styles.statusCopy}><Text style={styles.statusTitle}>خادم الإشعارات الطرفية</Text><Text style={styles.statusText}>{preferencesQuery.isLoading ? "جارٍ قراءة التفضيلات..." : "تُحفظ تفضيلاتك على حسابك ويمكن مزامنتها بين الأجهزة."}</Text></View></View>
      <SettingRow title="تفعيل إشعارات المذاكرة" description="استقبل تذكيرات المهام والملخص اليومي" value={enabled} onChange={setEnabled} />
      <View style={styles.card}><Text style={styles.cardTitle}>التذكير قبل المهمة</Text><Text style={styles.cardHint}>اختر المدة المناسبة للاستعداد</Text><View style={styles.chips}>{minutesOptions.map((value) => <Pressable key={value} onPress={() => setMinutesBeforeTask(value)} style={[styles.chip, minutesBeforeTask === value && styles.chipActive]}><Text style={[styles.chipText, minutesBeforeTask === value && styles.chipTextActive]}>{value} دقيقة</Text></Pressable>)}</View></View>
      <SettingRow title="الملخص اليومي" description="ملخص إنجاز الطالب في نهاية اليوم" value={dailySummaryEnabled} onChange={setDailySummaryEnabled} />
      <View style={styles.card}><Text style={styles.cardTitle}>وقت الملخص اليومي</Text><View style={styles.chips}>{summaryTimes.map((value) => <Pressable key={value} onPress={() => setDailySummaryTime(value)} style={[styles.chip, dailySummaryTime === value && styles.chipActive]}><Text style={[styles.chipText, dailySummaryTime === value && styles.chipTextActive]}>{value}</Text></Pressable>)}</View></View>
      <View style={styles.card}><Text style={styles.cardTitle}>ساعات الهدوء</Text><Text style={styles.cardHint}>لا ترسل إشعارات بين وقتي البداية والنهاية</Text><View style={styles.quietRow}><Pressable onPress={() => setQuietHoursStart(quietHoursStart === "22:00" ? "23:00" : "22:00")} style={styles.timeButton}><Text style={styles.timeText}>{quietHoursStart}</Text><Text style={styles.timeLabel}>بداية الهدوء</Text></Pressable><MaterialIcons name="arrow-back" size={19} color="#AEBCCD" /><Pressable onPress={() => setQuietHoursEnd(quietHoursEnd === "07:00" ? "08:00" : "07:00")} style={styles.timeButton}><Text style={styles.timeText}>{quietHoursEnd}</Text><Text style={styles.timeLabel}>نهاية الهدوء</Text></Pressable></View></View>
      <Pressable onPress={save} disabled={updateMutation.isPending} style={styles.primary}><MaterialIcons name="save" size={19} color="#fff" /><Text style={styles.primaryText}>{updateMutation.isPending ? "جارٍ الحفظ..." : "حفظ التفضيلات وتسجيل الجهاز"}</Text></Pressable>
      <Pressable onPress={sendTest} disabled={testMutation.isPending} style={styles.secondary}><MaterialIcons name="send" size={18} color={sky} /><Text style={styles.secondaryText}>{testMutation.isPending ? "جارٍ الإرسال..." : "إرسال إشعار اختبار"}</Text></Pressable>
      <Text style={styles.message}>{message}</Text>
    </ScrollView>
  </ScreenContainer>;
}

function SettingRow({ title, description, value, onChange }: { title: string; description: string; value: boolean; onChange: (value: boolean) => void }) {
  return <Pressable onPress={() => onChange(!value)} style={styles.settingRow}><View style={[styles.toggle, value && styles.toggleActive]}><View style={[styles.toggleKnob, value && styles.toggleKnobActive]} /></View><View style={styles.settingCopy}><Text style={styles.settingTitle}>{title}</Text><Text style={styles.settingDescription}>{description}</Text></View></Pressable>;
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 38, writingDirection: "rtl" }, header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }, title: { color: ink, fontSize: 26, fontWeight: "900", textAlign: "right" }, subtitle: { color: muted, fontSize: 13, marginTop: 5, textAlign: "right" }, icon: { width: 48, height: 48, borderRadius: 16, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" }, statusCard: { flexDirection: "row", alignItems: "center", backgroundColor: "#E7F8F0", borderRadius: 18, padding: 14, marginBottom: 13 }, statusIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: "#D4F2E2", alignItems: "center", justifyContent: "center", marginLeft: 11 }, statusCopy: { flex: 1 }, statusTitle: { color: "#126844", fontSize: 13, fontWeight: "900", textAlign: "right" }, statusText: { color: "#39785B", fontSize: 11, lineHeight: 17, marginTop: 3, textAlign: "right" }, settingRow: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 15, marginBottom: 13 }, settingCopy: { flex: 1 }, settingTitle: { color: ink, fontSize: 14, fontWeight: "900", textAlign: "right" }, settingDescription: { color: muted, fontSize: 11, marginTop: 4, textAlign: "right" }, toggle: { width: 50, height: 29, borderRadius: 99, backgroundColor: "#C8D4E2", padding: 3, justifyContent: "center" }, toggleActive: { backgroundColor: sky }, toggleKnob: { width: 23, height: 23, borderRadius: 12, backgroundColor: "#fff" }, toggleKnobActive: { alignSelf: "flex-start" }, card: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 15, marginBottom: 13 }, cardTitle: { color: ink, fontSize: 14, fontWeight: "900", textAlign: "right" }, cardHint: { color: muted, fontSize: 11, marginTop: 4, textAlign: "right" }, chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 13 }, chip: { borderRadius: 11, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#C3CFDC" }, chipActive: { backgroundColor: "#EAF3FF", borderColor: sky }, chipText: { color: muted, fontSize: 11, fontWeight: "700" }, chipTextActive: { color: sky, fontWeight: "900" }, quietRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 14 }, timeButton: { flex: 1, backgroundColor: "#F5F8FC", borderRadius: 12, padding: 10, alignItems: "center" }, timeText: { color: ink, fontSize: 16, fontWeight: "900" }, timeLabel: { color: muted, fontSize: 9, marginTop: 3 }, primary: { flexDirection: "row", gap: 7, alignItems: "center", justifyContent: "center", backgroundColor: navy, borderRadius: 14, paddingVertical: 14 }, primaryText: { color: "#fff", fontSize: 12, fontWeight: "900" }, secondary: { flexDirection: "row", gap: 7, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#AFC9E8", borderRadius: 14, paddingVertical: 13, marginTop: 9 }, secondaryText: { color: sky, fontSize: 12, fontWeight: "900" }, message: { color: muted, fontSize: 11, lineHeight: 17, textAlign: "center", marginTop: 12 },
});
