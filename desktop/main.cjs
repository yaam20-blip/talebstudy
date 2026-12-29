const { app, BrowserWindow, Menu, desktopCapturer, ipcMain, session, shell } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const path = require("node:path");
const tls = require("node:tls");

const DEFAULT_SERVER_URL = process.env.MASARI_SERVER_URL || "http://localhost:8081";
const DEFAULT_LOCAL_API_URL = process.env.MASARI_API_URL || "http://localhost:3000";
const CONFIG_FILE = () => path.join(app.getPath("userData"), "masari-desktop-config.json");

let mainWindow = null;
let embeddedServer = null;
let embeddedBaseUrl = null;
let activeTargetUrl = DEFAULT_SERVER_URL;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

function getBundledApiBaseUrl() {
  try {
    const distDir = getEmbeddedDistDir();
    if (!distDir) return "";
    const runtimeFile = path.join(distDir, "desktop-runtime.json");
    if (!fs.existsSync(runtimeFile)) return "";
    const parsed = JSON.parse(fs.readFileSync(runtimeFile, "utf8"));
    return typeof parsed.apiBaseUrl === "string" ? parsed.apiBaseUrl.trim().replace(/\/+$/, "") : "";
  } catch {
    return "";
  }
}

function loadConfig() {
  const defaultMode = getEmbeddedDistDir() ? "embedded" : "server";
  const defaultUrl = getBundledApiBaseUrl() || DEFAULT_SERVER_URL;
  try {
    const raw = fs.readFileSync(CONFIG_FILE(), "utf8");
    const parsed = JSON.parse(raw);
    return {
      serverUrl: typeof parsed.serverUrl === "string" && parsed.serverUrl.trim() ? parsed.serverUrl.trim() : defaultUrl,
      mode: parsed.mode === "embedded" || parsed.mode === "server" ? parsed.mode : defaultMode,
      bounds: parsed.bounds && typeof parsed.bounds === "object" ? parsed.bounds : null,
    };
  } catch {
    return { serverUrl: defaultUrl, mode: defaultMode, bounds: null };
  }
}

function saveConfig(partial) {
  const next = { ...loadConfig(), ...partial };
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE()), { recursive: true });
    fs.writeFileSync(CONFIG_FILE(), JSON.stringify(next, null, 2), "utf8");
  } catch {
    // ignore disk write errors on read-only paths
  }
  return next;
}

function isLocalNetworkHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  return (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  );
}

function normalizeServerUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_SERVER_URL;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("يُسمح فقط بروابط http:// أو https://");
  }
  if (parsed.protocol === "http:" && !isLocalNetworkHost(parsed.hostname)) {
    throw new Error("الاتصال بخادم عبر الإنترنت يجب أن يكون ببروتوكول https:// المشفّر.");
  }
  return parsed.origin;
}

function assertSelectorSender(event) {
  const senderUrl = event?.senderFrame?.url || "";
  if (!senderUrl.startsWith("file://") || !senderUrl.includes("server-selector.html")) {
    throw new Error("غير مصرح بتعديل إعدادات سطح المكتب من هذه الصفحة.");
  }
}

function getEmbeddedDistDir() {
  const localDist = path.join(__dirname, "web-dist");
  if (fs.existsSync(path.join(localDist, "index.html"))) return localDist;
  const parentWebBuild = path.resolve(__dirname, "..", "web-build");
  if (fs.existsSync(path.join(parentWebBuild, "index.html"))) return parentWebBuild;
  return null;
}

function probeServerReady(serverUrl, timeoutMs = 2200) {
  return new Promise((resolve) => {
    try {
      const target = new URL("/api/ready", serverUrl);
      const client = target.protocol === "https:" ? https : http;
      const req = client.get(target, { timeout: timeoutMs }, (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 400);
      });
      req.on("timeout", () => {
        req.destroy();
        resolve(false);
      });
      req.on("error", () => resolve(false));
    } catch {
      resolve(false);
    }
  });
}

function proxyApiToServer(req, res, targetBaseUrl) {
  try {
    const target = new URL(req.url || "/", targetBaseUrl);
    const client = target.protocol === "https:" ? https : http;
    const headers = { ...req.headers, host: target.host };
    delete headers.origin;
    delete headers.referer;
    if (typeof headers.cookie === "string" && headers.cookie.includes("masari_proxy_host_")) {
      headers.cookie = headers.cookie.replace(/masari_proxy_host_/g, "__Host-");
    }
    const proxyReq = client.request(
      target,
      { method: req.method, headers },
      (proxyRes) => {
        const outHeaders = { ...proxyRes.headers };
        // تطبيع كوكيز الجلسة القادمة من خادم HTTPS (بما فيها __Host-) لتعمل بسلاسة على وكيل 127.0.0.1 المحلي
        if (Array.isArray(outHeaders["set-cookie"])) {
          outHeaders["set-cookie"] = outHeaders["set-cookie"].map((cookieStr) =>
            String(cookieStr)
              .replace(/^__Host-/i, "masari_proxy_host_")
              .replace(/;\s*Domain=[^;]+/gi, "")
              .replace(/;\s*Secure/gi, "")
              .replace(/;\s*SameSite=None/gi, "; SameSite=Lax"),
          );
        }
        res.writeHead(proxyRes.statusCode || 502, outHeaders);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on("error", () => {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          error: "server_unreachable",
          message: `تعذر الاتصال بخادم المنصة (${targetBaseUrl}). تأكد من تشغيل الخادم ثم أعد المحاولة.`,
        }),
      );
    });
    req.pipe(proxyReq);
  } catch {
    res.writeHead(500);
    res.end("Proxy Error");
  }
}

function resolveEmbeddedApiTarget() {
  const cfg = loadConfig();
  const configured = cfg.serverUrl || "";
  if (configured && !/^http:\/\/(localhost|127\.0\.0\.1):8081\/?$/i.test(configured)) {
    return configured;
  }
  return getBundledApiBaseUrl() || DEFAULT_LOCAL_API_URL;
}

function proxyUpgradeToServer(req, clientSocket, head, targetBaseUrl) {
  try {
    const target = new URL(req.url || "/", targetBaseUrl);
    const isTls = target.protocol === "https:";
    const port = Number(target.port || (isTls ? 443 : 80));
    const upstream = isTls
      ? tls.connect({ host: target.hostname, port, servername: target.hostname })
      : net.connect({ host: target.hostname, port });

    upstream.on("connect", () => {
      const headerLines = [`${req.method || "GET"} ${target.pathname}${target.search} HTTP/1.1`];
      const headers = { ...req.headers, host: target.host, origin: target.origin };
      if (typeof headers.cookie === "string" && headers.cookie.includes("masari_proxy_host_")) {
        headers.cookie = headers.cookie.replace(/masari_proxy_host_/g, "__Host-");
      }
      for (const [k, v] of Object.entries(headers)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) headerLines.push(`${k}: ${item}`);
        } else {
          headerLines.push(`${k}: ${v}`);
        }
      }
      upstream.write(`${headerLines.join("\r\n")}\r\n\r\n`);
      if (head && head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });

    const cleanup = () => {
      try {
        upstream.destroy();
      } catch {}
      try {
        clientSocket.destroy();
      } catch {}
    };
    upstream.on("error", cleanup);
    clientSocket.on("error", cleanup);
    upstream.on("close", cleanup);
    clientSocket.on("close", cleanup);
  } catch {
    try {
      clientSocket.destroy();
    } catch {}
  }
}

function ensureEmbeddedServer() {
  if (embeddedBaseUrl) return Promise.resolve(embeddedBaseUrl);
  const distDir = getEmbeddedDistDir();
  if (!distDir) return Promise.resolve(null);

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const rawUrl = req.url || "/";
        // تمرير جميع طلبات /api/* إلى الخادم الحقيقي تلقائياً حتى يعمل تسجيل الدخول والبيانات حتى في الوضع المدمج
        if (rawUrl.startsWith("/api/")) {
          proxyApiToServer(req, res, resolveEmbeddedApiTarget());
          return;
        }
        const reqPath = decodeURIComponent(rawUrl.split("?")[0]);
        const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, "").replace(/^[/\\]+/, "");
        const candidates = [
          path.join(distDir, safeRel),
          path.join(distDir, `${safeRel}.html`),
          path.join(distDir, safeRel, "index.html"),
          path.join(distDir, "index.html"),
        ];
        let targetFile = null;
        for (const c of candidates) {
          if (c.startsWith(distDir) && fs.existsSync(c) && fs.statSync(c).isFile()) {
            targetFile = c;
            break;
          }
        }
        if (!targetFile) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }
        const ext = path.extname(targetFile).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
        });
        fs.createReadStream(targetFile).pipe(res);
      } catch {
        res.writeHead(500);
        res.end("Server Error");
      }
    });

    // تمرير ترقيات WebSocket (مثل السبورة والفصل المباشر) في الوضع المدمج إلى الخادم الحقيقي
    server.on("upgrade", (req, socket, head) => {
      const rawUrl = req.url || "/";
      if (rawUrl.startsWith("/api/")) {
        proxyUpgradeToServer(req, socket, head, resolveEmbeddedApiTarget());
      } else {
        socket.destroy();
      }
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        embeddedServer = server;
        embeddedBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve(embeddedBaseUrl);
      } else {
        resolve(null);
      }
    });
    server.on("error", () => resolve(null));
  });
}

function isTrustedOrigin(urlString) {
  try {
    const origin = new URL(urlString).origin;
    const cfg = loadConfig();
    const configuredOrigin = new URL(cfg.serverUrl).origin;
    if (origin === configuredOrigin) return true;
    if (embeddedBaseUrl && origin === new URL(embeddedBaseUrl).origin) return true;
    return false;
  } catch {
    return false;
  }
}

async function openServerSelector(lastError = "") {
  if (!mainWindow) return;
  const selectorPath = path.join(__dirname, "server-selector.html");
  const query = lastError ? { error: lastError } : undefined;
  await mainWindow.loadFile(selectorPath, { query });
}

async function navigateToAppPath(routePath = "/") {
  if (!mainWindow) return;
  let cfg = loadConfig();

  // إذا كان التطبيق مضبوطاً على خادم تطوير محلي متوقف (localhost:8081)، نتحقق فعلياً قبل loadURL
  // لتجنب تحميل HTML قديم من كاش Service Worker ثم فشل تحميل الحزم (AsyncRequireError).
  if (cfg.mode === "server" && /^http:\/\/(localhost|127\.0\.0\.1):8081\/?$/i.test(cfg.serverUrl || "")) {
    const devUp = await probeServerReady(cfg.serverUrl, 1200);
    if (!devUp && getEmbeddedDistDir()) {
      cfg = saveConfig({ mode: "embedded", serverUrl: getBundledApiBaseUrl() || DEFAULT_LOCAL_API_URL });
    }
  }

  if (cfg.mode === "embedded") {
    const localUrl = await ensureEmbeddedServer();
    if (!localUrl) {
      await openServerSelector("تعذر العثور على حزمة الويب المدمجة. حدّد رابط الخادم للاتصال.");
      return;
    }
    activeTargetUrl = localUrl;
    await mainWindow.loadURL(`${localUrl}${routePath}`);
    return;
  }

  activeTargetUrl = cfg.serverUrl;
  try {
    await mainWindow.loadURL(`${cfg.serverUrl}${routePath}`);
  } catch {
    await openServerSelector(`تعذر الاتصال بالخادم (${cfg.serverUrl}). تأكد من تشغيل الخادم أو غيّر الرابط.`);
  }
}

function buildArabicMenu() {
  const template = [
    {
      label: "التطبيق",
      submenu: [
        {
          label: "تغيير رابط الخادم / وضع التشغيل",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => void openServerSelector(),
        },
        {
          label: "إعادة تحميل الصفحة",
          accelerator: "CmdOrCtrl+R",
          click: () => mainWindow?.webContents.reload(),
        },
        { type: "separator" },
        {
          label: "إغلاق التطبيق",
          accelerator: "Alt+F4",
          click: () => app.quit(),
        },
      ],
    },
    {
      label: "التنقل السريع",
      submenu: [
        { label: "الصفحة الرئيسية (اليوم)", click: () => void navigateToAppPath("/") },
        { label: "الفصول المباشرة والسبورة الذكية", click: () => void navigateToAppPath("/live") },
        { label: "المعلم الذكي AI", click: () => void navigateToAppPath("/ai-tutor") },
        { label: "الاختبارات الأسبوعية", click: () => void navigateToAppPath("/exams") },
        { label: "لوحة إدارة المدرسة", click: () => void navigateToAppPath("/admin") },
        { label: "إدارة المنصة", click: () => void navigateToAppPath("/platform") },
        { label: "الإعدادات والحساب", click: () => void navigateToAppPath("/settings") },
      ],
    },
    {
      label: "عرض",
      submenu: [
        { label: "تكبير", role: "zoomIn" },
        { label: "تصغير", role: "zoomOut" },
        { label: "الحجم الافتراضي", role: "resetZoom" },
        { type: "separator" },
        { label: "ملء الشاشة", role: "togglefullscreen" },
      ],
    },
    {
      label: "مساعدة",
      submenu: [
        {
          label: "أدوات المطور (للدعم الفني)",
          accelerator: "F12",
          click: () => mainWindow?.webContents.toggleDevTools(),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupPermissionsAndMedia() {
  const allowedPerms = new Set([
    "media",
    "display-capture",
    "notifications",
    "fullscreen",
    "clipboard-sanitized-write",
    "pointerLock",
  ]);

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL();
    if (allowedPerms.has(permission) && isTrustedOrigin(url)) {
      callback(true);
      return;
    }
    callback(false);
  });

  // دعم مشاركة شاشة المعلم داخل الفصول المباشرة على Windows
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!isTrustedOrigin(request?.frame?.url || "")) {
      callback({});
      return;
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen", "window"] });
      if (sources.length > 0) {
        callback({ video: sources[0], audio: "loopback" });
      } else {
        callback({});
      }
    } catch {
      callback({});
    }
  });
}

function createWindow() {
  const cfg = loadConfig();
  const iconPng = path.join(__dirname, "assets", "icon.png");
  const iconIco = path.join(__dirname, "assets", "icon.ico");
  const windowIcon = fs.existsSync(iconIco) ? iconIco : fs.existsSync(iconPng) ? iconPng : undefined;

  mainWindow = new BrowserWindow({
    title: "مدارس شام اليمن الحديثة — مساري التعليمي (Masari Edu)",
    width: cfg.bounds?.width || 1320,
    height: cfg.bounds?.height || 860,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: "#064E3B",
    icon: windowIcon,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("close", () => {
    if (!mainWindow || mainWindow.isMinimized() || mainWindow.isMaximized()) return;
    saveConfig({ bounds: mainWindow.getBounds() });
  });

  // فتح الروابط الخارجية بأمان في متصفح النظام الافتراضي
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isTrustedOrigin(url)) {
      return { action: "allow" };
    }
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  // منع أي تنقل علوي إلى أصل غير موثوق داخل نافذة التطبيق (حماية جسر IPC)
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith("file://") || isTrustedOrigin(url)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    if (errorCode === -3) return; // تجاهل الإلغاء العادي أثناء التنقل
    if (validatedURL && validatedURL.startsWith("file:")) return;
    void openServerSelector(`تعذر تحميل المنصة من ${validatedURL || activeTargetUrl} (${errorDescription}).`);
  });

  buildArabicMenu();
  setupPermissionsAndMedia();
  void navigateToAppPath("/");
}

ipcMain.handle("masari:getConfig", (event) => {
  assertSelectorSender(event);
  const cfg = loadConfig();
  return {
    ...cfg,
    defaultServerUrl: DEFAULT_SERVER_URL,
    hasEmbeddedBundle: Boolean(getEmbeddedDistDir()),
    version: app.getVersion(),
  };
});

ipcMain.handle("masari:connectServer", async (event, rawUrl) => {
  assertSelectorSender(event);
  const cleanUrl = normalizeServerUrl(rawUrl);
  saveConfig({ serverUrl: cleanUrl, mode: "server" });
  await navigateToAppPath("/");
  return { ok: true, serverUrl: cleanUrl };
});

ipcMain.handle("masari:launchEmbedded", async (event) => {
  assertSelectorSender(event);
  saveConfig({ mode: "embedded" });
  await navigateToAppPath("/");
  return { ok: true };
});

ipcMain.handle("masari:openExternal", async (_event, url) => {
  if (/^https?:\/\//i.test(String(url || ""))) {
    await shell.openExternal(String(url));
  }
});

// منع فتح أكثر من نسخة متعارضة من التطبيق في نفس الوقت
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (embeddedServer) {
      try {
        embeddedServer.close();
      } catch {
        // ignore
      }
      embeddedServer = null;
    }
    if (process.platform !== "darwin") app.quit();
  });
}
