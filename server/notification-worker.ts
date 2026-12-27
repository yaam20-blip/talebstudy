import {
  claimDueNotificationEvents,
  deactivateNotificationTokens,
  deferNotificationEvent,
  enqueueDueNotificationEvents,
  getActiveNotificationTokens,
  getNotificationPreferences,
  markNotificationEvent,
  recordNotificationDelivery,
  requeueStaleNotificationEvents,
} from "./notifications-db";
import { sendExpoPushNotifications, type ExpoPushMessage } from "./push-notifications";

export async function runNotificationWorker() {
  const recovered = await requeueStaleNotificationEvents();
  const enqueued = await enqueueDueNotificationEvents();
  const events = await claimDueNotificationEvents(100);
  let sent = 0;
  let failed = 0;
  const prefsCache = new Map<string, Awaited<ReturnType<typeof getNotificationPreferences>>>();
  const devicesCache = new Map<string, Awaited<ReturnType<typeof getActiveNotificationTokens>>>();

  for (const event of events) {
    try {
      let preferences = prefsCache.get(event.recipientId);
      if (!preferences) {
        preferences = await getNotificationPreferences(event.recipientId);
        prefsCache.set(event.recipientId, preferences);
      }
      if (!preferences.enabled || isQuietHours(preferences.quietHoursStart, preferences.quietHoursEnd)) {
        await deferNotificationEvent(event.id);
        continue;
      }
      let devices = devicesCache.get(event.recipientId);
      if (!devices) {
        devices = await getActiveNotificationTokens(event.recipientId);
        devicesCache.set(event.recipientId, devices);
      }
      if (!devices.length) {
        await markNotificationEvent(event.id, "failed");
        failed += 1;
        continue;
      }

      const messages: ExpoPushMessage[] = devices.map((device) => ({
        to: device.expoPushToken,
        title: event.title,
        body: event.body,
        data: event.data ?? undefined,
      }));
      const result = await sendExpoPushNotifications(messages);
      await deactivateNotificationTokens(result.invalidTokens ?? []);
      await markNotificationEvent(event.id, result.sent > 0 ? "sent" : "failed");
      // حالة كل جهاز على حدة بدل اعتبار الجميع ناجحًا إذا نجح جهاز واحد.
      for (let i = 0; i < devices.length; i += 1) {
        const ok = result.results[i]?.ok === true;
        await recordNotificationDelivery(event.id, devices[i].id, ok ? "sent" : "failed", ok ? undefined : "expo_delivery_failed");
      }
      sent += result.sent;
      failed += result.failed;
    } catch (error) {
      // فشل حدث واحد لا يجب أن يعطّل بقية الدفعة.
      console.error("[Notifications] event failed", event.id, error instanceof Error ? error.message : error);
      failed += 1;
      await markNotificationEvent(event.id, "failed").catch(() => undefined);
    }
  }

  return { recovered, enqueued: enqueued.created, claimed: events.length, sent, failed };
}

function isQuietHours(start: string, end: string) {
  const localTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: process.env.APP_TIMEZONE ?? "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
  const [rawHour, currentMinute] = localTime.split(":").map(Number);
  const currentHour = rawHour === 24 ? 0 : rawHour;
  const current = currentHour * 60 + currentMinute;
  const [startHour, startMinute] = start.split(":").map(Number);
  const [endHour, endMinute] = end.split(":").map(Number);
  const from = startHour * 60 + startMinute;
  const to = endHour * 60 + endMinute;
  return from <= to ? current >= from && current < to : current >= from || current < to;
}
