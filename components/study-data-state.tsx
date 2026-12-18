import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import type { StudyDataState } from "@/lib/study-store";

const navy = "#0D2747";
const deepNavy = "#0A1E38";
const sky = "#1D5FAF";
const gold = "#F5C451";
const muted = "#52657D";

const FEATURES = [
  { icon: "cast-for-education" as const, title: "الفصول المباشرة والسبورة", desc: "بث صوت وصورة وسبورة متزامنة لحظياً" },
  { icon: "auto-awesome" as const, title: "المعلم الذكي AI", desc: "شرح مبسط، اختبارات تفاعلية، وتحليل صور الأسئلة" },
  { icon: "calendar-month" as const, title: "التقويم والخطة الذكية", desc: "ربط تلقائي بين جدول الحصص والواجبات" },
  { icon: "verified-user" as const, title: "متابعة شاملة وآمنة", desc: "واجهات متكاملة للطالب والمعلم وولي الأمر والإدارة" },
];

export function StudyDataStateCard({ dataState }: { dataState: StudyDataState }) {
  const router = useRouter();

  if (dataState === "ready" || dataState === "demo") return null;

  if (dataState === "loading") {
    return (
      <View style={styles.loadingCard}>
        <ActivityIndicator size="small" color={sky} />
        <View style={styles.loadingCopy}>
          <Text style={styles.loadingTitle}>جارٍ مزامنة بياناتك الدراسية...</Text>
          <Text style={styles.loadingText}>نتصل الآن بخادم المدرسة لجلب جدولك اليومي ودروسك ومهامك المعتمدة.</Text>
        </View>
      </View>
    );
  }

  if (dataState === "signed-out") {
    return (
      <View style={styles.welcomeCard}>
        <View style={styles.welcomeTop}>
          <View style={styles.crest}>
            <MaterialIcons name="school" size={30} color={deepNavy} />
          </View>
          <View style={styles.welcomeCopy}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>منصة مساري التعليمي · Masari Edu</Text>
            </View>
            <Text style={styles.welcomeTitle}>وقتك منظم، تعلمك مستمر، ومستقبلك أوضح</Text>
            <Text style={styles.welcomeSub}>
              سجّل الدخول بحسابك المدرسي (طالب، معلم، ولي أمر، إدارة مدرسة، أو إدارة منصة) للوصول إلى لوحتك الذكية وبياناتك الفعلية بأمان.
            </Text>
          </View>
        </View>

        <View style={styles.featuresGrid}>
          {FEATURES.map((f) => (
            <View key={f.title} style={styles.featureTile}>
              <View style={styles.featureIcon}>
                <MaterialIcons name={f.icon} size={19} color={gold} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.featureTitle}>{f.title}</Text>
                <Text style={styles.featureDesc}>{f.desc}</Text>
              </View>
            </View>
          ))}
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => router.push("/login" as Href)}
            style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.88 }]}
            accessibilityRole="button"
          >
            <MaterialIcons name="login" size={18} color={deepNavy} />
            <Text style={styles.primaryBtnText}>تسجيل الدخول إلى حسابك الآن</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.errorCard}>
      <MaterialIcons name="cloud-off" size={26} color="#B42318" />
      <View style={{ flex: 1 }}>
        <Text style={styles.errorTitle}>تعذر الاتصال بخادم المنصة حالياً</Text>
        <Text style={styles.errorText}>تحقق من اتصال الإنترنت أو تشغيل الخادم ثم أعد المحاولة.</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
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
  welcomeCard: {
    backgroundColor: deepNavy,
    borderRadius: 22,
    padding: 22,
    borderWidth: 1,
    borderColor: "rgba(245, 196, 81, 0.35)",
    marginBottom: 18,
    gap: 18,
    ...(Platform.OS === "web"
      ? ({
          boxShadow: "0 14px 36px rgba(10, 30, 56, 0.18)",
        } as object)
      : {}),
  },
  welcomeTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 14,
  },
  crest: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: gold,
    alignItems: "center",
    justifyContent: "center",
  },
  welcomeCopy: { flex: 1, alignItems: "flex-end" },
  badge: {
    backgroundColor: "rgba(245, 196, 81, 0.16)",
    borderWidth: 1,
    borderColor: "rgba(245, 196, 81, 0.45)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 8,
  },
  badgeText: { color: gold, fontSize: 11, fontWeight: "800" },
  welcomeTitle: { color: "#FFFFFF", fontSize: 20, fontWeight: "900", textAlign: "right", lineHeight: 30 },
  welcomeSub: { color: "#C6DBF5", fontSize: 13, lineHeight: 21, marginTop: 6, textAlign: "right" },
  featuresGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  featureTile: {
    flexGrow: 1,
    minWidth: 220,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 14,
    padding: 12,
  },
  featureIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(245, 196, 81, 0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  featureTitle: { color: "#FFFFFF", fontSize: 13, fontWeight: "800", textAlign: "right" },
  featureDesc: { color: "#AFC9E8", fontSize: 11, textAlign: "right", marginTop: 2 },
  actionsRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: gold,
    borderRadius: 13,
    paddingHorizontal: 22,
    paddingVertical: 13,
    minWidth: 230,
  },
  primaryBtnText: { color: deepNavy, fontSize: 14, fontWeight: "900" },
  errorCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FEF3F2",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#FECDCA",
    marginBottom: 14,
  },
  errorTitle: { color: "#B42318", fontSize: 14, fontWeight: "900", textAlign: "right" },
  errorText: { color: "#7A271A", fontSize: 12, textAlign: "right", marginTop: 3 },
});
