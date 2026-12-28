import "dotenv/config";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { randomUUID } from "node:crypto";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerLocalAuthRoutes } from "./local-auth";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { registerUploadsRoutes } from "../uploads-route";
import { registerLiveRecordingsRoutes } from "../live-recordings-route";
import { registerBrandingLogoRoute } from "../school-branding-db";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createCorsMiddleware } from "./cors";
import { clearLegacySessionCookie } from "./cookies";
import { isValidCronSecret } from "./cron-auth";
import { ENV } from "./env";
import { captureServerException, installProcessErrorHandlers, serverLogger } from "./observability";
import { sdk } from "./sdk";
import { runNotificationWorker } from "../notification-worker";
import { getNotificationPool } from "../notifications-db";
import { attachLiveClassroomWebSocket } from "../live-classroom-ws";

installProcessErrorHandlers();

const BODY_LIMIT = "1mb";
const SAFE_REQUEST_ID = /^[a-zA-Z0-9._-]{1,128}$/;

function validateServerEnv() {
  if (!ENV.isProduction) return;
  const errors: string[] = [];
  if (!ENV.cookieSecret || ENV.cookieSecret.length < 32) {
    errors.push("JWT_SECRET (or MANUS_JWT_SECRET) must be set and at least 32 characters in production");
  }
  if (!ENV.appId) {
    errors.push("APP_ID (or MANUS_PROJECT_ID) must be set in production");
  }
  if (errors.length) {
    throw new Error(`[api] Invalid production configuration:\n- ${errors.join("\n- ")}`);
  }
}

async function startServer() {
  validateServerEnv();
  const app = express();
  const server = createServer(app);
  attachLiveClassroomWebSocket(server);

  app.set("trust proxy", process.env.TRUST_PROXY === "1" ? 1 : false);

  app.use((req, res, next) => {
    const startedAt = Date.now();
    const incomingId = typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"].trim() : "";
    const requestId = SAFE_REQUEST_ID.test(incomingId) ? incomingId : randomUUID();
    res.setHeader("x-request-id", requestId);
    (req as express.Request & { requestId?: string }).requestId = requestId;
    res.on("finish", () => {
      if (req.path === "/api/health") return;
      serverLogger.info("http.request", {
        requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      });
    });
    next();
  });

  app.use(
    helmet({
      // الخادم يخدم API فقط، وCSP/cross-origin policies قد تمنع صور التخزين والواجهة.
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: false,
    }),
  );
  app.use(createCorsMiddleware());
  app.use(clearLegacySessionCookie());

  const apiLimiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "too_many_requests" },
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "too_many_auth_attempts" },
  });

  app.use("/api/oauth", authLimiter);
  app.use("/api/auth", authLimiter);
  app.use("/api", apiLimiter);

  // تسجيل مسار رفع الملفات (حد 8MB للـ base64) ومسار رفع تسجيلات الفصول المباشرة (حد 50MB ثنائي) قبل محلل JSON العام.
  registerUploadsRoutes(app, apiLimiter);
  registerLiveRecordingsRoutes(app, apiLimiter);
  registerBrandingLogoRoute(app, apiLimiter);

  app.use(express.json({ limit: BODY_LIMIT }));
  app.use(express.urlencoded({ limit: BODY_LIMIT, extended: true }));

  registerStorageProxy(app, apiLimiter);
  registerLocalAuthRoutes(app);
  registerOAuthRoutes(app);

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.get("/api/ready", async (_req, res) => {
    try {
      await getNotificationPool().query("SELECT 1");
      res.json({ ok: true, database: "up", timestamp: Date.now() });
    } catch {
      res.status(503).json({ ok: false, database: "down", timestamp: Date.now() });
    }
  });

  app.post("/api/scheduled/notifications", async (req, res) => {
    const authorizedBySecret = isValidCronSecret(req.headers.authorization || req.headers.Authorization);
    if (!authorizedBySecret) {
      let user;
      try {
        user = await sdk.authenticateRequest(req);
      } catch {
        res.status(401).json({ ok: false, error: "unauthorized" });
        return;
      }
      if (!user.isCron) {
        res.status(403).json({ ok: false, error: "scheduled_identity_required" });
        return;
      }
    }
    try {
      const result = await runNotificationWorker();
      res.json({ ok: true, ...result });
    } catch (error) {
      const requestId = (req as express.Request & { requestId?: string }).requestId;
      void captureServerException(error, { requestId, path: "/api/scheduled/notifications" });
      res.status(500).json({ ok: false, error: "notification_worker_failed" });
    }
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      onError({ error, path, req }) {
        if (error.code === "INTERNAL_SERVER_ERROR") {
          const requestId = (req as express.Request & { requestId?: string }).requestId;
          void captureServerException(error, { requestId, path: path ? `/api/trpc/${path}` : "/api/trpc" });
        }
      },
    }),
  );

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  app.use((error: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const requestId = (req as express.Request & { requestId?: string }).requestId;
    void captureServerException(error, { requestId, path: req.path });
    if (res.headersSent) return;
    res.status(500).json({ error: "internal_error", requestId });
  });

  const port = parseInt(process.env.PORT || "3000");
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => {
      server.off("error", reject);
      serverLogger.info("server.listening", { port, env: process.env.NODE_ENV ?? "development" });
      resolve();
    });
  });

  let shuttingDown = false;
  const shutdown = (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    serverLogger.info("server.shutdown.start", { signal, exitCode });
    const timeout = setTimeout(() => {
      serverLogger.error("server.shutdown.timeout", { signal, exitCode });
      process.exit(1);
    }, 10_000);
    timeout.unref();
    server.close(() => {
      void (async () => {
        try {
          await getNotificationPool().end();
        } catch (error) {
          void captureServerException(error, { tags: { phase: "shutdown" } });
        } finally {
          clearTimeout(timeout);
          process.exit(exitCode);
        }
      })();
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM", 0));
  process.on("SIGINT", () => shutdown("SIGINT", 0));
  process.on("unhandledRejection", (reason) => {
    void captureServerException(reason, { tags: { mechanism: "unhandledRejection" } });
  });
  process.on("uncaughtException", (error) => {
    serverLogger.error("process.uncaughtException", {
      message: error instanceof Error ? error.message : String(error),
    });
    void captureServerException(error, { tags: { mechanism: "uncaughtException" } });
    // إغلاق نظيف بكود خروج 1 حتى يعيد مدير الحاويات تشغيل الخادم بحالة ذاكرة سليمة (Audit P2-2).
    shutdown("uncaughtException", 1);
  });

  return server;
}

void startServer().catch((error) => {
  void captureServerException(error, { tags: { phase: "startup" } });
  process.exitCode = 1;
});
