import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { startOAuthLogin } from "@/constants/oauth";
import type { StudyDataState } from "@/lib/study-store";

export function StudyDataStateCard({ dataState }: { dataState: StudyDataState }) {
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState("");

  if (dataState === "ready" || dataState === "demo") return null;

  const signIn = async () => {
    setBusy(true);
    setAuthError("");
    try {
      await startOAuthLogin();
    } catch {
      setAuthError("تعذر بدء تسجيل الدخول. تحقق من إعداد OAuth في الخادم.");
    } finally {
      setBusy(false);
    }
  };

  if (dataState === "loading") {
    return (
      <View style={styles.card}>
        <Text style={styles.title}>جارٍ تحميل البيانات</Text>
        <Text style={styles.text}>ننتظر استجابة الخادم قبل عرض خطتك الدراسية.</Text>
      </View>
    );
  }

  if (dataState === "signed-out") {
    return (
      <View style={styles.card}>
        <Text style={styles.title}>سجّل الدخول لعرض بياناتك</Text>
        <Text style={styles.text}>لا نعرض بيانات تجريبية داخل حساب حقيقي. سجّل الدخول أولًا.</Text>
        <Pressable
          disabled={busy}
          onPress={signIn}
          style={[styles.button, busy && styles.buttonDisabled]}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>{busy ? "جارٍ فتح تسجيل الدخول..." : "تسجيل الدخول"}</Text>
        </Pressable>
        {authError ? <Text style={styles.error}>{authError}</Text> : null}
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>تعذر تحميل البيانات</Text>
      <Text style={styles.text}>لم نستطع الوصول إلى الخادم حاليًا. أعد المحاولة بعد قليل.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    marginBottom: 14,
  },
  title: {
    color: "#12233B",
    fontSize: 16,
    fontWeight: "900",
    textAlign: "right",
  },
  text: {
    color: "#4F6075",
    fontSize: 12,
    lineHeight: 19,
    marginTop: 6,
    textAlign: "right",
  },
  button: {
    backgroundColor: "#1D5FAF",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 12,
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  buttonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "900",
  },
  error: {
    color: "#B42318",
    fontSize: 11,
    marginTop: 8,
    textAlign: "right",
  },
});
