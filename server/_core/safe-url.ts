import { z } from "zod";

const INTERNAL_PATH =
  /^\/api\/(uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|live-recordings\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/stream)$/i;

/** يتحقق أن الرابط http/https أو مسار داخلي معروف، لمنع javascript: و data: و file: (XSS مخزّن). */
export function isSafeUrlValue(value: string): boolean {
  if (INTERNAL_PATH.test(value)) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function safeUrlString(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => value === "" || isSafeUrlValue(value), {
      message: "الرابط يجب أن يبدأ بـ https:// أو http:// أو يكون مرفقًا مرفوعًا من المنصة.",
    });
}
