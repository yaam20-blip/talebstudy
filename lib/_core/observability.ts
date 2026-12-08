import Constants from "expo-constants";
import { Platform } from "react-native";

type LogLevel = "info" | "warn" | "error";

function readClientSentryDsn(): string {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;
  return extra.sentryDsn || process.env.EXPO_PUBLIC_SENTRY_DSN || "";
}

function parseDsn(dsn: string) {
  if (!dsn) return null;
  try {
    const parsed = new URL(dsn.trim());
    const publicKey = parsed.username;
    const segments = parsed.pathname.split("/").filter(Boolean);
    const projectId = segments.pop();
    if (!publicKey || !projectId || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
      return null;
    }
    const basePath = segments.length ? `/${segments.join("/")}` : "";
    return {
      endpoint: `${parsed.protocol}//${parsed.host}${basePath}/api/${projectId}/store/`,
      publicKey,
    };
  } catch {
    return null;
  }
}

function writeClientLog(level: LogLevel, event: string, meta?: Record<string, unknown>) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    service: "talebstudy-client",
    platform: Platform.OS,
    event,
    ...(meta ?? {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const clientLogger = {
  info: (event: string, meta?: Record<string, unknown>) => writeClientLog("info", event, meta),
  warn: (event: string, meta?: Record<string, unknown>) => writeClientLog("warn", event, meta),
  error: (event: string, meta?: Record<string, unknown>) => writeClientLog("error", event, meta),
};

export async function captureClientException(
  error: unknown,
  context?: { source?: string; extra?: Record<string, unknown> },
): Promise<boolean> {
  const err = error instanceof Error ? error : new Error(typeof error === "string" ? error : "Unknown client error");
  clientLogger.error("client.exception", {
    source: context?.source ?? "unknown",
    errorName: err.name,
    errorMessage: err.message,
  });

  const parsed = parseDsn(readClientSentryDsn());
  if (!parsed) return false;

  const eventId = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.padEnd(32, "0").slice(0, 32);
  const payload = {
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: "javascript",
    level: "error",
    tags: {
      platform_os: Platform.OS,
      source: context?.source ?? "client",
    },
    extra: context?.extra ?? {},
    exception: {
      values: [
        {
          type: err.name || "Error",
          value: err.message,
        },
      ],
    },
  };

  try {
    const response = await fetch(parsed.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_client=talebstudy-client/1.0, sentry_key=${parsed.publicKey}`,
      },
      body: JSON.stringify(payload),
    });
    return response.ok;
  } catch {
    return false;
  }
}
