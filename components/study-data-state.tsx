import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { AcademicPalette } from "@/constants/colors";
import { useBrand } from "@/lib/branding-provider";
import type { StudyDataState } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";

const navy = AcademicPalette.navy;
const deepNavy = AcademicPalette.navyDark;
const gold = AcademicPalette.gold;
const muted = AcademicPalette.muted;

/**
 * الواجهة العامة المختصرة لمنصة مدارس شام اليمن الحديثة الخاصة:
 * - تعرض الهوية البصرية للمدرسة ونبذة تعريفية مختصرة وزر تسجيل الدخول فقط.
 * - لا تعرض أي لوحات تحكم أو بيانات مستخدمين أو محتوى تعليمي داخلي للزوار.
 */
export function StudyDataStateCard({ dataState }: { dataState: StudyDataState }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { brand, logoSource } = useBrand();
  const [retrying, setRetrying] = useState(false);

  if (dataState === "ready" || dataState === "demo") return null;

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await Promise.all([
        utils.auth.me.invalidate(),
        utils.tasks.myTasks.invalidate(),
        utils.roles.profile.invalidate(),
      ]);
    } finally {
      setRetrying(false);
    }
  };

  if (dataState === "loading") {
    return (
      <View style={styles.loadingCard}>
        <ActivityIndicator size="small" color={navy} />
        <View style={styles.loadingCopy}>
          <Text style={styles.loadingTitle}>جارٍ التحقق من جلستك الآمنة...</Text>
          <Text style={styles.loadingText}>نتصل بخادم مدارس شام اليمن الحديثة للتحقق من صلاحياتك المعتمدة.</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.portalWrap}>
      {dataState === "error" ? (
        <View style={styles.errorCard}>
          <Pressable
            onPress={() => void handleRetry()}
            disabled={retrying}
            style={[styles.retryBtn, retrying && { opacity: 0.7 }]}
            accessibilityRole="button"
            accessibilityLabel="إعادة محاولة الاتصال بالخادم"
          >
            {retrying ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <MaterialIcons name="refresh" size={16} color="#FFFFFF" />
            )}
            <Text style={styles.retryBtnText}>{retrying ? "جارٍ الفحص..." : "إعادة المحاولة"}</Text>
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.errorTitle}>تعذر الاتصال بخادم المنصة حالياً</Text>
            <Text style={styles.errorText}>
              تحقق من اتصال الشبكة أو تشغيل الخادم ثم اضغط «إعادة المحاولة».
            </Text>
          </View>
          <MaterialIcons name="cloud-off" size={26} color="#B42318" />
        </View>
      ) : null}

      <View style={[styles.welcomeHero, { backgroundColor: brand.primaryDark || deepNavy }]}>
        <View style={styles.brandRow}>
          <View style={[styles.logoFrame, { borderColor: brand.accentColor || gold }]}>
            <Image source={logoSource} style={styles.logoImg} resizeMode="cover" />
          </View>
          <View style={styles.welcomeCopy}>
            <View style={styles.privateBadge}>
              <MaterialIcons name="verified-user" size={14} color={gold} />
              <Text style={styles.privateBadgeText}>منصة تعليمية خاصة ومؤمنة</Text>
            </View>
            <Text style={styles.schoolTitle}>{brand.displayName}</Text>
            <Text style={styles.welcomeSub}>
              بوابة تعليمية خاصة لطلاب ومعلمي وأولياء أمور وإدارة مدارس شام اليمن الحديثة لمتابعة الجدول اليومي، الواجبات، الاختبارات، والفصول المباشرة.
            </Text>
          </View>
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => router.push("/login" as Href)}
            style={({ pressed }) => [styles.loginBtn, pressed && { opacity: 0.9 }]}
            accessibilityRole="button"
            accessibilityLabel="تسجيل الدخول إلى المنصة الخاصة"
          >
            <MaterialIcons name="login" size={20} color={deepNavy} />
            <Text style={styles.loginBtnText}>تسجيل الدخول للحسابات المعتمدة</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.noticeCard}>
        <MaterialIcons name="lock" size={20} color={navy} />
        <View style={{ flex: 1 }}>
          <Text style={styles.noticeTitle}>الدخول مقصور على الحسابات المعتمدة من الإدارة</Text>
          <Text style={styles.noticeText}>
            حفاظاً على خصوصية الطلاب وبيانات المدرسة، لا يتاح التسجيل العام للزوار. للحصول على بيانات الدخول أو إعادة تفعيل حسابك يرجى التواصل مع إدارة المدرسة.
          </Text>
        </View>
      </View>

      <View style={styles.footerRow}>
        <Pressable
          onPress={() => router.push("/privacy" as Href)}
          style={styles.privacyLink}
          accessibilityRole="button"
        >
          <MaterialIcons name="shield" size={15} color={muted} />
          <Text style={styles.privacyText}>سياسة الخصوصية والأمان</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  portalWrap: {
    gap: 16,
    marginBottom: 24,
    maxWidth: 780,
    width: "100%",
    alignSelf: "center",
    paddingTop: 12,
  },
  loadingCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: "#DCE6F2",
    marginBottom: 16,
  },
  loadingCopy: { flex: 1 },
  loadingTitle: { color: navy, fontSize: 15, fontWeight: "900", textAlign: "right" },
  loadingText: { color: muted, fontSize: 12, lineHeight: 19, marginTop: 3, textAlign: "right" },
  welcomeHero: {
    borderRadius: 24,
    padding: 26,
    gap: 20,
    borderWidth: 1.5,
    borderColor: "rgba(198, 146, 20, 0.45)",
    ...(Platform.OS === "web"
      ? ({ boxShadow: "0 16px 40px rgba(10, 30, 56, 0.16)" } as object)
      : {}),
  },
  brandRow: { flexDirection: "row", alignItems: "flex-start", gap: 16 },
  logoFrame: {
    width: 68,
    height: 68,
    borderRadius: 18,
    borderWidth: 2,
    overflow: "hidden",
    backgroundColor: "#FFFFFF",
  },
  logoImg: { width: "100%", height: "100%" },
  welcomeCopy: { flex: 1, alignItems: "flex-end" },
  privateBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(198, 146, 20, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(198, 146, 20, 0.48)",
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 4,
    marginBottom: 10,
  },
  privateBadgeText: { color: gold, fontSize: 11, fontWeight: "800" },
  schoolTitle: { color: "#FFFFFF", fontSize: 22, fontWeight: "900", textAlign: "right", lineHeight: 32 },
  welcomeSub: { color: "#C8DAF0", fontSize: 13.5, lineHeight: 22, marginTop: 8, textAlign: "right" },
  actionsRow: { flexDirection: "row", justifyContent: "flex-end" },
  loginBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: gold,
    borderRadius: 14,
    paddingHorizontal: 22,
    paddingVertical: 14,
    minHeight: 48,
    width: "100%",
  },
  loginBtnText: { color: deepNavy, fontSize: 15, fontWeight: "900" },
  noticeCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: "#D5DFEC",
  },
  noticeTitle: { color: navy, fontSize: 14, fontWeight: "900", textAlign: "right" },
  noticeText: { color: muted, fontSize: 12.5, lineHeight: 21, marginTop: 4, textAlign: "right" },
  footerRow: { alignItems: "center", paddingTop: 4 },
  privacyLink: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, paddingHorizontal: 12 },
  privacyText: { color: muted, fontSize: 12, fontWeight: "700" },
  errorCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FEF3F2",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#FECDCA",
  },
  errorTitle: { color: "#B42318", fontSize: 14, fontWeight: "900", textAlign: "right" },
  errorText: { color: "#7A271A", fontSize: 12, textAlign: "right", marginTop: 3 },
  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#B42318",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  retryBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
});
