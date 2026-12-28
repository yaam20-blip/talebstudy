# دليل الإطلاق التجريبي والتشغيل المؤسسي — منصة مساري التعليمي (`talebstudy`)

## 1) تفعيل مراقبة الأخطاء الحية (Sentry)
1. أنشئ مشروعين في Sentry (أو مشروعاً واحداً للويب/الجوال والخادم):
   - أضف `SENTRY_DSN=https://<key>@<host>/<project>` في `.env` الخادم (أو متغيرات بيئة الإنتاج).
   - أضف `EXPO_PUBLIC_SENTRY_DSN=https://<key>@<host>/<project>` لتطبيق الويب والجوال وسطح المكتب.
2. تحقّق من الاتصال وإرسال حدث اختباري:
   ```bash
   pnpm verify:sentry -- --send
   ```
3. يلتقط الخادم تلقائياً جميع أخطاء Express/tRPC و`unhandledRejection` و`uncaughtException`، كما يلتقط `AppErrorBoundary` أخطاء React على الواجهة.

---

## 2) النسخ الاحتياطي وتمرين الاستعادة الدوري (Backup & DR Drill)
- **على Windows (البيئة المحلية / الخادم الداخلي):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\backup-restore-drill.ps1
  ```
  - يأخذ نسخة `pg_dump -Fc` من `talebstudy_dev`، يستعيدها في `talebstudy_test`، ويتحقق من تطابق عدد الصفوف 100% دون المساس بأي قاعدة ERP.
- **على Linux VPS (الإنتاج عبر Docker):**
  - تعمل خدمة `backup` المزوّدة بـ `rclone` (`deploy/Dockerfile.backup`) يومياً وترفع النسخ تلقائياً إلى S3 / Cloudflare R2 عند ضبط `S3_BACKUP_BUCKET`.
  - للاستعادة: `sh deploy/pg-restore.sh /backups/talebstudy_<stamp>.dump`.
- **الهدف التشغيلي:** `RPO ≤ 24 ساعة` و`RTO ≤ 15 دقيقة`.

---

## 3) توقيع تطبيق Windows وإصدارات Android (EAS)
أضف الأسرار التالية في **GitHub Repository → Settings → Secrets and variables → Actions**:
| السر | الغرض |
| --- | --- |
| `WIN_CSC_LINK` | شهادة Authenticode (`.pfx` بترميز Base64 أو رابط آمن) لتوقيع `Masari-Edu-Desktop-*.exe` وإزالة تحذير Windows SmartScreen |
| `WIN_CSC_KEY_PASSWORD` | كلمة مرور شهادة `.pfx` |
| `EXPO_TOKEN` | رمز Expo EAS لبناء حزمة Android الإنتاجية (`.aab`) تلقائياً لمتجر Google Play |

لإطلاق إصدار جديد موقّع تلقائياً:
```bash
git tag v1.6.0
git push origin v1.6.0
```
سيقوم مسار `.github/workflows/release.yml` تلقائياً ببناء تطبيق Windows الموقّع + إطلاق بناء Android `.aab` على EAS ونشر الإصدار في GitHub Releases.

---

## 4) بروتوكول الإطلاق التجريبي على مدرسة أو مدرستين (Pilot Rollout — أسبوعان)

### قبل الإطلاق (اليوم 0)
- [ ] التحقق من `GET /api/ready` (`{"ok":true,"database":"up"}`) ونجاح `pnpm verify:prod`.
- [ ] تفعيل `SENTRY_DSN` و`EXPO_PUBLIC_SENTRY_DSN` والتأكد من وصول حدث الاختبار.
- [ ] تشغيل تمرين النسخ الاحتياطي والاستعادة (`backup-restore-drill.ps1`) بنجاح 100%.
- [ ] إنشاء المدرسة التجريبية عبر لوحة قيادة المنصة (`system_owner`) مع تفعيل سياسة `requireMfaForSensitiveRoles` لمدير المدرسة.
- [ ] استيراد المعلمين والطلاب عبر CSV (`previewBulkImport` ← `commitBulkImport`) وتوزيع رموز الدخول المؤقتة (`must_change_password = true`).

### خلال الأسبوعين التجريبيين (مؤشرات المراقبة اليومية)
- **استقرار الخادم:** نسبة أخطاء `5xx < 0.2%`، وزمن استجابة `P95 < 200ms`.
- **الفصول المباشرة والسبورة:** تجربة حصة فعلية بـ 20–35 طالباً مع التحقق من ثبات WebSocket والصوت/الفيديو.
- **الاختبارات والواجبات:** التحقق من حفظ مسودات الإجابات والتسليم التلقائي وإشعارات أولياء الأمور.
- **النسخ الاحتياطي:** مراجعة سجل النسخة اليومية في S3/R2 مرة كل 48 ساعة.

### معايير التوسع (Go / No-Go) بعد أسبوعين
- صفر أخطاء حرجة غير محلولة في Sentry خلال آخر 7 أيام.
- نجاح 100% في تمرين استعادة النسخة الاحتياطية الأسبوعي.
- رضا المعلمين والإدارة في المدرسة التجريبية (`≥ 85%`) قبل فتح التسجيل لمدارس إضافية وتفعيل `pgbouncer` (`--profile pooling`).
