import { MaterialIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";

const ink = "#12233B";
const muted = "#4F6075";
const sky = "#1D5FAF";

export default function PrivacyPolicyScreen() {
  const router = useRouter();

  return (
    <ScreenContainer safeAreaClassName="bg-[#F8FBFF]" edges={["top", "bottom", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/settings"))}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="العودة"
          >
            <MaterialIcons name="arrow-forward" size={20} color={sky} />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>سياسة الخصوصية</Text>
            <Text style={styles.subtitle}>تطبيق مذاكرتي اليومية (TalebStudy)</Text>
          </View>
        </View>

        <Section
          title="1. البيانات التي نجمعها"
          body="نجمع الحد الأدنى اللازم لتشغيل الخدمة التعليمية: معرّف الحساب (openId)، الاسم والبريد الإلكتروني (إن توفرا من مزود الدخول)، العضويات المدرسية والصفوف، المهام الدراسية وتقدم الإنجاز، ورمز إشعارات الجهاز (Expo Push Token) عند موافقتك على التفعيل."
        />
        <Section
          title="2. كيفية استخدام البيانات وعزل المدارس"
          body="تُستخدم بياناتك حصريًا لعرض خطط المذاكرة وإرسال التذكيرات وربط الطالب بولي أمره ومعلميه داخل مدرسته فقط. يفرض النظام عزلاً صارمًا بين المدارس على مستوى الخادم وقاعدة البيانات، ولا نبيع بياناتك أو نشاركها لأغراض إعلانية."
        />
        <Section
          title="3. الإشعارات وساعات الهدوء"
          body="يمكنك التحكم الكامل في تفعيل الإشعارات وتحديد ساعات الهدوء أو تعطيلها في أي وقت من شاشة الإعدادات. يتم إلغاء تفعيل رموز الأجهزة غير المسجلة تلقائيًا."
        />
        <Section
          title="4. حماية الجلسات والبيانات"
          body="تُنقل البيانات عبر اتصالات مشفرة، وتُحفظ الجلسات عبر كوكيز HttpOnly آمنة أو تخزين آمن على الجهاز (SecureStore). عند تسجيل الخروج يتم إبطال الجلسة فورًا في الخادم."
        />
        <Section
          title="5. حق حذف الحساب والبيانات"
          body="يمكنك حذف حسابك نهائيًا في أي وقت من شاشة «الإعدادات ← حذف الحساب نهائيًا». يؤدي ذلك إلى إبطال جلستك وحذف أجهزتك وتفضيلاتك وعضوياتك وبياناتك الشخصية فورًا."
        />
      </ScrollView>
    </ScreenContainer>
  );
}

function Section({ title, body }: { title: string; body: string }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.cardBody}>{body}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 38, writingDirection: "rtl" },
  header: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 20 },
  backButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  headerCopy: { flex: 1 },
  title: { color: ink, fontSize: 22, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 12, marginTop: 3, textAlign: "right" },
  card: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: "#D7E1EC", padding: 16, marginBottom: 12 },
  cardTitle: { color: ink, fontSize: 14, fontWeight: "900", textAlign: "right" },
  cardBody: { color: muted, fontSize: 12, lineHeight: 20, marginTop: 6, textAlign: "right" },
});
