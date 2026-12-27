import { ThemedView } from "@/components/themed-view";
import * as Api from "@/lib/_core/api";
import * as Auth from "@/lib/_core/auth";
import * as Linking from "expo-linking";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export default function OAuthCallback() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    code?: string;
    state?: string;
    error?: string;
  }>();
  const [status, setStatus] = useState<"processing" | "success" | "error">("processing");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let redirectTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const handleCallback = async () => {
      try {
        let url: string | null = null;

        if (params.code || params.state || params.error) {
          const urlParams = new URLSearchParams();
          if (params.code) urlParams.set("code", params.code);
          if (params.state) urlParams.set("state", params.state);
          if (params.error) urlParams.set("error", params.error);
          url = `?${urlParams.toString()}`;
        } else {
          const initialUrl = await Linking.getInitialURL();
          if (initialUrl) {
            url = initialUrl;
          }
        }

        if (cancelled) return;

        const error =
          params.error || (url ? new URL(url, "http://dummy").searchParams.get("error") : null);
        if (error) {
          const OAUTH_ERROR_MESSAGES: Record<string, string> = {
            access_denied: "تم إلغاء تسجيل الدخول من قِبل المستخدم.",
            invalid_state: "انتهت صلاحية جلسة التحقق. يرجى المحاولة مرة أخرى.",
            account_suspended: "تم إيقاف هذا الحساب من قِبل إدارة المدرسة.",
            mfa_required_use_password_login:
              "هذا الحساب محمي بالمصادقة الثنائية؛ يرجى تسجيل الدخول بالبريد الإلكتروني وكلمة المرور.",
          };
          setStatus("error");
          setErrorMessage(OAUTH_ERROR_MESSAGES[error] ?? "تعذر إكمال تسجيل الدخول. يرجى المحاولة مرة أخرى.");
          return;
        }

        let code: string | null = null;
        let state: string | null = null;

        if (params.code && params.state) {
          code = params.code;
          state = params.state;
        } else if (url) {
          try {
            const urlObj = new URL(url);
            code = urlObj.searchParams.get("code");
            state = urlObj.searchParams.get("state");
          } catch {
            const queryIdx = url.indexOf("?");
            if (queryIdx >= 0) {
              const sp = new URLSearchParams(url.slice(queryIdx + 1));
              code = sp.get("code");
              state = sp.get("state");
            }
          }
        }

        if (!code || !state) {
          setStatus("error");
          setErrorMessage("معاملات المصادقة غير مكتملة.");
          return;
        }

        const result = await Api.exchangeOAuthCode(code, state);
        if (cancelled) return;

        if (result.sessionToken) {
          await Auth.setSessionToken(result.sessionToken);

          if (result.user) {
            const userInfo: Auth.User = {
              id: result.user.id,
              openId: result.user.openId,
              name: result.user.name,
              email: result.user.email,
              loginMethod: result.user.loginMethod,
              lastSignedIn: new Date(result.user.lastSignedIn || Date.now()),
            };
            await Auth.setUserInfo(userInfo);
          }

          if (cancelled) return;
          setStatus("success");
          redirectTimer = setTimeout(() => {
            router.replace("/(tabs)");
          }, 800);
        } else {
          setStatus("error");
          setErrorMessage("لم يتم استلام رمز الجلسة من الخادم.");
        }
      } catch (error) {
        if (cancelled) return;
        setStatus("error");
        setErrorMessage(
          error instanceof Error ? error.message : "تعذر إكمال عملية المصادقة.",
        );
      }
    };

    void handleCallback();
    return () => {
      cancelled = true;
      if (redirectTimer) clearTimeout(redirectTimer);
    };
  }, [params.code, params.state, params.error, router]);

  return (
    <SafeAreaView className="flex-1" edges={["top", "bottom", "left", "right"]}>
      <ThemedView className="flex-1 items-center justify-center gap-4 p-5">
        {status === "processing" && (
          <>
            <ActivityIndicator size="large" />
            <Text className="mt-4 text-base leading-6 text-center text-foreground">
              جارٍ إكمال تسجيل الدخول...
            </Text>
          </>
        )}
        {status === "success" && (
          <>
            <Text className="text-base leading-6 text-center text-foreground">
              تم تسجيل الدخول بنجاح!
            </Text>
            <Text className="text-base leading-6 text-center text-foreground">
              جارٍ التحويل إلى الصفحة الرئيسية...
            </Text>
          </>
        )}
        {status === "error" && (
          <>
            <Text className="mb-2 text-xl font-bold leading-7 text-error">
              تعذر إكمال تسجيل الدخول
            </Text>
            <Text className="text-base leading-6 text-center text-foreground">
              {errorMessage}
            </Text>
            <Pressable
              onPress={() => router.replace("/(tabs)")}
              style={{
                marginTop: 12,
                borderRadius: 12,
                backgroundColor: "#102A5C",
                paddingHorizontal: 20,
                paddingVertical: 12,
              }}
              accessibilityRole="button"
              accessibilityLabel="العودة إلى الرئيسية"
            >
              <Text style={{ fontSize: 14, fontWeight: "700", color: "#FFFFFF" }}>العودة إلى الرئيسية</Text>
            </Pressable>
          </>
        )}
      </ThemedView>
    </SafeAreaView>
  );
}
