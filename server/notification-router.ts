import { z } from "zod";

import { protectedProcedure, router } from "./_core/trpc";
import {
  ensureNotificationUser,
  getActiveNotificationTokens,
  getNotificationPreferences,
  registerNotificationDevice,
  updateNotificationPreferences,
} from "./notifications-db";
import { sendExpoPushNotifications } from "./push-notifications";

const preferencesInput = z.object({
  enabled: z.boolean(),
  minutesBeforeTask: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30), z.literal(60)]),
  dailySummaryEnabled: z.boolean(),
  dailySummaryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  quietHoursStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  quietHoursEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

function currentUser(ctx: { user: { openId: string; name: string | null; email: string | null } | null }) {
  if (!ctx.user) throw new Error("User is required");
  return ctx.user;
}

export const notificationRouter = router({
  getPreferences: protectedProcedure.query(async ({ ctx }) => {
    const user = currentUser(ctx);
    const userId = await ensureNotificationUser(user);
    return getNotificationPreferences(userId);
  }),

  updatePreferences: protectedProcedure.input(preferencesInput).mutation(async ({ ctx, input }) => {
    const user = currentUser(ctx);
    const userId = await ensureNotificationUser(user);
    return updateNotificationPreferences(userId, input);
  }),

  registerDevice: protectedProcedure.input(z.object({
    expoPushToken: z.string().regex(/^ExponentPushToken\[.+\]$/),
    platform: z.enum(["ios", "android"]),
    deviceName: z.string().max(120).optional(),
    appVersion: z.string().max(32).optional(),
  })).mutation(async ({ ctx, input }) => {
    const user = currentUser(ctx);
    const userId = await ensureNotificationUser(user);
    const deviceId = await registerNotificationDevice(userId, input);
    return { deviceId };
  }),

  sendTest: protectedProcedure.mutation(async ({ ctx }) => {
    const user = currentUser(ctx);
    const userId = await ensureNotificationUser(user);
    const devices = await getActiveNotificationTokens(userId);
    const result = await sendExpoPushNotifications(devices.map((device) => ({
      to: device.expoPushToken,
      title: "اختبار تنبيهات مذاكرتي",
      body: "تم الاتصال بخادم الإشعارات بنجاح.",
      data: { kind: "notification-test" },
    })));
    return { devices: devices.length, ...result };
  }),
});
