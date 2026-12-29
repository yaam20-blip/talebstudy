import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { Redirect, Tabs, usePathname } from "expo-router";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Platform, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DesktopTopbar } from "@/components/desktop-topbar";
import { HapticTab } from "@/components/haptic-tab";
import { WebSidebar } from "@/components/web-sidebar";
import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import { ROLE_PORTALS, type PortalTabName } from "@/shared/role-portals";
import { evaluatePrivateRouteAccess } from "@/shared/route-guards";

const emptySubscribe = () => () => {};

export default function TabLayout() {
  const pathname = usePathname();
  const { role, setRole, dataState } = useStudy();
  const { width } = useWindowDimensions();
  const hydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const meQuery = trpc.auth.me.useQuery(undefined, { enabled: !DEMO_MODE, retry: false });
  const isAuthenticated = DEMO_MODE || Boolean(meQuery.data) || dataState === "ready";
  const isAuthLoading = !DEMO_MODE && (meQuery.isLoading || dataState === "loading");
  const isDesktopWeb = hydrated && Platform.OS === "web" && width >= 900 && isAuthenticated;

  const roleProfile = trpc.roles.profile.useQuery(undefined, {
    enabled: !DEMO_MODE && (dataState === "ready" || dataState === "loading"),
    retry: false,
  });
  const availableRoles = useMemo(() => roleProfile.data?.roles ?? [], [roleProfile.data?.roles]);
  const activeRole = roleProfile.data?.activeRole ?? null;

  useEffect(() => {
    if (DEMO_MODE || !activeRole || !availableRoles.length) return;
    if (!availableRoles.includes(role)) {
      setRole(activeRole);
    }
  }, [activeRole, availableRoles, role, setRole]);
  const canAccessAdmin = DEMO_MODE
    ? role === "admin"
    : Boolean(availableRoles.includes("admin"));
  const platformRole = roleProfile.data?.platformRole ?? null;
  const canAccessPlatform = !DEMO_MODE && Boolean(platformRole);

  const portal = ROLE_PORTALS[role] ?? ROLE_PORTALS.student;
  const isTabAllowed = (tab: PortalTabName) => {
    if (tab === "admin") return canAccessAdmin && portal.allowedTabs.includes("admin");
    if (tab === "platform") return canAccessPlatform;
    return portal.allowedTabs.includes(tab);
  };

  const insets = useSafeAreaInsets();
  const bottomPadding = Platform.OS === "web" ? 12 : Math.max(insets.bottom, 8);
  const tabBarHeight = 56 + bottomPadding;

  const homeTabTitle =
    role === "teacher"
      ? "الحصص"
      : role === "parent"
        ? "الأبناء"
        : role === "admin"
          ? "القيادة"
          : "اليوم";

  const guardDecision = evaluatePrivateRouteAccess({
    pathname,
    isAuthenticated,
    isAuthLoading,
    demoMode: DEMO_MODE,
    canAccessAdmin,
    canAccessPlatform,
    allowedTabs: roleProfile.isSuccess ? portal.allowedTabs : undefined,
  });

  if (!guardDecision.allow) {
    return <Redirect href={guardDecision.redirectTo} />;
  }

  const tabs = (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: portal.accent,
        tabBarInactiveTintColor: "#52657A",
        headerShown: false,
        tabBarButton: HapticTab,
        tabBarStyle:
          isDesktopWeb || !isAuthenticated
            ? { display: "none" }
            : {
                paddingTop: 8,
                paddingBottom: bottomPadding,
                height: tabBarHeight,
                backgroundColor: "#FFFFFF",
                borderTopColor: "#D7E1EC",
                borderTopWidth: 0.5,
              },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: homeTabTitle,
          tabBarAccessibilityLabel: `الانتقال إلى ${portal.portalName}`,
          tabBarIcon: ({ color }) => (
            <MaterialIcons
              size={24}
              name={(role === "parent" ? "family-restroom" : role === "teacher" ? "co-present" : role === "admin" ? "space-dashboard" : "today") as keyof typeof MaterialIcons.glyphMap}
              color={color as string}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="planner"
        options={{
          title: "الخطة",
          href: isTabAllowed("planner") ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى الخطة الدراسية",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="event-note" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="subjects"
        options={{
          title: "المواد",
          href: isTabAllowed("subjects") ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى المواد الدراسية",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="menu-book" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="ai-tutor"
        options={{
          title: "المعلم الذكي",
          href: isTabAllowed("ai-tutor") ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى المعلم الذكي AI",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="auto-awesome" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="live"
        options={{
          title: "الفصول المباشرة",
          href: isTabAllowed("live") ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى الفصول المباشرة والسبورة الذكية",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="cast-for-education" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="exams"
        options={{
          title: "الاختبارات",
          href: isTabAllowed("exams") ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى الاختبارات الأسبوعية",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="quiz" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="progress"
        options={{
          title: "التقدم",
          href: isTabAllowed("progress") ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى التقدم الأسبوعي",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="insights" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="admin"
        options={{
          title: "الإدارة",
          href: isTabAllowed("admin") ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى إدارة المدرسة",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="admin-panel-settings" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="platform"
        options={{
          title: platformRole === "system_owner" ? "مالك النظام" : "المنصة",
          href: isTabAllowed("platform") ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى إدارة المنصة",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="workspace-premium" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "الإعدادات",
          href: isTabAllowed("settings") ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى الإعدادات والحساب",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="settings" color={color as string} />,
        }}
      />
    </Tabs>
  );

  if (!isDesktopWeb) {
    return tabs;
  }

  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: "#F2F6FC" }}>
      <WebSidebar
        canAccessAdmin={canAccessAdmin}
        platformRole={platformRole}
        availableRoles={availableRoles}
      />
      <View style={{ flex: 1, backgroundColor: "#F2F6FC" }}>
        <DesktopTopbar />
        <View style={{ flex: 1 }}>{tabs}</View>
      </View>
    </View>
  );
}
