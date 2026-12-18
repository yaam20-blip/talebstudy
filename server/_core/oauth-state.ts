import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { CSRF_STATE_TTL_MS, SESSION_COOKIE_SUFFIX } from "../../shared/const.js";
import { ENV } from "./env";

export type OAuthStatePayload = {
  redirectUri: string;
  nonce: string;
  exp: number;
};

function signingSecret() {
  if (!ENV.cookieSecret) {
    throw new Error("MANUS_JWT_SECRET is required to sign OAuth state");
  }
  return ENV.cookieSecret;
}

function encode(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

/**
 * ينشئ state موقّعًا يحتوي عنوان إعادة التوجيه وnonce وتاريخ انتهاء،
 * بدل تمرير base64 لعنوان يمكن التلاعب به.
 */
export function signOAuthState(redirectUri: string): { state: string; nonce: string } {
  const payload: OAuthStatePayload = {
    redirectUri,
    nonce: randomUUID(),
    exp: Date.now() + CSRF_STATE_TTL_MS,
  };
  const encoded = encode(JSON.stringify(payload));
  const signature = createHmac("sha256", signingSecret()).update(encoded).digest("base64url");
  return { state: `${encoded}.${signature}`, nonce: payload.nonce };
}

export function verifyOAuthState(state: string): OAuthStatePayload | null {
  const [encoded, signature] = state.split(".");
  if (!encoded || !signature) return null;

  const expected = createHmac("sha256", signingSecret()).update(encoded).digest("base64url");
  const provided = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (provided.length !== expectedBuffer.length || !timingSafeEqual(provided, expectedBuffer)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as OAuthStatePayload;
    if (typeof payload.redirectUri !== "string" || typeof payload.nonce !== "string" || typeof payload.exp !== "number") {
      return null;
    }
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * يسمح فقط بعنوان إعادة توجيه يخص التطبيق: مسار callback على نفس مضيف الخادم،
 * أو deep link الخاص بالتطبيق. يمنع استخدام الخادم كـ open redirect.
 */
export function isAllowedRedirectUri(redirectUri: string, requestHost: string | undefined): boolean {
  // deep link الخاص بهذا التطبيق فقط: talebstudy://oauth/callback أو الصيغة السابقة للتوافق
  if (!/^https?:/i.test(redirectUri)) {
    const legacyScheme = `manus${SESSION_COOKIE_SUFFIX}`.toLowerCase();
    return (
      /^talebstudy:\/\/oauth\/callback(?:[?#].*)?$/i.test(redirectUri) ||
      new RegExp(`^${legacyScheme}://oauth/callback(?:[?#].*)?$`, "i").test(redirectUri)
    );
  }

  try {
    const url = new URL(redirectUri);
    if (url.pathname !== "/api/oauth/callback" && url.pathname !== "/oauth/callback") return false;

    const configuredHost = (() => {
      const base = process.env.EXPO_PUBLIC_API_BASE_URL;
      if (!base) return null;
      try {
        return new URL(base).host;
      } catch {
        return null;
      }
    })();
    const allowLoopback = process.env.NODE_ENV !== "production";
    const isLoopbackTarget =
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "::1" ||
      url.hostname === "[::1]";
    if (!allowLoopback && isLoopbackTarget) {
      return false;
    }
    return (
      url.host === requestHost ||
      url.host === configuredHost ||
      (allowLoopback && isLoopbackTarget)
    );
  } catch {
    return false;
  }
}
