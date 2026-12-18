# دليل الإطلاق الإنتاجي السريع — منصة الويب (VPS) + تطبيق Android (Google Play)

هذا الدليل يوضّح خطوات إطلاق **مذاكرتي اليومية (TalebStudy)** في بيئة الإنتاج على أي خادم **Linux VPS (Ubuntu/Debian)** مع شهادة **HTTPS تلقائية** و**مجدول إشعارات مدمج** و**تخزين دائم للمرفقات** و**نسخ احتياطي يومي لـ PostgreSQL**، ثم إصدار حزمة **Android (`.aab`)** المتصلة بنفس الخادم وقاعدة البيانات.

---

## الجزء 1: إطلاق منصة الويب الإنتاجية (HTTPS + PostgreSQL + Uploads + Cron + Backup)

### 1. تجهيز النطاق (DNS)
أضف سجل `A` في Cloudflare أو مزود النطاق يشير إلى عنوان IP الخاص بالخادم:
- `app.yourdomain.com` ← `<SERVER_IP>`
- *(اختياري)* `www.yourdomain.com` ← `<SERVER_IP>` (وأضفه في `CORS_ALLOWED_ORIGINS`)

### 2. استنساخ المشروع وتجهيز الأسرار على الخادم
```bash
git clone https://github.com/yaam20-blip/talebstudy.git
cd talebstudy
cp .env.production.example .env.production
```
ولّد مفاتيح عشوائية قوية واملأها في `.env.production`:
```bash
openssl rand -hex 32   # JWT_SECRET (64 حرفاً)
openssl rand -hex 24   # CRON_SECRET (48 حرفاً)
openssl rand -hex 20   # PROD_DB_PASSWORD (40 حرفاً)
```
اضبط:
- `APP_DOMAIN=app.yourdomain.com`
- `SESSION_COOKIE_SAMESITE=lax`
- `RESEND_API_KEY` و`MAIL_FROM` (لاستعادة كلمة المرور عبر البريد)
- `SENTRY_DSN` و`EXPO_PUBLIC_SENTRY_DSN` (لرصد الأخطاء)
- *(اختياري)* `S3_BACKUP_BUCKET` و`S3_BACKUP_ENDPOINT` لمزامنة النسخ الاحتياطية خارج الخادم إلى S3 أو Cloudflare R2.

### 3. التشغيل الآمن بسطر واحد (Preflight + Backup + Web Build + Docker Prod)
```bash
chmod +x deploy/deploy-vps.sh deploy/pg-backup.sh deploy/pg-restore.sh
./deploy/deploy-vps.sh .env.production
```

ما ينفّذه السكربت تلقائياً دون أي حذف أو إعادة تهيئة للبيانات:
1. يشغّل `node scripts/verify-prod-readiness.mjs .env.production` للتأكد من خلو الأسرار من القيم الافتراضية ومن سلامة الترحيلات (`0001`–`0016`) وأصول PWA.
2. يأخذ نسخة احتياطية فورية لـ PostgreSQL إن كانت قاعدة البيانات تعمل مسبقاً.
3. يثبّت الاعتمادات (`pnpm install --frozen-lockfile`) ويبني واجهة الويب الإنتاجية (`web-build/`) لنطاق HTTPS.
4. يتحقق من صحة `docker-compose.prod.yml` ثم يبني ويشغّل الخدمات الخمس:
   - `db`: قاعدة **PostgreSQL 16** معزولة داخل شبكة Docker الداخلية مع volume دائم `talebstudy_prod_pgdata`.
   - `api`: خادم Express + tRPC بحزم مقفلة حتمياً من `pnpm-lock.yaml`، يطبّق الترحيلات `0001`–`0016` تلقائياً، ويحفظ مرفقات الواجبات والمكتبة في `talebstudy_prod_uploads`.
   - `caddy`: يصدر شهادة **Let's Encrypt HTTPS** تلقائياً ويضبط `HSTS` و`CSP` (`worker-src 'self'`) و`Permissions-Policy` و`Cache-Control: no-cache` لـ `/sw.js` و`/manifest.json`.
   - `cron`: مجدول إشعارات داخلي يستدعي `http://api:3000/api/scheduled/notifications` كل 5 دقائق بـ `CRON_SECRET`.
   - `backup`: نسخة احتياطية يومية مضغوطة في `./backups/` مع الاحتفاظ بآخر 30 يوماً (ومزامنة اختيارية إلى S3/R2).
5. يتحقق حياً من `/api/health` و`/api/ready` و`/manifest.json` و`/sw.js`.

### 4. تهيئة أول مدرسة واختبار الاستعادة
- افتح `https://app.yourdomain.com/login` ← أنشئ حساب مدير المدرسة ← افتح **الإعدادات** ← **إنشاء مدرسة جديدة**.
- لاختبار النسخ الاحتياطي يدوياً في أي وقت:
```bash
docker compose --env-file .env.production -f docker-compose.prod.yml exec backup /bin/sh /usr/local/bin/pg-backup.sh
ls -lh backups/
```

---

## الجزء 2: إصدار تطبيق Android الرسمي ورفعه إلى Google Play

بعد التحقق من عمل منصة الويب الإنتاجية على `https://app.yourdomain.com`:

### 1. التحقق من هوية التطبيق وإعدادات EAS
- المعرّف المثبت في [app.config.ts](../app.config.ts):
  - `android.package` = `app.talebstudy.mobile` (`versionCode: 1`)
  - `ios.bundleIdentifier` = `app.talebstudy.mobile` (`buildNumber: "1"`)
  - `scheme` = `talebstudy`
- ملف [eas.json](../eas.json) مضبوط على:
  - `preview`: يولّد `.apk` للاختبار الداخلي مع `EXPO_PUBLIC_DEMO_MODE=false`.
  - `production`: يولّد `.aab` (`app-bundle`) مع `autoIncrement: true` و`EXPO_PUBLIC_DEMO_MODE=false`.

### 2. ضبط متغيرات البيئة في Expo EAS Dashboard
في **Expo Dashboard ← Environment Variables** (لبيئتي `preview` و`production`) أضف:
- `EXPO_PUBLIC_API_BASE_URL` = `https://app.yourdomain.com`
- `EXPO_PUBLIC_DEMO_MODE` = `false`
- `EXPO_PUBLIC_SENTRY_DSN` = `<your-sentry-dsn>`

### 3. تفعيل إشعارات Android الطرفية (FCM)
- أنشئ مشروع Firebase لتطبيق `app.talebstudy.mobile` وارفع مفتاح **Firebase Service Account JSON** في **Expo Dashboard ← Credentials ← Android ← FCM V1**.

### 4. البناء والاختبار ثم الرفع إلى Google Play Console
```powershell
# 1. التحقق المحلي قبل البناء
pnpm verify:prod
npx expo-doctor

# 2. بناء نسخة اختبار (.apk) لتجربتها على هاتف Android فعلي
npx eas-cli build --platform android --profile preview

# 3. بناء نسخة المتجر الرسمية (.aab) للرفع إلى Google Play Console
npx eas-cli build --platform android --profile production
```

### 5. قائمة مراجعة Google Play Console (Data Safety & Store Listing)
- **رابط سياسة الخصوصية:** `https://app.yourdomain.com/privacy`
- **رابط حذف الحساب:** متوفر داخل التطبيق (**الإعدادات ← حذف الحساب**) مع تجهيل آمن للبيانات الأكاديمية وإبطال فوري لجميع الجلسات.
- **حساب مراجعة تجريبي للمتجر:** أنشئ حساب طالب أو معلم في مدرسة تجريبية على نطاق الإنتاج وقدّم بياناته لفريق مراجعة Google Play.
- **الإشعارات (`POST_NOTIFICATIONS`):** يُطلب الإذن بلطف عند تفعيل التذكيرات دون تعطيل التطبيق عند الرفض.
