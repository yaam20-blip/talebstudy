import type { Express, RequestHandler } from "express";
import { getRoleMemberships } from "../roles-db";
import { ENV } from "./env";
import { sdk } from "./sdk";

const SAFE_STORAGE_KEY = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,511}$/;

export function isSafeStorageKey(key: string): boolean {
  if (!SAFE_STORAGE_KEY.test(key)) return false;
  const segments = key.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

/**
 * يتحقق من ملكية/عزل مسار الملف قبل استرجاعه من التخزين (Audit P2-3):
 * - users/<openId>/...  -> يسمح فقط لنفس المستخدم
 * - schools/<schoolId>/... -> يسمح فقط لأعضاء المدرسة النشطين
 * - أي مسار غير معزول يُرفض بـ 403 لمنع تسريب المرفقات بين المدارس.
 */
export async function isAuthorizedStorageKey(
  key: string,
  user: { openId: string; name?: string | null; email?: string | null },
): Promise<boolean> {
  const segments = key.split("/");
  if (segments.length < 3) return false;
  const [scope, ownerId] = segments;

  if (scope === "users") {
    return ownerId === user.openId;
  }
  if (scope === "schools") {
    const memberships = await getRoleMemberships(user);
    return memberships.some((m) => m.schoolId === ownerId);
  }
  return false;
}

export function registerStorageProxy(app: Express, rateLimiter?: RequestHandler) {
  const handlers: RequestHandler[] = [];
  if (rateLimiter) handlers.push(rateLimiter);

  handlers.push(async (req, res) => {
    let user: { openId: string; name?: string | null; email?: string | null };
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      res.status(401).json({ error: "unauthorized" });
      return;
    }

    const key = (req.params as Record<string, string>)[0];
    if (!key || !isSafeStorageKey(key)) {
      res.status(400).send("Invalid storage key");
      return;
    }

    const allowed = await isAuthorizedStorageKey(key, user).catch(() => false);
    if (!allowed) {
      res.status(403).json({ error: "forbidden_storage_scope" });
      return;
    }

    if (!ENV.forgeApiUrl || !ENV.forgeApiKey) {
      res.status(503).send("Storage proxy not configured");
      return;
    }

    try {
      const forgeUrl = new URL(
        "v1/storage/presign/get",
        ENV.forgeApiUrl.replace(/\/+$/, "") + "/",
      );
      forgeUrl.searchParams.set("path", key);

      const forgeResp = await fetch(forgeUrl, {
        headers: { Authorization: `Bearer ${ENV.forgeApiKey}` },
        signal: AbortSignal.timeout(10_000),
      });

      if (!forgeResp.ok) {
        await forgeResp.body?.cancel().catch(() => undefined);
        console.error("[StorageProxy] forge request failed");
        res.status(502).send("Storage backend error");
        return;
      }

      const { url } = (await forgeResp.json()) as { url: string };
      if (!url) {
        res.status(502).send("Empty signed URL from backend");
        return;
      }

      res.set("Cache-Control", "no-store");
      res.redirect(307, url);
    } catch {
      console.error("[StorageProxy] failed");
      res.status(502).send("Storage proxy error");
    }
  });

  app.get("/manus-storage/*", ...handlers);
}
