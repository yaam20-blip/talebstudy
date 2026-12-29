import * as Linking from "expo-linking";
import Constants from "expo-constants";
import * as ReactNative from "react-native";

// Extract scheme from bundle ID (last segment timestamp, prefixed with "manus")
// e.g., "space.manus.my.app.t20240115103045" -> "manus20240115103045"
const bundleId = "space.manus.talebstudy.t111361442960344";
const timestamp = bundleId.split(".").pop()?.replace(/^t/, "") ?? "";
const schemeFromBundleId = `manus${timestamp}`;

const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;

const env = {
  portal: extra.oauthPortalUrl || process.env.EXPO_PUBLIC_OAUTH_PORTAL_URL || "",
  server: extra.oauthServerUrl || process.env.EXPO_PUBLIC_OAUTH_SERVER_URL || "",
  appId: extra.appId || process.env.EXPO_PUBLIC_APP_ID || "",
  ownerId: process.env.EXPO_PUBLIC_OWNER_OPEN_ID || "",
  ownerName: process.env.EXPO_PUBLIC_OWNER_NAME || "",
  apiBaseUrl: extra.apiBaseUrl || process.env.EXPO_PUBLIC_API_BASE_URL || "",
  deepLinkScheme: schemeFromBundleId,
};

export const OAUTH_PORTAL_URL = env.portal;
export const OAUTH_SERVER_URL = env.server;
export const APP_ID = env.appId;
export const isOAuthConfigured = Boolean(OAUTH_PORTAL_URL && APP_ID);
export const OWNER_OPEN_ID = env.ownerId;
export const OWNER_NAME = env.ownerName;
export const API_BASE_URL = env.apiBaseUrl;

/**
 * Get the API base URL, deriving from current hostname if not set.
 * Metro runs on 8081, API server runs on 3000.
 * URL pattern: https://PORT-sandboxid.region.domain
 */
export function getApiBaseUrl(): string {
  // على الويب وسطح المكتب:
  if (ReactNative.Platform.OS === "web" && typeof window !== "undefined" && window.location) {
    const { protocol, hostname, port } = window.location;
    // Pattern: 8081-sandboxid.region.domain -> 3000-sandboxid.region.domain
    const apiHostname = hostname.replace(/^8081-/, "3000-");
    if (apiHostname !== hostname) {
      return `${protocol}//${apiHostname}`;
    }
    // داخل تطبيق سطح المكتب (Electron)، نستخدم المسار النسبي /api/* دائماً ليمر عبر الوكيل المدمج
    // على نفس الأصل (127.0.0.1) فتعمل كوكيز الجلسة HttpOnly دون أي تعارض CORS أو SameSite.
    if (Boolean((window as unknown as { masariDesktop?: { isDesktop?: boolean } }).masariDesktop?.isDesktop)) {
      return "";
    }
    const configured = API_BASE_URL.replace(/\/$/, "");
    const isLocalExpoWebDev = (hostname === "localhost" || hostname === "127.0.0.1") && port === "8081";
    // في التطوير المحلي على Metro (منفذ 8081) لا يوجد وكيل /api، لذا نتصل مباشرة بخادم Express على المنفذ 3000.
    if (isLocalExpoWebDev) {
      return configured || `${protocol}//${hostname}:3000`;
    }
    if (!configured) return "";
    // على الإنتاج أو Electron المدمج (نفس الأصل عبر Nginx/Caddy/Embedded Proxy): استخدم المسار النسبي /api
    if (/^https?:\/\/(localhost|127\.0\.0\.1):3000$/i.test(configured)) {
      return "";
    }
    return configured;
  }

  // على تطبيقات الجوال (Android / iOS)
  if (API_BASE_URL) {
    return API_BASE_URL.replace(/\/$/, "");
  }

  return "";
}

export const SESSION_TOKEN_KEY = "app_session_token";
export const USER_INFO_KEY = "manus-runtime-user-info";

/**
 * Get the redirect URI for OAuth callback.
 * - Web: uses API server callback endpoint
 * - Native: uses deep link scheme
 */
export const getRedirectUri = () => {
  if (ReactNative.Platform.OS === "web") {
    return `${getApiBaseUrl()}/api/oauth/callback`;
  } else {
    return Linking.createURL("/oauth/callback", {
      scheme: "talebstudy",
    });
  }
};

export const getLoginUrl = async () => {
  if (!isOAuthConfigured) {
    throw new Error("إعدادات تسجيل الدخول الموحد غير متوفرة حاليًا.");
  }
  const redirectUri = getRedirectUri();
  // الـstate يوقّعه الخادم ويربطه بكوكي CSRF بدل base64 قابل للتلاعب.
  const response = await fetch(
    `${getApiBaseUrl()}/api/oauth/state?redirectUri=${encodeURIComponent(redirectUri)}`,
    { credentials: "include" },
  );
  if (!response.ok) throw new Error("Failed to obtain OAuth state");
  const { state } = (await response.json()) as { state?: string };
  if (!state) throw new Error("OAuth state missing");

  const url = new URL(`${OAUTH_PORTAL_URL}/app-auth`);
  url.searchParams.set("appId", APP_ID);
  url.searchParams.set("redirectUri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("type", "signIn");

  return url.toString();
};

/**
 * Start OAuth login flow.
 *
 * On native platforms (iOS/Android), open the system browser directly so
 * the OAuth callback returns via deep link to the app.
 *
 * On web, this simply redirects to the login URL.
 *
 * @returns Always null, the callback is handled via deep link.
 */
export async function startOAuthLogin(): Promise<string | null> {
  const loginUrl = await getLoginUrl();

  if (ReactNative.Platform.OS === "web") {
    // On web, just redirect
    if (typeof window !== "undefined") {
      window.location.href = loginUrl;
    }
    return null;
  }

  const supported = await Linking.canOpenURL(loginUrl);
  if (!supported) {
    console.warn("[OAuth] Cannot open login URL: URL scheme not supported");
    // يمكن للمستدعي عرض رسالة بدل فتح متصفح غير مدعوم.
    return null;
  }

  try {
    await Linking.openURL(loginUrl);
  } catch {
    console.error("[OAuth] Failed to open login URL");
    // نعيد null لأن المستدعي هو من يقرر عرض الخطأ للمستخدم.
  }

  // The OAuth callback will reopen the app via deep link.
  return null;
}
