import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensureNotificationUser: vi.fn(),
  getActiveNotificationTokens: vi.fn(),
  getNotificationPreferences: vi.fn(),
  registerNotificationDevice: vi.fn(),
  updateNotificationPreferences: vi.fn(),
  listUserNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
  sendExpoPushNotifications: vi.fn(),
}));

vi.mock("../server/notifications-db", () => ({
  ensureNotificationUser: mocks.ensureNotificationUser,
  getActiveNotificationTokens: mocks.getActiveNotificationTokens,
  getNotificationPreferences: mocks.getNotificationPreferences,
  registerNotificationDevice: mocks.registerNotificationDevice,
  updateNotificationPreferences: mocks.updateNotificationPreferences,
  listUserNotifications: mocks.listUserNotifications,
  markNotificationRead: mocks.markNotificationRead,
  markAllNotificationsRead: mocks.markAllNotificationsRead,
}));
vi.mock("../server/push-notifications", () => ({
  sendExpoPushNotifications: mocks.sendExpoPushNotifications,
}));

import type { TrpcContext } from "../server/_core/context";
import { isValidCronSecret } from "../server/_core/cron-auth";
import { notificationRouter } from "../server/notification-router";

const eventId = "55555555-5555-4555-8555-555555555555";

function authedContext(openId = "user-inbox-1"): TrpcContext {
  const now = new Date();
  return {
    user: {
      id: "00000000-0000-4000-8000-000000000001",
      openId,
      name: "طالب",
      email: "student@example.com",
      loginMethod: "manus",
      role: "user",
      createdAt: now,
      updatedAt: now,
      lastSignedIn: now,
    },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ensureNotificationUser.mockImplementation(async (user: { openId: string }) => `${user.openId}-db-id`);
});

describe("phase 7: CRON_SECRET verification", () => {
  const strongSecret = "cron-secret-value-at-least-24-chars";

  it("accepts a matching strong Bearer CRON_SECRET", () => {
    expect(isValidCronSecret(`Bearer ${strongSecret}`, strongSecret)).toBe(true);
  });

  it("rejects short, missing, or mismatched CRON_SECRET values", () => {
    expect(isValidCronSecret("Bearer short", "short")).toBe(false);
    expect(isValidCronSecret(undefined, strongSecret)).toBe(false);
    expect(isValidCronSecret(strongSecret, strongSecret)).toBe(false);
    expect(isValidCronSecret("Bearer wrong-secret-value-at-least-24", strongSecret)).toBe(false);
  });
});

describe("phase 7: in-app notification inbox", () => {
  it("lists inbox items with unreadCount and scopes markRead/markAllRead to the current user", async () => {
    mocks.listUserNotifications.mockResolvedValue({
      items: [{ id: eventId, type: "task-reminder", title: "تذكير", body: "نص", data: null, status: "sent", isRead: false, createdAt: new Date().toISOString(), sentAt: null }],
      unreadCount: 1,
    });
    mocks.markNotificationRead.mockResolvedValue({ updated: true });
    mocks.markAllNotificationsRead.mockResolvedValue({ updatedCount: 3 });

    const caller = notificationRouter.createCaller(authedContext("student-42"));

    const inbox = await caller.inbox({ limit: 20, offset: 0 });
    expect(inbox.unreadCount).toBe(1);
    expect(mocks.listUserNotifications).toHaveBeenCalledWith("student-42-db-id", { limit: 20, offset: 0 });

    await expect(caller.markRead({ eventId })).resolves.toEqual({ updated: true });
    expect(mocks.markNotificationRead).toHaveBeenCalledWith("student-42-db-id", eventId);

    await expect(caller.markAllRead()).resolves.toEqual({ updatedCount: 3 });
    expect(mocks.markAllNotificationsRead).toHaveBeenCalledWith("student-42-db-id");
  });
});
