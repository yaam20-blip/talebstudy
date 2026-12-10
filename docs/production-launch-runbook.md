# دليل الإطلاق الإنتاجي السريع — منصة الويب أولاً ثم تطبيق Android

هذا الدليل يوضّح خطوات تشغيل **مذاكرتي اليومية (TalebStudy)** في بيئة الإنتاج على أي خادم Linux VPS (Ubuntu/Debian) مع شهادة **HTTPS تلقائية** و**نسخ احتياطي يومي لـ PostgreSQL**، ثم ربط تطبيق **Android** بنفس الخادم وقاعدة البيانات.

---

## الجزء 1: إطلاق منصة الويب الإنتاجية (HTTPS + PostgreSQL + نسخ احتياطي)

### 1. تجهيز النطاق (DNS)
أضف سجل `A` في Cloudflare أو مزود النطاق يشير إلى عنوان IP الخاص بالخادم:
- `app.yourdomain.com` → `<SERVER_IP>`

### 2. استنساخ المشروع وتجهيز الأسرار على الخادم
```bash
git clone https://github.com/yaam20-blip/talebstudy.git
cd talebstudy
cp .env.production.example .env.production
```
ولّد مفاتيح قوية واملأها في `.env.production`:
```bash
openssl rand -hex 32   # لـ JWT_SECRET
openssl rand -hex 24   # لـ CRON_SECRET
openssl rand -hex 20   # لـ PROD_DB_PASSWORD
```
اضبط `APP_DOMAIN=app.yourdomain.com` و`RESEND_API_KEY` و`SENTRY_DSN`.

### 3. بناء واجهة الويب الإنتاجية (Same-Origin مع `/api/`)
```bash
pnpm install --frozen-lockfile
EXPO_PUBLIC_DEMO_MODE=false \
EXPO_PUBLIC_API_BASE_URL="https://app.yourdomain.com" \
EXPO_PUBLIC_SENTRY_DSN="<your-sentry-dsn>" \
pnpm build:web
```

### 4. تشغيل حزمة الإنتاج الكاملة (PostgreSQL + API + Caddy HTTPS + Backup)
```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```
ما يحدث تلقائياً عند التشغيل:
1. تنطلق قاعدة **PostgreSQL 16** داخل شبكة خاصة غير مكشوفة للإنترنت.
2. يُطبّق الخادم جميع الترحيلات (`0001`–`0011`) تلقائياً عبر `node dist/migrate.js`.
3. يصدر **Caddy** شهادة **Let's Encrypt HTTPS** تلقائياً ويفعّل HTTP/3 وHSTS ويخدم الويب + يمرر `/api/*` للخادم.
4. ينشئ حاوي `backup` نسخة احتياطية مضغوطة يومياً في `./backups/` مع الاحتفاظ بآخر 30 يوماً.

### 5. التحقق بعد التشغيل
```bash
curl -fsS https://app.yourdomain.com/api/health
curl -fsS https://app.yourdomain.com/api/ready
```
- افتح `https://app.yourdomain.com/login` ← أنشئ حساب مدير المدرسة ← افتح **الإعدادات** ← **إنشاء مدرسة جديدة**.

### 6. تفعيل جدولة الإشعارات كل 5 دقائق
في **GitHub Repo Settings → Secrets → Actions** أضف:
- `API_BASE_URL` = `https://app.yourdomain.com`
- `CRON_SECRET` = نفس القيمة في `.env.production`

### 7. اختبار استعادة النسخة الاحتياطية (إلزامي قبل فتح الإطلاق)
```bash
docker compose --env-file .env.production -f docker-compose.prod.yml exec backup /bin/sh /usr/local/bin/pg-backup.sh
ls -lh backups/
```

---

## الجزء 2: إطلاق تطبيق Android المتصل بنفس الخادم وقاعدة البيانات

بعد استقرار منصة الويب على `https://app.yourdomain.com`:

1. **تحديد معرّف الحزمة الرسمي قبل أول رفع لـ Google Play:**
   - عدّل `rawBundleId` في [app.config.ts](../app.config.ts) إلى المعرّف الرسمي (مثال: `com.talebstudy.app`).
2. **ضبط رابط خادم الإنتاج في Expo EAS:**
   - في **Expo Dashboard → Environment Variables** (لـ `preview` و`production`) أضف:
     - `EXPO_PUBLIC_API_BASE_URL` = `https://app.yourdomain.com`
     - `EXPO_PUBLIC_DEMO_MODE` = `false`
     - `EXPO_PUBLIC_SENTRY_DSN` = `<your-sentry-dsn>`
3. **تفعيل إشعارات Android الطرفية (FCM):**
   - ارفع مفتاح Firebase Service Account في **Expo Dashboard → Credentials → Android → FCM**.
4. **البناء والاختبار ثم الرفع لـ Google Play:**
   - بناء اختبار حقيقي (`.apk`): `Build from GitHub` ← `Android` + `preview` + `main` وتجربته على هاتف فعلي.
   - بناء المتجر (`.aab`): `Build from GitHub` ← `Android` + `production` + `main` ورفعه إلى Google Play Console (مع ربط صفحة سياسة الخصوصية `https://app.yourdomain.com/privacy`).
