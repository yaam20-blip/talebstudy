import * as Notifications from "expo-notifications";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import type { StudyTask } from "@/lib/study-store";

const DEFAULT_REMINDER_MINUTES = 30;
const DEFAULT_SUMMARY_HOUR = 20;
const DEFAULT_SUMMARY_MINUTE = 30;
const LOCAL_NOTIFICATIONS_ENABLED_KEY = "talebstudy-local-notifications-enabled";
const LOCAL_NOTIFICATIONS_PREFS_KEY = "talebstudy-local-notifications-prefs";

export type LocalNotificationPreferences = {
  enabled?: boolean;
  minutesBeforeTask?: number;
  dailySummaryEnabled?: boolean;
  dailySummaryTime?: string;
};

function parseSummaryTime(time?: string) {
  const match = time?.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return { hour: DEFAULT_SUMMARY_HOUR, minute: DEFAULT_SUMMARY_MINUTE };
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

async function readStoredPrefs(): Promise<LocalNotificationPreferences> {
  try {
    const raw = await AsyncStorage.getItem(LOCAL_NOTIFICATIONS_PREFS_KEY);
    return raw ? (JSON.parse(raw) as LocalNotificationPreferences) : {};
  } catch {
    return {};
  }
}

export type LocalNotificationResult =
  | { ok: true; scheduled: number }
  | { ok: false; reason: "web" | "denied" | "error"; message: string };

export function configureLocalNotifications() {
  if (Platform.OS === "web") return;

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

async function ensurePermission() {
  if (Platform.OS === "web") return false;

  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;

  const requested = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: false, allowSound: false },
  });
  return requested.granted;
}

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** يحوّل الأرقام العربية-الهندية (٠١٢…) إلى لاتينية حتى يمكن تحليلها في JavaScript. */
function normalizeDigits(value: string) {
  return value.replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC_DIGITS.indexOf(digit)));
}

export function parseArabicTime(time: string) {
  const match = normalizeDigits(time).match(/(\d{1,2}):(\d{2})\s*([صم])?/);
  if (!match) return null;

  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const period = match[3];
  if (period === "م" && hour < 12) hour += 12;
  if (period === "ص" && hour === 12) hour = 0;
  return { hour, minute };
}

function taskReminderDate(task: StudyTask, minutesBeforeTask: number) {
  const parsed = parseArabicTime(task.time);
  if (!parsed) return null;

  const base = task.dueDate ? new Date(`${task.dueDate}T00:00:00`) : new Date();
  const date = new Date(base.getFullYear(), base.getMonth(), base.getDate(), parsed.hour, parsed.minute, 0, 0);
  date.setMinutes(date.getMinutes() - minutesBeforeTask);
  return date;
}

async function scheduleTaskReminder(task: StudyTask, minutesBeforeTask: number) {
  if (task.status === "completed") return false;
  const date = taskReminderDate(task, minutesBeforeTask);
  if (!date || date.getTime() <= Date.now()) return false;

  await Notifications.scheduleNotificationAsync({
    content: {
      title: `تذكير بالمهمة: ${task.title}`,
      body: `تبقى ${minutesBeforeTask} دقيقة على موعد ${task.type} الساعة ${task.time}.`,
      data: { kind: "study-task", taskId: task.id },
      ...(Platform.OS === "android" ? { channelId: "study-reminders" } : {}),
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date,
    },
  });
  return true;
}

async function scheduleDailySummary(tasks: StudyTask[], summaryTime?: string) {
  const completed = tasks.filter((task) => task.status === "completed").length;
  const remaining = tasks.length - completed;
  const { hour, minute } = parseSummaryTime(summaryTime);

  await Notifications.scheduleNotificationAsync({
    content: {
      title: "ملخص مذاكرتك اليوم",
      body: remaining > 0
        ? `أنجزت ${completed} مهام، وتبقت ${remaining} مهام في خطتك.`
        : "أحسنت! أكملت جميع مهام خطة اليوم.",
      data: { kind: "daily-summary" },
      ...(Platform.OS === "android" ? { channelId: "study-reminders" } : {}),
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour,
      minute,
    },
  });
}

export async function scheduleTodayStudyNotifications(
  tasks: StudyTask[],
  requestPermission = true,
  prefs?: LocalNotificationPreferences,
): Promise<LocalNotificationResult> {
  if (Platform.OS === "web") {
    return { ok: false, reason: "web", message: "الإشعارات المحلية تعمل على جهاز iOS أو Android فقط." };
  }

  try {
    const mergedPrefs: LocalNotificationPreferences = prefs
      ? { ...(await readStoredPrefs()), ...prefs }
      : await readStoredPrefs();
    if (prefs) {
      await AsyncStorage.setItem(LOCAL_NOTIFICATIONS_PREFS_KEY, JSON.stringify(mergedPrefs));
    }
    if (mergedPrefs.enabled === false) {
      await cancelLocalStudyNotifications();
      return { ok: true, scheduled: 0 };
    }

    const allowed = requestPermission
      ? await ensurePermission()
      : (await Notifications.getPermissionsAsync()).granted;
    if (!allowed) {
      return { ok: false, reason: "denied", message: "لم يتم منح إذن الإشعارات." };
    }

    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("study-reminders", {
        name: "تذكيرات المذاكرة",
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0, 250],
        lightColor: "#4F9CF9",
      });
    }

    const minutesBeforeTask = mergedPrefs.minutesBeforeTask ?? DEFAULT_REMINDER_MINUTES;
    const dailySummaryEnabled = mergedPrefs.dailySummaryEnabled ?? true;

    await Notifications.cancelAllScheduledNotificationsAsync();
    const todayTasks = tasks.filter((task) => task.day === "اليوم");
    const results = await Promise.all(todayTasks.map((task) => scheduleTaskReminder(task, minutesBeforeTask)));
    if (dailySummaryEnabled) {
      await scheduleDailySummary(todayTasks, mergedPrefs.dailySummaryTime);
    }
    await AsyncStorage.setItem(LOCAL_NOTIFICATIONS_ENABLED_KEY, "true");

    return { ok: true, scheduled: results.filter(Boolean).length + (dailySummaryEnabled ? 1 : 0) };
  } catch (error) {
    console.warn("[LocalNotifications] Failed to schedule notifications", error);
    return { ok: false, reason: "error", message: "تعذر جدولة الإشعارات حاليًا." };
  }
}

export async function syncScheduledStudyNotifications(tasks: StudyTask[]) {
  if (Platform.OS === "web") return;
  try {
    const enabled = await AsyncStorage.getItem(LOCAL_NOTIFICATIONS_ENABLED_KEY);
    if (enabled === "true") {
      await scheduleTodayStudyNotifications(tasks, false);
    }
  } catch {
    // تجاهل أخطاء التخزين المحلي أثناء المزامنة الصامتة.
  }
}

export async function cancelLocalStudyNotifications() {
  if (Platform.OS !== "web") {
    await Notifications.cancelAllScheduledNotificationsAsync();
    await AsyncStorage.removeItem(LOCAL_NOTIFICATIONS_ENABLED_KEY);
  }
}
