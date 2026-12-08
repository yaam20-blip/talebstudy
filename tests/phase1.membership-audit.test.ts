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

import { listAuditLogs } from "../server/audit-db";
import { addClassMember, importClassMembers } from "../server/membership-db";
import { createTask } from "../server/tasks-db";

const schoolId = "11111111-1111-4111-8111-111111111111";
const classId = "22222222-2222-4222-8222-222222222222";
const subjectId = "33333333-3333-4333-8333-333333333333";
const taskId = "55555555-5555-4555-8555-555555555555";
const admin = { openId: "admin-open-id" };
const teacher = { openId: "teacher-open-id" };

function poolWithQuery(...responses: unknown[]) {
  const query = vi.fn();
  for (const response of responses) query.mockResolvedValueOnce({ rows: response });
  const pool = { query };
  mocks.getNotificationPool.mockReturnValue(pool);
  return query;
}

function clientWithQuery(handler: (sql: string, params?: unknown[]) => { rows: unknown[] }) {
  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      return handler(sql, params);
    }),
    release: vi.fn(),
  };
  mocks.getNotificationPool.mockReturnValue({ connect: vi.fn().mockResolvedValue(client) });
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ensureNotificationUser.mockImplementation(async (user: { openId: string }) => `${user.openId}-db-id`);
  mocks.getRoleMemberships.mockResolvedValue([]);
});

describe("phase 1: class membership validation", () => {
  it("rejects a student who is not an active student in the school", async () => {
    poolWithQuery([{ id: "admin-membership" }], [{ id: classId }], []);

    await expect(
      addClassMember(admin, { schoolId, classId, studentOpenId: "outsider-open-id" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("adds an active school student and scopes the insert to the class", async () => {
    const query = poolWithQuery(
      [{ id: "admin-membership" }],
      [{ id: classId }],
      [{ id: "student-db-id" }],
      [{ classId, studentId: "student-db-id" }],
    );

    const result = await addClassMember(admin, { schoolId, classId, studentOpenId: "student-open-id" });

    expect(result).toMatchObject({ classId, studentId: "student-db-id", added: true });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO class_members"), [classId, "student-db-id"]);
  });

  it("imports valid students and reports rejected openIds without failing the batch", async () => {
    const query = vi.fn();
    for (const response of [[{ id: "admin-membership" }], [{ id: classId }]]) {
      query.mockResolvedValueOnce({ rows: response });
    }
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
        if (sql.includes("FROM app_users")) return { rows: [{ id: "student-db-id", openId: "student-open-id" }] };
        if (sql.includes("INSERT INTO class_members")) return { rows: [{ student_id: "student-db-id" }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    mocks.getNotificationPool.mockReturnValue({ query, connect: vi.fn().mockResolvedValue(client) });

    const result = await importClassMembers(admin, {
      schoolId,
      classId,
      openIds: ["student-open-id", "outsider-open-id"],
    });

    expect(result).toMatchObject({ added: 1, alreadyPresent: 0, rejected: ["outsider-open-id"] });
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO class_members"), [classId, ["student-db-id"]]);
    // 3 استعلامات فقط على المجمع: فحص المدير + فحص الصف + سجل التدقيق بعد COMMIT (صفر داخل المعاملة).
    expect(query).toHaveBeenCalledTimes(3);
  });
});

describe("phase 1: audit log access", () => {
  it("refuses non-admins", async () => {
    poolWithQuery([]);

    await expect(listAuditLogs(admin, { schoolId })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns rows for an active school admin", async () => {
    const query = poolWithQuery([{ id: "admin-membership" }], [{ id: "log-1", action: "task.create" }]);

    const rows = await listAuditLogs(admin, { schoolId, limit: 10 });

    expect(rows).toHaveLength(1);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("FROM audit_logs"), [schoolId, 10, 0]);
  });
});

describe("phase 1: idempotent task creation", () => {
  it("returns the existing task for a repeated idempotency key instead of creating a duplicate", async () => {
    mocks.getRoleMemberships.mockResolvedValue([{ schoolId, role: "teacher" }]);
    const client = clientWithQuery((sql) =>
      sql.includes("idempotency_key = $3") ? { rows: [{ id: taskId }] } : { rows: [] },
    );

    const result = await createTask(teacher, {
      schoolId,
      classId,
      subjectId,
      title: "واجب الرياضيات",
      type: "واجب",
      studentIds: ["student-open-id"],
      idempotencyKey: "attempt-123456",
    });

    expect(result).toMatchObject({ id: taskId });
    expect(client.query).not.toHaveBeenCalledWith(expect.stringContaining("INSERT INTO study_tasks"), expect.anything());
  });
});
