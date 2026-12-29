import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DUMMY_PASSWORD_HASH, hashPassword, normalizeEmail, verifyPassword } from "../server/_core/password";
import { registerLocalAuthRoutes } from "../server/_core/local-auth";
import { registerOAuthRoutes } from "../server/_core/oauth";
import { getNotificationPool } from "../server/notifications-db";

describe("phase 8: password hashing (scrypt)", () => {
  it("hashes passwords with unique per-hash salts and verifies them in constant time", async () => {
    const hash1 = await hashPassword("TalebStudy!2026");
    const hash2 = await hashPassword("TalebStudy!2026");

    expect(hash1).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(hash1).not.toBe(hash2);
    expect(await verifyPassword("TalebStudy!2026", hash1)).toBe(true);
    expect(await verifyPassword("TalebStudy!2026", hash2)).toBe(true);
    expect(await verifyPassword("WrongPassword!2026", hash1)).toBe(false);
    expect(await verifyPassword("TalebStudy!2026", DUMMY_PASSWORD_HASH)).toBe(false);
    expect(await verifyPassword("TalebStudy!2026", "malformed-hash")).toBe(false);
  }, 15_000);

  it("normalizes email addresses consistently", () => {
    expect(normalizeEmail("  Student.Name@School.EDU  ")).toBe("student.name@school.edu");
  });
});

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

describe.skipIf(!hasTestDb)("phase 8: standalone local auth HTTP integration (PostgreSQL)", () => {
  const testEmail = `phase8-auth-${Date.now()}@talebstudy.test`;
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | null = null;
  const prevAllowPublicReg = process.env.ALLOW_PUBLIC_REGISTRATION;

  beforeAll(async () => {
    process.env.ALLOW_PUBLIC_REGISTRATION = "true";
    const app = express();
    app.use(express.json());
    registerLocalAuthRoutes(app);
    registerOAuthRoutes(app);

    await new Promise<void>((resolve) => {
      const server = app.listen(0, "127.0.0.1", () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        closeServer = () => new Promise<void>((done) => server.close(() => done()));
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (prevAllowPublicReg === undefined) delete process.env.ALLOW_PUBLIC_REGISTRATION;
    else process.env.ALLOW_PUBLIC_REGISTRATION = prevAllowPublicReg;
    if (closeServer) {
      await closeServer();
    }
    const pool = getNotificationPool();
    await pool.query(`DELETE FROM app_users WHERE lower(email) = $1`, [testEmail.toLowerCase()]);
  });

  it("supports register -> duplicate conflict -> login -> /me -> change-password with old-session revocation", async () => {
    // 1. Register
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "أحمد الطالب",
        email: `  ${testEmail.toUpperCase()}  `,
        password: "Password#1234",
      }),
    });
    expect(regRes.status).toBe(201);
    const regData = (await regRes.json()) as { app_session_id: string; user: Record<string, unknown> };
    expect(regData.app_session_id).toBeTruthy();
    expect(regData.user.email).toBe(testEmail.toLowerCase());
    expect(regData.user.loginMethod).toBe("email");
    expect("passwordHash" in regData.user).toBe(false);

    // 2. Duplicate email (case-insensitive) -> 409
    const dupRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "مكرر",
        email: testEmail.toLowerCase(),
        password: "Password#1234",
      }),
    });
    expect(dupRes.status).toBe(409);

    // 3. Wrong password -> 401
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: "WrongPassword#1" }),
    });
    expect(badLogin.status).toBe(401);

    // 4. Valid login -> 200 & token works on /api/auth/me
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: "Password#1234" }),
    });
    expect(loginRes.status).toBe(200);
    const loginData = (await loginRes.json()) as { app_session_id: string; user: { openId: string } };
    expect(loginData.app_session_id).toBeTruthy();

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginData.app_session_id}` },
    });
    expect(meRes.status).toBe(200);
    const meData = (await meRes.json()) as { user: { openId: string; email: string } };
    expect(meData.user.openId).toBe(loginData.user.openId);
    expect(meData.user.email).toBe(testEmail.toLowerCase());

    // 5. Change password: wrong current password rejected -> valid change succeeds & revokes old token
    const badChange = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginData.app_session_id}`,
      },
      body: JSON.stringify({
        currentPassword: "WrongPassword#1",
        newPassword: "NewPassword#5678",
      }),
    });
    expect(badChange.status).toBe(401);

    const changeRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginData.app_session_id}`,
      },
      body: JSON.stringify({
        currentPassword: "Password#1234",
        newPassword: "NewPassword#5678",
      }),
    });
    expect(changeRes.status).toBe(200);
    const changeData = (await changeRes.json()) as { success: boolean; app_session_id: string };
    expect(changeData.success).toBe(true);
    expect(changeData.app_session_id).toBeTruthy();

    // Old token must now be revoked
    const revokedMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginData.app_session_id}` },
    });
    expect(revokedMe.status).toBe(401);

    // New token must be valid
    const freshMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${changeData.app_session_id}` },
    });
    expect(freshMe.status).toBe(200);

    // Old password fails, new password succeeds
    const oldPassLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: "Password#1234" }),
    });
    expect(oldPassLogin.status).toBe(401);

    const newPassLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: "NewPassword#5678" }),
    });
    expect(newPassLogin.status).toBe(200);
  }, 20_000);
});
