import { TRPCError } from "@trpc/server";
import type { LessonStatus } from "../shared/learning";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

export type LearningUser = { openId: string; name?: string | null; email?: string | null };

export const TIME_ZONE = process.env.APP_TIMEZONE || "Asia/Riyadh";

export function formatDateInTimezone(date: Date = new Date()): { dateStr: string; dayOfWeek: number; hhmm: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const dateStr = `${get("year")}-${get("month")}-${get("day")}`;
  const rawHour = get("hour").padStart(2, "0");
  const hhmm = `${rawHour === "24" ? "00" : rawHour}:${get("minute").padStart(2, "0")}`;
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const dayOfWeek = weekdayMap[get("weekday")] ?? date.getDay();
  return { dateStr, dayOfWeek, hhmm };
}

export function dayOfWeekFromDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).getUTCDay();
}

export function computeSlotRuntimeStatus(
  explicitStatus: LessonStatus | null,
  startTime: string,
  endTime: string,
  isToday: boolean,
  nowHHMM: string,
): { status: LessonStatus; isCurrent: boolean } {
  if (explicitStatus === "cancelled") return { status: "cancelled", isCurrent: false };
  if (explicitStatus === "completed") return { status: "completed", isCurrent: false };
  if (explicitStatus === "in_progress") return { status: "in_progress", isCurrent: true };
  if (!isToday) return { status: "not_started", isCurrent: false };
  if (nowHHMM >= startTime && nowHHMM < endTime) {
    return { status: "in_progress", isCurrent: true };
  }
  return { status: "not_started", isCurrent: false };
}

export async function requireAdminInSchool(user: LearningUser, schoolId: string): Promise<string> {
  const appUserId = await ensureNotificationUser(user);
  const res = await getNotificationPool().query(
    `SELECT 1 FROM school_memberships
     WHERE user_id = $1 AND school_id = $2 AND role = 'school_admin' AND active = true
     LIMIT 1`,
    [appUserId, schoolId],
  );
  if (!res.rows[0]) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إدارة جداول هذه المدرسة." });
  }
  return appUserId;
}

const SAFE_INTERNAL_UPLOAD_PATH =
  /^\/api\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeSafeAttachmentUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.length > 1000) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "رابط المرفق طويل جدًا." });
  }
  if (SAFE_INTERNAL_UPLOAD_PATH.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "رابط المرفق يجب أن يبدأ بـ https:// أو http:// فقط." });
    }
    return parsed.toString();
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    throw new TRPCError({ code: "BAD_REQUEST", message: "صيغة رابط المرفق غير صالحة." });
  }
}
