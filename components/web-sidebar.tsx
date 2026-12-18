import { MaterialIcons } from "@expo/vector-icons";
import { usePathname, useRouter, type Href } from "expo-router";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { DEMO_MODE } from "@/constants/app-mode";
import { roleLabels, useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";

const deepNavy = "#0A1E38";
const cardNavy = "#112B4E";
const sky = "#2C7BE5";
const gold = "#F5C451";
const softBlue = "#9EC0E8";

type NavItem = {
  href: Href;
  match: string[];
  label: string;
  icon: keyof typeof MaterialIcons.glyphMap;
  badge?: number;
  highlight?: "live" | "ai" | "gold";
};

type NavGroup = {
  title: string;
  items: NavItem[];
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

  const groups: NavGroup[] = [
    {
      title: "التعلم اليومي",
      items: [
        { href: "/" as Href, match: ["/", "/(tabs)", "/index"], label: "لوحة اليوم", icon: "today" },
        { href: "/planner" as Href, match: ["/planner", "/(tabs)/planner"], label: "الخطة الدراسية", icon: "event-note" },
        { href: "/subjects" as Href, match: ["/subjects", "/(tabs)/subjects"], label: "المواد الدراسية", icon: "menu-book" },
        { href: "/exams" as Href, match: ["/exams", "/(tabs)/exams"], label: "الاختبارات الأسبوعية", icon: "quiz" },
        { href: "/progress" as Href, match: ["/progress", "/(tabs)/progress"], label: "التقدم والتحصيل", icon: "insights" },
      ],
    },
    {
      title: "التفاعل المباشر والذكاء",
      items: [
        {
          href: "/live" as Href,
          match: ["/live", "/(tabs)/live"],
          label: role === "teacher" || canAccessAdmin ? "الفصول المباشرة والسبورة" : "الفصول المباشرة",
          icon: "cast-for-education",
          highlight: "live",
        },
        {
          href: "/ai-tutor" as Href,
          match: ["/ai-tutor", "/(tabs)/ai-tutor"],
          label: "المعلم الذكي AI",
          icon: "auto-awesome",
          highlight: "ai",
        },
        {
          href: "/notifications" as Href,
          match: ["/notifications"],
          label: "صندوق الإشعارات",
          icon: "notifications",
          badge: unreadCount,
        },
      ],
    },
    {
      title: "الإدارة والإعدادات",
      items: [
        ...(platformRole
          ? [
              {
                href: "/platform" as Href,
                match: ["/platform", "/(tabs)/platform"],
                label: platformRole === "system_owner" ? "لوحة مالك النظام" : "إدارة المنصة",
                icon: "workspace-premium" as const,
                highlight: "gold" as const,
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
        { href: "/settings" as Href, match: ["/settings", "/(tabs)/settings"], label: "الإعدادات والحساب", icon: "settings" },
      ],
    },
  ];

  const user = meQuery.data;

  return (
    <View style={styles.sidebar} accessibilityRole="navigation" accessibilityLabel="القائمة الرئيسية">
      {/* الهوية البصرية للمنصة */}
      <View style={styles.brandBox}>
        <View style={styles.brandIcon}>
          <MaterialIcons name="school" size={23} color={deepNavy} />
        </View>
        <View style={styles.brandCopy}>
          <Text style={styles.brandName}>مذاكرتي اليومية</Text>
          <Text style={styles.brandTag}>مساري التعليمي · Masari Edu</Text>
        </View>
      </View>

      {/* بطاقة الحساب النشط */}
      <View style={styles.userBox}>
        <View style={styles.userAvatar}>
          <Text style={styles.userAvatarText}>
            {(user?.name?.trim()?.[0] || roleLabels[role]?.[0] || "ط").toUpperCase()}
          </Text>
        </View>
        <View style={styles.userCopy}>
          <Text style={styles.userName} numberOfLines={1}>
            {user?.name || (DEMO_MODE ? "وضع المعاينة التفاعلي" : "مرحباً بك في مساري")}
          </Text>
          <View style={styles.rolePillRow}>
            <View style={styles.onlineDot} />
            <Text style={styles.userRole} numberOfLines={1}>
              {user ? roleLabels[role] : DEMO_MODE ? "بيانات تجريبية" : "غير مسجّل الدخول"}
            </Text>
          </View>
        </View>
      </View>

      {!DEMO_MODE && !user ? (
        <Pressable
          onPress={() => router.push("/login" as Href)}
          style={({ pressed }) => [styles.loginBtn, pressed && { opacity: 0.88 }]}
          accessibilityRole="button"
        >
          <MaterialIcons name="login" size={17} color={deepNavy} />
          <Text style={styles.loginBtnText}>تسجيل الدخول / إنشاء حساب</Text>
        </Pressable>
      ) : null}

      <ScrollView contentContainerStyle={styles.navList} showsVerticalScrollIndicator={false}>
        {groups.map((group) => (
          <View key={group.title} style={styles.groupBlock}>
            <Text style={styles.groupTitle}>{group.title}</Text>
            {group.items.map((item) => {
              const active = item.match.includes(pathname);
              return (
                <Pressable
                  key={item.label}
                  onPress={() => router.push(item.href)}
                  style={({ pressed }) => [
                    styles.navItem,
                    active && styles.navItemActive,
                    pressed && !active && styles.navItemPressed,
                  ]}
                  accessibilityRole="link"
                  accessibilityState={{ selected: active }}
                >
                  {active ? <View style={styles.activeGoldBar} /> : null}
                  <View
                    style={[
                      styles.navIconWrap,
                      active && styles.navIconWrapActive,
                      item.highlight === "live" && !active && styles.navIconWrapLive,
                      item.highlight === "ai" && !active && styles.navIconWrapAi,
                    ]}
                  >
                    <MaterialIcons
                      name={item.icon}
                      size={18}
                      color={
                        active
                          ? deepNavy
                          : item.highlight === "gold"
                            ? gold
                            : item.highlight === "live"
                              ? "#6EE7B7"
                              : item.highlight === "ai"
                                ? "#FDE68A"
                                : softBlue
                      }
                    />
                  </View>
                  <Text style={[styles.navLabel, active && styles.navLabelActive]} numberOfLines={1}>
                    {item.label}
                  </Text>
                  {item.badge && item.badge > 0 ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{item.badge > 9 ? "9+" : item.badge}</Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ))}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable onPress={() => router.push("/privacy" as Href)} style={styles.footerLink}>
          <MaterialIcons name="verified-user" size={15} color={softBlue} />
          <Text style={styles.footerText}>الخصوصية والأمان</Text>
        </Pressable>
        <Text style={styles.versionTag}>v1.1.0</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    width: 282,
    backgroundColor: deepNavy,
    borderLeftWidth: 1,
    borderLeftColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 14,
    paddingTop: 18,
    paddingBottom: 14,
    ...(Platform.OS === "web"
      ? ({
          boxShadow: "-6px 0 28px rgba(7, 21, 42, 0.16)",
        } as object)
      : {}),
  },
  brandBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    backgroundColor: cardNavy,
    borderWidth: 1,
    borderColor: "rgba(245, 196, 81, 0.35)",
    borderRadius: 16,
    padding: 12,
    marginBottom: 12,
  },
  brandIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: gold,
    alignItems: "center",
    justifyContent: "center",
  },
  brandCopy: { flex: 1 },
  brandName: { color: "#FFFFFF", fontSize: 15, fontWeight: "900", textAlign: "right" },
  brandTag: { color: "#D6E6FA", fontSize: 10, fontWeight: "700", textAlign: "right", marginTop: 2 },
  userBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 14,
    padding: 10,
    marginBottom: 12,
  },
  userAvatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: sky,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: "rgba(245,196,81,0.5)",
  },
  userAvatarText: { color: "#FFFFFF", fontSize: 15, fontWeight: "900" },
  userCopy: { flex: 1 },
  userName: { color: "#FFFFFF", fontSize: 13, fontWeight: "800", textAlign: "right" },
  rolePillRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 5,
    marginTop: 2,
  },
  onlineDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#34D399" },
  userRole: { color: "#BFD8F6", fontSize: 11, fontWeight: "700", textAlign: "right" },
  loginBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: gold,
    borderRadius: 12,
    paddingVertical: 11,
    marginBottom: 14,
  },
  loginBtnText: { color: deepNavy, fontSize: 12, fontWeight: "900" },
  navList: { gap: 14, paddingBottom: 10 },
  groupBlock: { gap: 4 },
  groupTitle: {
    color: "#7BA1CD",
    fontSize: 11,
    fontWeight: "800",
    textAlign: "right",
    paddingHorizontal: 8,
    marginBottom: 4,
  },
  navItem: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  navItemActive: {
    backgroundColor: "#FFFFFF",
  },
  navItemPressed: {
    backgroundColor: "rgba(255,255,255,0.09)",
  },
  activeGoldBar: {
    position: "absolute",
    right: 0,
    top: 7,
    bottom: 7,
    width: 4,
    borderRadius: 4,
    backgroundColor: gold,
  },
  navIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.07)",
    alignItems: "center",
    justifyContent: "center",
  },
  navIconWrapActive: {
    backgroundColor: "#EAF2FF",
  },
  navIconWrapLive: {
    backgroundColor: "rgba(16, 185, 129, 0.16)",
  },
  navIconWrapAi: {
    backgroundColor: "rgba(245, 196, 81, 0.16)",
  },
  navLabel: { flex: 1, color: "#E4EFFB", fontSize: 13, fontWeight: "700", textAlign: "right" },
  navLabelActive: { color: deepNavy, fontWeight: "900" },
  badge: {
    minWidth: 21,
    height: 21,
    borderRadius: 11,
    backgroundColor: "#E11D48",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  badgeText: { color: "#fff", fontSize: 10, fontWeight: "900" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.1)",
    paddingTop: 10,
    marginTop: 6,
  },
  footerLink: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 6, paddingVertical: 4 },
  footerText: { color: softBlue, fontSize: 11, fontWeight: "700" },
  versionTag: { color: "#688BB6", fontSize: 10, fontWeight: "800", paddingHorizontal: 6 },
});
