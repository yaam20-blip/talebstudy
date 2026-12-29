import type { Express, Request, Response } from "express";
import { z } from "zod";
import { SESSION_TTL_MS } from "../../shared/const.js";
import {
  consumePasswordResetToken,
  createLocalUser,
  createPasswordResetToken,
  EmailAlreadyExistsError,
  getLocalUserByEmail,
  getLocalUserWithPasswordByOpenId,
  updateLocalUserPassword,
  upsertUser,
} from "../db";
import { getSessionCookieName, getSessionCookieOptions } from "./cookies";
import { sendPasswordResetEmail } from "./mailer";
import { captureServerException } from "./observability";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "./password";
import { getNotificationPool } from "../notifications-db";
import {
  getRuntimeSecurityPolicy,
  isSensitiveRoleUser,
  validatePasswordAgainstPolicy,
  verifyUserLoginMfa,
} from "../platform-governance-db";
import { checkLoginPlatformAndTenantAccess } from "../tenant-guards";
import { sdk } from "./sdk";

function resolvePolicySessionTtlMs(sessionTimeoutHours: number): number {
  const policyMs = sessionTimeoutHours * 3600_000;
  return Math.max(3600_000, Math.min(SESSION_TTL_MS, policyMs));
}

/* ============================================================================
 * قفل مؤقت لكل حساب بريد إلكتروني ضد هجمات تخمين كلمة المرور الموزّعة
 * ========================================================================== */

export const LOGIN_MAX_FAILED_ATTEMPTS = 10;
export const LOGIN_LOCKOUT_MS = 15 * 60_000;

const loginFailuresByEmail = new Map<string, { count: number; lockedUntilMs: number }>();

function normalizeLoginKey(email: string): string {
  return email.trim().toLowerCase();
}

export function checkLoginLockout(
  email: string,
  nowMs = Date.now(),
): { locked: boolean; retryAfterSec: number } {
  const key = normalizeLoginKey(email);
  const rec = loginFailuresByEmail.get(key);
  if (!rec || rec.lockedUntilMs <= nowMs) {
    if (rec && rec.lockedUntilMs > 0 && rec.lockedUntilMs <= nowMs) {
      loginFailuresByEmail.delete(key);
    }
    return { locked: false, retryAfterSec: 0 };
  }
  return {
    locked: true,
    retryAfterSec: Math.max(1, Math.ceil((rec.lockedUntilMs - nowMs) / 1000)),
  };
}

export function recordLoginFailure(
  email: string,
  nowMs = Date.now(),
): { locked: boolean; retryAfterSec: number } {
  if (loginFailuresByEmail.size > 10_000) {
    for (const [k, v] of loginFailuresByEmail.entries()) {
      if (v.lockedUntilMs > 0 && v.lockedUntilMs <= nowMs) loginFailuresByEmail.delete(k);
    }
  }
  const key = normalizeLoginKey(email);
  const current = loginFailuresByEmail.get(key);
  const prevCount = current && (current.lockedUntilMs === 0 || current.lockedUntilMs > nowMs) ? current.count : 0;
  const nextCount = prevCount + 1;
  if (nextCount >= LOGIN_MAX_FAILED_ATTEMPTS) {
    const lockedUntilMs = nowMs + LOGIN_LOCKOUT_MS;
    loginFailuresByEmail.set(key, { count: nextCount, lockedUntilMs });
    return { locked: true, retryAfterSec: Math.ceil(LOGIN_LOCKOUT_MS / 1000) };
  }
  loginFailuresByEmail.set(key, { count: nextCount, lockedUntilMs: 0 });
  return { locked: false, retryAfterSec: 0 };
}

export function clearLoginFailures(email: string): void {
  loginFailuresByEmail.delete(normalizeLoginKey(email));
}

export function resetLoginLockoutForTests(): void {
  loginFailuresByEmail.clear();
}

const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "الاسم يجب أن يتكون من حرفين على الأقل.")
    .max(80, "الاسم طويل جدًا."),
  email: z
    .string()
    .trim()
    .email("صيغة البريد الإلكتروني غير صحيحة.")
    .max(320, "البريد الإلكتروني طويل جدًا."),
  password: z
    .string()
    .min(8, "كلمة المرور يجب أن لا تقل عن 8 أحرف.")
    .max(128, "كلمة المرور طويلة جدًا."),
});

const loginSchema = z.object({
  email: z.string().trim().email("صيغة البريد الإلكتروني غير صحيحة.").max(320),
  password: z.string().min(1, "يرجى إدخال كلمة المرور.").max(128),
  mfaCode: z.string().trim().max(24).optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "يرجى إدخال كلمة المرور الحالية.").max(128).optional(),
  newPassword: z
    .string()
    .min(8, "كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.")
    .max(128, "كلمة المرور طويلة جدًا."),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("صيغة البريد الإلكتروني غير صحيحة.").max(320),
});

const resetPasswordSchema = z.object({
  email: z.string().trim().email("صيغة البريد الإلكتروني غير صحيحة.").max(320),
  code: z.string().trim().min(8, "رمز الاستعادة غير مكتمل.").max(64),
  newPassword: z
    .string()
    .min(8, "كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.")
    .max(128, "كلمة المرور طويلة جدًا."),
});

function formatPublicUser(user: {
  id: string;
  openId: string;
  name: string | null;
  email: string | null;
  loginMethod: string | null;
  lastSignedIn: Date | null;
}) {
  return {
    id: user.id,
    openId: user.openId,
    name: user.name,
    email: user.email,
    loginMethod: user.loginMethod,
    lastSignedIn: (user.lastSignedIn ?? new Date()).toISOString(),
  };
}

export function isPublicRegistrationAllowed(): boolean {
  return process.env.ALLOW_PUBLIC_REGISTRATION === "true";
}

export function registerLocalAuthRoutes(app: Express) {
  app.post("/api/auth/register", async (req: Request, res: Response) => {
    if (!isPublicRegistrationAllowed()) {
      res.status(403).json({
        error: "registration_disabled",
        message:
          "التسجيل الذاتي العام معطّل في منصة مدارس شام اليمن الحديثة الخاصة. يرجى التواصل مع إدارة المدرسة لإنشاء وتفعيل حسابك.",
      });
      return;
    }

    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_error",
        message: parsed.error.issues[0]?.message ?? "بيانات التسجيل غير صالحة.",
      });
      return;
    }

    try {
      const securityPolicy = await getRuntimeSecurityPolicy();
      const pwCheck = validatePasswordAgainstPolicy(parsed.data.password, securityPolicy.enforceStrongPasswords);
      if (!pwCheck.ok) {
        res.status(400).json({ error: "weak_password", message: pwCheck.message });
        return;
      }

      const passwordHash = await hashPassword(parsed.data.password);
      const user = await createLocalUser({
        name: parsed.data.name,
        email: parsed.data.email,
        passwordHash,
      });

      const sessionTtlMs = resolvePolicySessionTtlMs(securityPolicy.sessionTimeoutHours);
      const sessionToken = await sdk.createSessionToken(user.openId, {
        name: user.name ?? "",
        expiresInMs: sessionTtlMs,
      });

      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(getSessionCookieName(req), sessionToken, {
        ...cookieOptions,
        maxAge: sessionTtlMs,
      });

      res.status(201).json({
        app_session_id: sessionToken,
        user: formatPublicUser(user),
      });
    } catch (error) {
      if (error instanceof EmailAlreadyExistsError) {
        res.status(409).json({ error: "email_already_exists", message: error.message });
        return;
      }
      void captureServerException(error, { path: "/api/auth/register" });
      res.status(500).json({ error: "register_failed", message: "تعذر إنشاء الحساب حاليًا." });
    }
  });

  app.post("/api/auth/login", async (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_error",
        message: parsed.error.issues[0]?.message ?? "بيانات تسجيل الدخول غير صالحة.",
      });
      return;
    }

    try {
      const loginLock = checkLoginLockout(parsed.data.email);
      if (loginLock.locked) {
        res.status(429).json({
          error: "account_temporarily_locked",
          retryAfterSec: loginLock.retryAfterSec,
          message: "تم قفل محاولات الدخول لهذا الحساب مؤقتاً بسبب تكرار كلمة المرور الخاطئة. يرجى المحاولة لاحقاً.",
        });
        return;
      }

      const record = await getLocalUserByEmail(parsed.data.email);
      const hashToCheck = record?.passwordHash ?? DUMMY_PASSWORD_HASH;
      const passwordMatches = await verifyPassword(parsed.data.password, hashToCheck);

      if (!record || !record.passwordHash || !passwordMatches) {
        const fail = recordLoginFailure(parsed.data.email);
        if (fail.locked) {
          res.status(429).json({
            error: "account_temporarily_locked",
            retryAfterSec: fail.retryAfterSec,
            message: "تم قفل محاولات الدخول لهذا الحساب مؤقتاً بسبب تكرار كلمة المرور الخاطئة. يرجى المحاولة لاحقاً.",
          });
          return;
        }
        res.status(401).json({
          error: "invalid_credentials",
          message: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
        });
        return;
      }

      clearLoginFailures(parsed.data.email);

      // التحقق من عدم إيقاف الحساب على مستوى الخادم (Fail-Closed: أي خطأ في قاعدة البيانات يمنع الدخول)
      const statusCheck = await getNotificationPool().query<{ accountStatus: string; mustChangePassword: boolean }>(
        `SELECT COALESCE(account_status, 'active') AS "accountStatus",
                COALESCE(must_change_password, false) AS "mustChangePassword"
         FROM app_users WHERE id = $1 LIMIT 1`,
        [record.id],
      );
      const accountStatus = statusCheck.rows[0]?.accountStatus ?? "active";
      if (accountStatus === "suspended") {
        res.status(403).json({
          error: "account_suspended",
          message: "تم إيقاف هذا الحساب من قِبل إدارة المدرسة. يرجى التواصل مع الإدارة لإعادة التفعيل.",
        });
        return;
      }
      if (accountStatus === "pending_activation") {
        res.status(403).json({
          error: "account_pending_activation",
          message: "هذا الحساب بانتظار التفعيل من قِبل إدارة المدرسة. يرجى التواصل مع الإدارة.",
        });
        return;
      }

      // التحقق من وضع الصيانة الشامل وإيقاف اشتراك المدرسة (Multi-Tenant Runtime Guard)
      const tenantAccess = await checkLoginPlatformAndTenantAccess(record.id);
      if (!tenantAccess.allowed) {
        res.status(403).json({
          error: tenantAccess.error,
          message: tenantAccess.message,
        });
        return;
      }

      // التحقق من المصادقة متعددة العوامل TOTP MFA للحسابات المفعّلة
      const mfaCheck = await verifyUserLoginMfa(record.id, parsed.data.mfaCode);
      if (mfaCheck.status === "locked") {
        res.status(429).json({
          error: "mfa_locked",
          mfaRequired: true,
          retryAfterSec: mfaCheck.retryAfterSec ?? 900,
          message: "تم قفل التحقق مؤقتاً بسبب تكرار المحاولات الخاطئة. يرجى المحاولة لاحقاً.",
        });
        return;
      }
      if (mfaCheck.status === "required") {
        res.status(401).json({
          error: "mfa_required",
          mfaRequired: true,
          message: "هذا الحساب محمي بالمصادقة متعددة العوامل. يرجى إدخال رمز التحقق المكون من 6 أرقام.",
        });
        return;
      }
      if (mfaCheck.status === "invalid") {
        res.status(401).json({
          error: mfaCheck.replayed ? "mfa_code_replayed" : "invalid_mfa_code",
          mfaRequired: true,
          message: mfaCheck.replayed
            ? "تم استخدام هذا الرمز مسبقاً. يرجى انتظار الرمز الجديد من تطبيق المصادقة."
            : "رمز المصادقة متعددة العوامل غير صحيح أو منتهي الصلاحية.",
        });
        return;
      }

      const securityPolicy = await getRuntimeSecurityPolicy();
      const mfaEnrollmentRequired =
        securityPolicy.requireMfaForSensitiveRoles &&
        mfaCheck.status === "not_enabled" &&
        (await isSensitiveRoleUser(record.id));
      const mustChangePassword = Boolean(statusCheck.rows[0]?.mustChangePassword);

      const signedInAt = new Date();
      await upsertUser({
        openId: record.openId,
        lastSignedIn: signedInAt,
      });

      const minIssuedAt = record.sessionValidAfter
        ? new Date(record.sessionValidAfter).getTime() + 1
        : 0;
      const sessionTtlMs = resolvePolicySessionTtlMs(securityPolicy.sessionTimeoutHours);
      const sessionToken = await sdk.createSessionToken(record.openId, {
        name: record.name ?? "",
        expiresInMs: sessionTtlMs,
        issuedAtMs: Math.max(Date.now(), minIssuedAt),
      });

      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(getSessionCookieName(req), sessionToken, {
        ...cookieOptions,
        maxAge: sessionTtlMs,
      });

      res.json({
        app_session_id: sessionToken,
        mustChangePassword,
        mfaEnrollmentRequired,
        user: formatPublicUser({ ...record, lastSignedIn: signedInAt }),
      });
    } catch (error) {
      void captureServerException(error, { path: "/api/auth/login" });
      res.status(500).json({ error: "login_failed", message: "تعذر تسجيل الدخول حاليًا." });
    }
  });

  app.post("/api/auth/change-password", async (req: Request, res: Response) => {
    let user;
    try {
      user = await sdk.authenticateRequest(req, { allowPasswordChangePending: true });
    } catch {
      res.status(401).json({ error: "unauthorized", message: "يرجى تسجيل الدخول أولًا." });
      return;
    }

    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_error",
        message: parsed.error.issues[0]?.message ?? "كلمة المرور غير صالحة.",
      });
      return;
    }

    try {
      const record = await getLocalUserWithPasswordByOpenId(user.openId);
      if (!record) {
        res.status(404).json({ error: "user_not_found", message: "الحساب غير موجود." });
        return;
      }

      if (record.passwordHash) {
        if (!parsed.data.currentPassword) {
          res.status(400).json({ error: "current_password_required", message: "يرجى إدخال كلمة المرور الحالية." });
          return;
        }
        const ok = await verifyPassword(parsed.data.currentPassword, record.passwordHash);
        if (!ok) {
          res.status(401).json({ error: "invalid_current_password", message: "كلمة المرور الحالية غير صحيحة." });
          return;
        }
      }

      const securityPolicy = await getRuntimeSecurityPolicy();
      const pwCheck = validatePasswordAgainstPolicy(parsed.data.newPassword, securityPolicy.enforceStrongPasswords);
      if (!pwCheck.ok) {
        res.status(400).json({ error: "weak_password", message: pwCheck.message });
        return;
      }

      const newHash = await hashPassword(parsed.data.newPassword);
      const invalidatedAt = await updateLocalUserPassword(record.openId, newHash);

      // إبطال الجلسة السابقة وجميع جلسات الأجهزة الأخرى ثم إصدار جلسة جديدة نظيفة.
      await sdk.revokeRequestSession(req).catch(() => undefined);
      const sessionTtlMs = resolvePolicySessionTtlMs(securityPolicy.sessionTimeoutHours);
      const freshToken = await sdk.createSessionToken(record.openId, {
        name: record.name ?? "",
        expiresInMs: sessionTtlMs,
        issuedAtMs: Math.max(Date.now(), invalidatedAt.getTime() + 1),
      });
      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(getSessionCookieName(req), freshToken, {
        ...cookieOptions,
        maxAge: sessionTtlMs,
      });

      res.json({
        success: true,
        app_session_id: freshToken,
      });
    } catch (error) {
      void captureServerException(error, { path: "/api/auth/change-password" });
      res.status(500).json({ error: "change_password_failed", message: "تعذر تحديث كلمة المرور حاليًا." });
    }
  });

  app.post("/api/auth/forgot-password", async (req: Request, res: Response) => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_error",
        message: parsed.error.issues[0]?.message ?? "البريد الإلكتروني غير صالح.",
      });
      return;
    }

    const genericMessage =
      "إذا كان البريد الإلكتروني مسجلًا لدينا، فقد تم إرسال رمز استعادة كلمة المرور (صالح لمدة 30 دقيقة).";

    try {
      const user = await getLocalUserByEmail(parsed.data.email);
      if (user && user.email) {
        const { code } = await createPasswordResetToken(user.id);
        await sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          code,
          expiresInMinutes: 30,
        });
      }
      res.json({ success: true, message: genericMessage });
    } catch (error) {
      void captureServerException(error, { path: "/api/auth/forgot-password" });
      res.status(500).json({ error: "forgot_password_failed", message: "تعذر معالجة الطلب حاليًا." });
    }
  });

  app.post("/api/auth/reset-password", async (req: Request, res: Response) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "validation_error",
        message: parsed.error.issues[0]?.message ?? "بيانات إعادة التعيين غير صالحة.",
      });
      return;
    }

    try {
      const securityPolicy = await getRuntimeSecurityPolicy();
      const pwCheck = validatePasswordAgainstPolicy(parsed.data.newPassword, securityPolicy.enforceStrongPasswords);
      if (!pwCheck.ok) {
        res.status(400).json({ error: "weak_password", message: pwCheck.message });
        return;
      }
      const newPasswordHash = await hashPassword(parsed.data.newPassword);
      const result = await consumePasswordResetToken({
        email: parsed.data.email,
        code: parsed.data.code,
        newPasswordHash,
      });
      if (!result.ok) {
        res.status(400).json({
          error: "invalid_or_expired_code",
          message: "رمز الاستعادة غير صحيح أو منتهي الصلاحية.",
        });
        return;
      }
      res.json({
        success: true,
        message: "تمت إعادة تعيين كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول.",
      });
    } catch (error) {
      void captureServerException(error, { path: "/api/auth/reset-password" });
      res.status(500).json({ error: "reset_password_failed", message: "تعذر إعادة تعيين كلمة المرور حاليًا." });
    }
  });
}
