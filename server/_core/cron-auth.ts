import { createHash, timingSafeEqual } from "node:crypto";

const MIN_CRON_SECRET_LENGTH = 24;

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * يتحقق من Bearer CRON_SECRET بمقارنة ثابتة الزمن (timingSafeEqual) لتشغيل عامل الإشعارات
 * بأمان من أي منصة سحابية (Render / Railway / GitHub Actions) دون الاعتماد على Manus فقط.
 */
export function isValidCronSecret(
  authHeader: string | string[] | undefined,
  configuredSecret: string | undefined = process.env.CRON_SECRET,
): boolean {
  if (!configuredSecret || configuredSecret.length < MIN_CRON_SECRET_LENGTH) return false;
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return false;
  return timingSafeEqual(sha256(token), sha256(configuredSecret));
}
