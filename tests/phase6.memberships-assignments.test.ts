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

import {
  createParentLink,
  listTeachingAssignments,
  setTeachingAssignmentActive,
  upsertSchoolMembership,
  upsertTeachingAssignment,
} from "../server/membership-db";
import { createTask, updateTaskProgress } from "../server/tasks-db";

const schoolId = "11111111-1111-4111-8111-111111111111";
const classId = "22222222-2222-4222-8222-222222222222";
const subjectId = "33333333-3333-4333-8333-333333333333";
const assignmentId = "44444444-4444-4444-8444-444444444444";
const taskId = "55555555-5555-4555-8555-555555555555";
const admin = { openId: "admin-open-id", name: "مدير المدرسة" };
const teacher = { openId: "teacher-open-id", name: "المعلم" };
const student = { openId: "student-open-id", name: "الطالب" };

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

describe("phase 6: memberships and teaching assignments", () => {
  it("allows a school admin to upsert a membership", async () => {
    const query = poolWithQuery([{ id: "admin-membership" }], [{ membershipId: "membership-1", role: "teacher", active: true }]);
    const result = await upsertSchoolMembership(admin, { schoolId, openId: teacher.openId, name: teacher.name, role: "teacher" });

    expect(result).toMatchObject({ membershipId: "membership-1", role: "teacher", active: true });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO school_memberships"), [schoolId, `${teacher.openId}-db-id`, "teacher"]);
  });

  it("rejects parent/student links when either membership is inactive", async () => {
    poolWithQuery([{ id: "admin-membership" }], [{ parentId: null, studentId: "student-db-id" }]);

    await expect(createParentLink(admin, {
      schoolId,
      parentOpenId: "parent-open-id",
      studentOpenId: student.openId,
      relationship: "الأب",
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects an assignment when the teacher is not an active school teacher", async () => {
    poolWithQuery([{ id: "admin-membership" }], []);

    await expect(upsertTeachingAssignment(admin, {
      schoolId,
      teacherOpenId: teacher.openId,
      classId,
      subjectId,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("lists and disables only assignments belonging to the admin school", async () => {
    const query = poolWithQuery([{ id: "admin-membership" }], [{ id: assignmentId, teacherName: "المعلم", className: "السادس أ", subjectName: "الرياضيات", active: true }]);
    const listed = await listTeachingAssignments(admin, schoolId);
    expect(listed).toHaveLength(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("WHERE c.school_id = $1"), [schoolId, 50, 0]);

    poolWithQuery([{ id: "admin-membership" }], [{ id: assignmentId, active: false }]);
    await expect(setTeachingAssignmentActive(admin, { schoolId, assignmentId, active: false })).resolves.toMatchObject({ id: assignmentId, active: false });
  });
});

describe("phase 6: teacher task authorization and student progress", () => {
  it("requires a teacher to provide both class and subject", async () => {
    mocks.getRoleMemberships.mockResolvedValue([{ schoolId, role: "teacher" }]);
    const client = clientWithQuery(() => ({ rows: [] }));

    await expect(createTask(teacher, {
      schoolId,
      title: "واجب الرياضيات",
      type: "واجب",
      studentIds: [student.openId],
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });

  it("rejects task creation when no active teaching assignment matches", async () => {
    mocks.getRoleMemberships.mockResolvedValue([{ schoolId, role: "teacher" }]);
    const client = clientWithQuery(() => ({ rows: [] }));

    await expect(createTask(teacher, {
      schoolId,
      classId,
      subjectId,
      title: "واجب الرياضيات",
      type: "واجب",
      studentIds: [student.openId],
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining("FROM teaching_assignments"), ["teacher-open-id-db-id", classId, subjectId]);
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });

  it("does not allow a student to update progress for another student's task", async () => {
    const query = poolWithQuery([]);
    await expect(updateTaskProgress(student, { taskId, status: "completed" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("FROM task_assignments"), [taskId, "student-open-id-db-id"]);
  });
});
