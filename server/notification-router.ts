import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "./_core/trpc";
import {
  ensureNotificationUser,
  getActiveNotificationTokens,
  getNotificationPreferences,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  registerNotificationDevice,
  updateNotificationPreferences,
} from "./notifications-db";
import { sendExpoPushNotifications } from "./push-notifications";

const SEND_TEST_COOLDOWN_MS = 30_000;
const lastTestPushByUser = new Map<string, number>();

export function resetSendTestCooldown() {
  lastTestPushByUser.clear();
}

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
    expoPushToken: z.string().max(255).regex(/^Expo(nent)?PushToken\[[^\]]+\]$/),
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
    const now = Date.now();
    const lastSent = lastTestPushByUser.get(user.openId) ?? 0;
    if (now - lastSent < SEND_TEST_COOLDOWN_MS) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "يرجى الانتظار 30 ثانية قبل إرسال إشعار اختبار آخر.",
      });
    }
    if (lastTestPushByUser.size > 5_000) lastTestPushByUser.clear();
    lastTestPushByUser.set(user.openId, now);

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

  inbox: protectedProcedure
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(100).optional(),
          offset: z.number().int().min(0).max(10_000).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const user = currentUser(ctx);
      const userId = await ensureNotificationUser(user);
      return listUserNotifications(userId, input);
    }),

  markRead: protectedProcedure
    .input(z.object({ eventId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const user = currentUser(ctx);
      const userId = await ensureNotificationUser(user);
      return markNotificationRead(userId, input.eventId);
    }),

  markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
    const user = currentUser(ctx);
    const userId = await ensureNotificationUser(user);
    return markAllNotificationsRead(userId);
  }),
});
