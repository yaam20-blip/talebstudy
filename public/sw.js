/* Service Worker لمنصة مذاكرتي اليومية (Audit P2-4)
 * - لا يخزّن طلبات /api/* أو /manus-storage/* نهائياً للحفاظ على أمان الجلسات وعزل البيانات.
 * - يخزّن الأصول الثابتة (/_expo/static/* و/icons/* و/manifest.json) لتحسين السرعة وتثبيت PWA.
 * - يوفر صفحة بديلة لطيفة بالعربية عند انقطاع الاتصال أثناء التصفح.
 */
const CACHE_NAME = "talebstudy-pwa-v3";
const PRECACHE_URLS = ["/", "/manifest.json", "/icons/icon-192.png", "/icons/icon-512.png"];

const OFFLINE_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>مذاكرتي اليومية — غير متصل بالإنترنت</title>
  <style>
    body { margin: 0; font-family: "Segoe UI", Tahoma, Arial, sans-serif; background: #F4F8FD; color: #12233B; display: grid; place-items: center; min-height: 100vh; padding: 20px; }
    .card { max-width: 420px; background: #fff; border: 1px solid #D7E1EC; border-radius: 20px; padding: 28px; text-align: center; box-shadow: 0 8px 24px rgba(13,39,71,.06); }
    h1 { margin: 0 0 10px; font-size: 20px; color: #0D2747; }
    p { margin: 0 0 18px; font-size: 14px; line-height: 1.7; color: #4F6075; }
    button { background: #1D5FAF; color: #fff; border: 0; border-radius: 12px; padding: 10px 20px; font-size: 14px; font-weight: 700; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>أنت غير متصل بالإنترنت حاليًا</h1>
    <p>تحتاج منصة مذاكرتي اليومية إلى الاتصال بالإنترنت لمزامنة دروسك وواجباتك واختباراتك. تحقّق من الشبكة ثم أعد المحاولة.</p>
    <button type="button" onclick="location.reload()">إعادة المحاولة</button>
  </div>
</body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_CACHE") {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))),
    );
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // لا تخزين مؤقت أبداً لمسارات API أو التخزين أو الـ SW نفسه.
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/manus-storage/") ||
    url.pathname === "/sw.js"
  ) {
    return;
  }

  // للأصول الثابتة المجزأة: Cache-First مع تحديث بالشبكة عند عدم الوجود.
  if (
    url.pathname.startsWith("/_expo/static/") ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.json"
  ) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response && response.ok) {
              const copy = response.clone();
              void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
    return;
  }

  // لطلبات التصفح: Network-First مع الرجوع للنسخة المخزّنة أو صفحة عدم الاتصال.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = (await caches.match(request)) || (await caches.match("/"));
          if (cached) return cached;
          return new Response(OFFLINE_HTML, {
            status: 503,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }),
    );
  }
});
