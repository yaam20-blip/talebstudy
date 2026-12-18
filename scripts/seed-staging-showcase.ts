import "dotenv/config";
import { recordSlotAttendance } from "../server/attendance-db";
import { createWeeklyExam, submitExamAttempt } from "../server/exams-db";
import {
  addTeacherFeedback,
  recordAndApproveLesson,
  recordStudySession,
  upsertTimetableSlot,
} from "../server/learning-db";
import { createSubjectResource } from "../server/library-db";
import { getNotificationPool } from "../server/notifications-db";
import { createBankQuestion } from "../server/question-bank-db";
import { hashPassword } from "../server/_core/password";

/**
 * سكربت تجهيز مدرسة نموذجية للصف الثالث الثانوي — القسم العلمي (مساري التعليمي)
 * آمن وقابل للتكرار (Idempotent) بدون أي حذف أو تعديل على البيانات القائمة.
 * يتطلب SEED_STAGING_CONFIRM=YES واسم قاعدة بيانات يحتوي على staging|dev|test|local.
 */

const SHOWCASE_PASSWORD = process.env.SHOWCASE_PASSWORD?.trim() || "Masari2026!";
const SCHOOL_CODE = "masari-sec3-sci";

const ACCOUNTS = {
  admin: {
    openId: "masari-admin-01",
    email: "admin@masari.edu",
    name: "أ. عبدالله المنصور (مدير المدرسة)",
    role: "school_admin" as const,
  },
  teacher: {
    openId: "masari-teacher-01",
    email: "teacher@masari.edu",
    name: "أ. خالد العتيبي (معلم العلوم والرياضيات)",
    role: "teacher" as const,
  },
  student: {
    openId: "masari-student-01",
    email: "student@masari.edu",
    name: "سلمان الأحمد (ثالث ثانوي علمي)",
    role: "student" as const,
  },
  student2: {
    openId: "masari-student-02",
    email: "student2@masari.edu",
    name: "عمر الحربي (ثالث ثانوي علمي)",
    role: "student" as const,
  },
  parent: {
    openId: "masari-parent-01",
    email: "parent@masari.edu",
    name: "أبو سلمان (ولي الأمر)",
    role: "parent" as const,
  },
};

const SUBJECTS_DEF = [
  { key: "math", name: "الرياضيات", color: "#1D5FAF" },
  { key: "physics", name: "الفيزياء", color: "#0F766E" },
  { key: "chemistry", name: "الكيمياء", color: "#7C3AED" },
  { key: "biology", name: "الأحياء", color: "#16865A" },
  { key: "arabic", name: "اللغة العربية", color: "#B54708" },
  { key: "english", name: "اللغة الإنجليزية", color: "#2563EB" },
] as const;

const WEEKLY_SCHEDULE: { dayOfWeek: number; subjects: [string, string, string] }[] = [
  { dayOfWeek: 0, subjects: ["math", "physics", "arabic"] },
  { dayOfWeek: 1, subjects: ["chemistry", "biology", "english"] },
  { dayOfWeek: 2, subjects: ["math", "physics", "arabic"] },
  { dayOfWeek: 3, subjects: ["chemistry", "biology", "english"] },
  { dayOfWeek: 4, subjects: ["math", "physics", "chemistry"] },
];

const PERIOD_TIMES: [string, string][] = [
  ["08:00", "08:45"],
  ["09:00", "09:45"],
  ["10:00", "10:45"],
];

function latestSchoolDateStr(): string {
  const now = new Date();
  const day = now.getUTCDay();
  // إذا كان اليوم الجمعة (5) أو السبت (6)، نربط الدروس النموذجية بأقرب يوم دراسي (الخميس)
  const delta = day === 5 ? -1 : day === 6 ? -2 : 0;
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + delta));
  return target.toISOString().slice(0, 10);
}

async function main() {
  if (process.env.SEED_STAGING_CONFIRM !== "YES") {
    throw new Error("Set SEED_STAGING_CONFIRM=YES to run the staging showcase seed.");
  }

  const connStr = process.env.POSTGRES_DATABASE_URL ?? process.env.SUPABASE_DATABASE_URL ?? "";
  if (!connStr) {
    throw new Error("POSTGRES_DATABASE_URL is required.");
  }
  const dbName = decodeURIComponent(new URL(connStr).pathname.replace(/^\//, ""));
  if (!/(staging|test|testing|ci|local|dev)/i.test(dbName)) {
    throw new Error(`Refusing to seed database '${dbName}' — allowed only on staging/dev/test/local.`);
  }

  const pool = getNotificationPool();
  const passwordHash = await hashPassword(SHOWCASE_PASSWORD);

  // 1. إنشاء/تحديث الحسابات الخمسة بكلمة مرور موثّقة scrypt
  const userIds: Record<keyof typeof ACCOUNTS, string> = {} as Record<keyof typeof ACCOUNTS, string>;
  for (const [k, acc] of Object.entries(ACCOUNTS) as [keyof typeof ACCOUNTS, (typeof ACCOUNTS)[keyof typeof ACCOUNTS]][]) {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO app_users (open_id, name, email, password_hash, login_method, daily_study_goal_minutes)
       VALUES ($1, $2, $3, $4, 'local', 180)
       ON CONFLICT (open_id) DO UPDATE SET
         name = EXCLUDED.name,
         email = EXCLUDED.email,
         password_hash = EXCLUDED.password_hash,
         login_method = 'local',
         updated_at = now()
       RETURNING id`,
      [acc.openId, acc.name, acc.email, passwordHash],
    );
    userIds[k] = res.rows[0].id;
  }

  // 2. المدرسة النموذجية للصف الثالث الثانوي العلمي
  const schoolRes = await pool.query<{ id: string }>(
    `INSERT INTO schools (name, code, timezone)
     VALUES ($1, $2, 'Asia/Riyadh')
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    ["الثانوية العلمية النموذجية (مساري التعليمي)", SCHOOL_CODE],
  );
  const schoolId = schoolRes.rows[0].id;

  // العضويات
  for (const [k, acc] of Object.entries(ACCOUNTS) as [keyof typeof ACCOUNTS, (typeof ACCOUNTS)[keyof typeof ACCOUNTS]][]) {
    await pool.query(
      `INSERT INTO school_memberships (school_id, user_id, role, active)
       VALUES ($1, $2, $3::app_role, true)
       ON CONFLICT (school_id, user_id, role) DO UPDATE SET active = true`,
      [schoolId, userIds[k], acc.role],
    );
  }
  // منح المعلم والمدير دوراً مزدوجاً اختيارياً؟ نبقي كل حساب بدوره النقي لتجربة واضحة،
  // مع السماح للمدير بعرض لوحة الإدارة وللمعلم بلوحة المعلم والاختبارات.

  // 3. الصف الثالث الثانوي — العلمي (شعبة أ)
  const existingClass = await pool.query<{ id: string }>(
    `SELECT id FROM classes WHERE school_id = $1 AND name = $2 LIMIT 1`,
    [schoolId, "الصف الثالث الثانوي — العلمي"],
  );
  const classId =
    existingClass.rows[0]?.id ??
    (
      await pool.query<{ id: string }>(
        `INSERT INTO classes (school_id, name, grade, section, semester, academic_year)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [schoolId, "الصف الثالث الثانوي — العلمي", "الثالث الثانوي", "علمي أ", "الفصل الأول", "2026/2027"],
      )
    ).rows[0].id;

  // ربط الطالبين بالصف وبولي الأمر
  await pool.query(
    `INSERT INTO class_members (class_id, student_id)
     VALUES ($1, $2), ($1, $3)
     ON CONFLICT DO NOTHING`,
    [classId, userIds.student, userIds.student2],
  );
  await pool.query(
    `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
     VALUES ($1, $2, 'الأب', true), ($1, $3, 'الأب', false)
     ON CONFLICT DO NOTHING`,
    [userIds.parent, userIds.student, userIds.student2],
  );

  // 4. المواد الست للفرع العلمي
  const subjectIds: Record<string, string> = {};
  for (const s of SUBJECTS_DEF) {
    const ex = await pool.query<{ id: string }>(
      `SELECT id FROM subjects WHERE school_id = $1 AND name = $2 LIMIT 1`,
      [schoolId, s.name],
    );
    subjectIds[s.key] =
      ex.rows[0]?.id ??
      (
        await pool.query<{ id: string }>(
          `INSERT INTO subjects (school_id, name, color, active) VALUES ($1, $2, $3, true) RETURNING id`,
          [schoolId, s.name, s.color],
        )
      ).rows[0].id;
  }

  // 5. جدول الحصص الأسبوعي (الأحد – الخميس)
  const slotByKey = new Map<string, string>();
  for (const dayPlan of WEEKLY_SCHEDULE) {
    for (let idx = 0; idx < dayPlan.subjects.length; idx++) {
      const subjKey = dayPlan.subjects[idx];
      const [startTime, endTime] = PERIOD_TIMES[idx];
      const slot = await upsertTimetableSlot(ACCOUNTS.admin, {
        schoolId,
        classId,
        subjectId: subjectIds[subjKey],
        teacherOpenId: ACCOUNTS.teacher.openId,
        dayOfWeek: dayPlan.dayOfWeek,
        periodNumber: idx + 1,
        startTime,
        endTime,
        room: `قاعة 30${idx + 1}`,
      });
      slotByKey.set(`${dayPlan.dayOfWeek}:${subjKey}`, slot.id as string);
    }
  }

  // 6. اعتماد 3 دروس نموذجية (رياضيات + فيزياء + كيمياء) + جلسات مذاكرة + تغذية راجعة
  const lessonDate = latestSchoolDateStr();
  const mathSlotId = slotByKey.get("0:math")!;
  const physSlotId = slotByKey.get("0:physics")!;
  const chemSlotId = slotByKey.get("1:chemistry")!;

  const mathLesson = await recordAndApproveLesson(ACCOUNTS.teacher, {
    slotId: mathSlotId,
    lessonDate,
    unitName: "الوحدة الثانية: التفاضل",
    lessonTitle: "قواعد الاشتقاق وتطبيقاته",
    lessonTopic: "مشتقة كثيرات الحدود وقاعدة السلسلة",
    pagesRef: "ص 62 - 68",
    keyPoints: ["مشتقة الدالة الثابتة تساوي صفرًا", "قاعدة القوة: d/dx(x^n) = n·x^(n-1)", "قاعدة السلسلة للدوال المركبة"],
    homeworkInstructions: "مراجعة القواعد وحل مسائل 1 إلى 5 من تدريبات الكتاب المدرسي.",
    homeworkCategory: "حل تدريبات",
    homeworkPriority: "عالية",
    homeworkEstimatedMinutes: 35,
    approve: true,
    enableCumulativeReview: true,
  });

  const physLesson = await recordAndApproveLesson(ACCOUNTS.teacher, {
    slotId: physSlotId,
    lessonDate,
    unitName: "الوحدة الأولى: الميكانيكا",
    lessonTitle: "قوانين نيوتن للحركة",
    lessonTopic: "تطبيقات القانون الثاني لنيوتن (F = m·a)",
    pagesRef: "ص 40 - 46",
    keyPoints: ["القصور الذاتي ومفهوم الاتزان", "العلاقة الطردية بين القوة والتسارع", "تحليل القوى على سطح مائل"],
    homeworkInstructions: "تلخيص القوانين الثلاثة وحل 3 مسائل تطبيقية على القانون الثاني لنيوتن.",
    homeworkCategory: "مراجعة درس",
    homeworkPriority: "عالية",
    homeworkEstimatedMinutes: 30,
    approve: true,
    enableCumulativeReview: true,
  });

  await recordAndApproveLesson(ACCOUNTS.teacher, {
    slotId: chemSlotId,
    lessonDate,
    unitName: "الوحدة الأولى: البنية الذرية",
    lessonTitle: "الروابط الكيميائية",
    lessonTopic: "الفرق بين الرابطة الأيونية والتساهمية",
    pagesRef: "ص 28 - 33",
    keyPoints: ["انتقال الإلكترونات في الرابطة الأيونية", "المشاركة الإلكترونية في الرابطة التساهمية", "القطبية الكهروسالبية"],
    homeworkInstructions: "مقارنة بين خواص المركبات الأيونية والتساهمية مع أمثلة.",
    homeworkCategory: "واجب مدرسي",
    homeworkPriority: "متوسطة",
    homeworkEstimatedMinutes: 25,
    approve: true,
    enableCumulativeReview: false,
  });

  // تسجيل جلسات مذاكرة فعلية للطالب الأول (إن لم تُسجّل مسبقًا لنفس المهمة)
  if (physLesson.primaryTaskId) {
    const existingSess = await pool.query(
      `SELECT 1 FROM study_sessions WHERE student_id = $1 AND task_id = $2 LIMIT 1`,
      [userIds.student, physLesson.primaryTaskId],
    );
    if (!existingSess.rows[0]) {
      await recordStudySession(ACCOUNTS.student, {
        taskId: physLesson.primaryTaskId,
        startedAt: new Date(Date.now() - 45 * 60_000),
        endedAt: new Date(Date.now() - 10 * 60_000),
        durationSeconds: 35 * 60,
        markCompleted: true,
      });
      await addTeacherFeedback(ACCOUNTS.teacher, {
        taskId: physLesson.primaryTaskId,
        studentId: userIds.student,
        feedback: "أحسنت يا سلمان! التزام ممتاز وخطوات حل منظمة في مسائل نيوتن.",
      });
    }
  }
  if (mathLesson.primaryTaskId) {
    const existingMathSess = await pool.query(
      `SELECT 1 FROM study_sessions WHERE student_id = $1 AND task_id = $2 LIMIT 1`,
      [userIds.student, mathLesson.primaryTaskId],
    );
    if (!existingMathSess.rows[0]) {
      await recordStudySession(ACCOUNTS.student, {
        taskId: mathLesson.primaryTaskId,
        startedAt: new Date(Date.now() - 25 * 60_000),
        endedAt: new Date(Date.now() - 5 * 60_000),
        durationSeconds: 20 * 60,
        markCompleted: false,
      });
    }
  }

  // 7. الحضور والغياب اليومي (سلمان حاضر، عمر غائب -> مهمة تعويضية وتنبيه لولي الأمر)
  await recordSlotAttendance(ACCOUNTS.teacher, {
    slotId: physSlotId,
    lessonDate,
    createMakeupTasks: true,
    records: [
      { studentId: userIds.student, status: "present" },
      { studentId: userIds.student2, status: "absent", note: "غياب عن الحصة الثانية — أُسندت مهمة تعويضية" },
    ],
  });

  // 8. مكتبة المادة («مكتبتي»)
  const libraryItems = [
    {
      subjectId: subjectIds.physics,
      title: "ملخص قوانين نيوتن للحركة والتسارع",
      resourceType: "summary" as const,
      description: "خريطة مفاهيم شاملة للقوانين الثلاثة مع أمثلة محلولة للصف الثالث الثانوي العلمي.",
    },
    {
      subjectId: subjectIds.math,
      title: "ورقة عمل: 15 مسألة محلولة على الاشتقاق",
      resourceType: "worksheet" as const,
      description: "تدريبات متدرجة من السهل إلى أسئلة نماذج الاختبارات النهائية.",
    },
    {
      subjectId: subjectIds.chemistry,
      title: "دليل الروابط الكيميائية والمعادلات الموزونة",
      resourceType: "reference" as const,
      description: "مقارنة سريعة بين الروابط الأيونية والتساهمية والهيدروجينية.",
    },
  ];
  for (const item of libraryItems) {
    const ex = await pool.query(
      `SELECT 1 FROM subject_resources WHERE school_id = $1 AND title = $2 LIMIT 1`,
      [schoolId, item.title],
    );
    if (!ex.rows[0]) {
      await createSubjectResource(ACCOUNTS.teacher, {
        schoolId,
        subjectId: item.subjectId,
        classId,
        title: item.title,
        resourceType: item.resourceType,
        description: item.description,
      });
    }
  }

  // 9. بنك الأسئلة الدائم (الفيزياء + الرياضيات)
  const bankDefs = [
    {
      subjectId: subjectIds.physics,
      topicLabel: "قوانين نيوتن",
      difficulty: "easy" as const,
      questionType: "true_false" as const,
      prompt: "يبقى الجسم الساكن ساكنًا ما لم تؤثر فيه قوة محصلة غير متزنة.",
      correctAnswer: "صح",
      points: 2,
    },
    {
      subjectId: subjectIds.physics,
      topicLabel: "القانون الثاني لنيوتن",
      difficulty: "medium" as const,
      questionType: "mcq" as const,
      prompt: "إذا أثرت قوة مقدارها 20 نيوتن في جسم كتلته 4 كجم فإن تسارعه يساوي:",
      options: ["5 م/ث²", "80 م/ث²", "16 م/ث²", "0.2 م/ث²"],
      correctAnswer: "5 م/ث²",
      points: 3,
    },
    {
      subjectId: subjectIds.math,
      topicLabel: "أساسيات التفاضل",
      difficulty: "easy" as const,
      questionType: "true_false" as const,
      prompt: "مشتقة الدالة الثابتة f(x) = 7 تساوي صفرًا.",
      correctAnswer: "صح",
      points: 2,
    },
    {
      subjectId: subjectIds.math,
      topicLabel: "قاعدة القوة",
      difficulty: "hard" as const,
      questionType: "mcq" as const,
      prompt: "مشتقة الدالة f(x) = 3x⁴ بالنسبة إلى x هي:",
      options: ["12x³", "3x³", "12x⁴", "4x³"],
      correctAnswer: "12x³",
      points: 3,
    },
  ];
  const physBankIds: string[] = [];
  const mathBankIds: string[] = [];
  for (const b of bankDefs) {
    const ex = await pool.query<{ id: string }>(
      `SELECT id FROM question_bank WHERE school_id = $1 AND prompt = $2 LIMIT 1`,
      [schoolId, b.prompt],
    );
    const id =
      ex.rows[0]?.id ??
      (await createBankQuestion(ACCOUNTS.teacher, { schoolId, ...b })).id;
    if (b.subjectId === subjectIds.physics) physBankIds.push(id);
    if (b.subjectId === subjectIds.math) mathBankIds.push(id);
  }

  // 10. اختبار أسبوعي (الفيزياء) + اختبار تشخيصي (الرياضيات)
  const weeklyTitle = "الاختبار الأسبوعي الأول — الفيزياء (قوانين الحركة)";
  const existingWeekly = await pool.query<{ id: string }>(
    `SELECT id FROM weekly_exams WHERE school_id = $1 AND title = $2 LIMIT 1`,
    [schoolId, weeklyTitle],
  );
  let weeklyExamId = existingWeekly.rows[0]?.id;
  if (!weeklyExamId) {
    const created = await createWeeklyExam(ACCOUNTS.teacher, {
      schoolId,
      classId,
      subjectId: subjectIds.physics,
      title: weeklyTitle,
      examKind: "weekly",
      lessonRecordIds: [physLesson.lessonRecordId],
      bankQuestionIds: physBankIds,
      durationMinutes: 20,
      passPercent: 60,
    });
    weeklyExamId = created.examId;
  }

  // تسليم محاولة للطالب الثاني فقط (لتظهر تقارير الفصل والمدرسة مباشرة ويبقى الاختبار مفتوحاً للطالب الأول!)
  const existingAttempt2 = await pool.query(
    `SELECT 1 FROM exam_attempts WHERE exam_id = $1 AND student_id = $2 LIMIT 1`,
    [weeklyExamId, userIds.student2],
  );
  if (!existingAttempt2.rows[0]) {
    const qs = await pool.query<{ id: string; correctAnswer: string | null }>(
      `SELECT id, correct_answer AS "correctAnswer" FROM exam_questions WHERE exam_id = $1`,
      [weeklyExamId],
    );
    const answers: Record<string, string> = {};
    qs.rows.forEach((q, idx) => {
      // يجيب على معظمها صح ويخطئ في واحد لإبراز تحليل نقاط الضعف والمهمة العلاجية
      answers[q.id] = idx === 0 ? "إجابة غير دقيقة" : (q.correctAnswer ?? "صح");
    });
    await submitExamAttempt(ACCOUNTS.student2, { examId: weeklyExamId, answers });
  }

  const diagTitle = "الاختبار التشخيصي — مدخل وحدة التفاضل والاشتقاق";
  const existingDiag = await pool.query<{ id: string }>(
    `SELECT id FROM weekly_exams WHERE school_id = $1 AND title = $2 LIMIT 1`,
    [schoolId, diagTitle],
  );
  if (!existingDiag.rows[0]) {
    await createWeeklyExam(ACCOUNTS.teacher, {
      schoolId,
      classId,
      subjectId: subjectIds.math,
      title: diagTitle,
      examKind: "diagnostic",
      lessonRecordIds: [],
      bankQuestionIds: mathBankIds,
      durationMinutes: 15,
      passPercent: 60,
    });
  }

  // تأسيس حسابي مالك النظام ومدير المنصة للمعاينة المباشرة على Staging (بشكل آمن وقابل للتكرار)
  const platformAccounts = [
    {
      openId: "masari-owner-01",
      email: "owner@masari.edu",
      name: "أ. فيصل القحطاني (مالك النظام)",
      platformRole: "system_owner",
    },
    {
      openId: "masari-platform-01",
      email: "platform@masari.edu",
      name: "م. سارة الدوسري (مدير المنصة)",
      platformRole: "platform_super_admin",
    },
  ];
  for (const pa of platformAccounts) {
    await pool.query(
      `INSERT INTO app_users (open_id, name, email, role, platform_role, password_hash, login_method, account_status)
       VALUES ($1, $2, $3, 'admin', $4, $5, 'local', 'active')
       ON CONFLICT (open_id) DO UPDATE SET
         name = EXCLUDED.name,
         email = EXCLUDED.email,
         role = 'admin',
         platform_role = EXCLUDED.platform_role,
         password_hash = EXCLUDED.password_hash,
         account_status = 'active',
         updated_at = now()`,
      [pa.openId, pa.name, pa.email, pa.platformRole, passwordHash],
    );
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        database: dbName,
        schoolId,
        schoolCode: SCHOOL_CODE,
        classId,
        lessonDate,
        accounts: [
          ...platformAccounts.map((a) => ({ role: a.platformRole, email: a.email })),
          ...Object.values(ACCOUNTS).map((a) => ({ role: a.role, email: a.email })),
        ],
      },
      null,
      2,
    ),
  );
  await pool.end();
}

main().catch((err) => {
  console.error("[seed:staging] failed:", err);
  process.exit(1);
});
