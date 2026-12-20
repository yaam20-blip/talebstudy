import { MaterialIcons } from "@expo/vector-icons";
import { usePathname, useRouter, type Href } from "expo-router";
import { useMemo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { useThemeContext, type FontScaleMode } from "@/lib/theme-provider";
import { trpc } from "@/lib/trpc";
import { ROLE_PORTALS } from "@/shared/role-portals";

const FONT_SCALE_CYCLE: FontScaleMode[] = ["normal", "medium", "large"];
const FONT_SCALE_LABELS: Record<FontScaleMode, string> = {
  normal: "أ",
  medium: "أ+",
  large: "أ++",
};

const navy = "#0D2747";
const sky = "#1D5FAF";
const muted = "#52657D";
const gold = "#F5C451";

const SECONDARY_ROUTE_TITLES: Record<string, { title: string; subtitle: string }> = {
  "/planner": { title: "الخطة الدراسية الذكية", subtitle: "تنظيم المذاكرة والمراجعة المتباعدة" },
  "/subjects": { title: "المواد الدراسية والمكتبة", subtitle: "الدروس المشروحة والملفات المعتمدة" },
  "/ai-tutor": { title: "المعلم الذكي AI", subtitle: "شرح الدروس، تحليل صور المسائل، والاختبار حتى الإتقان" },
  "/live": { title: "الفصول المباشرة والسبورة الذكية", subtitle: "بث مباشر تفاعلي وسبورة متزامنة لحظياً" },
  "/exams": { title: "الاختبارات وبنك الأسئلة", subtitle: "قياس الفهم الفعلي على الدروس المشروحة" },
  "/progress": { title: "التقدم والتحصيل الدراسي", subtitle: "مؤشرات الإنجاز والتطور الأسبوعي" },
  "/admin": { title: "إدارة المدرسة والمستخدمين", subtitle: "الصفوف، المعلمون، الطلاب، والصلاحيات" },
  "/platform": { title: "إدارة المنصة متعددة المدارس", subtitle: "الحوكمة والصلاحيات والأمان" },
  "/settings": { title: "الإعدادات والحساب والأمان", subtitle: "التنبيهات والمصادقة الثنائية MFA" },
};

export function DesktopTopbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { role, dataState } = useStudy();
  const { colorScheme, toggleColorScheme, fontScale, setFontScale } = useThemeContext();
  const cycleFontScale = () => {
    const idx = FONT_SCALE_CYCLE.indexOf(fontScale);
    setFontScale(FONT_SCALE_CYCLE[(idx + 1) % FONT_SCALE_CYCLE.length]);
  };

  const meQuery = trpc.auth.me.useQuery(undefined, { enabled: !DEMO_MODE, retry: false });
  const inboxQuery = trpc.notifications.inbox.useQuery(
    { limit: 1, offset: 0 },
    { enabled: !DEMO_MODE && dataState === "ready", retry: false },
  );

  const isSignedIn = DEMO_MODE || Boolean(meQuery.data);
  const portal = ROLE_PORTALS[role] ?? ROLE_PORTALS.student;
  const isHome = pathname === "/" || pathname === "/(tabs)" || pathname === "/index";
  const meta = isHome
    ? isSignedIn
      ? { title: portal.homeTitle, subtitle: portal.homeSubtitle }
      : { title: "منصة مساري التعليمي", subtitle: "بوابات مستقلة للطالب والمعلم وولي الأمر وإدارة المدرسة" }
    : (SECONDARY_ROUTE_TITLES[pathname] ?? { title: portal.homeTitle, subtitle: portal.homeSubtitle });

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
        <View style={styles.titleRow}>
          <Pressable
          onPress={cycleFontScale}
          style={({ pressed }) => [styles.fontScaleBtn, fontScale !== "normal" && styles.fontScaleBtnActive, pressed && { opacity: 0.8 }]}
          accessibilityRole="button"
          accessibilityLabel="تغيير حجم الخط"
        >
          <Text style={[styles.fontScaleText, fontScale !== "normal" && { color: "#FFFFFF" }]}>
            {FONT_SCALE_LABELS[fontScale]}
          </Text>
        </Pressable>

        <Pressable
          onPress={toggleColorScheme}
          style={({ pressed }) => [styles.iconBtn, colorScheme === "dark" && styles.themeBtnDark, pressed && { opacity: 0.8 }]}
          accessibilityRole="button"
          accessibilityLabel={colorScheme === "dark" ? "التبديل إلى الوضع النهاري" : "التبديل إلى الوضع الليلي المريح للعين"}
        >
          <MaterialIcons
            name={colorScheme === "dark" ? "light-mode" : "dark-mode"}
            size={19}
            color={colorScheme === "dark" ? gold : navy}
          />
        </Pressable>

        {isSignedIn ? (
            <View style={[styles.portalPill, { backgroundColor: portal.accentSoft, borderColor: `${portal.accent}33` }]}>
              <MaterialIcons
                name={portal.icon as keyof typeof MaterialIcons.glyphMap}
                size={13}
                color={portal.accent}
              />
              <Text style={[styles.portalPillText, { color: portal.accentText }]}>{portal.portalName}</Text>
            </View>
          ) : null}
          <Text style={styles.title} numberOfLines={1}>
            {meta.title}
          </Text>
        </View>
        <Text style={styles.subtitle} numberOfLines={1}>
          {meta.subtitle} · {todayArabic}
        </Text>
      </View>

      <View style={styles.actions}>
        {isSignedIn
          ? portal.topbarActions.map((act) => (
              <Pressable
                key={act.href + act.label}
                onPress={() => router.push(act.href as Href)}
                style={({ pressed }) => [
                  styles.actionBtn,
                  act.variant === "gold"
                    ? styles.goldBtn
                    : act.variant === "emerald"
                      ? styles.emeraldBtn
                      : styles.primaryBtn,
                  pressed && { opacity: 0.85 },
                ]}
                accessibilityRole="button"
              >
                <MaterialIcons
                  name={act.icon as keyof typeof MaterialIcons.glyphMap}
                  size={16}
                  color={act.variant === "gold" ? "#7A4F00" : "#FFFFFF"}
                />
                <Text
                  style={[
                    styles.actionBtnText,
                    act.variant === "gold" && { color: "#7A4F00" },
                  ]}
                >
                  {act.label}
                </Text>
              </Pressable>
            ))
          : null}

        <Pressable
          onPress={cycleFontScale}
          style={({ pressed }) => [styles.fontScaleBtn, fontScale !== "normal" && styles.fontScaleBtnActive, pressed && { opacity: 0.8 }]}
          accessibilityRole="button"
          accessibilityLabel="تغيير حجم الخط"
        >
          <Text style={[styles.fontScaleText, fontScale !== "normal" && { color: "#FFFFFF" }]}>
            {FONT_SCALE_LABELS[fontScale]}
          </Text>
        </Pressable>

        <Pressable
          onPress={toggleColorScheme}
          style={({ pressed }) => [styles.iconBtn, colorScheme === "dark" && styles.themeBtnDark, pressed && { opacity: 0.8 }]}
          accessibilityRole="button"
          accessibilityLabel={colorScheme === "dark" ? "التبديل إلى الوضع النهاري" : "التبديل إلى الوضع الليلي المريح للعين"}
        >
          <MaterialIcons
            name={colorScheme === "dark" ? "light-mode" : "dark-mode"}
            size={19}
            color={colorScheme === "dark" ? gold : navy}
          />
        </Pressable>

        {isSignedIn ? (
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
        ) : (
          <Pressable
            onPress={() => router.push("/login" as Href)}
            style={({ pressed }) => [styles.signInBtn, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
          >
            <MaterialIcons name="login" size={16} color="#fff" />
            <Text style={styles.signInBtnText}>تسجيل الدخول</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: 70,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#DFE8F4",
    paddingHorizontal: 22,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 14,
    ...(Platform.OS === "web"
      ? ({
          boxShadow: "0 2px 12px rgba(13, 39, 71, 0.04)",
          zIndex: 10,
        } as object)
      : {}),
  },
  titleBlock: { flex: 1 },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 },
  portalPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  portalPillText: { fontSize: 11, fontWeight: "800" },
  title: { color: navy, fontSize: 17, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 2 },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 11,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  primaryBtn: { backgroundColor: navy },
  emeraldBtn: { backgroundColor: "#0F766E" },
  goldBtn: { backgroundColor: "#FFF8E1", borderWidth: 1, borderColor: gold },
  actionBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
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
  themeBtnDark: {
    backgroundColor: navy,
    borderColor: navy,
  },
  fontScaleBtn: {
    height: 38,
    minWidth: 38,
    paddingHorizontal: 9,
    borderRadius: 11,
    backgroundColor: "#F3F7FC",
    borderWidth: 1,
    borderColor: "#DCE6F2",
    alignItems: "center",
    justifyContent: "center",
  },
  fontScaleBtnActive: {
    backgroundColor: sky,
    borderColor: sky,
  },
  fontScaleText: {
    color: navy,
    fontSize: 12,
    fontWeight: "900",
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
