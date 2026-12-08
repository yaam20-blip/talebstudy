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

  for (const event of events) {
    const preferences = await getNotificationPreferences(event.recipientId);
    if (!preferences.enabled || isQuietHours(preferences.quietHoursStart, preferences.quietHoursEnd)) {
      await deferNotificationEvent(event.id);
      continue;
    }
    const devices = await getActiveNotificationTokens(event.recipientId);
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
    const eventStatus = result.sent > 0 ? "sent" : "failed";
    await markNotificationEvent(event.id, eventStatus);
    for (const device of devices) {
      await recordNotificationDelivery(event.id, device.id, result.sent > 0 ? "sent" : "failed", result.sent > 0 ? undefined : "expo_delivery_failed");
    }
    sent += result.sent;
    failed += result.failed;
  }

  return { recovered, enqueued: enqueued.created, claimed: events.length, sent, failed };
}

function isQuietHours(start: string, end: string) {
  const localTime = new Intl.DateTimeFormat("en-GB", { timeZone: process.env.APP_TIMEZONE ?? "Asia/Riyadh", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const [currentHour, currentMinute] = localTime.split(":").map(Number);
  const current = currentHour * 60 + currentMinute;
  const [startHour, startMinute] = start.split(":").map(Number);
  const [endHour, endMinute] = end.split(":").map(Number);
  const from = startHour * 60 + startMinute;
  const to = endHour * 60 + endMinute;
  return from <= to ? current >= from && current < to : current >= from || current < to;
}
