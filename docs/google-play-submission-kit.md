# ملف التقديم والإطلاق الكامل على متجر Google Play — مذاكرتي اليومية (TalebStudy / مساري التعليمي)

هذا المستند يجمع كل ما تحتاجه لتعبئة لوحة **Google Play Console** بسرعة ودقة، متوافقاً تماماً مع الكود الفعلي المبني في المشروع (`app.config.ts` و`eas.json`).

---

## 1. الهوية التقنية المثبّتة للتطبيق

| الحقل | القيمة المعتمدة |
|---|---|
| **Android Package ID** | `app.talebstudy.mobile` |
| **iOS Bundle Identifier** | `app.talebstudy.mobile` |
| **App Name** | `مذاكرتي اليومية` |
| **Expo Slug / Scheme** | `talebstudy` / `talebstudy://oauth` |
| **الإصدار الأولي** | `version: 1.0.0` — `android.versionCode: 1` (`autoIncrement: true` في ملف `production`) |
| **صيغة الرفع للمتجر** | Android App Bundle (`.aab`) عبر ملف البناء `production` في `eas.json` |
| **الأذونات المطلوبة** | `POST_NOTIFICATIONS` فقط (تذكيرات المهام، تنبيهات الغياب والاختبارات — اختياري ويُطلب بلطف دون تعطيل التطبيق عند الرفض) |

---

## 2. نصوص صفحة المتجر (Store Listing) — جاهزة للنسخ

### أ) اللغة العربية (اللغة الأساسية — `ar`)

- **اسم التطبيق (حد أقصى 30 حرفاً):**
  `مذاكرتي اليومية - مساري`

- **الوصف المختصر (حد أقصى 80 حرفاً):**
  `منصة مدرسية ذكية تربط الدرس المدرسي بخطة المذاكرة، الواجبات، الاختبارات وولي الأمر.`

- **الوصف الكامل (حد أقصى 4000 حرف):**
  > **مذاكرتي اليومية (مساري التعليمي — Masari Edu)** منصة تعليمية متكاملة تحوّل كل درس يُشرح في المدرسة إلى خطة مذاكرة منزلية واضحة وقابلة للقياس، وتربط بين **الطالب، المعلم، ولي الأمر، وإدارة المدرسة** في نظام واحد آمن.
  >
  > **ماذا يقدّم التطبيق؟**
  > - **للطالب:** خطة مذاكرة يومية ذكية تتكيّف مع جدول الحصص ووقت العودة من المدرسة وأوقات الراحة والنوم، مؤقت مذاكرة فعلي لحساب دقائق الإنجاز، مراجعة متباعدة تلقائية (+1 / +3 / +7 / +14 يوماً)، مرفقات الحلول، مكتبة المواد «مكتبتي»، واختبارات أسبوعية وتشخيصية بنتائج فورية.
  > - **للمعلم:** تسجيل واعتماد الدروس اليومية بضغطة زر لتحويلها تلقائياً إلى واجبات ومهام مراجعة للطلاب، رصد الحضور والغياب اليومي مع إنشاء مهام تعويضية تلقائية للغائبين، بنك أسئلة قابل لإعادة الاستخدام، إنشاء وتصحيح الاختبارات الأسبوعية والتشخيصية، وإرسال التغذية الراجعة للطلاب.
  > - **لولي الأمر:** متابعة فورية لإنجاز الأبناء اليومي، دقائق المذاكرة، الحضور والغياب، نتائج الاختبارات، وتنبيهات المهام المتأخرة وملاحظات المعلمين، مع عزل تام يضمن عدم الاطلاع إلا على بيانات أبنائه فقط.
  > - **لإدارة المدرسة:** إدارة الصفوف والمواد والجداول المدرسية وأكواد الدعوة، متابعة التزام المعلمين وتقارير التحصيل والطلاب المتأخرين، مع تصدير تقارير تنفيذية بصيغة CSV.
  >
  > **الأمان والخصوصية:**
  > - عزل كامل لبيانات كل مدرسة (Multi-tenant isolation).
  > - جميع الاتصالات مشفّرة عبر HTTPS/TLS.
  > - إمكانية حذف الحساب مباشرة من داخل التطبيق (**الإعدادات ← حذف الحساب**).

### ب) اللغة الإنجليزية (`en-US`)

- **App Name (max 30 chars):**
  `TalebStudy - Masari Edu`

- **Short Description (max 80 chars):**
  `Smart school study planner connecting lessons, homework, exams & parents.`

- **Full Description:**
  > **TalebStudy (Masari Edu)** is a unified school learning and progress platform that transforms every classroom lesson into an actionable home study plan connecting **Students, Teachers, Parents, and School Administrators**.
  >
  > - **For Students:** Adaptive daily study planner aligned with school timetables, built-in study timer, automatic spaced-repetition reviews (+1/+3/+7/+14 days), homework photo/PDF uploads, Subject Library, and weekly/diagnostic exams.
  > - **For Teachers:** One-tap lesson approval that generates class homework and review plans, daily attendance tracking with automatic makeup tasks for absent students, reusable Question Bank, automated objective grading + subjective review, and direct student feedback.
  > - **For Parents:** Real-time visibility into daily study minutes, homework completion, attendance alerts, exam scores, and teacher notes—strictly scoped to their linked children.
  > - **For School Admins:** Class, subject, timetable, and invite-code management, executive school analytics, at-risk student alerts, and UTF-8 CSV report exports.

---

## 3. نموذج أمان البيانات (Google Play Data Safety)

أجب في قسم **App content → Data safety** وفق الجدول المطابق لتطبيقنا الفعلي:

| السؤال في Google Play Console | الإجابة الدقيقة |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes** (Collects data; does **not** share with third-party advertisers) |
| Is all of the user data collected by your app encrypted in transit? | **Yes** (HTTPS / TLS إجباري في الإنتاج) |
| Do you provide a way for users to request that their data is deleted? | **Yes** — متوفر داخل التطبيق (**الإعدادات ← حذف الحساب**) مع تجهيل آمن وإبطال فوري لجميع الجلسات (`session_valid_after`) |
| Does your app sell user data or contain third-party ads? | **No** (لا توجد إعلانات ولا بيع بيانات) |

### أنواع البيانات المُجمّعة (Collected Only — Not Shared)

| الفئة | النوع | الغرض | إلزامي؟ |
|---|---|---|---|
| **Personal info** | Name, Email address | App functionality, Account management | Yes |
| **App activity** | Study sessions, homework completion, exam answers, attendance records | App functionality, Personalization (smart study plan) | Yes |
| **Photos and videos / Files and docs** | Optional homework photos or study library PDFs/images uploaded by user | App functionality | Optional |
| **Device or other IDs** | Expo Push Token (عند تفعيل الإشعارات) | App functionality (study/attendance/exam reminders) | Optional |
| **App info and performance** | Crash logs / diagnostics (إن تم تفعيل `EXPO_PUBLIC_SENTRY_DSN`) | Analytics & Diagnostics | Optional |

---

## 4. الروابط الإلزامية وإعدادات التصنيف (App Content)

- **Privacy Policy URL (سياسة الخصوصية):** `https://<YOUR_DOMAIN>/privacy` (الصفحة جاهزة داخل المشروع في `app/privacy.tsx`).
- **Delete Account URL (رابط حذف الحساب إن طُلب):** `https://<YOUR_DOMAIN>/settings` (داخل التطبيق: **الإعدادات ← حذف الحساب**).
- **Category (التصنيف):** `Education` (تعليم).
- **Content Rating (IARC):** كل الأعمار / مناسب للطلاب (لا يحتوي عنفاً أو محتوى غير لائق أو مشتريات عشوائية).
- **Target Audience (الفئة المستهدفة):** `13–15` و`16–17` و`18 and over` (صفوف المرحلة الثانوية والمعلمون وأولياء الأمور). *(ملاحظة: تجنّب تحديد فئة أقل من 13 عاماً ما لم ترغب بإجراءات Google Play Families الإضافية).*
- **Ads Declaration:** **No, my app does not contain ads.**

---

## 5. تعليمات حساب المراجعة لفريق Google Play (App Access)

في قسم **App content → App access** اختر **All or some functionality is restricted** ثم أضف بيانات دخول تجريبية مخصصة لمدرسة استعراضية على نطاق الإنتاج (`https://<YOUR_DOMAIN>`):

- **Instruction Name:** `Demo School Accounts (Student & Teacher)`
- **Student Demo Account:** `student@<your-demo-school>` / `<strong-demo-password>`
- **Teacher Demo Account (اختياري):** `teacher@<your-demo-school>` / `<strong-demo-password>`
- **Notes for Reviewer:**
  > Sign in with the student account to view the daily smart study plan, subjects library, and weekly/diagnostic exams. You can also test in-app account deletion safely only on a newly registered test account via Settings → Delete Account.

*(ملاحظة: لا تستخدم بيانات Staging المحلية `localhost:8081` في المتجر؛ يجب أن يشير `EXPO_PUBLIC_API_BASE_URL` إلى خادم HTTPS الإنتاجي الفعلي).*

---

## 6. قائمة الأصول البصرية ولقطات الشاشة المطلوبة للرفع

| الأصل | المقاس المطلوب | التوصية |
|---|---|---|
| **App Icon** | `512 × 512 px` (PNG 32-bit) | مأخوذ من `assets/images/icon.png` |
| **Feature Graphic** | `1024 × 500 px` (PNG/JPEG) | شعار «مذاكرتي اليومية — مساري التعليمي» مع عبارة «وقتك منظم، تعلمك مستمر، ومستقبلك أوضح» |
| **Phone Screenshots** | 4 إلى 8 لقطات (`1080 × 1920 px`) | 1) خطة الطالب اليومية الذكية 2) مؤقت المذاكرة والمهام 3) مكتبتي والملخصات 4) الاختبارات الأسبوعية والنتائج 5) لوحة ولي الأمر 6) تقارير إدارة المدرسة |
| **Tablet Screenshots (اختياري)** | `1200 × 1920 px` أو `1920 × 1200 px` | لوحة المعلم (بنك الأسئلة والحضور) + تقارير الإدارة |

---

## 7. قائمة التحقق النهائية قبل الضغط على «رفع `.aab`»

1. **خادم الإنتاج يعمل على HTTPS:** تحقق من `https://<YOUR_DOMAIN>/api/ready` و`https://<YOUR_DOMAIN>/privacy`.
2. **متغيرات EAS Environment Variables (لبيئة `production`):**
   - `EXPO_PUBLIC_API_BASE_URL=https://<YOUR_DOMAIN>`
   - `EXPO_PUBLIC_DEMO_MODE=false`
   - `EXPO_PUBLIC_SENTRY_DSN=<optional-sentry-dsn>`
3. **إشعارات Android (FCM V1):** رفع مفتاح Firebase Service Account JSON في **Expo Dashboard → Credentials → Android → FCM V1** لحزمة `app.talebstudy.mobile`.
4. **الفحص المحلي الشامل قبل البناء:**
   ```powershell
   pnpm check
   pnpm lint
   pnpm test
   pnpm verify:prod
   npx expo-doctor
   ```
5. **بناء الحزمة الرسمية ورفعها إلى مسار الاختبار الداخلي أولاً (Internal Testing):**
   ```powershell
   npx eas-cli login
   npx eas-cli build --platform android --profile production
   ```
6. **اختبار النسخة الموقّعة على جهاز Android حقيقي** عبر رابط **Internal Testing** من Google Play قبل الترقية إلى مسار **Production**.
