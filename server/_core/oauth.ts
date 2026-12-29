import { CSRF_COOKIE_NAME, CSRF_STATE_TTL_MS, SESSION_TTL_MS } from "../../shared/const.js";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import { getUserByOpenId, upsertUser } from "../db";
import {
  getSessionCookieName,
  getSessionCookieOptions,
} from "./cookies";
import { isAllowedRedirectUri, signOAuthState, verifyOAuthState } from "./oauth-state";
import { sdk } from "./sdk";
import { getNotificationPool } from "../notifications-db";
import { verifyUserLoginMfa } from "../platform-governance-db";
import { isPublicRegistrationAllowed } from "./local-auth";
import { checkLoginPlatformAndTenantAccess } from "../tenant-guards";

/**
 * نفس حراس الدخول المحلي: إيقاف الحساب، الصيانة/إيقاف المدرسة، وMFA (Fail-Closed).
 * مسار OAuth لا يملك حقل رمز MFA، لذا تُرفض الحسابات المحمية بـ MFA وتدخل بالبريد وكلمة المرور.
 */
async function checkOAuthLoginAllowed(
  openId: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const user = await getUserByOpenId(openId);
  if (!user) return { ok: false, status: 403, error: "user_not_found" };
  const statusRes = await getNotificationPool().query<{ accountStatus: string }>(
    `SELECT COALESCE(account_status, 'active') AS "accountStatus" FROM app_users WHERE id = $1 LIMIT 1`,
    [user.id],
  );
  const accountStatus = statusRes.rows[0]?.accountStatus ?? "active";
  if (accountStatus === "suspended") {
    return { ok: false, status: 403, error: "account_suspended" };
  }
  if (accountStatus === "pending_activation") {
    return { ok: false, status: 403, error: "account_pending_activation" };
  }
  const tenant = await checkLoginPlatformAndTenantAccess(user.id);
  if (!tenant.allowed) return { ok: false, status: 403, error: tenant.error };
  const mfa = await verifyUserLoginMfa(user.id);
  if (mfa.status === "required" || mfa.status === "invalid") {
    return { ok: false, status: 403, error: "mfa_required_use_password_login" };
  }
  return { ok: true };
}

function getQueryParam(req: Request, key: string): string | undefined {
  const value = req.query[key];
  return typeof value === "string" ? value : undefined;
}

function readStateCookie(req: Request): string | undefined {
  if (!req.headers.cookie) return undefined;
  return parseCookieHeader(req.headers.cookie)[CSRF_COOKIE_NAME];
}

function validateOAuthState(req: Request, state: string, requireCookie: boolean) {
  const payload = verifyOAuthState(state);
  if (!payload) return null;
  const cookieNonce = readStateCookie(req);
  // على الويب يجب وجود كوكي CSRF ومطابقته لمنع هجوم Login CSRF.
  if (requireCookie && !cookieNonce) return null;
  if (cookieNonce && cookieNonce !== payload.nonce) return null;
  return payload;
}

async function syncUser(userInfo: {
  openId?: string | null;
  name?: string | null;
  email?: string | null;
  loginMethod?: string | null;
  platform?: string | null;
}) {
  if (!userInfo.openId) {
    throw new Error("openId missing from user info");
  }

  // في المنصة الخاصة لا ننشئ حسابات جديدة تلقائياً للزوار عبر OAuth — يُسمح فقط للحسابات المعتمدة مسبقاً من الإدارة
  if (!isPublicRegistrationAllowed()) {
    const existing = await getUserByOpenId(userInfo.openId);
    if (!existing) {
      return null;
    }
  }

  const lastSignedIn = new Date();
  await upsertUser({
    openId: userInfo.openId,
    name: userInfo.name || null,
    email: userInfo.email ?? null,
    loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
    lastSignedIn,
  });
  const saved = await getUserByOpenId(userInfo.openId);
  return (
    saved ?? {
      openId: userInfo.openId,
      name: userInfo.name,
      email: userInfo.email,
      loginMethod: userInfo.loginMethod ?? null,
      lastSignedIn,
    }
  );
}

function buildUserResponse(
  user:
    | Awaited<ReturnType<typeof getUserByOpenId>>
    | {
        openId: string;
        name?: string | null;
        email?: string | null;
        loginMethod?: string | null;
        lastSignedIn?: Date | null;
      }
    | null,
) {
  return {
    id: (user as any)?.id ?? null,
    openId: user?.openId ?? null,
    name: user?.name ?? null,
    email: user?.email ?? null,
    loginMethod: user?.loginMethod ?? null,
    lastSignedIn: (user?.lastSignedIn ?? new Date()).toISOString(),
  };
}

export function registerOAuthRoutes(app: Express) {
  app.get("/api/oauth/state", (req: Request, res: Response) => {
    const redirectUri = getQueryParam(req, "redirectUri");
    if (!redirectUri || !isAllowedRedirectUri(redirectUri, req.get("host"))) {
      res.status(400).json({ error: "invalid_redirect_uri" });
      return;
    }
    try {
      const { state, nonce } = signOAuthState(redirectUri);
      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(CSRF_COOKIE_NAME, nonce, {
        ...cookieOptions,
        maxAge: CSRF_STATE_TTL_MS,
      });
      res.json({ state });
    } catch {
      console.error("[OAuth] Failed to create signed state");
      res.status(500).json({ error: "oauth_state_failed" });
    }
  });

  app.get("/api/oauth/callback", async (req: Request, res: Response) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");

    if (!code || !state) {
      res.status(400).json({ error: "code and state are required" });
      return;
    }

    const statePayload = validateOAuthState(req, state, true);
    if (!statePayload) {
      res.status(400).json({ error: "invalid_state" });
      return;
    }

    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, statePayload.redirectUri);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
      await syncUser(userInfo);
      const allowed = await checkOAuthLoginAllowed(userInfo.openId!);
      if (!allowed.ok) {
        res.status(allowed.status).json({ error: allowed.error });
        return;
      }
      const sessionToken = await sdk.createSessionToken(userInfo.openId!, {
        name: userInfo.name || "",
        expiresInMs: SESSION_TTL_MS,
      });

      const cookieOptions = getSessionCookieOptions(req);
      res.clearCookie(CSRF_COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      res.cookie(getSessionCookieName(req), sessionToken, {
        ...cookieOptions,
        maxAge: SESSION_TTL_MS,
      });

      // Redirect to the paired Expo web origin. The session cookie remains host-only on
      // the API origin and is sent back by credentialed API requests.
      const frontendUrl =
        process.env.EXPO_WEB_PREVIEW_URL ||
        process.env.EXPO_PACKAGER_PROXY_URL ||
        "http://localhost:8081";
      res.redirect(302, frontendUrl);
    } catch {
      console.error("[OAuth] Callback failed");
      res.status(500).json({ error: "OAuth callback failed" });
    }
  });

  app.get("/api/oauth/mobile", async (req: Request, res: Response) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");

    if (!code || !state) {
      res.status(400).json({ error: "code and state are required" });
      return;
    }

    const statePayload = validateOAuthState(req, state, false);
    if (!statePayload) {
      res.status(400).json({ error: "invalid_state" });
      return;
    }

    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, statePayload.redirectUri);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
      const user = await syncUser(userInfo);
      const allowed = await checkOAuthLoginAllowed(userInfo.openId!);
      if (!allowed.ok) {
        res.status(allowed.status).json({ error: allowed.error });
        return;
      }

      const sessionToken = await sdk.createSessionToken(userInfo.openId!, {
        name: userInfo.name || "",
        expiresInMs: SESSION_TTL_MS,
      });

      const cookieOptions = getSessionCookieOptions(req);
      res.clearCookie(CSRF_COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      res.cookie(getSessionCookieName(req), sessionToken, {
        ...cookieOptions,
        maxAge: SESSION_TTL_MS,
      });

      res.json({
        app_session_id: sessionToken,
        user: buildUserResponse(user),
      });
    } catch {
      console.error("[OAuth] Mobile exchange failed");
      res.status(500).json({ error: "OAuth mobile exchange failed" });
    }
  });

  app.post("/api/auth/logout", async (req: Request, res: Response) => {
    await sdk.revokeRequestSession(req).catch(() => undefined);
    const cookieOptions = getSessionCookieOptions(req);
    res.clearCookie(getSessionCookieName(req), {
      ...cookieOptions,
      maxAge: -1,
    });
    res.json({ success: true });
  });

  // Get current authenticated user - works with both cookie (web) and Bearer token (mobile)
  app.get("/api/auth/me", async (req: Request, res: Response) => {
    try {
      const user = await sdk.authenticateRequest(req);
      res.json({ user: buildUserResponse(user) });
    } catch {
      console.error("[Auth] /api/auth/me failed");
      res.status(401).json({ error: "Not authenticated", user: null });
    }
  });

  // Establish session cookie from Bearer token
  // Used by iframe preview: frontend receives token via postMessage, then calls this endpoint
  // to get a proper Set-Cookie response from the backend (3000-xxx domain)
  app.post("/api/auth/session", async (req: Request, res: Response) => {
    try {
      // Authenticate using Bearer token from Authorization header
      const user = await sdk.authenticateRequest(req);

      // Get the token from the Authorization header to set as cookie
      const authHeader = req.headers.authorization || req.headers.Authorization;
      if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
        res.status(400).json({ error: "Bearer token required" });
        return;
      }
      const token = authHeader.slice("Bearer ".length).trim();

      // Set cookie for this domain (3000-xxx)
      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(getSessionCookieName(req), token, {
        ...cookieOptions,
        maxAge: SESSION_TTL_MS,
      });

      res.json({ success: true, user: buildUserResponse(user) });
    } catch {
      console.error("[Auth] /api/auth/session failed");
      res.status(401).json({ error: "Invalid token" });
    }
  });
}
