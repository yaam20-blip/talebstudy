# المرحلة 0 — تثبيت الأساس: ما نُفّذ وما بقي

**التاريخ:** 2026-12-08
**المرجع:** `docs/technical-evaluation-and-roadmap.md`

هذه الوثيقة تسجل التغييرات الفعلية للمرحلة 0 (تثبيت الأساس وإيقاف المخاطر) وكيفية التحقق منها.

---

## 1. تشغيل المشروع والبيئة

| البند | الحالة | الملف |
|---|---|---|
| README عربي يشرح التشغيل والبنية والمتغيرات | ✅ | `README.md` |
| ملف `.env.example` كامل | ✅ | `.env.example` |
| تثبيت إصدار Node | ✅ | `.nvmrc` (`22`), `package.json#engines` |
| PostgreSQL محلي عبر Docker | ✅ | `docker-compose.yml`, `docker/init-test-db.sql` |
| سكربت بيانات تطوير آمن | ✅ | `scripts/seed-dev.ts`, `pnpm db:seed:dev` |
| CI: check + lint + test + migration + build | ✅ | `.github/workflows/ci.yml` |
| تجاهل `.env` في Git | ✅ | `.gitignore` |
| اسم المشروع | ✅ | `package.json#name` = `talebstudy` |

---

## 2. إنهاء خلط بيانات المعاينة بالبيانات الحقيقية

| التغيير | الملف |
|---|---|
| وضع معاينة صريح عبر `EXPO_PUBLIC_DEMO_MODE` | `constants/app-mode.ts` |
| خطة البداية فارغة خارج وضع المعاينة | `lib/study-store.tsx` |
| عدم تحميل/حفظ الخطة المحلية خارج وضع المعاينة | `lib/study-store.tsx` |
| حالة بيانات صريحة: `demo / loading / ready / signed-out / error` | `lib/study-store.tsx` |
| عدم منح أي دور عند فشل `roles.profile` | `app/(tabs)/index.tsx` |
| بطاقات حالة بدل لوحات وهمية عند الخطأ/عدم التسجيل/عدم العضوية | `app/(tabs)/index.tsx` |
| إزالة أرقام الإدارة الثابتة (128، 18، 92%) | `app/(tabs)/index.tsx` |
| إزالة التاريخ الثابت واستخدام تاريخ اليوم | `app/(tabs)/index.tsx` |
| إزالة اسم طالب ثابت من لوحة ولي الأمر | `app/(tabs)/index.tsx` |

**قاعدة جديدة:** لا تظهر بيانات تجريبية إلا إذا كان `EXPO_PUBLIC_DEMO_MODE=true` صراحةً.

---

## 3. التاريخ والوقت والخطة

| التغيير | الملف |
|---|---|
| أيام الخطة تُبنى من المهام نفسها بدل `["اليوم","غدًا","الخميس","السبت"]` | `app/(tabs)/planner.tsx` |
| `dueDate` لكل مهمة لتثبيت الترتيب | `lib/study-store.tsx` |
| تنسيق وقت بأرقام لاتينية لتفادي فشل التحليل | `lib/study-store.tsx#formatClockTime` |
| تحليل الأرقام العربية-الهندية (٠١٢…) في الإشعارات | `lib/local-notifications.ts#parseArabicTime` |
| جدولة التذكير من `dueDate` الفعلي | `lib/local-notifications.ts` |
| مدة المهمة من `estimatedMinutes` بدل `minutesSpent` | `server/tasks-db.ts`, `lib/study-store.tsx` |

---

## 4. إعدادات الإشعارات

- لم يعد النموذج يبدأ بقيم منفصلة عن الخادم؛ القيم تُشتق من `notifications.getPreferences`.
- أي تعديل محلي يُحفظ في `draft` ثم يُرسل عند الحفظ، وبعد الحفظ يُعاد جلب القيم من الخادم.
- الملف: `app/(tabs)/settings.tsx`.

---

## 5. الأمان

| التغيير | الملف |
|---|---|
| Helmet + Security headers | `server/_core/index.ts` |
| Rate limiting عام ومشدّد على OAuth/Auth | `server/_core/index.ts` |
| حد جسم الطلب 1MB بدل 50MB | `server/_core/index.ts` |
| Request ID لكل طلب | `server/_core/index.ts` |
| التحقق من `appId` داخل الجلسة | `server/_core/sdk.ts` |
| قبول جلسة بلا `name` (بدل رفضها) | `server/_core/sdk.ts` |
| عمر جلسة افتراضي 7 أيام بدل سنة | `shared/const.ts`, `server/_core/oauth.ts`, `server/_core/sdk.ts` |
| OAuth `state` موقّع HMAC + nonce + انتهاء صلاحية | `server/_core/oauth-state.ts` |
| ربط state بكوكي CSRF على الويب | `server/_core/oauth.ts` |
| قائمة سماح لعنوان إعادة التوجيه | `server/_core/oauth-state.ts` |
| `/api/ready` يفحص PostgreSQL | `server/_core/index.ts` |
| Graceful shutdown يغلق الخادم والـpool | `server/_core/index.ts` |
| عدم كتم أخطاء بدء الخادم | `server/_core/index.ts` |

> **مطلوب للتفعيل:** `MANUS_JWT_SECRET` يجب أن يكون معرّفًا، وإلا سيرفض الخادم إنشاء OAuth state.

---

## 6. صلاحيات المهام

في `server/tasks-db.ts` أصبح إنشاء المهمة يتحقق من:

1. أن منشئ المهمة معلم/مدير مدرسة فعال.
2. أن المعلم مكلف بالصف والمادة (`teaching_assignments`).
3. أن الصف والمادة يتبعان المدرسة.
4. أن كل طالب عضو فعال في المدرسة.
5. **وأن كل طالب عضو في الصف المحدد** عند تمرير `classId`.

كما أضيف `estimatedMinutes` إلى واجهة إنشاء المهمة.

---

## 7. قاعدة البيانات والترحيلات

| التغيير | الملف |
|---|---|
| جدول `schema_migrations` وتطبيق كل ترحيل مرة واحدة داخل معاملة | `scripts/postgres-migrations.ts` |
| ترحيل 0001 أصبح idempotent | `drizzle/postgres-migrations/0001_notifications_and_roles.sql` |
| ترحيل 0002: `estimated_minutes` + فهارس المفاتيح الشائعة | `drizzle/postgres-migrations/0002_phase0_hardening.sql` |
| أوامر `db:push:postgres` و`db:seed:dev` | `package.json` |
| اختبار المرحلة 6 يستخدم نفس مدير الترحيلات | `scripts/phase6-test-db.ts` |

**للتحقق من idempotency محليًا:**

```bash
docker compose up -d postgres
pnpm db:push:postgres
pnpm db:push:postgres
```

يجب أن ينجح الأمر مرتين متتاليتين دون أخطاء.

---

## 8. ما تم التحقق منه

| الأمر | النتيجة |
|---|---|
| `pnpm check` | ✅ يمر |
| `pnpm lint` | ✅ يمر (تحذير `MODULE_TYPELESS_PACKAGE_JSON` فقط) |
| `pnpm test` | ✅ 32 اختبارًا ناجحًا، 4 متخطاة |
| `pnpm build` | ✅ ينتج `dist/index.js` |
| اختبار تكامل PostgreSQL | ⏭️ يحتاج `TEST_DATABASE_URL` وقاعدة اختبار |
| OAuth حقيقي | ⏭️ يحتاج Manus OAuth وإعداد المتغيرات |

---

## 9. ما بقي من المرحلة 0 (اختياري)

- [ ] تشغيل `docker compose up` و`db:push:postgres` و`db:seed:dev` في بيئة نظيفة للتأكد.
- [ ] اختبار الترحيلات مرتين على قاعدة موجودة مسبقًا.
- [ ] إضافة اختبار تكامل حقيقي لصلاحية المعلم (طالب خارج الصف يُرفض).
- [ ] مراجعة سياسة عمر الجلسة مع المنتج (7 أيام افتراضيًا الآن).
- [ ] تفعيل CI على GitHub وربطه بحماية الفرع `main`.

---

## 10. الخطوة التالية

المرحلة 1: إكمال الحلقة الوظيفية (إنشاء مدرسة، أعضاء الصفوف، واجهة تكليفات المعلمين، منتقي مدرسة، سجل تدقيق).
