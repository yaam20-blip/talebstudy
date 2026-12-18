import { MaterialIcons } from "@expo/vector-icons";
import { usePathname, useRouter, type Href } from "expo-router";
import { useMemo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";

const navy = "#0D2747";
const sky = "#1D5FAF";
const muted = "#52657D";
const gold = "#F5C451";

const ROUTE_TITLES: Record<string, { title: string; subtitle: string }> = {
  "/": { title: "لوحة اليوم الذكية", subtitle: "إدارة يومك الدراسي ومهامك المنزلية" },
  "/(tabs)": { title: "لوحة اليوم الذكية", subtitle: "إدارة يومك الدراسي ومهامك المنزلية" },
  "/planner": { title: "الخطة الدراسية الذكية", subtitle: "تنظيم المذاكرة والمراجعة المتباعدة" },
  "/subjects": { title: "المواد الدراسية والمكتبة", subtitle: "الدروس المشروحة والملفات المعتمدة" },
  "/ai-tutor": { title: "المعلم الذكي AI", subtitle: "شرح الدروس، تحليل صور المسائل، والاختبار حتى الإتقان" },
  "/live": { title: "الفصول المباشرة والسبورة الذكية", subtitle: "بث مباشر تفاعلي وسبورة متزامنة لحظياً" },
  "/exams": { title: "الاختبارات الأسبوعية والتشخيصية", subtitle: "قياس الفهم الفعلي على الدروس المشروحة" },
  "/progress": { title: "التقدم والتحصيل الدراسي", subtitle: "مؤشرات الإنجاز والتطور الأسبوعي" },
  "/admin": { title: "مركز قيادة إدارة المدرسة", subtitle: "الإشراف على الفصول والمعلمين والطلاب" },
  "/platform": { title: "إدارة المنصة متعددة المدارس", subtitle: "الحوكمة والصلاحيات والأمان" },
  "/settings": { title: "الإعدادات والحساب والأمان", subtitle: "التنبيهات والمصادقة الثنائية MFA" },
};

export function DesktopTopbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { dataState } = useStudy();

  const meQuery = trpc.auth.me.useQuery(undefined, { enabled: !DEMO_MODE, retry: false });
  const inboxQuery = trpc.notifications.inbox.useQuery(
    { limit: 1, offset: 0 },
    { enabled: !DEMO_MODE && dataState === "ready", retry: false },
  );

  const meta = ROUTE_TITLES[pathname] ?? ROUTE_TITLES["/"];
  const unreadCount = inboxQuery.data?.unreadCount ?? 0;

  const todayArabic = useMemo(() => {
    try {
      return new Intl.DateTimeFormat("ar-SA", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(new Date());
    } catch {
      return new Date().toLocaleDateString("ar");
    }
  }, []);

  return (
    <View style={styles.bar}>
      <View style={styles.titleBlock}>
        <Text style={styles.title}>{meta.title}</Text>
        <Text style={styles.subtitle}>
          {meta.subtitle} · {todayArabic}
        </Text>
      </View>

      <View style={styles.actions}>
        <Pressable
          onPress={() => router.push("/live" as Href)}
          style={({ pressed }) => [styles.liveBtn, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
        >
          <View style={styles.liveDot} />
          <MaterialIcons name="cast-for-education" size={16} color="#fff" />
          <Text style={styles.liveBtnText}>الفصول المباشرة</Text>
        </Pressable>

        <Pressable
          onPress={() => router.push("/ai-tutor" as Href)}
          style={({ pressed }) => [styles.aiBtn, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
        >
          <MaterialIcons name="auto-awesome" size={16} color="#7A4F00" />
          <Text style={styles.aiBtnText}>المعلم الذكي AI</Text>
        </Pressable>

        <Pressable
          onPress={() => router.push("/notifications" as Href)}
          style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.8 }]}
          accessibilityRole="button"
          accessibilityLabel="الإشعارات"
        >
          <MaterialIcons name="notifications-none" size={20} color={navy} />
          {unreadCount > 0 ? (
            <View style={styles.dotBadge}>
              <Text style={styles.dotBadgeText}>{unreadCount > 9 ? "9+" : unreadCount}</Text>
            </View>
          ) : null}
        </Pressable>

        {!DEMO_MODE && !meQuery.data ? (
          <Pressable
            onPress={() => router.push("/login" as Href)}
            style={({ pressed }) => [styles.signInBtn, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
          >
            <MaterialIcons name="login" size={16} color="#fff" />
            <Text style={styles.signInBtnText}>تسجيل الدخول</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: 68,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#DFE8F4",
    paddingHorizontal: 24,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    ...(Platform.OS === "web"
      ? ({
          boxShadow: "0 2px 12px rgba(13, 39, 71, 0.04)",
          zIndex: 10,
        } as object)
      : {}),
  },
  titleBlock: { flex: 1 },
  title: { color: navy, fontSize: 17, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 2 },
  actions: { flexDirection: "row", alignItems: "center", gap: 10 },
  liveBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: navy,
    borderRadius: 11,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#34D399" },
  liveBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  aiBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#FFF8E1",
    borderWidth: 1,
    borderColor: gold,
    borderRadius: 11,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  aiBtnText: { color: "#7A4F00", fontSize: 12, fontWeight: "800" },
  iconBtn: {
    position: "relative",
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: "#F3F7FC",
    borderWidth: 1,
    borderColor: "#DCE6F2",
    alignItems: "center",
    justifyContent: "center",
  },
  dotBadge: {
    position: "absolute",
    top: -4,
    left: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#E11D48",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  dotBadgeText: { color: "#fff", fontSize: 9, fontWeight: "900" },
  signInBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: sky,
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  signInBtnText: { color: "#fff", fontSize: 12, fontWeight: "800" },
});
