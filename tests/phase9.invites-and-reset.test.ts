import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { registerLocalAuthRoutes } from "../server/_core/local-auth";
import {
  createPasswordResetToken,
  generateFormattedCode,
  getLocalUserByEmail,
  normalizeCode,
} from "../server/db";
import {
  createSchoolInviteCode,
  listSchoolInviteCodes,
  redeemSchoolInviteCode,
  revokeSchoolInviteCode,
} from "../server/invite-db";
import { getNotificationPool } from "../server/notifications-db";

describe("phase 9: invite and reset code utilities", () => {
  it("generates unambiguous formatted codes and normalizes user input", () => {
    const invite = generateFormattedCode(2, 4);
    const reset = generateFormattedCode(3, 4);

    expect(invite).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(reset).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(normalizeCode(" abcd-2345 ")).toBe("ABCD2345");
  });
});

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

describe.skipIf(!hasTestDb)("phase 9: school invite codes & password reset (PostgreSQL)", () => {
  const stamp = Date.now();
  const resetEmail = `phase9-reset-${stamp}@talebstudy.test`;
  const studentOneOpenId = `phase9-student-1-${stamp}`;
  const studentTwoOpenId = `phase9-student-2-${stamp}`;
  const adminUser = { openId: "phase6-admin", name: "Phase 6 Admin", email: "phase6-admin@test.local" };

  let schoolId = "";
  let classId = "";
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | null = null;
  const createdInviteIds: string[] = [];
  const prevAllowPublicReg = process.env.ALLOW_PUBLIC_REGISTRATION;

  beforeAll(async () => {
    process.env.ALLOW_PUBLIC_REGISTRATION = "true";
    const pool = getNotificationPool();
    const school = await pool.query<{ id: string }>(
      `SELECT id FROM schools WHERE code = 'phase6-test-school' LIMIT 1`,
    );
    schoolId = school.rows[0]?.id ?? "";
    const cls = await pool.query<{ id: string }>(
      `SELECT id FROM classes WHERE school_id = $1 LIMIT 1`,
      [schoolId],
    );
    classId = cls.rows[0]?.id ?? "";

    const app = express();
    app.use(express.json());
    registerLocalAuthRoutes(app);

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
    if (createdInviteIds.length) {
      await pool.query(`DELETE FROM school_invite_codes WHERE id = ANY($1::uuid[])`, [createdInviteIds]);
    }
    await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
      [studentOneOpenId, studentTwoOpenId],
    ]);
    await pool.query(`DELETE FROM app_users WHERE lower(email) = $1`, [resetEmail.toLowerCase()]);
  });

  it("creates, lists, redeems (enforcing maxUses & class join), and revokes school invite codes", async () => {
    expect(schoolId).toBeTruthy();
    expect(classId).toBeTruthy();

    const invite = await createSchoolInviteCode(adminUser, {
      schoolId,
      role: "student",
      classId,
      maxUses: 1,
      expiresInDays: 7,
    });
    createdInviteIds.push(invite.id);
    expect(invite.code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(invite.usesCount).toBe(0);

    const listed = await listSchoolInviteCodes(adminUser, schoolId);
    expect(listed.some((item) => item.id === invite.id)).toBe(true);

    // Redeem with lowercase + no dashes
    const redeemed = await redeemSchoolInviteCode(
      { openId: studentOneOpenId, name: "طالب الدعوة" },
      invite.code.replace("-", "").toLowerCase(),
    );
    expect(redeemed.schoolId).toBe(schoolId);
    expect(redeemed.classId).toBe(classId);
    expect(redeemed.role).toBe("student");
    expect(redeemed.alreadyMember).toBe(false);

    // Re-redeeming by same student is idempotent
    const secondTap = await redeemSchoolInviteCode(
      { openId: studentOneOpenId, name: "طالب الدعوة" },
      invite.code,
    );
    expect(secondTap.alreadyMember).toBe(true);

    // Different student fails because maxUses = 1 is exhausted
    await expect(
      redeemSchoolInviteCode({ openId: studentTwoOpenId, name: "طالب ثاني" }, invite.code),
    ).rejects.toThrow("الحد الأقصى");

    // Revoked invite cannot be redeemed
    const revocable = await createSchoolInviteCode(adminUser, {
      schoolId,
      role: "parent",
      maxUses: 5,
    });
    createdInviteIds.push(revocable.id);
    await revokeSchoolInviteCode(adminUser, { schoolId, inviteId: revocable.id });

    await expect(
      redeemSchoolInviteCode({ openId: studentTwoOpenId, name: "ولي أمر" }, revocable.code),
    ).rejects.toThrow("إيقافه");
  }, 20_000);

  it("supports forgot-password without enumeration and single-use reset-password flow", async () => {
    // Register user
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "مستخدم استعادة",
        email: resetEmail,
        password: "InitialPassword#1",
      }),
    });
    expect(reg.status).toBe(201);

    // Unknown email still returns generic 200 (no enumeration)
    const unknownForgot = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: `no-such-user-${stamp}@talebstudy.test` }),
    });
    expect(unknownForgot.status).toBe(200);

    // Known email returns generic 200
    const knownForgot = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: resetEmail }),
    });
    expect(knownForgot.status).toBe(200);

    // Issue deterministic testable token via DB helper and verify reset endpoint
    const user = await getLocalUserByEmail(resetEmail);
    expect(user).toBeTruthy();
    const { code } = await createPasswordResetToken(user!.id);

    // Wrong code rejected
    const badReset = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: resetEmail,
        code: "AAAA-BBBB-CCCC",
        newPassword: "RecoveredPassword#2",
      }),
    });
    expect(badReset.status).toBe(400);

    // Valid code (lowercase, no dashes) succeeds
    const okReset = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: resetEmail,
        code: code.replace(/-/g, "").toLowerCase(),
        newPassword: "RecoveredPassword#2",
      }),
    });
    expect(okReset.status).toBe(200);

    // Reusing the same code fails (single-use)
    const replayReset = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: resetEmail,
        code,
        newPassword: "AnotherPassword#3",
      }),
    });
    expect(replayReset.status).toBe(400);

    // Old password rejected, new password accepted
    const oldLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: resetEmail, password: "InitialPassword#1" }),
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: resetEmail, password: "RecoveredPassword#2" }),
    });
    expect(newLogin.status).toBe(200);
  }, 20_000);
});
