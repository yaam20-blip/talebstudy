# دليل النشر على Staging والإنتاج (TalebStudy)

## 1. المتطلبات السحابية

- **قاعدة بيانات PostgreSQL 16+** مُدارة (مثل Supabase أو Neon أو Railway PostgreSQL).
- **استضافة خادم API (Docker / Node 22):** Railway أو Render أو Fly.io باستخدام [Dockerfile](../Dockerfile).
- **استضافة نسخة الويب (اختياري):** Cloudflare Pages أو Vercel أو Netlify لناتج `pnpm build:web` (`web-build/`).
- **بناءات الجوال:** Expo Application Services (EAS) عبر [eas.json](../eas.json).

---

## 2. المتغيرات البيئية الإلزامية في Staging / Production

```env
NODE_ENV=production
PORT=3000
TRUST_PROXY=1
APP_TIMEZONE=Asia/Riyadh

POSTGRES_DATABASE_URL=postgresql://<user>:<pass>@<host>:5432/<db>
PG_SSL_REJECT_UNAUTHORIZED=true
PG_POOL_MAX=10

APP_ID=talebstudy
JWT_SECRET=<random-secret-at-least-32-chars>
CRON_SECRET=<random-secret-at-least-24-chars>

# اختياري فقط في حال استخدام Manus OAuth بدل/مع المصادقة المستقلة بالبريد وكلمة المرور:
# MANUS_PROJECT_ID=<your-manus-project-id>
# MANUS_OAUTH_API_URL=<oauth-api-url>
# MANUS_OAUTH_PORTAL_URL=<oauth-portal-url>

EXPO_WEB_PREVIEW_URL=https://<your-web-domain>
EXPO_PUBLIC_API_BASE_URL=https://<your-api-domain>
EXPO_PUBLIC_DEMO_MODE=false
EXPO_PUBLIC_EXPO_PROJECT_ID=<eas-project-id>

SENTRY_DSN=https://<key>@<host>/<project-id>
EXPO_PUBLIC_SENTRY_DSN=https://<key>@<host>/<project-id>
```

---

## 3. خطوات النشر بالترتيب

### أ) تطبيق الترحيلات وإنشاء أول مدرسة
> عند النشر عبر **Render** (`render.yaml`) أو **Railway** (`railway.json`) يُنفَّذ `node dist/migrate.js` تلقائيًا في `preDeployCommand` قبل تشغيل الإصدار الجديد.

```bash
# محليًا أو داخل حاوية Docker
pnpm db:push:postgres
# أو داخل الحاوية المبنية للإنتاج:
# docker run --rm --env-file .env talebstudy-api node dist/migrate.js

BOOTSTRAP_CONFIRM=YES pnpm bootstrap:school \
  --school "اسم المدرسة" \
  --code school-code \
  --admin-open-id "<openId-المدير>" \
  --admin-name "اسم المدير"
```

### ب) تشغيل خادم الـ API (عبر Docker)
```bash
docker build -t talebstudy-api .
docker run -d --name talebstudy-api -p 3000:3000 --env-file .env talebstudy-api
```
تحقق من الجاهزية:
- `GET https://<your-api-domain>/api/health` → `{"ok":true}`
- `GET https://<your-api-domain>/api/ready` → `{"ok":true,"database":"up"}`

### ج) جدولة عامل الإشعارات (Cron)
اضبط مهمة مجدولة كل **5–15 دقيقة** تستدعي:
- `POST https://<your-api-domain>/api/scheduled/notifications`
- بترويسة `Authorization: Bearer <CRON_SECRET>` (بطول 24+ حرفًا)، أو عبر هوية Manus Cron.
- يتضمن المشروع أيضًا [.github/workflows/cron-notifications.yml](../.github/workflows/cron-notifications.yml) وملفات النشر السريع [render.yaml](../render.yaml) و[railway.json](../railway.json).

### د) بناء الويب والجوال
```bash
# الويب
pnpm build:web
# ارفع مجلد web-build/ إلى Cloudflare Pages / Netlify / Vercel

# الجوال (نسخة اختبار APK ثم إنتاج)
eas build --profile preview --platform android
eas build --profile production --platform all
```

---

## 4. قائمة التحقق قبل الإطلاق في المتاجر

- [ ] تفعيل `SENTRY_DSN` و`EXPO_PUBLIC_SENTRY_DSN` والتحقق من وصول حدث اختبار.
- [ ] تفعيل Uptime Monitor على `/api/ready` كل دقيقة.
- [ ] تفعيل النسخ الاحتياطي اليومي لـ PostgreSQL مع اختبار استعادة فعلي.
- [ ] التحقق من وصول Expo Push Notifications على جهاز Android وجهاز iOS فعليين.
- [ ] اختبار مسار «سياسة الخصوصية» (`/privacy`) وتدفق «حذف الحساب نهائيًا» داخل الإعدادات (متطلب إلزامي لـ App Store وGoogle Play).
