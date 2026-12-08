# مذاكرتي اليومية (TalebStudy)

تطبيق عربي RTL لمتابعة المذاكرة المرتبطة بمواد المدرسة، يربط الطالب والمعلم وولي الأمر وإدارة المدرسة، ومبني على:

- **Expo 58 / React Native 0.88 / React 19** مع Expo Router.
- **tRPC 11 + TanStack Query** لعقود API آمنة النوع.
- **PostgreSQL الموحّد** لبيانات المصادقة والمدارس والعضويات والمهام والإشعارات وسجل التدقيق.
- **Expo Notifications** للإشعارات المحلية وPush.
- **رصد الأخطاء والسجلات المهيكلة (Structured JSON Logging + Sentry DSN)** في الخادم والعميل مع Error Boundary للواجهة.

---

## التشغيل السريع

### المتطلبات

- Node.js **22+**
- pnpm **9.12+**
- Docker Desktop (لتشغيل PostgreSQL محليًا)

### 1. التثبيت

```bash
pnpm install
```

### 2. إعداد البيئة

```bash
cp .env.example .env
```

املأ القيم المطلوبة. للتجربة المحلية بدون خادم مصادقة، يمكنك تشغيل وضع المعاينة:

```env
EXPO_PUBLIC_DEMO_MODE=true
```

> وضع المعاينة يعرض بيانات تجريبية **فقط** عند تعيين هذا المتغير. لا يعرض التطبيق بيانات وهمية عند وجود جلسة حقيقية أو عند فشل الخادم.

### 3. PostgreSQL محلي

```bash
docker compose up -d postgres
```

ثم طبّق جميع الترحيلات (بما فيها توحيد جدول المصادقة وتتبع الإشعارات):

```bash
pnpm db:push:postgres
```

### 4. بيانات تطوير (اختياري)

```bash
# يجب أن يحتوي اسم قاعدة البيانات على dev/local/test
SEED_DEV_CONFIRM=YES pnpm db:seed:dev
```

ضع `openId` حسابك في `SEED_ADMIN_OPEN_ID` أو `SEED_TEACHER_OPEN_ID` لتظهر لك البيانات بعد تسجيل الدخول.

### 4.1 إنشاء أول مدرسة ومدير (بيئة جديدة)

بدون هذا الأمر لن تظهر شاشة «إدارة المدرسة» لأي حساب، لأنها تتطلب عضوية `school_admin` فعالة:

```bash
BOOTSTRAP_CONFIRM=YES pnpm bootstrap:school \
  --school "مدرسة النور" \
  --code nour-school \
  --admin-open-id "ضع-openId-حسابك" \
  --admin-name "اسم المدير"
```

الأمر آمن للتكرار: يحدّث المدرسة والمدير إن وُجدا بدل إنشاء نسخ مكررة.

### 5. تشغيل التطبيق

```bash
pnpm dev
```

- Expo Web: `http://localhost:8081`
- API: `http://localhost:3000`
- فحص الصحة: `http://localhost:3000/api/health`
- الجاهزية: `http://localhost:3000/api/ready`

---

## الأوامر

| الأمر | الوصف |
|---|---|
| `pnpm dev` | تشغيل الخادم وMetro معًا |
| `pnpm dev:server` | تشغيل API فقط |
| `pnpm dev:metro` | تشغيل Expo Web فقط |
| `pnpm check` | فحص TypeScript |
| `pnpm lint` | ESLint |
| `pnpm test` | اختبارات Vitest |
| `pnpm test:db:phase6` | تجهيز قاعدة اختبار PostgreSQL |
| `pnpm test:phase6:integration` | اختبار تكامل PostgreSQL |
| `pnpm db:push` / `pnpm db:push:postgres` | تطبيق ترحيلات PostgreSQL الموحدة |
| `pnpm db:seed:dev` | بيانات تطوير آمنة |
| `pnpm bootstrap:school` | إنشاء أول مدرسة ومديرها بأمان |
| `pnpm build` | بناء خادم الإنتاج (`dist/index.js`) |
| `pnpm build:web` | بناء نسخة الويب الإنتاجية (`expo export --platform web`) |

### بناءات الجوال عبر EAS

تم تضمين [eas.json](./eas.json) بملفات تعريف جاهزة (`development`، `preview` بصيغة APK، و`production`):

```bash
eas build --profile preview --platform android
eas build --profile production --platform all
```

---

## المتغيرات البيئية

| المتغير | مطلوب | الوصف |
|---|---|---|
| `NODE_ENV` | نعم | `development` أو `production` |
| `PORT` | لا | منفذ API، الافتراضي `3000` |
| `SUPABASE_DATABASE_URL` أو `POSTGRES_DATABASE_URL` | نعم | اتصال PostgreSQL الموحد (المصادقة وبيانات التطبيق) |
| `PG_SSL_REJECT_UNAUTHORIZED` | لا | التحقق من شهادة TLS (الافتراضي `true`) |
| `PG_POOL_MAX` | لا | أقصى عدد اتصالات في المجمع (الافتراضي `10`) |
| `TEST_DATABASE_URL` | للاختبار | قاعدة اختبار معزولة |
| `PHASE6_TEST_DATABASE_CONFIRM` | للاختبار | `I_UNDERSTAND_TEST_DATABASE` |
| `MANUS_PROJECT_ID` | للمصادقة | معرّف تطبيق Manus (إلزامي في الإنتاج) |
| `MANUS_JWT_SECRET` | للمصادقة | سر توقيع الجلسات وOAuth state (32+ حرفًا في الإنتاج) |
| `MANUS_OAUTH_API_URL` | للمصادقة | خادم OAuth |
| `MANUS_OAUTH_PORTAL_URL` | للمصادقة | بوابة تسجيل الدخول |
| `SENTRY_DSN` | موصى به | عنوان Sentry لرصد أخطاء الخادم |
| `EXPO_PUBLIC_SENTRY_DSN` | موصى به | عنوان Sentry لرصد أخطاء الواجهة |
| `EXPO_PUBLIC_API_BASE_URL` | للنشر | عنوان API العام |
| `EXPO_PUBLIC_DEMO_MODE` | لا | `true` لتشغيل بيانات المعاينة فقط |
| `EXPO_PUBLIC_EXPO_PROJECT_ID` | للإشعارات | معرّف مشروع Expo/EAS |
| `APP_TIMEZONE` | لا | المنطقة الزمنية للعامل، الافتراضي `Asia/Riyadh` |
| `TRUST_PROXY` | خلف Reverse Proxy | `1` لتفعيل trust proxy |

> **لا تضع** `MANUS_JWT_SECRET` أو `SENTRY_DSN` أو روابط قواعد البيانات في متغيرات `EXPO_PUBLIC_*`.

---

## البنية

```text
app/                 شاشات Expo Router
  (tabs)/            اليوم، الخطة، المواد، التقدم، الإعدادات، الإدارة (بتبويبات فرعية)
  oauth/             استقبال OAuth
components/          مكونات واجهة مشتركة (بما فيها ErrorBoundary وStudyDataStateCard)
constants/           إعدادات العميل والوضع
lib/                 حالة التطبيق، التخزين، tRPC، الإشعارات، ورصد أخطاء العميل
server/              Express + tRPC
  _core/             الجلسة، CORS، OAuth، الصحة، السجلات المهيكلة وSentry
  *-db.ts            طبقة PostgreSQL الموحدة (مع ترقيم صفحات Pagination)
  *-router.ts        مسارات tRPC
drizzle/             مخطط وترحيلات PostgreSQL
scripts/             الترحيل، البيانات التجريبية، الاختبار
tests/               Vitest (وحدة وتكامل PostgreSQL)
docs/                التوثيق وتقارير المراحل
```

---

## الاختبارات وقاعدة البيانات

```bash
export TEST_DATABASE_URL='postgresql://talebstudy:talebstudy@localhost:5432/talebstudy_test'
export PHASE6_TEST_DATABASE_CONFIRM=I_UNDERSTAND_TEST_DATABASE

pnpm test:db:phase6
pnpm test
```

---

## الأمان

- جلسات HttpOnly ببادئة `__Host-` مع تحقق إلزامي من `appId` وسر التوقيع عند الإقلاع.
- OAuth state موقّع بـ HMAC-SHA256 مع كوكي CSRF إلزامي لمسار الويب.
- CORS بقائمة أصول موثوقة + Helmet + Rate limiting + حد جسم طلب 1MB.
- بروكسي `/manus-storage/*` محمي بالمصادقة وRate limiting ومنع Path Traversal.
- Triggers في PostgreSQL لضمان العزل بين المدارس وسجل تدقيق محمي بـ `SAVEPOINT`.

---

## الترخيص

مرخّص بموجب رخصة [MIT](./LICENSE).
