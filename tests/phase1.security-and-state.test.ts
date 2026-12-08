import express from "express";
import type { Request } from "express";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensureNotificationUser: vi.fn(),
  getNotificationPool: vi.fn(),
  getRoleMemberships: vi.fn(),
  authenticateRequest: vi.fn(),
}));

vi.mock("../server/notifications-db", () => ({
  ensureNotificationUser: mocks.ensureNotificationUser,
  getNotificationPool: mocks.getNotificationPool,
}));
vi.mock("../server/roles-db", () => ({
  getRoleMemberships: mocks.getRoleMemberships,
}));
vi.mock("../server/_core/sdk", () => ({
  sdk: {
    authenticateRequest: mocks.authenticateRequest,
  },
}));

import { getSessionCookieOptions } from "../server/_core/cookies";
import { isAllowedRedirectUri } from "../server/_core/oauth-state";
import { registerStorageProxy } from "../server/_core/storageProxy";
import { listTasksForUser, updateTaskProgress } from "../server/tasks-db";

const schoolA = "11111111-1111-4111-8111-111111111111";
const schoolB = "22222222-2222-4222-8222-222222222222";
const taskId = "55555555-5555-4555-8555-555555555555";

let server: Server | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ensureNotificationUser.mockImplementation(async (user: { openId: string }) => `${user.openId}-db-id`);
  mocks.getRoleMemberships.mockResolvedValue([]);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  if (!server) return;
  await new Promise<void>((resolve, reject) => {
    server?.close((error) => (error ? reject(error) : resolve()));
  });
  server = null;
});

describe("Phase 1 security hardening", () => {
  it("rejects localhost redirect URIs in production and unrelated manus schemes", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(isAllowedRedirectUri("http://localhost:3000/api/oauth/callback", "api.example.com")).toBe(false);
    expect(isAllowedRedirectUri("http://127.0.0.1:3000/api/oauth/callback", "api.example.com")).toBe(false);
    expect(isAllowedRedirectUri("manus999999://oauth/callback", undefined)).toBe(false);
    expect(isAllowedRedirectUri("manus111361442960344://oauth/callback", undefined)).toBe(true);
  });

  it("ignores spoofed x-forwarded-proto when trust proxy is disabled", () => {
    const req = {
      secure: false,
      protocol: "http",
      headers: { "x-forwarded-proto": "https" },
      app: { get: () => false },
    } as unknown as Request;

    expect(getSessionCookieOptions(req)).toMatchObject({
      secure: false,
      sameSite: "lax",
    });

    const trustedReq = {
      secure: false,
      protocol: "http",
      headers: { "x-forwarded-proto": "https" },
      app: { get: () => 1 },
    } as unknown as Request;

    expect(getSessionCookieOptions(trustedReq)).toMatchObject({
      secure: true,
      sameSite: "none",
    });
  });

  it("requires authentication and rejects path traversal on /manus-storage/*", async () => {
    const app = express();
    registerStorageProxy(app);
    server = app.listen(0);
    await new Promise<void>((resolve) => server?.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing port");
    const base = `http://127.0.0.1:${address.port}`;

    mocks.authenticateRequest.mockRejectedValueOnce(new Error("unauthenticated"));
    const unauthed = await fetch(`${base}/manus-storage/files/report.pdf`);
    expect(unauthed.status).toBe(401);

    mocks.authenticateRequest.mockResolvedValueOnce({ openId: "user-1" });
    const traversal = await fetch(`${base}/manus-storage/files/..%2Fsecret.txt`);
    expect(traversal.status).toBe(400);
  });

  it("rejects listTasksForUser when schoolId is outside user memberships", async () => {
    mocks.getRoleMemberships.mockResolvedValue([{ schoolId: schoolA, role: "student" }]);
    const query = vi.fn();
    mocks.getNotificationPool.mockReturnValue({ query });

    await expect(listTasksForUser({ openId: "student-1" }, schoolB)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("respects explicit asRole for dual-role users in listTasksForUser", async () => {
    mocks.getRoleMemberships.mockResolvedValue([
      { schoolId: schoolA, role: "parent" },
      { schoolId: schoolA, role: "teacher" },
    ]);
    const query = vi.fn().mockResolvedValue({ rows: [{ id: taskId, title: "واجب المعلم" }] });
    mocks.getNotificationPool.mockReturnValue({ query });

    const rows = await listTasksForUser({ openId: "dual-user" }, schoolA, "teacher");
    expect(rows).toHaveLength(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("WHERE st.created_by = $1"),
      ["dual-user-db-id", [schoolA], 100, 0],
    );
  });

  it("passes null for omitted minutesSpent so existing minutes_spent is preserved", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] })
      .mockResolvedValueOnce({ rows: [{ taskId, status: "completed", minutesSpent: 25 }] });
    mocks.getNotificationPool.mockReturnValue({ query });

    await updateTaskProgress({ openId: "student-1" }, { taskId, status: "completed" });
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining("COALESCE($4, task_progress.minutes_spent)"),
      [taskId, "student-1-db-id", "completed", null, expect.any(Date)],
    );
  });
});
