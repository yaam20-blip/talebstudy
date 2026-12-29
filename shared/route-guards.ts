import type { PortalTabName } from "./role-portals";

export type RouteGuardDecision =
  | { allow: true }
  | { allow: false; redirectTo: "/login" | "/" };

const PUBLIC_UNAUTH_PATHS = new Set([
  "/",
  "/(tabs)",
  "/(tabs)/index",
  "/login",
  "/privacy",
  "/oauth/callback",
]);

function normalizePath(rawPath: string): string {
  const clean = rawPath.split("?")[0].replace(/\/+$/, "");
  return clean || "/";
}

function extractTabFromPath(path: string): PortalTabName | null {
  const stripped = path.replace(/^\/\(tabs\)/, "") || "/";
  if (stripped === "/" || stripped === "/index") return "index";
  const segment = stripped.slice(1).split("/")[0] as PortalTabName;
  const known: PortalTabName[] = [
    "index",
    "planner",
    "subjects",
    "ai-tutor",
    "live",
    "exams",
    "progress",
    "admin",
    "platform",
    "settings",
  ];
  return known.includes(segment) ? segment : null;
}

/**
 * حارس المسارات المركزي لمنصة مدارس شام اليمن الحديثة الخاصة:
 * 1) يمنع الزوار غير المصادق عليهم من فتح أي مسار داخلي ويعيد توجيههم إلى `/login`.
 * 2) يمنع المستخدم المصادق عليه من فتح بوابات أو صفحات خارج صلاحيات دوره (`/admin`, `/platform`, ...).
 */
export function evaluatePrivateRouteAccess(params: {
  pathname: string;
  isAuthenticated: boolean;
  isAuthLoading?: boolean;
  demoMode?: boolean;
  canAccessAdmin: boolean;
  canAccessPlatform: boolean;
  allowedTabs?: PortalTabName[];
}): RouteGuardDecision {
  if (params.demoMode) return { allow: true };

  const path = normalizePath(params.pathname);

  if (!params.isAuthenticated) {
    if (params.isAuthLoading) {
      return { allow: true };
    }
    if (PUBLIC_UNAUTH_PATHS.has(path)) {
      return { allow: true };
    }
    return { allow: false, redirectTo: "/login" };
  }

  const tab = extractTabFromPath(path);
  if (!tab || tab === "index" || tab === "settings") {
    return { allow: true };
  }

  if (tab === "admin" && !params.canAccessAdmin) {
    return { allow: false, redirectTo: "/" };
  }
  if (tab === "platform" && !params.canAccessPlatform) {
    return { allow: false, redirectTo: "/" };
  }
  if (params.allowedTabs && !params.allowedTabs.includes(tab)) {
    return { allow: false, redirectTo: "/" };
  }

  return { allow: true };
}
