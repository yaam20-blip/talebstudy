import { randomUUID } from "node:crypto";

export type LogLevel = "info" | "warn" | "error";

export type ParsedSentryDsn = {
  endpoint: string;
  publicKey: string;
  projectId: string;
};

/**
 * يحلل Sentry DSN القياسي (https://<key>@<host>/<projectId>) إلى نقطة الإرسال.
 * يعيد null عند عدم ضبط DSN أو عدم صلاحيته حتى لا يتأثر التشغيل.
 */
export function parseSentryDsn(dsn: string | undefined): ParsedSentryDsn | null {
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
      projectId,
    };
  } catch {
    return null;
  }
}

function writeStructuredLog(level: LogLevel, event: string, meta?: Record<string, unknown>) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    service: "talebstudy-api",
    event,
    ...(meta ?? {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const serverLogger = {
  info: (event: string, meta?: Record<string, unknown>) => writeStructuredLog("info", event, meta),
  warn: (event: string, meta?: Record<string, unknown>) => writeStructuredLog("warn", event, meta),
  error: (event: string, meta?: Record<string, unknown>) => writeStructuredLog("error", event, meta),
};

export async function captureServerException(
  error: unknown,
  context?: { requestId?: string; path?: string; tags?: Record<string, string>; extra?: Record<string, unknown> },
): Promise<boolean> {
  const err = error instanceof Error ? error : new Error(typeof error === "string" ? error : "Unknown server error");
  serverLogger.error("exception.captured", {
    requestId: context?.requestId,
    path: context?.path,
    errorName: err.name,
    errorMessage: err.message,
  });

  const parsed = parseSentryDsn(process.env.SENTRY_DSN);
  if (!parsed) return false;

  const eventId = randomUUID().replace(/-/g, "");
  const payload = {
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: "node",
    level: "error",
    environment: process.env.NODE_ENV ?? "development",
    server_name: "talebstudy-api",
    tags: {
      ...(context?.tags ?? {}),
      ...(context?.requestId ? { request_id: context.requestId } : {}),
    },
    extra: {
      ...(context?.extra ?? {}),
      ...(context?.path ? { path: context.path } : {}),
    },
    exception: {
      values: [
        {
          type: err.name || "Error",
          value: err.message,
          stacktrace: err.stack
            ? { frames: err.stack.split("\n").slice(1, 20).map((line) => ({ filename: line.trim() })) }
            : undefined,
        },
      ],
    },
  };

  try {
    const response = await fetch(parsed.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_client=talebstudy-api/1.0, sentry_key=${parsed.publicKey}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

let processHandlersInstalled = false;

/**
 * يلتقط الأخطاء غير المعالجة على مستوى عملية Node ويرسلها إلى Sentry والسجلات المنظمة.
 */
export function installProcessErrorHandlers(): void {
  if (processHandlersInstalled) return;
  processHandlersInstalled = true;
  process.on("unhandledRejection", (reason) => {
    void captureServerException(reason, { tags: { source: "unhandledRejection" } });
  });
  process.on("uncaughtException", (error) => {
    void captureServerException(error, { tags: { source: "uncaughtException" } });
  });
}
