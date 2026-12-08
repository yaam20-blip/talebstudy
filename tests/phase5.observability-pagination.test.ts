import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensureNotificationUser: vi.fn(),
  getNotificationPool: vi.fn(),
  getRoleMemberships: vi.fn(),
}));

vi.mock("../server/notifications-db", () => ({
  ensureNotificationUser: mocks.ensureNotificationUser,
  getNotificationPool: mocks.getNotificationPool,
}));
vi.mock("../server/roles-db", () => ({
  getRoleMemberships: mocks.getRoleMemberships,
}));

import { captureServerException, parseSentryDsn } from "../server/_core/observability";
import { listAuditLogs } from "../server/audit-db";
import { listSchoolMembers } from "../server/membership-db";
import { listTasksForUser } from "../server/tasks-db";

const schoolId = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.ensureNotificationUser.mockImplementation(async (user: { openId: string }) => `${user.openId}-db-id`);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("observability: Sentry DSN and structured error reporting", () => {
  it("parses standard and path-prefixed Sentry DSNs and rejects invalid values", () => {
    expect(parseSentryDsn("https://abc123@o1.ingest.sentry.io/456")).toEqual({
      endpoint: "https://o1.ingest.sentry.io/api/456/store/",
      publicKey: "abc123",
      projectId: "456",
    });
    expect(parseSentryDsn("https://key@sentry.example.com/sub/99")).toEqual({
      endpoint: "https://sentry.example.com/sub/api/99/store/",
      publicKey: "key",
      projectId: "99",
    });
    expect(parseSentryDsn("")).toBeNull();
    expect(parseSentryDsn("not-a-dsn")).toBeNull();
  });

  it("sends a Sentry event when SENTRY_DSN is set and safely no-ops when unset", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    await expect(captureServerException(new Error("local-only"))).resolves.toBe(false);

    vi.stubEnv("SENTRY_DSN", "https://pub123@o1.ingest.sentry.io/789");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    const sent = await captureServerException(new Error("boom"), { requestId: "req-1", path: "/api/trpc/tasks.create" });
    expect(sent).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://o1.ingest.sentry.io/api/789/store/",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "x-sentry-auth": expect.stringContaining("sentry_key=pub123"),
        }),
      }),
    );
  });
});

describe("pagination: SQL limit/offset clamping", () => {
  it("passes bounded limit and offset for listSchoolMembers and listAuditLogs", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: "admin" }] })
      .mockResolvedValueOnce({ rows: [] });
    mocks.getNotificationPool.mockReturnValue({ query });

    await listSchoolMembers({ openId: "admin" }, schoolId, { limit: 999, offset: 40 });
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining("LIMIT $2 OFFSET $3"),
      [schoolId, 200, 40],
    );

    const auditQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] })
      .mockResolvedValueOnce({ rows: [] });
    mocks.getNotificationPool.mockReturnValue({ query: auditQuery });

    await listAuditLogs({ openId: "admin" }, { schoolId, limit: 25, offset: 50 });
    expect(auditQuery).toHaveBeenLastCalledWith(
      expect.stringContaining("LIMIT $2 OFFSET $3"),
      [schoolId, 25, 50],
    );
  });

  it("applies pagination to listTasksForUser", async () => {
    mocks.getRoleMemberships.mockResolvedValue([{ schoolId, role: "student" }]);
    const query = vi.fn().mockResolvedValue({ rows: [] });
    mocks.getNotificationPool.mockReturnValue({ query });

    await listTasksForUser({ openId: "student-1" }, schoolId, "student", { limit: 20, offset: 20 });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("LIMIT $3 OFFSET $4"),
      ["student-1-db-id", [schoolId], 20, 20],
    );
  });
});
