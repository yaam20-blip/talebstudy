import { MaterialIcons } from "@expo/vector-icons";
import { usePathname, useRouter, type Href } from "expo-router";
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { DEMO_MODE } from "@/constants/app-mode";
import { useBrand } from "@/lib/branding-provider";
import { useStudy, type UserRole } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import { ROLE_PORTALS, ROLE_PORTAL_ORDER } from "@/shared/role-portals";

const deepNavy = "#04372A";
const cardNavy = "#064E3B";
const gold = "#EAB308";
const softBlue = "#A7D7C5";

export function WebSidebar({
  canAccessAdmin,
  platformRole,
  availableRoles = [],
}: {
  canAccessAdmin: boolean;
  platformRole?: string | null;
  availableRoles?: UserRole[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { brand, logoSource } = useBrand();
  const { role, setRole, dataState } = useStudy();
  const meQuery = trpc.auth.me.useQuery(undefined, { enabled: !DEMO_MODE, retry: false });
  const inboxQuery = trpc.notifications.inbox.useQuery(
    { limit: 1, offset: 0 },
    { enabled: !DEMO_MODE && dataState === "ready", retry: false },
  );

  const user = meQuery.data;
  const isSignedIn = DEMO_MODE || Boolean(user);
  const unreadCount = inboxQuery.data?.unreadCount ?? 0;
  const portal = ROLE_PORTALS[role] ?? ROLE_PORTALS.student;
  const switchableRoles = availableRoles.length > 1 ? availableRoles : DEMO_MODE ? ROLE_PORTAL_ORDER : [];

  // بناء المجموعات المخصصة لبوابة الدور النشط فقط + إضافة لوحة مالك النظام إن وجدت
  const groups = portal.sidebarGroups.map((g, idx) => {
    const filteredItems = g.items.filter((item) => {
      if (item.href === "/admin" && !canAccessAdmin) return false;
      return true;
    });
    if (idx === portal.sidebarGroups.length - 1 && platformRole) {
      return {
        ...g,
        items: [
          {
            href: "/platform",
            match: ["/platform", "/(tabs)/platform"],
            label: platformRole === "system_owner" ? "لوحة مالك النظام" : "إدارة المنصة",
            icon: "workspace-premium",
            highlight: "gold" as const,
          },
          ...filteredItems,
        ],
      };
    }
    return { ...g, items: filteredItems };
  });

  return (
    <View style={[styles.sidebar, { backgroundColor: brand.primaryDark }]} accessibilityRole="navigation" accessibilityLabel="القائمة الرئيسية">
      {/* الهوية البصرية الرسمية للمدرسة والمنصة */}
      <View style={[styles.brandBox, { backgroundColor: brand.primaryColor, borderColor: `${brand.accentColor}66` }]}>
        <View style={[styles.brandLogoWrap, { borderColor: brand.accentColor }]}>
          <Image source={logoSource} style={styles.brandLogoImg} resizeMode="cover" />
        </View>
        <View style={styles.brandCopy}>
          <Text style={styles.brandName} numberOfLines={1}>
            {brand.displayName}
          </Text>
          <Text style={[styles.brandTag, { color: brand.accentColor }]} numberOfLines={1}>
            {isSignedIn ? portal.portalName : brand.platformTag}
          </Text>
        </View>
      </View>

      {/* بطاقة الحساب النشط */}
      <View style={styles.userBox}>
        <View style={[styles.userAvatar, { backgroundColor: isSignedIn ? portal.accent : "#1D5FAF" }]}>
          <Text style={styles.userAvatarText}>
            {(user?.name?.trim()?.[0] || portal.avatarLetter).toUpperCase()}
          </Text>
        </View>
        <View style={styles.userCopy}>
          <Text style={styles.userName} numberOfLines={1}>
            {user?.name || (DEMO_MODE ? `معاينة ${portal.portalName}` : "مرحباً بك في مساري")}
          </Text>
          <View style={styles.rolePillRow}>
            <View style={[styles.onlineDot, { backgroundColor: isSignedIn ? "#34D399" : gold }]} />
            <Text style={styles.userRole} numberOfLines={1}>
              {isSignedIn ? portal.shortName : "اختر بوابتك لتسجيل الدخول"}
            </Text>
          </View>
        </View>
      </View>

      {/* رابط مباشر بارز للوحة مالك النظام / إدارة المنصة */}
      {isSignedIn && platformRole ? (
        <Pressable
          onPress={() => router.push("/platform" as Href)}
          style={({ pressed }) => [
            styles.platformQuickBtn,
            (pathname === "/platform" || pathname === "/(tabs)/platform") && styles.platformQuickBtnActive,
            pressed && { opacity: 0.88 },
          ]}
          accessibilityRole="button"
        >
          <MaterialIcons name="workspace-premium" size={18} color={deepNavy} />
          <Text style={styles.platformQuickText}>
            {platformRole === "system_owner" ? "لوحة مالك النظام" : "إدارة المنصة"}
          </Text>
          <MaterialIcons name="chevron-left" size={18} color={deepNavy} />
        </Pressable>
      ) : null}

      {/* تبديل البوابة يظهر فقط للمستخدم ذي الأدوار المتعددة أو في وضع المعاينة */}
      {switchableRoles.length > 1 ? (
        <View style={styles.switcherBox}>
          <Text style={styles.switcherTitle}>تبديل البوابة</Text>
          <View style={styles.switcherRow}>
            {switchableRoles.map((r) => {
              const p = ROLE_PORTALS[r];
              const active = r === role;
              return (
                <Pressable
                  key={r}
                  onPress={() => {
                    setRole(r);
                    router.push("/" as Href);
                  }}
                  style={[
                    styles.switcherChip,
                    active && { backgroundColor: p.accent, borderColor: gold },
                  ]}
                  accessibilityRole="button"
                >
                  <Text style={[styles.switcherChipText, active && { color: "#FFFFFF" }]}>
                    {p.shortName}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* حالة الزائر قبل تسجيل الدخول: 4 بوابات دخول مستقلة واضحة */}
      {!isSignedIn ? (
        <ScrollView contentContainerStyle={styles.navList} showsVerticalScrollIndicator={false}>
          <Pressable
            onPress={() => router.push("/login" as Href)}
            style={({ pressed }) => [styles.loginBtn, pressed && { opacity: 0.88 }]}
            accessibilityRole="button"
          >
            <MaterialIcons name="login" size={17} color={deepNavy} />
            <Text style={styles.loginBtnText}>تسجيل الدخول / إنشاء حساب</Text>
          </Pressable>

          <Text style={styles.groupTitle}>بوابات المنصة المستقلة</Text>
          {ROLE_PORTAL_ORDER.map((r) => {
            const p = ROLE_PORTALS[r];
            return (
              <Pressable
                key={r}
                onPress={() => router.push(`/login?portal=${r}` as Href)}
                style={({ pressed }) => [styles.guestPortalCard, pressed && styles.navItemPressed]}
                accessibilityRole="button"
              >
                <View style={[styles.navIconWrap, { backgroundColor: `${p.accent}33` }]}>
                  <MaterialIcons
                    name={p.icon as keyof typeof MaterialIcons.glyphMap}
                    size={18}
                    color="#FFFFFF"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.navLabel}>{p.portalName}</Text>
                  <Text style={styles.guestPortalSub} numberOfLines={1}>
                    دخول مباشر بحساب {p.shortName}
                  </Text>
                </View>
                <MaterialIcons name="chevron-left" size={18} color={softBlue} />
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.navList} showsVerticalScrollIndicator={false}>
          {groups.map((group) => (
            <View key={group.title} style={styles.groupBlock}>
              <Text style={styles.groupTitle}>{group.title}</Text>
              {group.items.map((item) => {
                const active = item.match.includes(pathname);
                const badgeCount = item.showUnreadBadge ? unreadCount : 0;
                return (
                  <Pressable
                    key={item.href + item.label}
                    onPress={() => router.push(item.href as Href)}
                    style={({ pressed }) => [
                      styles.navItem,
                      active && styles.navItemActive,
                      pressed && !active && styles.navItemPressed,
                    ]}
                    accessibilityRole="link"
                    accessibilityState={{ selected: active }}
                  >
                    {active ? <View style={[styles.activeGoldBar, { backgroundColor: gold }]} /> : null}
                    <View
                      style={[
                        styles.navIconWrap,
                        active && { backgroundColor: portal.accentSoft },
                        item.highlight === "live" && !active && styles.navIconWrapLive,
                        item.highlight === "ai" && !active && styles.navIconWrapAi,
                      ]}
                    >
                      <MaterialIcons
                        name={item.icon as keyof typeof MaterialIcons.glyphMap}
                        size={18}
                        color={
                          active
                            ? portal.accent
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
                    {badgeCount > 0 ? (
                      <View style={styles.badge}>
                        <Text style={styles.badgeText}>{badgeCount > 9 ? "9+" : badgeCount}</Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>
      )}

      <View style={styles.footer}>
        <Pressable onPress={() => router.push("/privacy" as Href)} style={styles.footerLink}>
          <MaterialIcons name="verified-user" size={15} color={softBlue} />
          <Text style={styles.footerText}>الخصوصية والأمان</Text>
        </Pressable>
        <Text style={styles.versionTag}>v1.5.0</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    width: 286,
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
    borderRadius: 16,
    padding: 12,
    marginBottom: 12,
  },
  brandIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  brandLogoWrap: {
    width: 46,
    height: 46,
    borderRadius: 12,
    borderWidth: 1.5,
    overflow: "hidden",
    backgroundColor: "#064E3B",
  },
  brandLogoImg: {
    width: "100%",
    height: "100%",
  },
  brandCopy: { flex: 1 },
  brandName: { color: "#FFFFFF", fontSize: 14, fontWeight: "900", textAlign: "right" },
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
    marginBottom: 10,
  },
  userAvatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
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
  onlineDot: { width: 7, height: 7, borderRadius: 4 },
  userRole: { color: "#BFD8F6", fontSize: 11, fontWeight: "700", textAlign: "right" },
  platformQuickBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 12,
    backgroundColor: gold,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  platformQuickBtnActive: {
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  platformQuickText: {
    flex: 1,
    color: deepNavy,
    fontSize: 12,
    fontWeight: "900",
    textAlign: "right",
  },
  switcherBox: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: 13,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 8,
    marginBottom: 12,
    gap: 6,
  },
  switcherTitle: { color: "#8FB3DC", fontSize: 10, fontWeight: "800", textAlign: "right", paddingHorizontal: 4 },
  switcherRow: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  switcherChip: {
    flexGrow: 1,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 8,
    paddingVertical: 6,
    alignItems: "center",
  },
  switcherChipText: { color: "#D6E6FA", fontSize: 11, fontWeight: "800" },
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
  guestPortalCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.09)",
    borderRadius: 13,
    padding: 10,
  },
  guestPortalSub: { color: "#9CC0E8", fontSize: 10, fontWeight: "600", textAlign: "right", marginTop: 1 },
  navList: { gap: 12, paddingBottom: 10 },
  groupBlock: { gap: 4 },
  groupTitle: {
    color: "#7BA1CD",
    fontSize: 11,
    fontWeight: "800",
    textAlign: "right",
    paddingHorizontal: 8,
    marginBottom: 3,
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
  navItemActive: { backgroundColor: "#FFFFFF" },
  navItemPressed: { backgroundColor: "rgba(255,255,255,0.09)" },
  activeGoldBar: {
    position: "absolute",
    right: 0,
    top: 7,
    bottom: 7,
    width: 4,
    borderRadius: 4,
  },
  navIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.07)",
    alignItems: "center",
    justifyContent: "center",
  },
  navIconWrapLive: { backgroundColor: "rgba(16, 185, 129, 0.16)" },
  navIconWrapAi: { backgroundColor: "rgba(245, 196, 81, 0.16)" },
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
