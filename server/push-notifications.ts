const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const PUSH_TIMEOUT_MS = 10_000;

export type ExpoPushMessage = {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
};

export type PushTicketResult = { ok: boolean; invalidToken?: boolean };

/**
 * يرسل الرسائل على دفعات (100) مع مهلة لكل طلب، ويعيد نتيجة لكل رسالة بنفس الترتيب
 * حتى يمكن تسجيل حالة كل جهاز على حدة.
 */
export async function sendExpoPushNotifications(messages: ExpoPushMessage[]) {
  const results: PushTicketResult[] = messages.map(() => ({ ok: false }));
  if (!messages.length) return { sent: 0, failed: 0, invalidTokens: [] as string[], results };

  for (let index = 0; index < messages.length; index += 100) {
    const chunk = messages.slice(index, index + 100);
    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify(chunk),
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        continue;
      }
      const payload = (await response.json()) as { data?: Array<{ status?: string; details?: { error?: string } }> };
      (payload.data ?? []).forEach((ticket, ticketIndex) => {
        if (ticketIndex >= chunk.length) return;
        if (ticket?.status === "ok") {
          results[index + ticketIndex] = { ok: true };
        } else if (ticket?.details?.error === "DeviceNotRegistered") {
          results[index + ticketIndex] = { ok: false, invalidToken: true };
        }
      });
    } catch (error) {
      console.error("[Push] chunk failed", error instanceof Error ? error.message : error);
    }
  }

  const sent = results.filter((item) => item.ok).length;
  const invalidTokens = messages.filter((_, i) => results[i].invalidToken).map((message) => message.to);
  return { sent, failed: messages.length - sent, invalidTokens, results };
}
