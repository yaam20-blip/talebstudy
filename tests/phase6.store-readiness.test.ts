import { beforeEach, describe, expect, it, vi } from "vitest";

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

import { deleteUserAccount, hashSessionToken, isSessionRevoked, revokeSessionToken } from "../server/db";
import { deleteTask, updateTask } from "../server/tasks-db";

const schoolId = "11111111-1111-4111-8111-111111111111";
const taskId = "55555555-5555-4555-8555-555555555555";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ensureNotificationUser.mockImplementation(async (user: { openId: string }) => `${user.openId}-db-id`);
  mocks.getRoleMemberships.mockResolvedValue([]);
});

describe("phase 6: session revocation & account deletion", () => {
  it("hashes session tokens and records/checks revocation", async () => {
    const token = "eyJhbGciOiJIUzI1NiJ9.sample.sig";
    const expectedHash = hashSessionToken(token);
    expect(expectedHash).toHaveLength(64);

    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] });
    mocks.getNotificationPool.mockReturnValue({ query });

    const exp = new Date(Date.now() + 60_000);
    await revokeSessionToken(token, "user-1", exp);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO revoked_sessions"), [
      expectedHash,
      "user-1",
      exp,
    ]);

    await expect(isSessionRevoked(token)).resolves.toBe(true);
  });

  it("refuses account deletion when user is the sole active admin of a school with active members", async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("FROM app_users WHERE open_id")) return { rows: [{ id: "admin-uuid" }] };
        if (sql.includes("school_admin")) return { rows: [{ schoolId }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    mocks.getNotificationPool.mockReturnValue({ connect: vi.fn().mockResolvedValue(client) });

    await expect(deleteUserAccount("sole-admin")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });

  it("anonymizes user account when they authored school tasks, and hard-deletes otherwise", async () => {
    const makeClient = (authoredCount: number) => ({
      query: vi.fn(async (sql: string) => {
        if (sql.includes("FROM app_users WHERE open_id")) return { rows: [{ id: "user-uuid" }] };
        if (sql.includes("FROM study_tasks WHERE created_by")) return { rows: [{ count: authoredCount }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    });

    const anonymizeClient = makeClient(3);
    mocks.getNotificationPool.mockReturnValue({ connect: vi.fn().mockResolvedValue(anonymizeClient) });
    await expect(deleteUserAccount("teacher-1")).resolves.toEqual({ deleted: true, mode: "anonymized" });
    expect(anonymizeClient.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE app_users"),
      ["user-uuid", "deleted:user-uuid"],
    );

    const hardDeleteClient = makeClient(0);
    mocks.getNotificationPool.mockReturnValue({ connect: vi.fn().mockResolvedValue(hardDeleteClient) });
    await expect(deleteUserAccount("student-1")).resolves.toEqual({ deleted: true, mode: "hard" });
    expect(hardDeleteClient.query).toHaveBeenCalledWith(
      expect.stringContaining("DELETE FROM app_users WHERE id = $1"),
      ["user-uuid"],
    );
  });
});

describe("phase 6: teacher/admin task update and delete", () => {
  it("forbids an unrelated user from updating or deleting a task", async () => {
    mocks.getRoleMemberships.mockResolvedValue([{ schoolId, role: "teacher" }]);
    const query = vi.fn().mockResolvedValue({
      rows: [{ id: taskId, schoolId, createdBy: "other-teacher-db-id", title: "واجب", type: "واجب" }],
    });
    mocks.getNotificationPool.mockReturnValue({ query });

    await expect(updateTask({ openId: "intruder" }, { taskId, title: "معدل" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(deleteTask({ openId: "intruder" }, { taskId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("allows the creator teacher to update and delete their own task", async () => {
    mocks.getRoleMemberships.mockResolvedValue([{ schoolId, role: "teacher" }]);
    const taskRow = { id: taskId, schoolId, createdBy: "teacher-1-db-id", title: "واجب قديم", type: "واجب" };
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [taskRow] })
      .mockResolvedValueOnce({ rows: [{ ...taskRow, title: "واجب جديد" }] })
      .mockResolvedValueOnce({ rows: [] }) // audit
      .mockResolvedValueOnce({ rows: [taskRow] })
      .mockResolvedValueOnce({ rows: [{ id: taskId }] })
      .mockResolvedValueOnce({ rows: [] }); // audit
    mocks.getNotificationPool.mockReturnValue({ query });

    const updated = await updateTask({ openId: "teacher-1" }, { taskId, title: "واجب جديد" });
    expect(updated).toMatchObject({ id: taskId, title: "واجب جديد" });

    const deleted = await deleteTask({ openId: "teacher-1" }, { taskId });
    expect(deleted).toEqual({ id: taskId, deleted: true });
  });
});
