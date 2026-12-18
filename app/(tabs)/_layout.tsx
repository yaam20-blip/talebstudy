import { Tabs } from "expo-router";
import { Platform, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";

import { DesktopTopbar } from "@/components/desktop-topbar";
import { HapticTab } from "@/components/haptic-tab";
import { WebSidebar } from "@/components/web-sidebar";
import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";

export default function TabLayout() {
  const { role, dataState } = useStudy();
  const { width } = useWindowDimensions();
  const isDesktopWeb = Platform.OS === "web" && width >= 900;

  const roleProfile = trpc.roles.profile.useQuery(undefined, {
    enabled: !DEMO_MODE && (dataState === "ready" || dataState === "loading"),
    retry: false,
  });
  const canAccessAdmin = DEMO_MODE
    ? role === "admin"
    : Boolean(roleProfile.data?.roles.includes("admin"));
  const platformRole = roleProfile.data?.platformRole ?? null;
  const canAccessPlatform = !DEMO_MODE && Boolean(platformRole);
  const insets = useSafeAreaInsets();
  const bottomPadding = Platform.OS === "web" ? 12 : Math.max(insets.bottom, 8);
  const tabBarHeight = 56 + bottomPadding;

  const tabs = (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: "#1D5FAF",
        tabBarInactiveTintColor: "#52657A",
        headerShown: false,
        tabBarButton: HapticTab,
        tabBarStyle: isDesktopWeb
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
          title: "اليوم",
          tabBarAccessibilityLabel: "الانتقال إلى لوحة اليوم",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="today" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="planner"
        options={{
          title: "الخطة",
          tabBarAccessibilityLabel: "الانتقال إلى الخطة الدراسية",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="event-note" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="subjects"
        options={{
          title: "المواد",
          tabBarAccessibilityLabel: "الانتقال إلى المواد الدراسية",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="menu-book" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="ai-tutor"
        options={{
          title: "المعلم الذكي",
          tabBarAccessibilityLabel: "الانتقال إلى المعلم الذكي AI",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="auto-awesome" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="live"
        options={{
          title: "الفصول المباشرة",
          tabBarAccessibilityLabel: "الانتقال إلى الفصول المباشرة والسبورة الذكية",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="cast-for-education" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="exams"
        options={{
          title: "الاختبارات",
          tabBarAccessibilityLabel: "الانتقال إلى الاختبارات الأسبوعية",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="quiz" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="progress"
        options={{
          title: "التقدم",
          tabBarAccessibilityLabel: "الانتقال إلى التقدم الأسبوعي",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="insights" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "الإعدادات",
          tabBarAccessibilityLabel: "الانتقال إلى إعدادات الإشعارات",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="settings" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="admin"
        options={{
          title: "الإدارة",
          href: canAccessAdmin ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى إدارة المدرسة",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="admin-panel-settings" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="platform"
        options={{
          title: platformRole === "system_owner" ? "مالك النظام" : "المنصة",
          href: canAccessPlatform ? undefined : null,
          tabBarAccessibilityLabel: "الانتقال إلى إدارة المنصة",
          tabBarIcon: ({ color }) => <MaterialIcons size={24} name="workspace-premium" color={color as string} />,
        }}
      />
    </Tabs>
  );

  if (!isDesktopWeb) {
    return tabs;
  }

  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: "#F2F6FC" }}>
      <WebSidebar canAccessAdmin={canAccessAdmin} platformRole={platformRole} />
      <View style={{ flex: 1, backgroundColor: "#F2F6FC" }}>
        <DesktopTopbar />
        <View style={{ flex: 1 }}>{tabs}</View>
      </View>
    </View>
  );
}
