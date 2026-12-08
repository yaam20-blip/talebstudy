# المرحلة 1 — إكمال الحلقة الوظيفية: ما نُفّذ وما بقي

**التاريخ:** 2026-12-08
**المرجع:** `docs/technical-evaluation-and-roadmap.md`

هذه الوثيقة توثق التغييرات الفعلية للمرحلة 1: إدارة الصفوف والعضويات، تكليفات المعلمين، سجل التدقيق، وتقوية سلامة البيانات.

---

## 1. إدارة أعضاء الصفوف (Class Roster)

قبل هذه المرحلة كان إنشاء المهام يتحقق من عضوية الطالب في الصف، لكن **لم تكن هناك طريقة لإدارة أعضاء الصف** من التطبيق. الآن:

| القدرة | الدالة | المسار |
|---|---|---|
| عرض طلاب المدرسة الفعّالين | `listSchoolStudents` | `memberships.schoolStudents` |
| عرض أعضاء صف | `listClassMembers` | `memberships.classMembers` |
| إضافة طالب لصف | `addClassMember` | `memberships.addClassMember` |
| إزالة طالب من صف | `removeClassMember` | `memberships.removeClassMember` |
| استيراد جماعي | `importClassMembers` | `memberships.importClassMembers` |

القيود المطبقة:

- يجب أن يكون الطالب عضوية `student` فعالة في **نفس المدرسة**.
- يجب أن يكون الصف تابعًا للمدرسة.
- الاستيراد الجماعي يحدّ بـ500 معرّف، ويزيل التكرار، ويعيد قائمة المرفوضين دون إفشال الدفعة.
- كل عملية تُسجَّل في `audit_logs`.

**الملف:** `server/membership-db.ts`, `server/membership-router.ts`

---

## 2. تكليفات المعلمين (Teaching Assignments)

- واجهة جديدة في شاشة الإدارة لاختيار المعلم والصف والمادة وحفظ التكليف.
- إيقاف/تفعيل التكليف بدل حذفه.
- زر «حفظ التكليف» لا يعمل قبل اختيار العناصر الثلاثة.
- الخادم يتحقق أن المعلم عضو فعال، وأن الصف والمادة لنفس المدرسة.

**الملفات:** `app/(tabs)/admin.tsx`, `server/membership-db.ts`

---

## 3. سجل التدقيق (Audit Log)

جدول جديد `audit_logs` يسجل:

- `school_id`, `actor_open_id`, `actor_user_id`
- `action` مثل `task.create`, `class_member.add`, `membership.upsert`
- `target_type`, `target_id`
- `before` / `after` / `metadata` بصيغة JSONB
- `created_at`

الأحداث المسجلة حاليًا:

- إنشاء صف / مادة / أرشفة مادة.
- إضافة أو تعديل عضوية مدرسة.
- إضافة أو حذف أو استيراد أعضاء صف.
- ربط أو حذف ولي أمر.
- حفظ أو إيقاف تكليف معلم.
- إنشاء مهمة.
- إنشاء أول مدرسة عبر سكربت bootstrap.

القراءة متاحة لمدير المدرسة فقط عبر `audit.list` مع حد أقصى 200 صف.

**الملفات:** `server/audit-db.ts`, `server/audit-router.ts`, `drizzle/postgres-migrations/0003_phase1_integrity_and_audit.sql`

> **ملاحظة تصميم:** فشل كتابة سجل التدقيق لا يُفشل العملية الأصلية؛ يُطبع تحذير فقط. هذا مقصود حتى لا يتوقف التطبيق بسبب مشكلة ثانوية، لكنه يعني أن السجل قد يفقد حدثًا نادرًا عند انقطاع قاعدة البيانات.

---

## 4. سلامة البيانات على مستوى قاعدة البيانات

أضيفت Triggers تمنع أي كتابة غير متسقة حتى لو جاءت من خارج التطبيق:

| الجدول | القاعدة |
|---|---|
| `study_tasks` | الصف والمادة يجب أن يتبعا مدرسة المهمة |
| `class_members` | الطالب يجب أن يكون عضوية طالب فعالة في مدرسة الصف |
| `task_assignments` | الطالب يجب أن يكون عضوية طالب فعالة في مدرسة المهمة |
| `teaching_assignments` | المعلم فعال في مدرسة الصف، والمادة لنفس المدرسة |

كما أضيفت فهارس تفرد:

- `classes (school_id, name)`
- `subjects (school_id, lower(name))`

> **تحذير قبل التطبيق:** إذا كانت قاعدة البيانات الحالية تحتوي صفوفًا أو مواد مكررة بالاسم داخل نفس المدرسة، سيفشل إنشاء الفهرس الفريد. نظّف التكرار أولًا أو احذف السطور المناسبة من الترحيل.

---

## 5. منع تكرار المهام (Idempotency)

- عمود جديد `study_tasks.idempotency_key`.
- فهرس فريد `(school_id, created_by, idempotency_key)`.
- `tasks.create` يقبل `idempotencyKey` اختياريًا (8–128 حرفًا).
- إعادة إرسال نفس الطلب تعيد المهمة الأصلية بدل إنشاء نسخة ثانية.
- يعمل أيضًا مع الطلبات المتزامنة عبر `ON CONFLICT DO NOTHING` ثم إعادة القراءة.

**الملفات:** `server/tasks-db.ts`, `server/tasks-router.ts`, `drizzle/postgres-schema.ts`

---

## 6. إنشاء أول مدرسة (Bootstrap)

سكربت جديد:

```bash
BOOTSTRAP_CONFIRM=YES pnpm bootstrap:school \
  --school "مدرسة النور" \
  --code nour-school \
  --admin-open-id "openId-الحساب" \
  --admin-name "اسم المدير"
```

- يرفض العمل بدون `BOOTSTRAP_CONFIRM=YES`.
- ينشئ/يحدّث `app_users` و`schools` و`school_memberships`.
- يسجل الحدث `school.bootstrap` في سجل التدقيق.
- آمن للتكرار بفضل `ON CONFLICT`.

**الملف:** `scripts/bootstrap-school.ts`

---

## 7. واجهة الإدارة

أضيف إلى `app/(tabs)/admin.tsx`:

- منتقي مدرسة عند إدارة أكثر من مدرسة.
- اختيار صف من القائمة (تمييز بصري).
- بطاقة «أعضاء الصف»: اختيار طالب متاح أو لصق `openId`، إضافة، إزالة، واستيراد جماعي.
- بطاقة «تكليفات المعلمين»: اختيار معلم/صف/مادة وحفظ، وقائمة التكليفات مع إيقاف/تفعيل.
- بطاقة «سجل التدقيق»: آخر 25 حدثًا.

---

## 8. التحقق

| الأمر | النتيجة |
|---|---|
| `pnpm check` | ✅ يمر |
| `pnpm lint` | ✅ يمر (تحذير `MODULE_TYPELESS_PACKAGE_JSON` فقط) |
| `pnpm test` | ✅ **44 ناجحًا**، 4 متخطاة |
| `pnpm build` | ✅ ينتج `dist/index.js` |

اختبارات جديدة:

- `tests/phase1.membership-audit.test.ts`: رفض طالب خارج المدرسة، إضافة طالب صحيح، استيراد جزئي، صلاحيات سجل التدقيق، وإرجاع المهمة الأصلية عند تكرار `idempotencyKey`.

---

## 9. خطوات يدوية مطلوبة

```bash
docker compose up -d postgres
pnpm db:push:postgres        # يطبق 0003 تلقائيًا
BOOTSTRAP_CONFIRM=YES pnpm bootstrap:school --school "..." --code "..." --admin-open-id "..."
pnpm dev
```

> إذا كانت لديك قاعدة بيانات قديمة بها صفوف/مواد مكررة، راجع التحذير في القسم 4 قبل الترحيل.

---

## 10. ما بقي للمرحلة 2

- [ ] واجهة تسجيل الدخول وربط `startOAuthLogin` بزر فعلي.
- [ ] منتقي مدرسة موحد لكل الشاشات (وليس شاشة الإدارة فقط).
- [ ] واجهة إنشاء المهام للمعلم مرتبطة بالتكليفات.
- [ ] إشعارات Push حقيقية واختبار على جهاز.
- [ ] توحيد مصدر الهوية بين MySQL وPostgreSQL.
- [ ] اختبارات تكامل PostgreSQL حقيقية في CI مع `TEST_DATABASE_URL`.
