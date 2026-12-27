import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import type { StudyDataState } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import { ROLE_PORTALS, ROLE_PORTAL_ORDER } from "@/shared/role-portals";

const navy = "#102A5C";
const deepNavy = "#0B1E42";
const sky = "#1D5FAF";
const gold = "#C69214";
const muted = "#4A586E";

export function StudyDataStateCard({ dataState }: { dataState: StudyDataState }) {
  const router = useRouter();
  const utils = trpc.useUtils();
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
        <ActivityIndicator size="small" color={sky} />
        <View style={styles.loadingCopy}>
          <Text style={styles.loadingTitle}>جارٍ تجهيز بوابتك التعليمية...</Text>
          <Text style={styles.loadingText}>نتصل الآن بخادم المدرسة لجلب بياناتك وصلاحياتك المعتمدة بأمان.</Text>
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
              تحقق من تشغيل الخادم واتصال الشبكة ثم اضغط «إعادة المحاولة».
            </Text>
          </View>
          <MaterialIcons name="cloud-off" size={26} color="#B42318" />
        </View>
      ) : null}

      {/* الترويسة الكحلية والذهبية */}
      <View style={styles.welcomeHero}>
        <View style={styles.welcomeTop}>
          <View style={styles.crest}>
            <MaterialIcons name="school" size={30} color={deepNavy} />
          </View>
          <View style={styles.welcomeCopy}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>منصة مساري التعليمي · 4 بوابات مستقلة</Text>
            </View>
            <Text style={styles.welcomeTitle}>وقتك منظم، تعلمك مستمر، ومستقبلك أوضح</Text>
            <Text style={styles.welcomeSub}>
              اختر بوابتك الخاصة أدناه لتسجيل الدخول إلى واجهتك المستقلة المصممة خصيصاً لدورك داخل المدرسة.
            </Text>
          </View>
        </View>
      </View>

      {/* شبكة البوابات الأربع المستقلة */}
      <View style={styles.portalsGrid}>
        {ROLE_PORTAL_ORDER.map((r) => {
          const p = ROLE_PORTALS[r];
          return (
            <Pressable
              key={r}
              onPress={() => router.push(`/login?portal=${r}` as Href)}
              style={({ pressed }) => [
                styles.portalCard,
                { borderTopColor: p.accent },
                pressed && { opacity: 0.9, transform: [{ scale: 0.99 }] },
              ]}
              accessibilityRole="button"
              accessibilityLabel={`الدخول إلى ${p.portalName}`}
            >
              <View style={styles.portalCardHead}>
                <View style={[styles.portalIconBox, { backgroundColor: p.accentSoft }]}>
                  <MaterialIcons
                    name={p.icon as keyof typeof MaterialIcons.glyphMap}
                    size={24}
                    color={p.accent}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.portalTitle}>{p.portalName}</Text>
                  <Text style={styles.portalTagline}>{p.tagline}</Text>
                </View>
              </View>

              <View style={styles.highlightsList}>
                {p.highlights.map((h) => (
                  <View key={h} style={styles.highlightRow}>
                    <MaterialIcons name="check-circle" size={14} color={p.accent} />
                    <Text style={styles.highlightText}>{h}</Text>
                  </View>
                ))}
              </View>

              <View style={[styles.portalEnterBtn, { backgroundColor: p.accent }]}>
                <MaterialIcons name="login" size={16} color="#FFFFFF" />
                <Text style={styles.portalEnterText}>دخول {p.portalName}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  portalWrap: { gap: 16, marginBottom: 20 },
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
    backgroundColor: deepNavy,
    borderRadius: 22,
    padding: 22,
    borderWidth: 1,
    borderColor: "rgba(245, 196, 81, 0.38)",
    ...(Platform.OS === "web"
      ? ({
          boxShadow: "0 14px 36px rgba(10, 30, 56, 0.16)",
        } as object)
      : {}),
  },
  welcomeTop: { flexDirection: "row", alignItems: "flex-start", gap: 14 },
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
  portalsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
  },
  portalCard: {
    flexGrow: 1,
    minWidth: 260,
    flexBasis: "46%",
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#DCE6F2",
    borderTopWidth: 4,
    padding: 18,
    gap: 14,
    ...(Platform.OS === "web"
      ? ({
          boxShadow: "0 8px 24px rgba(13, 39, 71, 0.06)",
        } as object)
      : {}),
  },
  portalCardHead: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  portalIconBox: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  portalTitle: { color: navy, fontSize: 16, fontWeight: "900", textAlign: "right" },
  portalTagline: { color: muted, fontSize: 12, lineHeight: 19, marginTop: 3, textAlign: "right" },
  highlightsList: { gap: 6 },
  highlightRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 7 },
  highlightText: { color: "#273B56", fontSize: 12, fontWeight: "700", textAlign: "right" },
  portalEnterBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    borderRadius: 12,
    paddingVertical: 11,
  },
  portalEnterText: { color: "#FFFFFF", fontSize: 13, fontWeight: "900" },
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
