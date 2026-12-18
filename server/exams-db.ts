import { TRPCError } from "@trpc/server";
import { writeAuditLog } from "./audit-db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships, type SchoolRole } from "./roles-db";

export type ExamUser = { openId: string; name?: string | null; email?: string | null };

export const EXAM_QUESTION_TYPES = ["mcq", "true_false", "fill_blank", "short_answer", "essay"] as const;
export type ExamQuestionType = (typeof EXAM_QUESTION_TYPES)[number];

export const EXAM_KINDS = ["weekly", "diagnostic"] as const;
export type ExamKind = (typeof EXAM_KINDS)[number];

const OBJECTIVE_TYPES = new Set<ExamQuestionType>(["mcq", "true_false", "fill_blank"]);

function normalizeAnswer(value: string | undefined | null): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export async function listApprovedLessonsForExam(
  user: ExamUser,
  input: { schoolId: string; classId: string; subjectId: string; daysBack?: number },
) {
  const actorId = await ensureNotificationUser(user);
  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === input.schoolId && m.role === "school_admin");
  const pool = getNotificationPool();

  if (!isAdmin) {
    const assigned = await pool.query(
      `SELECT 1 FROM teaching_assignments
       WHERE teacher_id = $1 AND class_id = $2 AND subject_id = $3 AND active = true
       LIMIT 1`,
      [actorId, input.classId, input.subjectId],
    );
    if (!assigned.rows[0]) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لست مكلفاً بهذا الصف والمادة." });
    }
  }

  const daysBack = Math.min(60, Math.max(1, input.daysBack ?? 14));
  const res = await pool.query<{
    id: string;
    lessonDate: string;
    unitName: string | null;
    lessonTitle: string;
    lessonTopic: string;
    pagesRef: string | null;
    approvedAt: Date;
    activityCount: number;
  }>(
    `SELECT lr.id, lr.lesson_date::text AS "lessonDate", lr.unit_name AS "unitName",
            COALESCE(lr.lesson_title, 'درس') AS "lessonTitle",
            COALESCE(lr.lesson_topic, '') AS "lessonTopic",
            lr.pages_ref AS "pagesRef", lr.approved_at AS "approvedAt",
            (SELECT count(*)::int FROM lesson_review_activities a
             WHERE a.lesson_record_id = lr.id AND a.approved = true
               AND a.activity_type IN ('mcq', 'true_false', 'fill_blank', 'short_answer')) AS "activityCount"
     FROM lesson_records lr
     WHERE lr.school_id = $1 AND lr.class_id = $2 AND lr.subject_id = $3
       AND lr.approved_at IS NOT NULL
       AND lr.lesson_date >= (current_date - ($4::int * INTERVAL '1 day'))::date
     ORDER BY lr.lesson_date DESC, lr.created_at DESC
     LIMIT 30`,
    [input.schoolId, input.classId, input.subjectId, daysBack],
  );

  return res.rows.map((r) => ({
    ...r,
    approvedAt: r.approvedAt.toISOString(),
  }));
}

export async function createWeeklyExam(
  user: ExamUser,
  input: {
    schoolId: string;
    classId: string;
    subjectId: string;
    title: string;
    examKind?: ExamKind;
    weekStart?: string;
    weekEnd?: string;
    lessonRecordIds?: string[];
    bankQuestionIds?: string[];
    durationMinutes?: number;
    scheduledAt?: Date | null;
    opensAt?: Date | null;
    closesAt?: Date | null;
    passPercent?: number;
    customQuestions?: {
      lessonRecordId?: string | null;
      topicLabel?: string | null;
      questionType: ExamQuestionType;
      prompt: string;
      options?: string[] | null;
      correctAnswer?: string | null;
      points?: number;
    }[];
  },
) {
  const actorId = await ensureNotificationUser(user);
  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === input.schoolId && m.role === "school_admin");
  const examKind: ExamKind = input.examKind ?? "weekly";
  const pool = getNotificationPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    if (!isAdmin) {
      const assigned = await client.query(
        `SELECT 1 FROM teaching_assignments
         WHERE teacher_id = $1 AND class_id = $2 AND subject_id = $3 AND active = true
         LIMIT 1`,
        [actorId, input.classId, input.subjectId],
      );
      if (!assigned.rows[0]) {
        throw new TRPCError({ code: "FORBIDDEN", message: "يمكن للمعلم المكلف بهذا الصف والمادة فقط إنشاء الاختبار الأسبوعي." });
      }
    }

    const uniqueLessonIds = Array.from(new Set(input.lessonRecordIds ?? []));
    if (examKind === "weekly" && uniqueLessonIds.length === 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "يجب اختيار درس معتمد واحد على الأقل للاختبار الأسبوعي.",
      });
    }

    let lessonMap = new Map<
      string,
      { id: string; lessonTitle: string; lessonTopic: string; subjectName: string }
    >();
    if (uniqueLessonIds.length > 0) {
      const lessonsRes = await client.query<{
        id: string;
        lessonTitle: string;
        lessonTopic: string;
        subjectName: string;
      }>(
        `SELECT lr.id, COALESCE(lr.lesson_title, 'درس') AS "lessonTitle",
                COALESCE(lr.lesson_topic, '') AS "lessonTopic",
                s.name AS "subjectName"
         FROM lesson_records lr
         JOIN subjects s ON s.id = lr.subject_id
         WHERE lr.id = ANY($1::uuid[])
           AND lr.school_id = $2 AND lr.class_id = $3 AND lr.subject_id = $4
           AND lr.approved_at IS NOT NULL`,
        [uniqueLessonIds, input.schoolId, input.classId, input.subjectId],
      );

      if (lessonsRes.rows.length !== uniqueLessonIds.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "يجب أن تكون جميع الدروس المختارة للاختبار الأسبوعي دروساً معتمدة لنفس الصف والمادة.",
        });
      }
      lessonMap = new Map(lessonsRes.rows.map((l) => [l.id, l]));
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const weekStart = input.weekStart ?? todayStr;
    const weekEnd = input.weekEnd ?? todayStr;

    if (input.opensAt && input.closesAt && input.closesAt.getTime() <= input.opensAt.getTime()) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "وقت إغلاق الاختبار يجب أن يكون بعد وقت فتحه.",
      });
    }
    const effectiveScheduledAt = input.scheduledAt ?? input.opensAt ?? null;

    const examRes = await client.query<{ id: string }>(
      `INSERT INTO weekly_exams (
         school_id, class_id, subject_id, created_by, title, exam_kind,
         week_start, week_end, lesson_record_ids, duration_minutes, scheduled_at, opens_at, closes_at, pass_percent, published
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8::date, $9::jsonb, $10, $11, $12, $13, $14, true)
       RETURNING id`,
      [
        input.schoolId,
        input.classId,
        input.subjectId,
        actorId,
        input.title.trim(),
        examKind,
        weekStart,
        weekEnd,
        JSON.stringify(uniqueLessonIds),
        input.durationMinutes ?? 30,
        effectiveScheduledAt,
        input.opensAt ?? null,
        input.closesAt ?? null,
        input.passPercent ?? 60,
      ],
    );
    const examId = examRes.rows[0].id;

    let sortOrder = 0;

    // 1) سحب أسئلة معتمدة من أنشطة الدروس المختارة لهذا الأسبوع تلقائياً.
    if (uniqueLessonIds.length > 0) {
      const bankRes = await client.query<{
        lessonRecordId: string;
        activityType: string;
        prompt: string;
        options: string[] | null;
        answer: string | null;
      }>(
        `SELECT lesson_record_id AS "lessonRecordId", activity_type AS "activityType",
                prompt, options, answer
         FROM lesson_review_activities
         WHERE lesson_record_id = ANY($1::uuid[])
           AND approved = true
           AND activity_type IN ('mcq', 'true_false', 'fill_blank', 'short_answer')
         ORDER BY sort_order, created_at
         LIMIT 20`,
        [uniqueLessonIds],
      );

      for (const row of bankRes.rows) {
        const lesson = lessonMap.get(row.lessonRecordId);
        const qType = (EXAM_QUESTION_TYPES.includes(row.activityType as ExamQuestionType)
          ? row.activityType
          : "short_answer") as ExamQuestionType;
        await client.query(
          `INSERT INTO exam_questions (exam_id, lesson_record_id, topic_label, question_type, prompt, options, correct_answer, points, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)`,
          [
            examId,
            row.lessonRecordId,
            lesson ? `${lesson.lessonTitle}: ${lesson.lessonTopic}`.slice(0, 180) : null,
            qType,
            row.prompt,
            row.options ? JSON.stringify(row.options) : null,
            row.answer,
            qType === "short_answer" ? 3 : 2,
            sortOrder++,
          ],
        );
      }
    }

    // 2) سحب الأسئلة المختارة من بنك الأسئلة الدائم لنفس المدرسة والمادة.
    const uniqueBankIds = Array.from(new Set(input.bankQuestionIds ?? []));
    if (uniqueBankIds.length > 0) {
      const qbRes = await client.query<{
        id: string;
        topicLabel: string;
        questionType: ExamQuestionType;
        prompt: string;
        options: string[] | null;
        correctAnswer: string | null;
        points: number;
      }>(
        `SELECT id, topic_label AS "topicLabel", question_type AS "questionType",
                prompt, options, correct_answer AS "correctAnswer", points
         FROM question_bank
         WHERE id = ANY($1::uuid[])
           AND school_id = $2
           AND subject_id = $3`,
        [uniqueBankIds, input.schoolId, input.subjectId],
      );
      if (qbRes.rows.length !== uniqueBankIds.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "بعض الأسئلة المختارة من البنك لا تتبع نفس المدرسة والمادة.",
        });
      }
      const qbById = new Map(qbRes.rows.map((r) => [r.id, r]));
      for (const qbId of uniqueBankIds) {
        const row = qbById.get(qbId);
        if (!row) continue;
        await client.query(
          `INSERT INTO exam_questions (exam_id, lesson_record_id, topic_label, question_type, prompt, options, correct_answer, points, sort_order)
           VALUES ($1, NULL, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
          [
            examId,
            row.topicLabel,
            row.questionType,
            row.prompt,
            row.options ? JSON.stringify(row.options) : null,
            row.correctAnswer,
            row.points,
            sortOrder++,
          ],
        );
      }
    }

    // 3) إضافة أي أسئلة مخصصة أدخلها المعلم (اختيار متعدد، صح/خطأ، مسائل، مقالي).
    for (const q of input.customQuestions ?? []) {
      const lesson = q.lessonRecordId ? lessonMap.get(q.lessonRecordId) : undefined;
      await client.query(
        `INSERT INTO exam_questions (exam_id, lesson_record_id, topic_label, question_type, prompt, options, correct_answer, points, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)`,
        [
          examId,
          lesson ? lesson.id : null,
          q.topicLabel?.trim() || (lesson ? `${lesson.lessonTitle}: ${lesson.lessonTopic}`.slice(0, 180) : null),
          q.questionType,
          q.prompt.trim(),
          q.options ? JSON.stringify(q.options) : null,
          q.correctAnswer?.trim() || null,
          q.points ?? 2,
          sortOrder++,
        ],
      );
    }

    if (sortOrder === 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "لا يمكن إنشاء اختبار فارغ. اختر دروساً تحتوي على أنشطة معتمدة أو أضف سؤالاً واحداً على الأقل.",
      });
    }

    // إشعار طلاب الصف فقط بنشر الاختبار الأسبوعي.
    const studentsRes = await client.query<{ id: string }>(
      `SELECT cm.student_id AS id
       FROM class_members cm
       JOIN school_memberships sm ON sm.user_id = cm.student_id
       WHERE cm.class_id = $1 AND sm.school_id = $2 AND sm.role = 'student' AND sm.active = true`,
      [input.classId, input.schoolId],
    );
    const studentIds = studentsRes.rows.map((r) => r.id);
    const kindLabel = examKind === "diagnostic" ? "تشخيصي" : "أسبوعي";
    if (studentIds.length > 0) {
      await client.query(
        `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
         SELECT uid, 'weekly-exam', $2, $3, $4::jsonb, now(), ('weekly-exam:' || $5 || ':' || uid::text), 'queued'
         FROM UNNEST($1::uuid[]) AS uid
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          studentIds,
          `اختبار ${kindLabel} جديد: ${input.title.trim()}`,
          `تم نشر اختبار ${kindLabel} (${sortOrder} أسئلة · ${input.durationMinutes ?? 30} دقيقة).`,
          JSON.stringify({ examId, examKind }),
          examId,
        ],
      );
    }

    await writeAuditLog(
      {
        schoolId: input.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: "exam.create",
        targetType: "weekly_exam",
        targetId: examId,
        after: { title: input.title, examKind, questionCount: sortOrder, lessonsCount: uniqueLessonIds.length },
      },
      client,
    );

    await client.query("COMMIT");
    return { examId, examKind, questionCount: sortOrder, notifiedStudents: studentIds.length };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function listMyExams(user: ExamUser, input?: { asRole?: SchoolRole; schoolId?: string }) {
  const actorId = await ensureNotificationUser(user);
  const memberships = await getRoleMemberships(user);
  const scoped = input?.schoolId ? memberships.filter((m) => m.schoolId === input.schoolId) : memberships;
  const schoolIds = Array.from(new Set(scoped.map((m) => m.schoolId)));
  if (!schoolIds.length) return [];

  const roles = new Set(scoped.map((m) => m.role));
  const effectiveRole: SchoolRole =
    input?.asRole && roles.has(input.asRole)
      ? input.asRole
      : roles.has("student")
        ? "student"
        : roles.has("parent")
          ? "parent"
          : roles.has("teacher")
            ? "teacher"
            : "school_admin";

  const pool = getNotificationPool();

  if (effectiveRole === "student") {
    const res = await pool.query(
      `SELECT we.id, we.title, we.exam_kind AS "examKind", we.duration_minutes AS "durationMinutes", we.pass_percent AS "passPercent",
              we.week_start::text AS "weekStart", we.week_end::text AS "weekEnd",
              we.scheduled_at AS "scheduledAt", we.opens_at AS "opensAt", we.closes_at AS "closesAt",
              s.name AS "subjectName", s.color AS "subjectColor",
              c.name AS "className", COALESCE(t.name, t.open_id) AS "teacherName",
              (SELECT count(*)::int FROM exam_questions q WHERE q.exam_id = we.id) AS "questionCount",
              ea.id AS "attemptId",
              CASE WHEN ea.status = 'in_progress' THEN NULL ELSE ea.total_score END AS "totalScore",
              CASE WHEN ea.status = 'in_progress' THEN NULL ELSE ea.max_score END AS "maxScore",
              CASE WHEN ea.status = 'in_progress' THEN NULL ELSE ea.percent END AS percent,
              ea.status AS "attemptStatus", ea.weak_topics AS "weakTopics",
              ea.teacher_note AS "teacherNote"
       FROM class_members cm
       JOIN weekly_exams we ON we.class_id = cm.class_id AND we.published = true
       JOIN subjects s ON s.id = we.subject_id
       JOIN classes c ON c.id = we.class_id
       JOIN app_users t ON t.id = we.created_by
       LEFT JOIN exam_attempts ea ON ea.exam_id = we.id AND ea.student_id = $1
       WHERE cm.student_id = $1 AND we.school_id = ANY($2::uuid[])
       ORDER BY we.created_at DESC
       LIMIT 40`,
      [actorId, schoolIds],
    );
    return res.rows;
  }

  if (effectiveRole === "parent") {
    const res = await pool.query(
      `SELECT we.id, we.title, we.exam_kind AS "examKind", we.duration_minutes AS "durationMinutes", we.pass_percent AS "passPercent",
              we.week_start::text AS "weekStart", we.week_end::text AS "weekEnd",
              we.scheduled_at AS "scheduledAt", we.opens_at AS "opensAt", we.closes_at AS "closesAt",
              s.name AS "subjectName", s.color AS "subjectColor",
              c.name AS "className", COALESCE(stu.name, stu.open_id) AS "studentName",
              cm.student_id AS "studentId",
              (SELECT count(*)::int FROM exam_questions q WHERE q.exam_id = we.id) AS "questionCount",
              ea.id AS "attemptId",
              CASE WHEN ea.status = 'in_progress' THEN NULL ELSE ea.total_score END AS "totalScore",
              CASE WHEN ea.status = 'in_progress' THEN NULL ELSE ea.max_score END AS "maxScore",
              CASE WHEN ea.status = 'in_progress' THEN NULL ELSE ea.percent END AS percent,
              ea.status AS "attemptStatus", ea.weak_topics AS "weakTopics",
              ea.teacher_note AS "teacherNote"
       FROM parent_student_links psl
       JOIN app_users stu ON stu.id = psl.student_id
       JOIN class_members cm ON cm.student_id = psl.student_id
       JOIN weekly_exams we ON we.class_id = cm.class_id AND we.published = true
       JOIN subjects s ON s.id = we.subject_id
       JOIN classes c ON c.id = we.class_id
       LEFT JOIN exam_attempts ea ON ea.exam_id = we.id AND ea.student_id = psl.student_id
       WHERE psl.parent_id = $1 AND we.school_id = ANY($2::uuid[])
       ORDER BY we.created_at DESC
       LIMIT 50`,
      [actorId, schoolIds],
    );
    return res.rows;
  }

  const res = await pool.query(
    `SELECT we.id, we.title, we.exam_kind AS "examKind", we.duration_minutes AS "durationMinutes", we.pass_percent AS "passPercent",
            we.week_start::text AS "weekStart", we.week_end::text AS "weekEnd",
            we.scheduled_at AS "scheduledAt", we.opens_at AS "opensAt", we.closes_at AS "closesAt",
            s.name AS "subjectName", s.color AS "subjectColor",
            c.name AS "className",
            (SELECT count(*)::int FROM exam_questions q WHERE q.exam_id = we.id) AS "questionCount",
            (SELECT count(*)::int FROM exam_attempts ea WHERE ea.exam_id = we.id AND ea.status <> 'in_progress') AS "attemptCount",
            (SELECT COALESCE(ROUND(AVG(ea.percent))::int, 0) FROM exam_attempts ea WHERE ea.exam_id = we.id AND ea.status <> 'in_progress') AS "averagePercent",
            (SELECT count(*)::int FROM exam_attempts ea WHERE ea.exam_id = we.id AND ea.status = 'submitted') AS "pendingGradingCount"
     FROM weekly_exams we
     JOIN subjects s ON s.id = we.subject_id
     JOIN classes c ON c.id = we.class_id
     WHERE we.school_id = ANY($1::uuid[])
       AND ($2::boolean OR we.created_by = $3)
     ORDER BY we.created_at DESC
     LIMIT 40`,
    [schoolIds, effectiveRole === "school_admin", actorId],
  );
  return res.rows;
}

export async function getExamDetails(user: ExamUser, examId: string) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const examRes = await pool.query<{
    id: string;
    schoolId: string;
    classId: string;
    subjectId: string;
    createdBy: string;
    title: string;
    examKind: ExamKind;
    durationMinutes: number;
    passPercent: number;
    subjectName: string;
    className: string;
  }>(
    `SELECT we.id, we.school_id AS "schoolId", we.class_id AS "classId", we.subject_id AS "subjectId",
            we.created_by AS "createdBy", we.title, we.exam_kind AS "examKind", we.duration_minutes AS "durationMinutes",
            we.pass_percent AS "passPercent", s.name AS "subjectName", c.name AS "className"
     FROM weekly_exams we
     JOIN subjects s ON s.id = we.subject_id
     JOIN classes c ON c.id = we.class_id
     WHERE we.id = $1 LIMIT 1`,
    [examId],
  );
  const exam = examRes.rows[0];
  if (!exam) throw new TRPCError({ code: "NOT_FOUND", message: "الاختبار غير موجود." });

  const memberships = await getRoleMemberships(user);
  const isStaff =
    exam.createdBy === actorId ||
    memberships.some((m) => m.schoolId === exam.schoolId && m.role === "school_admin");

  if (!isStaff) {
    const allowed = await pool.query(
      `SELECT 1 FROM class_members WHERE class_id = $1 AND student_id = $2
       UNION ALL
       SELECT 1 FROM parent_student_links psl
       JOIN class_members cm ON cm.student_id = psl.student_id
       WHERE cm.class_id = $1 AND psl.parent_id = $2
       LIMIT 1`,
      [exam.classId, actorId],
    );
    if (!allowed.rows[0]) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض هذا الاختبار." });
    }
  }

  const attemptRes = await pool.query(
    `SELECT id, answers, auto_score AS "autoScore", manual_score AS "manualScore",
            total_score AS "totalScore", max_score AS "maxScore", percent,
            weak_topics AS "weakTopics", remedial_task_ids AS "remedialTaskIds",
            status, teacher_note AS "teacherNote",
            started_at AS "startedAt", submitted_at AS "submittedAt"
     FROM exam_attempts
     WHERE exam_id = $1 AND student_id = $2
     LIMIT 1`,
    [examId, actorId],
  );
  const rawAttempt = attemptRes.rows[0] ?? null;
  const myAttempt = rawAttempt
    ? {
        ...rawAttempt,
        startedAt: rawAttempt.startedAt ? new Date(rawAttempt.startedAt).toISOString() : null,
        submittedAt: rawAttempt.submittedAt ? new Date(rawAttempt.submittedAt).toISOString() : null,
        expiresAt: rawAttempt.startedAt
          ? new Date(new Date(rawAttempt.startedAt).getTime() + exam.durationMinutes * 60_000).toISOString()
          : null,
      }
    : null;

  const questionsRes = await pool.query<{
    id: string;
    lessonRecordId: string | null;
    topicLabel: string | null;
    questionType: ExamQuestionType;
    prompt: string;
    options: string[] | null;
    correctAnswer: string | null;
    points: number;
    sortOrder: number;
  }>(
    `SELECT id, lesson_record_id AS "lessonRecordId", topic_label AS "topicLabel",
            question_type AS "questionType", prompt, options, correct_answer AS "correctAnswer",
            points, sort_order AS "sortOrder"
     FROM exam_questions
     WHERE exam_id = $1
     ORDER BY sort_order, created_at`,
    [examId],
  );

  // إخفاء الإجابات النموذجية عن الطالب قبل التسليم منعاً للغش (بما في ذلك حالة in_progress).
  const canRevealAnswers = isStaff || Boolean(myAttempt && myAttempt.status !== "in_progress");
  const questions = questionsRes.rows.map((q) => ({
    ...q,
    correctAnswer: canRevealAnswers ? q.correctAnswer : null,
  }));

  return { exam, questions, myAttempt };
}

const EXAM_SUBMIT_GRACE_MS = 60_000;

export async function startExamAttempt(user: ExamUser, examId: string) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const examRes = await pool.query<{
    id: string;
    classId: string;
    durationMinutes: number;
    opensAt: Date | null;
    closesAt: Date | null;
  }>(
    `SELECT id, class_id AS "classId", duration_minutes AS "durationMinutes",
            opens_at AS "opensAt", closes_at AS "closesAt"
     FROM weekly_exams
     WHERE id = $1 AND published = true
     LIMIT 1`,
    [examId],
  );
  const exam = examRes.rows[0];
  if (!exam) throw new TRPCError({ code: "NOT_FOUND", message: "الاختبار غير موجود." });

  const nowMs = Date.now();
  if (exam.opensAt && nowMs < new Date(exam.opensAt).getTime()) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لم يحن موعد فتح الاختبار بعد. يرجى العودة في الوقت المحدد من المعلم.",
    });
  }
  if (exam.closesAt && nowMs > new Date(exam.closesAt).getTime()) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "انتهت فترة الدخول لهذا الاختبار ولا يمكن بدؤه بعد وقت الإغلاق.",
    });
  }

  const inClass = await pool.query(
    `SELECT 1 FROM class_members WHERE class_id = $1 AND student_id = $2 LIMIT 1`,
    [exam.classId, studentId],
  );
  if (!inClass.rows[0]) {
    throw new TRPCError({ code: "FORBIDDEN", message: "هذا الاختبار مخصص لصف آخر ولا يمكنك بدؤه." });
  }

  const existingRes = await pool.query<{ id: string; status: string; startedAt: Date }>(
    `SELECT id, status, started_at AS "startedAt"
     FROM exam_attempts
     WHERE exam_id = $1 AND student_id = $2
     LIMIT 1`,
    [exam.id, studentId],
  );
  let row = existingRes.rows[0];
  if (row && row.status !== "in_progress") {
    throw new TRPCError({ code: "CONFLICT", message: "تم تسليم إجابات هذا الاختبار مسبقاً." });
  }

  if (!row) {
    const inserted = await pool.query<{ id: string; status: string; startedAt: Date }>(
      `INSERT INTO exam_attempts (exam_id, student_id, status, started_at)
       VALUES ($1, $2, 'in_progress', now())
       ON CONFLICT (exam_id, student_id) DO UPDATE SET exam_id = EXCLUDED.exam_id
       RETURNING id, status, started_at AS "startedAt"`,
      [exam.id, studentId],
    );
    row = inserted.rows[0];
    if (row.status !== "in_progress") {
      throw new TRPCError({ code: "CONFLICT", message: "تم تسليم إجابات هذا الاختبار مسبقاً." });
    }
  }

  const startedAtMs = new Date(row.startedAt).getTime();
  const expiresAtMs = startedAtMs + exam.durationMinutes * 60_000;
  const remainingSeconds = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));

  return {
    attemptId: row.id,
    startedAt: new Date(startedAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    durationMinutes: exam.durationMinutes,
    remainingSeconds,
  };
}

export async function submitExamAttempt(
  user: ExamUser,
  input: { examId: string; answers: Record<string, string> },
) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const examRes = await client.query<{
      id: string;
      schoolId: string;
      classId: string;
      subjectId: string;
      createdBy: string;
      title: string;
      durationMinutes: number;
      subjectName: string;
    }>(
      `SELECT we.id, we.school_id AS "schoolId", we.class_id AS "classId",
              we.subject_id AS "subjectId", we.created_by AS "createdBy",
              we.title, we.duration_minutes AS "durationMinutes", s.name AS "subjectName"
       FROM weekly_exams we
       JOIN subjects s ON s.id = we.subject_id
       WHERE we.id = $1 AND we.published = true
       LIMIT 1`,
      [input.examId],
    );
    const exam = examRes.rows[0];
    if (!exam) throw new TRPCError({ code: "NOT_FOUND", message: "الاختبار غير موجود." });

    const inClass = await client.query(
      `SELECT 1 FROM class_members WHERE class_id = $1 AND student_id = $2 LIMIT 1`,
      [exam.classId, studentId],
    );
    if (!inClass.rows[0]) {
      throw new TRPCError({ code: "FORBIDDEN", message: "هذا الاختبار مخصص لصف آخر ولا يمكنك تقديمه." });
    }

    const existing = await client.query<{ id: string; status: string; startedAt: Date }>(
      `SELECT id, status, started_at AS "startedAt"
       FROM exam_attempts
       WHERE exam_id = $1 AND student_id = $2
       FOR UPDATE`,
      [exam.id, studentId],
    );
    const existingAttempt = existing.rows[0];
    if (existingAttempt && existingAttempt.status !== "in_progress") {
      throw new TRPCError({ code: "CONFLICT", message: "تم تسليم إجابات هذا الاختبار مسبقاً." });
    }
    if (existingAttempt && existingAttempt.status === "in_progress") {
      const deadlineMs =
        new Date(existingAttempt.startedAt).getTime() + exam.durationMinutes * 60_000 + EXAM_SUBMIT_GRACE_MS;
      if (Date.now() > deadlineMs) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "انتهى الوقت المخصص لهذا الاختبار ولا يمكن تسليمه بعد الموعد.",
        });
      }
    }

    const qRes = await client.query<{
      id: string;
      lessonRecordId: string | null;
      topicLabel: string | null;
      questionType: ExamQuestionType;
      correctAnswer: string | null;
      points: number;
    }>(
      `SELECT id, lesson_record_id AS "lessonRecordId", topic_label AS "topicLabel",
              question_type AS "questionType", correct_answer AS "correctAnswer", points
       FROM exam_questions WHERE exam_id = $1 ORDER BY sort_order`,
      [exam.id],
    );

    let autoScore = 0;
    let maxScore = 0;
    let hasSubjective = false;
    const missedByTopic = new Map<string, { lessonRecordId: string | null; topicLabel: string; missedCount: number }>();

    for (const q of qRes.rows) {
      maxScore += q.points;
      const given = input.answers[q.id] ?? "";
      if (OBJECTIVE_TYPES.has(q.questionType)) {
        const expected = normalizeAnswer(q.correctAnswer);
        const actual = normalizeAnswer(given);
        if (expected && actual === expected) {
          autoScore += q.points;
        } else {
          const topicLabel = q.topicLabel || exam.subjectName;
          const key = `${q.lessonRecordId ?? "none"}::${topicLabel}`;
          const prev = missedByTopic.get(key) ?? {
            lessonRecordId: q.lessonRecordId,
            topicLabel,
            missedCount: 0,
          };
          prev.missedCount += 1;
          missedByTopic.set(key, prev);
        }
      } else {
        hasSubjective = true;
      }
    }

    const weakTopics = Array.from(missedByTopic.values());
    const percent = maxScore > 0 ? Math.round((autoScore / maxScore) * 100) : 0;
    const status = hasSubjective ? "submitted" : "graded";

    // توليد مهام علاجية تلقائية مركّزة على الموضوعات التي أخفق فيها الطالب فقط!
    const remedialTaskIds: string[] = [];
    for (const weak of weakTopics.slice(0, 3)) {
      const remTitle = `مهمة علاجية: تقوية في «${weak.topicLabel}»`;
      const remDesc = `اقترحها النظام تلقائياً بعد الاختبار الأسبوعي «${exam.title}» لمعالجة الأخطاء في موضوع «${weak.topicLabel}» (${weak.missedCount} أسئلة تحتاج مراجعة وتدريب إضافي).`;
      const dueAt = new Date(Date.now() + 2 * 24 * 60 * 60_000);
      const taskIns = await client.query<{ id: string }>(
        `INSERT INTO study_tasks (
           school_id, class_id, subject_id, created_by, title, type, category,
           description, lesson_record_id, lesson_topic, due_at, estimated_minutes, priority
         )
         VALUES ($1, $2, $3, $4, $5, 'واجب'::task_type, 'مهمة علاجية', $6, NULL, $7, $8, 25, 'عالية')
         RETURNING id`,
        [exam.schoolId, exam.classId, exam.subjectId, exam.createdBy, remTitle, remDesc, weak.topicLabel, dueAt],
      );
      const remTaskId = taskIns.rows[0].id;
      remedialTaskIds.push(remTaskId);
      await client.query(
        `INSERT INTO task_assignments (task_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [remTaskId, studentId],
      );
    }

    const gradedAt = status === "graded" ? new Date() : null;
    let attemptId: string;
    if (existingAttempt) {
      const updRes = await client.query<{ id: string }>(
        `UPDATE exam_attempts
         SET answers = $2::jsonb,
             auto_score = $3,
             manual_score = 0,
             total_score = $3,
             max_score = $4,
             percent = $5,
             weak_topics = $6::jsonb,
             remedial_task_ids = $7::jsonb,
             status = $8,
             submitted_at = now(),
             graded_at = $9
         WHERE id = $1
         RETURNING id`,
        [
          existingAttempt.id,
          JSON.stringify(input.answers),
          autoScore,
          maxScore,
          percent,
          JSON.stringify(weakTopics),
          JSON.stringify(remedialTaskIds),
          status,
          gradedAt,
        ],
      );
      attemptId = updRes.rows[0].id;
    } else {
      const attemptRes = await client.query<{ id: string }>(
        `INSERT INTO exam_attempts (
           exam_id, student_id, answers, auto_score, manual_score, total_score, max_score,
           percent, weak_topics, remedial_task_ids, status, started_at, submitted_at, graded_at
         )
         VALUES ($1, $2, $3::jsonb, $4, 0, $4, $5, $6, $7::jsonb, $8::jsonb, $9, now(), now(), $10)
         RETURNING id`,
        [
          exam.id,
          studentId,
          JSON.stringify(input.answers),
          autoScore,
          maxScore,
          percent,
          JSON.stringify(weakTopics),
          JSON.stringify(remedialTaskIds),
          status,
          gradedAt,
        ],
      );
      attemptId = attemptRes.rows[0].id;
    }

    // إشعار الطالب وولي أمره بالنتيجة والمهام العلاجية.
    const parentsRes = await client.query<{ parentId: string }>(
      `SELECT parent_id AS "parentId" FROM parent_student_links WHERE student_id = $1`,
      [studentId],
    );
    const recipients = [studentId, ...parentsRes.rows.map((p) => p.parentId)];
    const summaryText =
      weakTopics.length > 0
        ? `الدرجة: ${autoScore}/${maxScore} (${percent}%) — تم إنشاء ${remedialTaskIds.length} مهمة علاجية لتقوية نقاط الضعف.`
        : `أداء ممتاز! الدرجة: ${autoScore}/${maxScore} (${percent}%).`;

    await client.query(
      `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
       SELECT uid, 'exam-result', $2, $3, $4::jsonb, now(), ('exam-result:' || $5 || ':' || uid::text), 'queued'
       FROM UNNEST($1::uuid[]) AS uid
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        recipients,
        `نتيجة الاختبار الأسبوعي: ${exam.title}`,
        summaryText,
        JSON.stringify({ examId: exam.id, attemptId, percent }),
        attemptId,
      ],
    );

    await client.query("COMMIT");
    return {
      attemptId,
      autoScore,
      totalScore: autoScore,
      maxScore,
      percent,
      status,
      weakTopics,
      remedialTaskIds,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function gradeExamAttempt(
  user: ExamUser,
  input: { attemptId: string; manualScore: number; teacherNote?: string },
) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const existing = await pool.query<{
    id: string;
    examId: string;
    schoolId: string;
    createdBy: string;
    studentId: string;
    title: string;
    autoScore: number;
    maxScore: number;
  }>(
    `SELECT ea.id, ea.exam_id AS "examId", we.school_id AS "schoolId", we.created_by AS "createdBy",
            ea.student_id AS "studentId", we.title, ea.auto_score AS "autoScore", ea.max_score AS "maxScore"
     FROM exam_attempts ea
     JOIN weekly_exams we ON we.id = ea.exam_id
     WHERE ea.id = $1 LIMIT 1`,
    [input.attemptId],
  );
  const row = existing.rows[0];
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "محاولة الاختبار غير موجودة." });

  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === row.schoolId && m.role === "school_admin");
  if (!isAdmin && row.createdBy !== actorId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية تصحيح هذا الاختبار." });
  }

  // التحقق أن الدرجة المقالية لا تتجاوز مجموع درجات الأسئلة المقالية فقط في الاختبار.
  const subjRes = await pool.query<{ subjectiveMaxScore: number }>(
    `SELECT COALESCE(SUM(points), 0)::int AS "subjectiveMaxScore"
     FROM exam_questions
     WHERE exam_id = $1 AND question_type NOT IN ('mcq', 'true_false', 'fill_blank')`,
    [row.examId],
  );
  const subjectiveMaxScore = subjRes.rows[0]?.subjectiveMaxScore ?? 0;
  if (input.manualScore > subjectiveMaxScore) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `الدرجة اليدوية (${input.manualScore}) تتجاوز مجموع درجات الأسئلة المقالية في هذا الاختبار (${subjectiveMaxScore}).`,
    });
  }

  const totalScore = Math.min(row.maxScore, Math.max(0, row.autoScore + input.manualScore));
  const percent = row.maxScore > 0 ? Math.round((totalScore / row.maxScore) * 100) : 0;

  const updated = await pool.query(
    `UPDATE exam_attempts
     SET manual_score = $2, total_score = $3, percent = $4, status = 'graded',
         teacher_note = $5, graded_at = now()
     WHERE id = $1
     RETURNING id, total_score AS "totalScore", max_score AS "maxScore", percent, status, teacher_note AS "teacherNote"`,
    [row.id, input.manualScore, totalScore, percent, input.teacherNote?.trim() || null],
  );

  const parentsRes = await pool.query<{ parentId: string }>(
    `SELECT parent_id AS "parentId" FROM parent_student_links WHERE student_id = $1`,
    [row.studentId],
  );
  const recipients = [row.studentId, ...parentsRes.rows.map((p) => p.parentId)];
  await pool.query(
    `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
     SELECT uid, 'exam-graded', $2, $3, $4::jsonb, now(), ('exam-graded:' || $5 || ':' || uid::text), 'queued'
     FROM UNNEST($1::uuid[]) AS uid
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [
      recipients,
      `اكتمل تصحيح الاختبار: ${row.title}`,
      `الدرجة النهائية: ${totalScore}/${row.maxScore} (${percent}%)${input.teacherNote?.trim() ? ` — ملاحظة المعلم: ${input.teacherNote.trim()}` : ""}`,
      JSON.stringify({ examId: row.examId, attemptId: row.id, percent }),
      row.id,
    ],
  );

  return updated.rows[0];
}

export async function getExamResultsReport(user: ExamUser, examId: string) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const examRes = await pool.query<{ schoolId: string; createdBy: string; title: string }>(
    `SELECT school_id AS "schoolId", created_by AS "createdBy", title
     FROM weekly_exams WHERE id = $1 LIMIT 1`,
    [examId],
  );
  const exam = examRes.rows[0];
  if (!exam) throw new TRPCError({ code: "NOT_FOUND", message: "الاختبار غير موجود." });

  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === exam.schoolId && m.role === "school_admin");
  if (!isAdmin && exam.createdBy !== actorId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض تقرير هذا الاختبار." });
  }

  const attemptsRes = await pool.query<{
    attemptId: string;
    studentId: string;
    studentName: string;
    autoScore: number;
    manualScore: number;
    totalScore: number;
    maxScore: number;
    percent: number;
    status: string;
    weakTopics: { topicLabel: string; missedCount: number }[];
    teacherNote: string | null;
  }>(
    `SELECT ea.id AS "attemptId", ea.student_id AS "studentId",
            COALESCE(u.name, u.open_id) AS "studentName",
            ea.auto_score AS "autoScore", ea.manual_score AS "manualScore",
            ea.total_score AS "totalScore", ea.max_score AS "maxScore",
            ea.percent, ea.status, ea.weak_topics AS "weakTopics",
            ea.teacher_note AS "teacherNote"
     FROM exam_attempts ea
     JOIN app_users u ON u.id = ea.student_id
     WHERE ea.exam_id = $1 AND ea.status <> 'in_progress'
     ORDER BY ea.percent DESC, u.name NULLS LAST`,
    [examId],
  );

  const attempts = attemptsRes.rows;
  const averagePercent = attempts.length
    ? Math.round(attempts.reduce((s, a) => s + a.percent, 0) / attempts.length)
    : 0;

  const topicMissCounts = new Map<string, number>();
  for (const a of attempts) {
    for (const w of Array.isArray(a.weakTopics) ? a.weakTopics : []) {
      topicMissCounts.set(w.topicLabel, (topicMissCounts.get(w.topicLabel) ?? 0) + (w.missedCount || 1));
    }
  }
  const mostMissedTopics = Array.from(topicMissCounts.entries())
    .map(([topicLabel, missCount]) => ({ topicLabel, missCount }))
    .sort((a, b) => b.missCount - a.missCount);

  return {
    examTitle: exam.title,
    attemptCount: attempts.length,
    averagePercent,
    mostMissedTopics,
    attempts,
  };
}
