import { MaterialIcons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { AdminPanel, DataStateCard, ParentPanel } from "@/components/home/home-shared";
import { navy, skyText, styles } from "@/components/home/home-styles";
import { StudentPanel } from "@/components/home/student-panel";
import { TeacherPanel } from "@/components/home/teacher-panel";
import { ScreenContainer } from "@/components/screen-container";
import { StudentOfflinePackCard } from "@/components/student-focus-widgets";
import { StudyDataStateCard } from "@/components/study-data-state";
import { TeacherSmartDashboard } from "@/components/teacher-smart-dashboard";
import { DEMO_MODE } from "@/constants/app-mode";
import { scheduleTodayStudyNotifications } from "@/lib/local-notifications";
import { loadOfflineStudyPack, type OfflineStudyPack } from "@/lib/offline-study-pack";
import { useStudy, type TaskType, type UserRole } from "@/lib/study-store";
import { trpc } from "@/lib/trpc";
import { CLASS_SECTIONS, SCHOOL_GRADE_LEVELS, formatClassDisplayName } from "@/shared/learning";
import { ROLE_PORTALS } from "@/shared/role-portals";

const allRoles: UserRole[] = ["student", "teacher", "parent", "admin"];

const emptySubscribe = () => () => {};

const arabicDateFormatter = new Intl.DateTimeFormat("ar-SA", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export default function HomeScreen() {
  const router = useRouter();
  const { tasks, subjects, role, setRole, getSubject, toggleTask, logTaskMinutes, addTask, rescheduleDemoTask, dataState } = useStudy();
  const [cachedOfflinePack, setCachedOfflinePack] = useState<OfflineStudyPack | null>(null);

  useEffect(() => {
    let active = true;
    void loadOfflineStudyPack().then((pack) => {
      if (active && pack) setCachedOfflinePack(pack);
    });
    return () => {
      active = false;
    };
  }, [dataState]);
  const meQuery = trpc.auth.me.useQuery(undefined, { enabled: !DEMO_MODE, retry: false });
  const roleProfile = trpc.roles.profile.useQuery(undefined, { enabled: !DEMO_MODE && (dataState === "ready" || dataState === "loading"), retry: false });
  const studentSummary = trpc.learning.studentSummary.useQuery(undefined, {
    enabled: !DEMO_MODE && dataState === "ready" && role === "student",
    retry: false,
  });
  const inboxQuery = trpc.notifications.inbox.useQuery(
    { limit: 1, offset: 0 },
    { enabled: !DEMO_MODE && dataState === "ready", retry: false },
  );
  const unreadCount = inboxQuery.data?.unreadCount ?? 0;
  // لا نمنح أدوارًا عند فشل الاستعلام: في الإنتاج تظهر الأدوار المصرح بها فقط.
  const availableRoles = useMemo<UserRole[]>(() => roleProfile.data?.roles ?? (DEMO_MODE ? allRoles : []), [roleProfile.data?.roles]);
  const [newTitle, setNewTitle] = useState("");
  const [newType, setNewType] = useState<TaskType>("درس");
  const [demoSubjectId, setDemoSubjectId] = useState<string>("math");
  const [demoGrade, setDemoGrade] = useState<string>(SCHOOL_GRADE_LEVELS[0].label);
  const [demoSection, setDemoSection] = useState<string>(CLASS_SECTIONS[0]);
  const [unitNumber, setUnitNumber] = useState("");
  const [lessonNumber, setLessonNumber] = useState("");
  const [lessonTitle, setLessonTitle] = useState("");
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationMessage, setNotificationMessage] = useState("فعّلها ليصلك تذكير قبل كل مهمة وملخص مسائي.");
  const todayTasks = tasks.filter((task) => task.day === "اليوم");
  const completed = todayTasks.filter((task) => task.status === "completed").length;
  const progress = todayTasks.length ? Math.round((completed / todayTasks.length) * 100) : 0;
  // useSyncExternalStore يمنع تعارض hydration في التصدير الثابت (React #418) دون setState داخل effect.
  const isClient = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const { todayLabel, greeting } = useMemo(() => {
    if (!isClient) return { todayLabel: "", greeting: "أهلًا بك" };
    const now = new Date();
    const hour = now.getHours();
    return {
      todayLabel: arabicDateFormatter.format(now),
      greeting: hour < 12 ? "صباح الخير" : hour < 17 ? "مساء الخير" : "مساء هادئ",
    };
  }, [isClient]);

  useEffect(() => {
    const activeRole = roleProfile.data?.activeRole;
    if (!activeRole || !availableRoles.length) return;
    if (!availableRoles.includes(role)) {
      setRole(activeRole);
    }
  }, [availableRoles, role, roleProfile.data?.activeRole, setRole]);

  const submitTask = () => {
    const resolvedTitle = newTitle.trim() || lessonTitle.trim();
    if (!resolvedTitle) return;
    addTask({
      title: resolvedTitle,
      type: newType,
      subjectId: demoSubjectId || subjects[0]?.id || "math",
      unitNumber: unitNumber.trim() || null,
      lessonNumber: lessonNumber.trim() || null,
      lessonTitle: lessonTitle.trim() || null,
      classLabel: formatClassDisplayName(demoGrade, demoSection),
    });
    setNewTitle("");
    setUnitNumber("");
    setLessonNumber("");
    setLessonTitle("");
  };

  const enableNotifications = async () => {
    setNotificationBusy(true);
    const result = await scheduleTodayStudyNotifications(tasks);
    setNotificationBusy(false);
    if (result.ok) {
      setNotificationsEnabled(true);
      setNotificationMessage(`تم تفعيل ${result.scheduled} تنبيهات لخطة اليوم.`);
    } else {
      setNotificationMessage(result.message);
    }
  };

  const activePortal = ROLE_PORTALS[role] ?? ROLE_PORTALS.student;
  const isAuthenticatedView = (dataState === "demo" || dataState === "ready") && availableRoles.includes(role);

  return (
    <ScreenContainer safeAreaClassName="bg-[#F2F6FC]" edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {isAuthenticatedView ? (
          <View style={[styles.headerRow, { backgroundColor: "#FFFFFF", borderRadius: 18, padding: 14, borderWidth: 1, borderColor: "#DCE6F2", borderRightWidth: 4, borderRightColor: activePortal.accent }]}>
            <View style={[styles.avatar, { backgroundColor: activePortal.accent }]} accessible={false}>
              <MaterialIcons name={activePortal.icon as keyof typeof MaterialIcons.glyphMap} size={22} color="#FFFFFF" />
            </View>
            <View style={styles.headerCopy}>
              <Text style={[styles.portalTagLabel, { color: activePortal.accentText }]}>
                {activePortal.portalName}
              </Text>
              <Text style={styles.greeting}>
                {greeting}، {meQuery.data?.name || activePortal.shortName}
              </Text>
              <Text style={styles.date}>
                {role === "student" && studentSummary.data?.classInfo
                  ? `${studentSummary.data.classInfo.className}${studentSummary.data.classInfo.section ? ` (${studentSummary.data.classInfo.section})` : ""} · ${todayLabel}`
                  : `${activePortal.homeSubtitle} · ${todayLabel}`}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Pressable
                onPress={() => router.push("/settings" as Href)}
                style={styles.bell}
                accessibilityRole="button"
                accessibilityLabel="فتح الإعدادات والحساب"
              >
                <MaterialIcons name="settings" size={21} color={navy} />
              </Pressable>
              <Pressable
                onPress={() => router.push("/notifications" as Href)}
                style={styles.bell}
                accessibilityRole="button"
                accessibilityLabel={unreadCount > 0 ? `صندوق الإشعارات، ${unreadCount} غير مقروءة` : "فتح صندوق الإشعارات"}
              >
                <MaterialIcons name={notificationsEnabled || unreadCount > 0 ? "notifications-active" : "notifications-none"} size={23} color={navy} />
                {unreadCount > 0 ? (
                  <View style={styles.bellBadge} accessible={false}>
                    <Text style={styles.bellBadgeText}>{unreadCount > 9 ? "9+" : unreadCount}</Text>
                  </View>
                ) : null}
              </Pressable>
            </View>
          </View>
        ) : null}

        {isAuthenticatedView && availableRoles.length > 1 ? (
          <>
            <Text style={styles.roleCaption}>{DEMO_MODE ? "وضع المعاينة: اختر البوابة المستقلة" : "تبديل البوابة المصرح بها"}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.roleList} accessibilityRole="tablist">
              {availableRoles.map((item) => {
                const p = ROLE_PORTALS[item];
                const active = role === item;
                return (
                  <Pressable
                    key={item}
                    onPress={() => setRole(item)}
                    accessibilityRole="tab"
                    accessibilityLabel={`عرض ${p.portalName}`}
                    accessibilityState={{ selected: active }}
                    accessibilityHint="يبدّل البوابة المعروضة حسب الصلاحية"
                    style={[styles.roleChip, active && { backgroundColor: p.accent, borderColor: p.accent }]}
                  >
                    <Text style={[styles.roleText, active && styles.roleTextActive]}>{p.portalName}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </>
        ) : null}

        {isAuthenticatedView && role === "student" && !notificationsEnabled ? (
          <View style={styles.notificationCard}>
            <View style={styles.notificationIcon}><MaterialIcons name="notifications-none" size={22} color={skyText} /></View>
            <View style={styles.notificationCopy}><Text style={styles.notificationTitle}>التنبيهات اليومية</Text><Text style={styles.notificationText}>{notificationMessage}</Text></View>
            <Pressable disabled={notificationBusy} onPress={enableNotifications} style={styles.notificationButton}><Text style={styles.notificationButtonText}>{notificationBusy ? "جارٍ..." : "تفعيل"}</Text></Pressable>
          </View>
        ) : null}

        <StudyDataStateCard dataState={dataState} />
        {dataState === "error" && cachedOfflinePack ? (
          <StudentOfflinePackCard pack={cachedOfflinePack} isOfflineMode={true} />
        ) : null}
        {dataState === "ready" && !availableRoles.length && (
          <DataStateCard
            title="انضم إلى مدرستك عبر رمز الدعوة"
            text="حسابك مسجل بنجاح. أدخل رمز الدعوة المرسل من إدارة مدرستك في صفحة الإعدادات لتفعيل بوابتك."
            actionLabel="الانتقال إلى الإعدادات لإدخال رمز الدعوة"
            onAction={() => router.push("/settings" as Href)}
          />
        )}
        {isAuthenticatedView && <>
        {role === "student" && <StudentPanel allTasks={tasks} subjects={subjects} getSubject={getSubject} toggleTask={toggleTask} logTaskMinutes={logTaskMinutes} rescheduleDemoTask={rescheduleDemoTask} />}
        {role === "teacher" &&
          (!DEMO_MODE ? (
            <TeacherSmartDashboard tasks={tasks} subjects={subjects} getSubject={getSubject} />
          ) : (
            <TeacherPanel
              tasks={tasks}
              subjects={subjects}
              getSubject={getSubject}
              newTitle={newTitle}
              setNewTitle={setNewTitle}
              newType={newType}
              setNewType={setNewType}
              demoSubjectId={demoSubjectId}
              setDemoSubjectId={setDemoSubjectId}
              demoGrade={demoGrade}
              setDemoGrade={setDemoGrade}
              demoSection={demoSection}
              setDemoSection={setDemoSection}
              unitNumber={unitNumber}
              setUnitNumber={setUnitNumber}
              lessonNumber={lessonNumber}
              setLessonNumber={setLessonNumber}
              lessonTitle={lessonTitle}
              setLessonTitle={setLessonTitle}
              submitTask={submitTask}
            />
          ))}
        {role === "parent" && <ParentPanel tasks={tasks} todayTasks={todayTasks} progress={progress} />}
        {role === "admin" && <AdminPanel tasks={tasks} todayTasks={todayTasks} />}
        </>}
      </ScrollView>
    </ScreenContainer>
  );
}

