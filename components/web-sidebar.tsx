import { MaterialIcons } from "@expo/vector-icons";
import { usePathname, useRouter, type Href } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { DEMO_MODE } from "@/constants/app-mode";
import { roleLabels, useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";

const navy = "#0D2747";
const sky = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";

type NavItem = {
  href: Href;
  match: string[];
  label: string;
  icon: keyof typeof MaterialIcons.glyphMap;
  badge?: number;
};

export function WebSidebar({
  canAccessAdmin,
  platformRole,
}: {
  canAccessAdmin: boolean;
  platformRole?: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { role, dataState } = useStudy();
  const meQuery = trpc.auth.me.useQuery(undefined, { enabled: !DEMO_MODE, retry: false });
  const inboxQuery = trpc.notifications.inbox.useQuery(
    { limit: 1, offset: 0 },
    { enabled: !DEMO_MODE && dataState === "ready", retry: false },
  );
  const unreadCount = inboxQuery.data?.unreadCount ?? 0;

  const items: NavItem[] = [
    { href: "/" as Href, match: ["/", "/(tabs)", "/index"], label: "لوحة اليوم", icon: "today" },
    { href: "/planner" as Href, match: ["/planner", "/(tabs)/planner"], label: "الخطة الدراسية", icon: "event-note" },
    { href: "/subjects" as Href, match: ["/subjects", "/(tabs)/subjects"], label: "المواد الدراسية", icon: "menu-book" },
    { href: "/ai-tutor" as Href, match: ["/ai-tutor", "/(tabs)/ai-tutor"], label: "المعلم الذكي AI", icon: "auto-awesome" },
    {
      href: "/live" as Href,
      match: ["/live", "/(tabs)/live"],
      label: role === "teacher" || canAccessAdmin ? "الفصول المباشرة والسبورة" : "الفصول المباشرة",
      icon: "cast-for-education",
    },
    { href: "/exams" as Href, match: ["/exams", "/(tabs)/exams"], label: "الاختبارات الأسبوعية", icon: "quiz" },
    { href: "/progress" as Href, match: ["/progress", "/(tabs)/progress"], label: "التقدم والتحصيل", icon: "insights" },
    {
      href: "/notifications" as Href,
      match: ["/notifications"],
      label: "الإشعارات",
      icon: "notifications",
      badge: unreadCount,
    },
    ...(platformRole
      ? [
          {
            href: "/platform" as Href,
            match: ["/platform", "/(tabs)/platform"],
            label: platformRole === "system_owner" ? "لوحة مالك النظام" : "إدارة المنصة",
            icon: "workspace-premium" as const,
          },
        ]
      : []),
    ...(canAccessAdmin
      ? [
          {
            href: "/admin" as Href,
            match: ["/admin", "/(tabs)/admin"],
            label: "إدارة المدرسة",
            icon: "admin-panel-settings" as const,
          },
        ]
      : []),
    { href: "/settings" as Href, match: ["/settings", "/(tabs)/settings"], label: "الإعدادات", icon: "settings" },
  ];

  const user = meQuery.data;

  return (
    <View style={styles.sidebar} accessibilityRole="navigation" accessibilityLabel="القائمة الرئيسية">
      <View style={styles.brandBox}>
        <View style={styles.brandIcon}>
          <MaterialIcons name="school" size={24} color="#fff" />
        </View>
        <View style={styles.brandCopy}>
          <Text style={styles.brandName}>مذاكرتي اليومية</Text>
          <Text style={styles.brandTag}>منصة المتابعة التعليمية الذكية</Text>
        </View>
      </View>

      <View style={styles.userBox}>
        <View style={styles.userAvatar}>
          <Text style={styles.userAvatarText}>
            {(user?.name?.trim()?.[0] || roleLabels[role]?.[0] || "ط").toUpperCase()}
          </Text>
        </View>
        <View style={styles.userCopy}>
          <Text style={styles.userName} numberOfLines={1}>
            {user?.name || (DEMO_MODE ? "وضع المعاينة" : "زائر")}
          </Text>
          <Text style={styles.userRole}>{roleLabels[role]}</Text>
        </View>
      </View>

      {!DEMO_MODE && !user ? (
        <Pressable
          onPress={() => router.push("/login" as Href)}
          style={styles.loginBtn}
          accessibilityRole="button"
        >
          <MaterialIcons name="login" size={17} color="#fff" />
          <Text style={styles.loginBtnText}>تسجيل الدخول / إنشاء حساب</Text>
        </Pressable>
      ) : null}

      <ScrollView contentContainerStyle={styles.navList} showsVerticalScrollIndicator={false}>
        {items.map((item) => {
          const active = item.match.includes(pathname);
          return (
            <Pressable
              key={item.label}
              onPress={() => router.push(item.href)}
              style={[styles.navItem, active && styles.navItemActive]}
              accessibilityRole="link"
              accessibilityState={{ selected: active }}
            >
              <MaterialIcons name={item.icon} size={20} color={active ? "#fff" : sky} />
              <Text style={[styles.navLabel, active && styles.navLabelActive]}>{item.label}</Text>
              {item.badge && item.badge > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{item.badge > 9 ? "9+" : item.badge}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable onPress={() => router.push("/privacy" as Href)} style={styles.footerLink}>
          <MaterialIcons name="privacy-tip" size={16} color={muted} />
          <Text style={styles.footerText}>سياسة الخصوصية</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    width: 268,
    backgroundColor: "#FFFFFF",
    borderLeftWidth: 1,
    borderLeftColor: "#D7E1EC",
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 16,
  },
  brandBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: navy,
    borderRadius: 16,
    padding: 13,
    marginBottom: 14,
  },
  brandIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: sky,
    alignItems: "center",
    justifyContent: "center",
  },
  brandCopy: { flex: 1 },
  brandName: { color: "#fff", fontSize: 15, fontWeight: "900", textAlign: "right" },
  brandTag: { color: "#B8D3F4", fontSize: 10, fontWeight: "600", textAlign: "right", marginTop: 2 },
  userBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#F5F8FC",
    borderWidth: 1,
    borderColor: "#E2EAF4",
    borderRadius: 14,
    padding: 10,
    marginBottom: 12,
  },
  userAvatar: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: "#DCEBFF",
    alignItems: "center",
    justifyContent: "center",
  },
  userAvatarText: { color: navy, fontSize: 15, fontWeight: "900" },
  userCopy: { flex: 1 },
  userName: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" },
  userRole: { color: sky, fontSize: 11, fontWeight: "700", textAlign: "right", marginTop: 1 },
  loginBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: sky,
    borderRadius: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  loginBtnText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  navList: { gap: 6, paddingVertical: 4 },
  navItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  navItemActive: { backgroundColor: navy },
  navLabel: { flex: 1, color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" },
  navLabelActive: { color: "#fff" },
  badge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#B42318",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  badgeText: { color: "#fff", fontSize: 10, fontWeight: "900" },
  footer: { borderTopWidth: 1, borderTopColor: "#E6EEF7", paddingTop: 12, marginTop: 8 },
  footerLink: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingVertical: 6 },
  footerText: { color: muted, fontSize: 12, fontWeight: "700" },
});
