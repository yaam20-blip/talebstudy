import "dotenv/config";
import express from "express";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { evaluatePrivateRouteAccess } from "../shared/route-guards";
import { ROLE_PORTALS } from "../shared/role-portals";
import { isPublicRegistrationAllowed, registerLocalAuthRoutes } from "../server/_core/local-auth";
import { hashPassword } from "../server/_core/password";
import { sdk } from "../server/_core/sdk";
import { getNotificationPool } from "../server/notifications-db";
import { registerUploadsRoutes } from "../server/uploads-route";

describe("Private Educational Platform Security Suite (8 Required Checks)", () => {
  let server: Server;
  let baseUrl = "";
  const prevAllowReg = process.env.ALLOW_PUBLIC_REGISTRATION;

  beforeAll(async () => {
    delete process.env.ALLOW_PUBLIC_REGISTRATION;
    const app = express();
    app.use(express.json());
    registerLocalAuthRoutes(app);
    registerUploadsRoutes(app);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (prevAllowReg !== undefined) {
      process.env.ALLOW_PUBLIC_REGISTRATION = prevAllowReg;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("1. blocks unauthenticated visitors from opening any internal route and redirects them to /login", () => {
    const internalRoutes = [
      "/planner",
      "/subjects",
      "/ai-tutor",
      "/live",
      "/exams",
      "/progress",
      "/admin",
      "/platform",
      "/settings",
      "/notifications",
      "/(tabs)/admin",
      "/(tabs)/live",
    ];
    for (const pathname of internalRoutes) {
      expect(
        evaluatePrivateRouteAccess({
          pathname,
          isAuthenticated: false,
          canAccessAdmin: false,
          canAccessPlatform: false,
        }),
        `Visitor must be redirected from ${pathname}`,
      ).toEqual({ allow: false, redirectTo: "/login" });
    }
    // Public landing / login / privacy remain accessible
    for (const publicPath of ["/", "/login", "/privacy"]) {
      expect(
        evaluatePrivateRouteAccess({
          pathname: publicPath,
          isAuthenticated: false,
          canAccessAdmin: false,
          canAccessPlatform: false,
        }),
      ).toEqual({ allow: true });
    }
  });

  it("2. rejects unauthenticated calls to protected APIs and disables public self-registration", async () => {
    expect(isPublicRegistrationAllowed()).toBe(false);

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "زائر غير مصرح",
        email: "visitor@example.com",
        password: "StrongPassword#2026!",
      }),
    });
    const regJson = (await regRes.json()) as { error?: string };
    expect(regRes.status).toBe(403);
    expect(regJson.error).toBe("registration_disabled");

    const uploadRes = await fetch(`${baseUrl}/api/uploads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(uploadRes.status).toBe(401);

    const changePwRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newPassword: "StrongPassword#2026!" }),
    });
    expect(changePwRes.status).toBe(401);
  });

  it("3. prevents a student from accessing teacher, school admin, or platform routes", () => {
    const studentAllowed = ROLE_PORTALS.student.allowedTabs;
    expect(
      evaluatePrivateRouteAccess({
        pathname: "/admin",
        isAuthenticated: true,
        canAccessAdmin: false,
        canAccessPlatform: false,
        allowedTabs: studentAllowed,
      }),
    ).toEqual({ allow: false, redirectTo: "/" });

    expect(
      evaluatePrivateRouteAccess({
        pathname: "/platform",
        isAuthenticated: true,
        canAccessAdmin: false,
        canAccessPlatform: false,
        allowedTabs: studentAllowed,
      }),
    ).toEqual({ allow: false, redirectTo: "/" });
  });

  it("4. prevents a teacher from accessing school admin or platform routes", () => {
    const teacherAllowed = ROLE_PORTALS.teacher.allowedTabs;
    expect(
      evaluatePrivateRouteAccess({
        pathname: "/admin",
        isAuthenticated: true,
        canAccessAdmin: false,
        canAccessPlatform: false,
        allowedTabs: teacherAllowed,
      }),
    ).toEqual({ allow: false, redirectTo: "/" });

    expect(
      evaluatePrivateRouteAccess({
        pathname: "/platform",
        isAuthenticated: true,
        canAccessAdmin: false,
        canAccessPlatform: false,
        allowedTabs: teacherAllowed,
      }),
    ).toEqual({ allow: false, redirectTo: "/" });
  });

  it("5 & 6. allows authenticated authorized users to access their permitted portal routes", () => {
    expect(
      evaluatePrivateRouteAccess({
        pathname: "/exams",
        isAuthenticated: true,
        canAccessAdmin: false,
        canAccessPlatform: false,
        allowedTabs: ROLE_PORTALS.student.allowedTabs,
      }),
    ).toEqual({ allow: true });

    expect(
      evaluatePrivateRouteAccess({
        pathname: "/admin",
        isAuthenticated: true,
        canAccessAdmin: true,
        canAccessPlatform: false,
        allowedTabs: ROLE_PORTALS.admin.allowedTabs,
      }),
    ).toEqual({ allow: true });

    expect(
      evaluatePrivateRouteAccess({
        pathname: "/platform",
        isAuthenticated: true,
        canAccessAdmin: true,
        canAccessPlatform: true,
        allowedTabs: [...ROLE_PORTALS.admin.allowedTabs, "platform"],
      }),
    ).toEqual({ allow: true });
  });

  it("7. rejects invalid or missing session tokens cleanly", async () => {
    expect(await sdk.verifySession(undefined)).toBeNull();
    expect(await sdk.verifySession("invalid.jwt.token")).toBeNull();
  });

  it("8. blocks suspended & pending_activation accounts on login and revokes session on logout (live PostgreSQL)", async () => {
    if (!process.env.POSTGRES_DATABASE_URL) return;
    const pool = getNotificationPool();
    const stamp = Date.now();
    const suspendedEmail = `priv-susp-${stamp}@test.local`;
    const activeEmail = `priv-act-${stamp}@test.local`;
    const pw = "PrivateTest#2026!";
    const pwHash = await hashPassword(pw);

    try {
      await pool.query(
        `INSERT INTO app_users (open_id, name, email, login_method, password_hash, account_status)
         VALUES ($1, 'حساب موقوف', $2, 'email', $3, 'suspended'),
                ($4, 'حساب نشط', $5, 'email', $3, 'active')`,
        [`local:priv-susp-${stamp}`, suspendedEmail, pwHash, `local:priv-act-${stamp}`, activeEmail],
      );

      // Suspended user MUST be rejected with 403 account_suspended
      const suspRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: suspendedEmail, password: pw }),
      });
      const suspJson = (await suspRes.json()) as { error?: string };
      expect(suspRes.status).toBe(403);
      expect(suspJson.error).toBe("account_suspended");

      // Pending activation user MUST also be rejected
      await pool.query(`UPDATE app_users SET account_status = 'pending_activation' WHERE email = $1`, [suspendedEmail]);
      const pendRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: suspendedEmail, password: pw }),
      });
      const pendJson = (await pendRes.json()) as { error?: string };
      expect(pendRes.status).toBe(403);
      expect(pendJson.error).toBe("account_pending_activation");

      // Active authorized user logs in, uses token, then logout revokes token permanently
      const okRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: activeEmail, password: pw }),
      });
      const okJson = (await okRes.json()) as { app_session_id?: string };
      expect(okRes.status).toBe(200);
      expect(okJson.app_session_id).toBeTruthy();

      const fakeReq = { headers: { authorization: `Bearer ${okJson.app_session_id}` } } as unknown as express.Request;
      const authed = await sdk.authenticateRequest(fakeReq);
      expect(authed.email).toBe(activeEmail);

      // Revoke session (logout) -> subsequent authenticateRequest MUST fail
      await sdk.revokeRequestSession(fakeReq);
      await expect(sdk.authenticateRequest(fakeReq)).rejects.toThrow();
    } finally {
      await pool.query(`DELETE FROM app_users WHERE email IN ($1, $2)`, [suspendedEmail, activeEmail]);
    }
  });
});
