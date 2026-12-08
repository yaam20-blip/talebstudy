const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

export type ExpoPushMessage = {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
};

export async function sendExpoPushNotifications(messages: ExpoPushMessage[]) {
  if (!messages.length) return { sent: 0, failed: 0, invalidTokens: [] as string[] };
  let sent = 0;
  let failed = 0;
  const invalidTokens: string[] = [];

  for (let index = 0; index < messages.length; index += 100) {
    const chunk = messages.slice(index, index + 100);
    const response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(chunk),
    });
    if (!response.ok) {
      failed += chunk.length;
      continue;
    }
    const payload = (await response.json()) as { data?: Array<{ status?: string; details?: { error?: string } }> };
    for (let ticketIndex = 0; ticketIndex < (payload.data ?? []).length; ticketIndex += 1) {
      const ticket = payload.data?.[ticketIndex];
      if (!ticket) continue;
      if (ticket.status === "ok") sent += 1;
      else {
        failed += 1;
        if (ticket.details?.error === "DeviceNotRegistered") invalidTokens.push(chunk[ticketIndex].to);
      }
    }
  }

  return { sent, failed, invalidTokens };
}
