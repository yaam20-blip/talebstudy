import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensureNotificationUser: vi.fn(),
  getNotificationPool: vi.fn(),
  getRoleMemberships: vi.fn(),
  claimDueNotificationEvents: vi.fn(),
  requeueStaleNotificationEvents: vi.fn(),
  enqueueDueNotificationEvents: vi.fn(),
  getNotificationPreferences: vi.fn(),
  getActiveNotificationTokens: vi.fn(),
  deactivateNotificationTokens: vi.fn(),
  markNotificationEvent: vi.fn(),
  deferNotificationEvent: vi.fn(),
  recordNotificationDelivery: vi.fn(),
  sendExpoPushNotifications: vi.fn(),
}));

vi.mock("../server/notifications-db", () => ({
  ensureNotificationUser: mocks.ensureNotificationUser,
  getNotificationPool: mocks.getNotificationPool,
  claimDueNotificationEvents: mocks.claimDueNotificationEvents,
  requeueStaleNotificationEvents: mocks.requeueStaleNotificationEvents,
  enqueueDueNotificationEvents: mocks.enqueueDueNotificationEvents,
  getNotificationPreferences: mocks.getNotificationPreferences,
  getActiveNotificationTokens: mocks.getActiveNotificationTokens,
  deactivateNotificationTokens: mocks.deactivateNotificationTokens,
  markNotificationEvent: mocks.markNotificationEvent,
  deferNotificationEvent: mocks.deferNotificationEvent,
  recordNotificationDelivery: mocks.recordNotificationDelivery,
}));
vi.mock("../server/roles-db", () => ({ getRoleMemberships: mocks.getRoleMemberships }));
vi.mock("../server/push-notifications", () => ({ sendExpoPushNotifications: mocks.sendExpoPushNotifications }));

import { writeAuditLog } from "../server/audit-db";
import { runNotificationWorker } from "../server/notification-worker";
import { createTask } from "../server/tasks-db";

const schoolId = "11111111-1111-4111-8111-111111111111";
const classId = "22222222-2222-4222-8222-222222222222";
const subjectId = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.ensureNotificationUser.mockImplementation(async (user: { openId: string }) => `${user.openId}-db-id`);
});

describe("phase 2: audit log inside transactions", () => {
  it("uses a savepoint and rolls back to it when the audit insert fails", async () => {
    const calls: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        calls.push(sql.trim().split("\n")[0]);
        if (sql.includes("INSERT INTO audit_logs")) throw new Error("audit failure");
        return { rows: [] };
      }),
    };

    await expect(writeAuditLog({ actorOpenId: "a", action: "x" }, client)).resolves.toBeUndefined();
    expect(calls).toContain("SAVEPOINT audit_log_write");
    expect(calls).toContain("ROLLBACK TO SAVEPOINT audit_log_write");
    expect(calls).not.toContain("RELEASE SAVEPOINT audit_log_write");
  });
});

describe("phase 2: bulk task assignment", () => {
  it("rejects when any student is outside the school using a single validation query", async () => {
    mocks.getRoleMemberships.mockResolvedValue([{ schoolId, role: "teacher" }]);
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("FROM teaching_assignments")) return { rows: [{ "?column?": 1 }] };
        if (sql.includes("FROM classes")) return { rows: [{ "?column?": 1 }] };
        if (sql.includes("FROM subjects")) return { rows: [{ "?column?": 1 }] };
        if (sql.includes("INSERT INTO study_tasks")) return { rows: [{ id: "task-1" }] };
        if (sql.includes("FROM app_users")) return { rows: [{ id: "s1" }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    mocks.getNotificationPool.mockReturnValue({ connect: vi.fn().mockResolvedValue(client) });

    await expect(
      createTask({ openId: "teacher" }, {
        schoolId, classId, subjectId, title: "واجب", type: "واجب",
        studentIds: ["s1-open", "s2-open"],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const studentLookups = client.query.mock.calls.filter(([sql]) => String(sql).includes("FROM app_users"));
    expect(studentLookups).toHaveLength(1);
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });
});

describe("phase 2: notification worker", () => {
  const baseEvent = { title: "t", body: "b", data: null };

  beforeEach(() => {
    mocks.requeueStaleNotificationEvents.mockResolvedValue(0);
    mocks.enqueueDueNotificationEvents.mockResolvedValue({ created: 0 });
    mocks.getNotificationPreferences.mockResolvedValue({
      enabled: true, quietHoursStart: "00:00", quietHoursEnd: "00:00",
    });
  });

  it("isolates a failing event so the rest of the batch is still processed", async () => {
    mocks.claimDueNotificationEvents.mockResolvedValue([
      { id: "e1", recipientId: "u1", ...baseEvent },
      { id: "e2", recipientId: "u2", ...baseEvent },
    ]);
    mocks.getActiveNotificationTokens
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce([{ id: "d2", expoPushToken: "ExponentPushToken[b]" }]);
    mocks.sendExpoPushNotifications.mockResolvedValue({
      sent: 1, failed: 0, invalidTokens: [], results: [{ ok: true }],
    });
    mocks.markNotificationEvent.mockResolvedValue(undefined);

    const summary = await runNotificationWorker();

    expect(summary).toMatchObject({ claimed: 2, sent: 1, failed: 1 });
    expect(mocks.markNotificationEvent).toHaveBeenCalledWith("e1", "failed");
    expect(mocks.markNotificationEvent).toHaveBeenCalledWith("e2", "sent");
  });

  it("records delivery status per device instead of marking all devices as sent", async () => {
    mocks.claimDueNotificationEvents.mockResolvedValue([{ id: "e1", recipientId: "u1", ...baseEvent }]);
    mocks.getActiveNotificationTokens.mockResolvedValue([
      { id: "d1", expoPushToken: "ExponentPushToken[a]" },
      { id: "d2", expoPushToken: "ExponentPushToken[b]" },
    ]);
    mocks.sendExpoPushNotifications.mockResolvedValue({
      sent: 1, failed: 1, invalidTokens: ["ExponentPushToken[b]"],
      results: [{ ok: true }, { ok: false, invalidToken: true }],
    });

    await runNotificationWorker();

    expect(mocks.recordNotificationDelivery).toHaveBeenCalledWith("e1", "d1", "sent", undefined);
    expect(mocks.recordNotificationDelivery).toHaveBeenCalledWith("e1", "d2", "failed", "expo_delivery_failed");
    expect(mocks.deactivateNotificationTokens).toHaveBeenCalledWith(["ExponentPushToken[b]"]);
  });
});
