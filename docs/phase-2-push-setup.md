# إعداد المرحلة الثانية: Supabase وPush Notifications

## 1. إنشاء قاعدة Supabase

أنشئ مشروعًا في Supabase ثم خذ رابط PostgreSQL المباشر من إعدادات قاعدة البيانات. لا تضع الرابط في الكود أو في `app.config.ts`. يضاف على خادم API فقط باسم:

```bash
SUPABASE_DATABASE_URL=postgresql://...
EXPO_PUBLIC_EXPO_PROJECT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

`EXPO_PUBLIC_EXPO_PROJECT_ID` معرف عام للتطبيق ويستخدمه الجهاز للحصول على Expo Push Token، أما `SUPABASE_DATABASE_URL` فيبقى سرًا على الخادم.

## 2. إنشاء الجداول

بعد إضافة المتغير إلى بيئة خادم المشروع، شغّل:

```bash
pnpm db:push:notifications
```

ينفذ الأمر migration PostgreSQL الموجودة في `drizzle/postgres-migrations/0001_notifications_and_roles.sql`. الجداول تشمل الحسابات المرتبطة بـ Manus، المدارس والأدوار، الصفوف والمواد والمهام، تقدم الطالب، تفضيلات الإشعارات، الأجهزة، أحداث الإرسال، ونتائج التسليم.

## 3. مسار Push

عند حفظ الإعدادات على جهاز iOS أو Android يطلب التطبيق إذن الإشعارات، يستخرج `ExponentPushToken[...]`، ثم يسجله في `notification_devices` عبر tRPC. لا يسجل التطبيق token على Web أو في قاعدة بيانات محلية كمصدر مركزي.

يوفر الخادم العمليات التالية: قراءة تفضيلات الحساب، تحديث مدة التذكير ووقت الملخص وساعات الهدوء، تسجيل جهاز جديد، وإرسال إشعار اختبار إلى أجهزة المستخدم. الإرسال يتم من الخادم إلى Expo Push Service، مع تقسيم الدفعات إلى 100 رسالة كحد أقصى لكل طلب.

## 4. تشغيل العامل الخلفي والجدولة المركزية

أصبح العامل في `server/notification-worker.ts` ويعمل عبر المسار المحمي:

```text
POST /api/scheduled/notifications
```

لا يقبل المسار جلسات المستخدم العادية؛ يتحقق من جلسة Heartbeat عبر `sdk.authenticateRequest` ويشترط هوية `cron`. في كل تشغيل يقوم العامل بـ:

1. إنشاء أحداث تذكير المهام القريبة للطالب وولي الأمر المرتبط، إضافة إلى الملخصات اليومية، باستخدام `dedupe_key`؛ لذلك إعادة التشغيل لا تنشئ أحداثًا مكررة.
2. أخذ الأحداث المستحقة بقفل PostgreSQL من نوع `FOR UPDATE SKIP LOCKED` وتحويلها مؤقتًا إلى `processing`؛ وهذا يسمح بتشغيل أكثر من نسخة دون إرسال مزدوج.
3. احترام `enabled` وساعات الهدوء، وتأجيل الحدث 15 دقيقة بدل إسقاطه إذا كان الوقت هادئًا.
4. إرسال الرسائل إلى الأجهزة النشطة، ثم تسجيل صف في `notification_deliveries` وتحديث حالة الحدث إلى `sent` أو `failed`.
5. تعطيل `notification_devices` التي تعيد Expo لها الخطأ الدائم `DeviceNotRegistered`.

إذا توقف العامل بعد حجز أحداث وقبل إكمال الإرسال، يعيد التشغيل التالي الأحداث التي بقيت في `processing` أكثر من 15 دقيقة إلى قائمة الانتظار، ثم يعالجها من جديد.

بعد نشر النسخة التي تحتوي المسار، سجّل Heartbeat على مسار callback السابق بجدولة كل 5 دقائق (وهي أقل فترة مسموحة). يجب أن تكون الجدولة مرتبطة بعنوان النشر الحالي، وأن يتم اختبارها بعد التسجيل بإرسال تشغيل يدوي. لا تسجل callback قبل نشر المسار.

من داخل بيئة Manus وبعد نجاح النشر، يكون أمر التسجيل:

```bash
manus-heartbeat create \
  --name study-notification-worker \
  --cron "0 */5 * * * *" \
  --method POST \
  --path /api/scheduled/notifications \
  --payload '{}' \
  --description "إرسال تذكيرات المذاكرة والملخصات اليومية"
```

تحقق من التسجيل عبر `manus-heartbeat list`، ثم راجع التنفيذ عبر `manus-heartbeat logs --with-body`. إذا كان هناك job سابق بنفس الاسم، استخدم `manus-heartbeat update` بدل إنشاء job ثانٍ.

قبل التشغيل الفعلي تحقق من وجود:

```bash
SUPABASE_DATABASE_URL=postgresql://...
EXPO_PUBLIC_EXPO_PROJECT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
pnpm db:push:notifications
```

إذا كان المشروع قد شغّل migration القديمة قبل إضافة حالة `processing`، نفّذ تعديل النوع التالي مرة واحدة قبل إعادة تشغيل migration:

```sql
ALTER TYPE notification_status ADD VALUE IF NOT EXISTS 'processing';
```

## ملاحظة أمنية

لا ترسل Expo Push Token من عميل غير موثق، ولا تسمح بنقطة عامة بإرسال رسائل عشوائية إلى مستخدمين آخرين. مسارات tRPC الحالية محمية بتسجيل الدخول وتسمح بإرسال الاختبار إلى أجهزة الحساب الحالي فقط.
