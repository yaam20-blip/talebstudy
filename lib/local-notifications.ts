import * as Notifications from "expo-notifications";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import type { StudyTask } from "@/lib/study-store";

const REMINDER_MINUTES = 30;
const SUMMARY_HOUR = 20;
const SUMMARY_MINUTE = 30;
const LOCAL_NOTIFICATIONS_ENABLED_KEY = "talebstudy-local-notifications-enabled";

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

function parseArabicTime(time: string) {
  const match = time.match(/(\d{1,2}):(\d{2})\s*([صم])/);
  if (!match) return null;

  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const period = match[3];
  if (period === "م" && hour < 12) hour += 12;
  if (period === "ص" && hour === 12) hour = 0;
  return { hour, minute };
}

function taskReminderDate(task: StudyTask) {
  const parsed = parseArabicTime(task.time);
  if (!parsed) return null;

  const date = new Date();
  date.setHours(parsed.hour, parsed.minute, 0, 0);
  date.setMinutes(date.getMinutes() - REMINDER_MINUTES);
  return date;
}

async function scheduleTaskReminder(task: StudyTask) {
  if (task.status === "completed") return false;
  const date = taskReminderDate(task);
  if (!date || date.getTime() <= Date.now()) return false;

  await Notifications.scheduleNotificationAsync({
    content: {
      title: `تذكير بالمهمة: ${task.title}`,
      body: `تبقى 30 دقيقة على موعد ${task.type} الساعة ${task.time}.`,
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

async function scheduleDailySummary(tasks: StudyTask[]) {
  const completed = tasks.filter((task) => task.status === "completed").length;
  const remaining = tasks.length - completed;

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
      hour: SUMMARY_HOUR,
      minute: SUMMARY_MINUTE,
    },
  });
}

export async function scheduleTodayStudyNotifications(tasks: StudyTask[], requestPermission = true): Promise<LocalNotificationResult> {
  if (Platform.OS === "web") {
    return { ok: false, reason: "web", message: "الإشعارات المحلية تعمل على جهاز iOS أو Android فقط." };
  }

  try {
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

    await Notifications.cancelAllScheduledNotificationsAsync();
    const todayTasks = tasks.filter((task) => task.day === "اليوم");
    const results = await Promise.all(todayTasks.map(scheduleTaskReminder));
    await scheduleDailySummary(todayTasks);
    await AsyncStorage.setItem(LOCAL_NOTIFICATIONS_ENABLED_KEY, "true");

    return { ok: true, scheduled: results.filter(Boolean).length + 1 };
  } catch (error) {
    console.warn("[LocalNotifications] Failed to schedule notifications", error);
    return { ok: false, reason: "error", message: "تعذر جدولة الإشعارات حاليًا." };
  }
}

export async function syncScheduledStudyNotifications(tasks: StudyTask[]) {
  if (Platform.OS === "web") return;
  const enabled = await AsyncStorage.getItem(LOCAL_NOTIFICATIONS_ENABLED_KEY);
  if (enabled === "true") {
    await scheduleTodayStudyNotifications(tasks, false);
  }
}

export async function cancelLocalStudyNotifications() {
  if (Platform.OS !== "web") {
    await Notifications.cancelAllScheduledNotificationsAsync();
    await AsyncStorage.removeItem(LOCAL_NOTIFICATIONS_ENABLED_KEY);
  }
}
