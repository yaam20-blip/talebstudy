import "@/global.css";
import { MaterialIcons } from "@expo/vector-icons";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "react-native-reanimated";
import { I18nManager, Platform } from "react-native";
import "@/lib/_core/nativewind-pressable";
import { ThemeProvider } from "@/lib/theme-provider";
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import type { EdgeInsets, Metrics, Rect } from "react-native-safe-area-context";

import { AppErrorBoundary } from "@/components/error-boundary";
import { BrandingProvider } from "@/lib/branding-provider";
import { trpc, createTRPCClient } from "@/lib/trpc";
import { initManusRuntime, subscribeSafeAreaInsets } from "@/lib/_core/manus-runtime";
import { configureLocalNotifications } from "@/lib/local-notifications";
import { StudyProvider } from "@/lib/study-store";
import { AppLocale } from "@/constants/rtl";

const DEFAULT_WEB_INSETS: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const DEFAULT_WEB_FRAME: Rect = { x: 0, y: 0, width: 0, height: 0 };

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export const unstable_settings = {
  anchor: "(tabs)",
};

const NATIVE_FONTS = {
  ...MaterialIcons.font,
  CairoBold: require("../assets/fonts/Cairo-Bold.ttf"),
  CairoExtraBold: require("../assets/fonts/Cairo-ExtraBold.ttf"),
  IBMPlexArabicRegular: require("../assets/fonts/IBMPlexSansArabic-Regular.ttf"),
  IBMPlexArabicMedium: require("../assets/fonts/IBMPlexSansArabic-Medium.ttf"),
  IBMPlexArabicSemiBold: require("../assets/fonts/IBMPlexSansArabic-SemiBold.ttf"),
  IBMPlexArabicBold: require("../assets/fonts/IBMPlexSansArabic-Bold.ttf"),
  IBMPlexMonoMedium: require("../assets/fonts/IBMPlexMono-Medium.ttf"),
};

// على الويب وElectron تُحمَّل الخطوط العربية المضغوطة (.woff) وخط أيقونات MaterialIcons
// مباشرة من /fonts/* في +html.tsx لتجنب استبعاد electron-builder لمجلد assets/node_modules.
const WEB_FONTS: Record<string, number> = {};

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(Platform.OS === "web" ? WEB_FONTS : NATIVE_FONTS);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [fontsLoaded, fontError]);
  const initialInsets = initialWindowMetrics?.insets ?? DEFAULT_WEB_INSETS;
  const initialFrame = initialWindowMetrics?.frame ?? DEFAULT_WEB_FRAME;

  const [insets, setInsets] = useState<EdgeInsets>(initialInsets);
  const [frame, setFrame] = useState<Rect>(initialFrame);

  // تفعيل اتجاه RTL فعليًا على الجوال والويب وتهيئة الإشعارات المحلية
  useEffect(() => {
    if (Platform.OS === "web") {
      if (typeof document !== "undefined") {
        document.documentElement.dir = AppLocale.direction;
        document.documentElement.lang = AppLocale.language;
      }
      if (
        typeof window !== "undefined" &&
        typeof navigator !== "undefined" &&
        "serviceWorker" in navigator &&
        (window.isSecureContext || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
      ) {
        void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      }
    } else {
      I18nManager.allowRTL(true);
      if (!I18nManager.isRTL) {
        I18nManager.forceRTL(true);
      }
    }
    initManusRuntime();
    configureLocalNotifications();
  }, []);

  const handleSafeAreaUpdate = useCallback((metrics: Metrics) => {
    setInsets(metrics.insets);
    setFrame(metrics.frame);
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const unsubscribe = subscribeSafeAreaInsets(handleSafeAreaUpdate);
    return () => unsubscribe();
  }, [handleSafeAreaUpdate]);

  // Create clients once and reuse them
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Disable automatic refetching on window focus for mobile
            refetchOnWindowFocus: false,
            // Retry failed requests once
            retry: 1,
          },
        },
      }),
  );
  const [trpcClient] = useState(() => createTRPCClient());

  // Ensure minimum 8px padding for top and bottom on mobile
  const providerInitialMetrics = useMemo(() => {
    const metrics = initialWindowMetrics ?? { insets: initialInsets, frame: initialFrame };
    return {
      ...metrics,
      insets: {
        ...metrics.insets,
        top: Math.max(metrics.insets.top, 16),
        bottom: Math.max(metrics.insets.bottom, 12),
      },
    };
  }, [initialInsets, initialFrame]);

  const content = (
    <AppErrorBoundary>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <trpc.Provider client={trpcClient} queryClient={queryClient}>
          <QueryClientProvider client={queryClient}>
            <BrandingProvider>
              <StudyProvider>
                <Stack screenOptions={{ headerShown: false }}>
                  <Stack.Screen name="(tabs)" />
                  <Stack.Screen name="login" />
                  <Stack.Screen name="oauth/callback" />
                  <Stack.Screen name="privacy" />
                  <Stack.Screen name="notifications" />
                </Stack>
                <StatusBar style="auto" />
              </StudyProvider>
            </BrandingProvider>
          </QueryClientProvider>
        </trpc.Provider>
      </GestureHandlerRootView>
    </AppErrorBoundary>
  );

  // على الويب يُصيَّر HTML ساكناً مسبقاً؛ إرجاع null أثناء تحميل الخطوط يكسر التطابق (React Hydration #418).
  if (Platform.OS !== "web" && !fontsLoaded && !fontError) return null;

  const shouldOverrideSafeArea = Platform.OS === "web";

  if (shouldOverrideSafeArea) {
    return (
      <ThemeProvider>
        <SafeAreaProvider initialMetrics={providerInitialMetrics}>
          <SafeAreaFrameContext.Provider value={frame}>
            <SafeAreaInsetsContext.Provider value={insets}>
              {content}
            </SafeAreaInsetsContext.Provider>
          </SafeAreaFrameContext.Provider>
        </SafeAreaProvider>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <SafeAreaProvider initialMetrics={providerInitialMetrics}>{content}</SafeAreaProvider>
    </ThemeProvider>
  );
}
