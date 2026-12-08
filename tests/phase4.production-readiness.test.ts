import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensureNotificationUser: vi.fn(),
  getNotificationPool: vi.fn(),
  getActiveNotificationTokens: vi.fn(),
  registerNotificationDevice: vi.fn(),
  getNotificationPreferences: vi.fn(),
  updateNotificationPreferences: vi.fn(),
  sendExpoPushNotifications: vi.fn(),
}));

vi.mock("../server/notifications-db", () => ({
  ensureNotificationUser: mocks.ensureNotificationUser,
  getNotificationPool: mocks.getNotificationPool,
  getActiveNotificationTokens: mocks.getActiveNotificationTokens,
  registerNotificationDevice: mocks.registerNotificationDevice,
  getNotificationPreferences: mocks.getNotificationPreferences,
  updateNotificationPreferences: mocks.updateNotificationPreferences,
}));
vi.mock("../server/push-notifications", () => ({
  sendExpoPushNotifications: mocks.sendExpoPushNotifications,
}));

import type { TrpcContext } from "../server/_core/context";
import { setMembershipActive } from "../server/membership-db";
import { notificationRouter, resetSendTestCooldown } from "../server/notification-router";
import { createSchoolClass, createSchoolSubject } from "../server/school-db";

const schoolId = "11111111-1111-4111-8111-111111111111";
const membershipId = "22222222-2222-4222-8222-222222222222";

function authedContext(openId = "user-1"): TrpcContext {
  const now = new Date();
  return {
    user: {
      id: "00000000-0000-4000-8000-000000000001",
      openId,
      name: "مستخدم اختبار",
      email: "user@example.com",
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
  resetSendTestCooldown();
  mocks.ensureNotificationUser.mockImplementation(async (user: { openId: string }) => `${user.openId}-db-id`);
});

describe("phase 4: notification router hardening", () => {
  it("accepts both ExponentPushToken and ExpoPushToken formats", async () => {
    mocks.registerNotificationDevice.mockResolvedValue("device-1");
    const caller = notificationRouter.createCaller(authedContext());

    await expect(
      caller.registerDevice({ expoPushToken: "ExponentPushToken[abc123]", platform: "ios" }),
    ).resolves.toEqual({ deviceId: "device-1" });

    await expect(
      caller.registerDevice({ expoPushToken: "ExpoPushToken[xyz789]", platform: "android" }),
    ).resolves.toEqual({ deviceId: "device-1" });
  });

  it("rate-limits repeated sendTest calls from the same user", async () => {
    mocks.getActiveNotificationTokens.mockResolvedValue([]);
    mocks.sendExpoPushNotifications.mockResolvedValue({ sent: 0, failed: 0, invalidTokens: [], results: [] });
    const caller = notificationRouter.createCaller(authedContext("rate-limited-user"));

    await expect(caller.sendTest()).resolves.toMatchObject({ devices: 0, sent: 0 });
    await expect(caller.sendTest()).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });
});

describe("phase 4: school & membership integrity", () => {
  it("maps duplicate class/subject names (23505) to CONFLICT", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ membershipId, schoolId, schoolName: "المدرسة" }] })
      .mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
    mocks.getNotificationPool.mockReturnValue({ query });

    await expect(createSchoolClass({ openId: "admin" }, { schoolId, name: "الأول أ" })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    const subjectQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ membershipId, schoolId, schoolName: "المدرسة" }] })
      .mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
    mocks.getNotificationPool.mockReturnValue({ query: subjectQuery });

    await expect(createSchoolSubject({ openId: "admin" }, { schoolId, name: "الرياضيات" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("refuses to deactivate the last active school_admin", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: membershipId }] })
      .mockResolvedValueOnce({ rows: [{ isLastAdmin: true }] });
    mocks.getNotificationPool.mockReturnValue({ query });

    await expect(
      setMembershipActive({ openId: "admin" }, { schoolId, membershipId, active: false }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
