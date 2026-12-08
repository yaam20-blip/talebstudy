import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";

import { HapticTab } from "@/components/haptic-tab";
import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import { Platform } from "react-native";

export default function TabLayout() {
  const { role, dataState } = useStudy();
  const roleProfile = trpc.roles.profile.useQuery(undefined, {
    enabled: !DEMO_MODE && (dataState === "ready" || dataState === "loading"),
    retry: false,
  });
  const canAccessAdmin = DEMO_MODE
    ? role === "admin"
    : Boolean(roleProfile.data?.roles.includes("admin"));
  const insets = useSafeAreaInsets();
  const bottomPadding = Platform.OS === "web" ? 12 : Math.max(insets.bottom, 8);
  const tabBarHeight = 56 + bottomPadding;

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: "#1D5FAF",
        tabBarInactiveTintColor: "#52657A",
        headerShown: false,
        tabBarButton: HapticTab,
        tabBarStyle: {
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
    </Tabs>
  );
}
