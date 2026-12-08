# هيكلة الأدوار والإشعارات

## نطاق المرحلة الأولى
المرحلة الأولى محلية فقط: يستخدم الجهاز `expo-notifications` لجدولة تذكير قبل المهمة بـ 30 دقيقة وملخص يومي الساعة 8:30 مساءً. لا يتم إنشاء Push Token ولا إرسال عبر الخادم في هذه المرحلة. يجب تنفيذ طلب الإذن بعد تفاعل واضح من المستخدم، وليس عند فتح التطبيق تلقائيًا.

## الأدوار

يُفضّل فصل الدور عن حساب المستخدم حتى يمكن أن يمتلك الشخص أكثر من سياق لاحقًا، مثل ولي أمر لديه أكثر من ابن. الأدوار المقترحة هي `teacher`, `student`, `parent`, و`school_admin`.

## الجداول المقترحة

### users
يمثل حساب الدخول الأساسي: `id`, `name`, `email`, `phone`, `authProvider`, `status`, `createdAt`, `updatedAt`.

### schools
يمثل المدرسة: `id`, `name`, `code`, `timezone`, `createdAt`.

### school_memberships
يربط المستخدم بالمدرسة والدور: `id`, `schoolId`, `userId`, `role`, `status`, `createdAt`. يجب وضع قيد فريد على `(schoolId, userId, role)`.

### classes
يمثل الصف أو الفصل الدراسي: `id`, `schoolId`, `name`, `grade`, `academicYear`.

### class_members
يربط الطالب بالصف: `classId`, `studentUserId`, `status`.

### parent_student_links
يربط ولي الأمر بالطالب: `parentUserId`, `studentUserId`, `relationship`, `isPrimary`.

### subjects
يمثل المادة داخل المدرسة: `id`, `schoolId`, `name`, `color`, `isActive`.

### teaching_assignments
يربط المعلم بالمادة والصف: `id`, `teacherUserId`, `subjectId`, `classId`.

### study_tasks
يمثل الدرس أو الواجب أو الامتحان الذي ينشئه المعلم: `id`, `schoolId`, `classId`, `subjectId`, `createdByUserId`, `title`, `type`, `description`, `startsAt`, `dueAt`, `durationMinutes`, `priority`, `status`, `createdAt`, `updatedAt`.

### task_assignments
يربط المهمة بطلاب محددين عند الحاجة: `taskId`, `studentUserId`, `assignedAt`.

### task_progress
يسجل حالة الطالب: `taskId`, `studentUserId`, `status`, `startedAt`, `completedAt`, `minutesSpent`, `updatedAt`. يجب وضع قيد فريد على `(taskId, studentUserId)`.

### notification_preferences
إعدادات كل مستخدم: `userId`, `enabled`, `minutesBeforeTask`, `dailySummaryEnabled`, `dailySummaryTime`, `quietHoursStart`, `quietHoursEnd`, `updatedAt`.

### notification_devices
الأجهزة المسجلة للإشعارات السحابية في المرحلة الثانية: `id`, `userId`, `expoPushToken`, `platform`, `appVersion`, `lastSeenAt`, `disabledAt`. يجب وضع قيد فريد على `expoPushToken`.

### notification_events
سجل الإشعارات المطلوب إرسالها: `id`, `schoolId`, `recipientUserId`, `type`, `title`, `body`, `entityType`, `entityId`, `scheduledFor`, `dedupeKey`, `status`, `createdAt`, `sentAt`.

### notification_deliveries
نتيجة الإرسال لكل جهاز: `id`, `notificationEventId`, `deviceId`, `providerMessageId`, `status`, `errorCode`, `attemptCount`, `lastAttemptAt`, `deliveredAt`, `readAt`.

## قواعد الصلاحيات

المعلم ينشئ ويعدل المهام الخاصة بصفوفه ومواده فقط. الطالب يقرأ المهام المرتبطة به ويعدل `task_progress` الخاص به فقط. ولي الأمر يقرأ تقدم الطلاب المرتبطين بحسابه ولا يعدل إنجاز الطالب. إدارة المدرسة تدير المدرسة والصفوف والعضويات وتقرأ التقارير العامة.

## بداية الربط الفعلي بالحسابات

مصادقة Manus OAuth موجودة أصلًا وتوفر `openId` موثقًا. أضيف مسار `roles.profile` محمي يعيد عضويات المستخدم من `school_memberships` مع المدرسة والصف، ويحوّل `school_admin` إلى دور لوحة الإدارة داخل التطبيق. شاشة لوحة اليوم تعرض الأدوار الموجودة في العضويات فقط عند نجاح الاستعلام؛ وإذا لم يوجد حساب أو قاعدة PostgreSQL تعود إلى وضع المعاينة المحلي.

الخطوة التالية لإكمال هذا البند هي توفير واجهات إدارة المدرسة لإنشاء المدارس والصفوف والعضويات وروابط ولي الأمر والطالب، ثم تحويل إنشاء المهام وتقدم الطالب من التخزين المحلي إلى الجداول المركزية مع تطبيق قواعد الصلاحيات المذكورة أعلاه.

## الانتقال إلى المرحلة الثانية
عند إضافة الخادم: يسجل التطبيق الجهاز بعد تسجيل الدخول، ويرسل الخادم إشعارًا عند إنشاء مهمة أو قرب موعدها. يجب استخدام `dedupeKey` لمنع التكرار، واحترام المنطقة الزمنية للمدرسة، وتسجيل حالة كل محاولة إرسال. لا ينبغي وضع أي Expo Push Token في AsyncStorage كنظام صلاحيات؛ التخزين المركزي المرتبط بالمستخدم هو المصدر المعتمد.
