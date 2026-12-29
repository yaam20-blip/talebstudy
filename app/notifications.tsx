import { MaterialIcons } from "@expo/vector-icons";
import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { StudyDataStateCard } from "@/components/study-data-state";
import { DEMO_MODE } from "@/constants/app-mode";
import { useStudy } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";

const ink = "#12233B";
const muted = "#4F6075";
const sky = "#1D5FAF";
const PAGE_SIZE = 20;

export default function NotificationsInboxScreen() {
  const router = useRouter();
  const { dataState } = useStudy();
  const [page, setPage] = useState(0);
  const canQuery = !DEMO_MODE && dataState === "ready";
  if (!DEMO_MODE && dataState !== "ready" && dataState !== "loading" && dataState !== "demo") {
    return <Redirect href="/login" />;
  }

  const inboxQuery = trpc.notifications.inbox.useQuery(
    { limit: PAGE_SIZE, offset: page * PAGE_SIZE },
    { enabled: canQuery, retry: false },
  );
  const markReadMutation = trpc.notifications.markRead.useMutation();
  const markAllReadMutation = trpc.notifications.markAllRead.useMutation();
  const utils = trpc.useUtils();

  const items = inboxQuery.data?.items ?? [];
  const unreadCount = inboxQuery.data?.unreadCount ?? 0;

  const handleMarkRead = async (eventId: string, isRead: boolean) => {
    if (isRead) return;
    try {
      await markReadMutation.mutateAsync({ eventId });
      await utils.notifications.inbox.invalidate();
    } catch {
      // تجاهل الأخطاء العابرة وإبقاء الحالة الحالية كما هي.
    }
  };

  const handleMarkAllRead = async () => {
    if (!unreadCount) return;
    try {
      await markAllReadMutation.mutateAsync();
      await utils.notifications.inbox.invalidate();
    } catch {
      // تجاهل الأخطاء العابرة.
    }
  };

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "bottom", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="العودة"
          >
            <MaterialIcons name="arrow-forward" size={20} color={sky} />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>صندوق الإشعارات</Text>
            <Text style={styles.subtitle}>
              {unreadCount > 0 ? `لديك ${unreadCount} إشعارات غير مقروءة` : "جميع إشعاراتك مقروءة"}
            </Text>
          </View>
          {canQuery && unreadCount > 0 ? (
            <Pressable
              onPress={handleMarkAllRead}
              disabled={markAllReadMutation.isPending}
              style={styles.markAllBtn}
              accessibilityRole="button"
            >
              <Text style={styles.markAllText}>قراءة الكل</Text>
            </Pressable>
          ) : null}
        </View>

        {DEMO_MODE ? (
          <View style={styles.emptyCard}>
            <MaterialIcons name="notifications-none" size={32} color={sky} />
            <Text style={styles.emptyTitle}>صندوق الإشعارات السحابي</Text>
            <Text style={styles.emptyText}>
              يعرض هذا الصندوق تذكيرات المهام والملخصات اليومية عند تسجيل الدخول إلى حساب مدرسي فعلي.
            </Text>
          </View>
        ) : (
          <>
            <StudyDataStateCard dataState={dataState} />
            {canQuery ? (
              inboxQuery.isLoading ? (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyText}>جارٍ تحميل الإشعارات...</Text>
                </View>
              ) : items.length ? (
                <>
                  <View style={styles.list}>
                    {items.map((item) => (
                      <Pressable
                        key={item.id}
                        onPress={() => void handleMarkRead(item.id, item.isRead)}
                        style={[styles.card, !item.isRead && styles.unreadCard]}
                        accessibilityRole="button"
                        accessibilityLabel={`${item.title}، ${item.isRead ? "مقروء" : "غير مقروء"}`}
                      >
                        <View style={styles.cardHeader}>
                          {!item.isRead ? <View style={styles.unreadDot} accessible={false} /> : null}
                          <Text style={styles.cardTitle}>{item.title}</Text>
                        </View>
                        <Text style={styles.cardBody}>{item.body}</Text>
                        <Text style={styles.cardTime}>
                          {new Date(item.createdAt).toLocaleString("ar")}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  {page > 0 || items.length >= PAGE_SIZE ? (
                    <View style={styles.pagination}>
                      <Pressable
                        disabled={page === 0}
                        onPress={() => setPage((p) => Math.max(0, p - 1))}
                        style={[styles.pageBtn, page === 0 && styles.disabled]}
                      >
                        <Text style={styles.pageBtnText}>السابق</Text>
                      </Pressable>
                      <Text style={styles.pageLabel}>صفحة {page + 1}</Text>
                      <Pressable
                        disabled={items.length < PAGE_SIZE}
                        onPress={() => setPage((p) => p + 1)}
                        style={[styles.pageBtn, items.length < PAGE_SIZE && styles.disabled]}
                      >
                        <Text style={styles.pageBtnText}>التالي</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </>
              ) : (
                <View style={styles.emptyCard}>
                  <MaterialIcons name="notifications-none" size={32} color={sky} />
                  <Text style={styles.emptyTitle}>لا توجد إشعارات بعد</Text>
                  <Text style={styles.emptyText}>ستظهر هنا تذكيرات المهام والملخص اليومي فور وصولها.</Text>
                </View>
              )
            ) : null}
          </>
        )}
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 38, writingDirection: "rtl" },
  header: { flexDirection: "row", alignItems: "center", gap: 11, marginBottom: 20 },
  backButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  headerCopy: { flex: 1 },
  title: { color: ink, fontSize: 22, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 11, marginTop: 3, textAlign: "right" },
  markAllBtn: { backgroundColor: "#EAF3FF", borderRadius: 10, paddingHorizontal: 11, paddingVertical: 8 },
  markAllText: { color: sky, fontSize: 11, fontWeight: "800" },
  list: { gap: 10 },
  card: { backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#D7E1EC", padding: 14 },
  unreadCard: { backgroundColor: "#F2F8FF", borderColor: "#9CC7FF" },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 7 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: sky },
  cardTitle: { flex: 1, color: ink, fontSize: 14, fontWeight: "800", textAlign: "right" },
  cardBody: { color: muted, fontSize: 12, lineHeight: 19, marginTop: 5, textAlign: "right" },
  cardTime: { color: "#6A7C91", fontSize: 10, marginTop: 8, textAlign: "right" },
  emptyCard: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 28, alignItems: "center" },
  emptyTitle: { color: ink, fontSize: 15, fontWeight: "900", marginTop: 10 },
  emptyText: { color: muted, fontSize: 12, lineHeight: 19, marginTop: 6, textAlign: "center" },
  pagination: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 14 },
  pageBtn: { backgroundColor: "#EAF3FF", borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  pageBtnText: { color: sky, fontSize: 11, fontWeight: "800" },
  pageLabel: { color: muted, fontSize: 11, fontWeight: "700" },
  disabled: { opacity: 0.45 },
});
