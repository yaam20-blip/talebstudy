import crypto from "node:crypto";
import { TRPCError } from "@trpc/server";

import {
  computeNextFlashcardReviewAt,
  gradeAiQuizSubmission,
  type AiQuizDifficulty,
  type AiQuizQuestionClient,
  type AiQuizQuestionFull,
  type AiTutorServiceId,
  type ExplainLevel,
  type FlashcardMastery,
} from "../shared/ai-tutor";
import {
  generateAiTutorReply,
  type AiImageAttachment,
  type CurriculumGroundingContext,
} from "./ai-tutor-provider";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships } from "./roles-db";

type TutorUser = { openId: string; name?: string | null; email?: string | null };

function getAiTutorLimits() {
  const limitPerHour = Math.max(5, Number(process.env.AI_TUTOR_RATE_LIMIT_PER_HOUR ?? 40) || 40);
  const limitPerDay = Math.max(limitPerHour, Number(process.env.AI_TUTOR_DAILY_LIMIT ?? 120) || 120);
  return { limitPerHour, limitPerDay };
}

async function getStudentAiUsageCounts(studentId: string) {
  const pool = getNotificationPool();
  const res = await pool.query<{ usedLastHour: number; usedToday: number }>(
    `SELECT
       count(*) FILTER (WHERE created_at >= now() - interval '1 hour')::int AS "usedLastHour",
       count(*) FILTER (WHERE created_at >= date_trunc('day', now()))::int AS "usedToday"
     FROM ai_tutor_usage_logs
     WHERE student_id = $1 AND created_at >= date_trunc('day', now()) - interval '1 hour'`,
    [studentId],
  );
  const { limitPerHour, limitPerDay } = getAiTutorLimits();
  return {
    usedLastHour: res.rows[0]?.usedLastHour ?? 0,
    limitPerHour,
    usedToday: res.rows[0]?.usedToday ?? 0,
    limitPerDay,
  };
}

async function assertDbAiTutorQuota(studentId: string) {
  const usage = await getStudentAiUsageCounts(studentId);
  if (usage.usedLastHour >= usage.limitPerHour) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `وصلت للحد الساعي لاستخدام المعلم الذكي (${usage.limitPerHour} طلباً/ساعة). خذ استراحة قصيرة ثم عاود المحاولة.`,
    });
  }
  if (usage.usedToday >= usage.limitPerDay) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `وصلت للحصة اليومية لاستخدام المعلم الذكي (${usage.limitPerDay} طلباً/يوم). تتجدد الحصة تلقائياً غداً.`,
    });
  }
  return usage;
}

async function loadStudentSchoolScope(user: TutorUser) {
  const studentId = await ensureNotificationUser(user);
  const memberships = await getRoleMemberships(user);
  const schoolIds = Array.from(new Set(memberships.map((m) => m.schoolId)));
  return { studentId, schoolIds, primarySchoolId: schoolIds[0] ?? null };
}

async function loadCurriculumContext(
  studentId: string,
  schoolIds: string[],
  input: {
    subjectId?: string | null;
    lessonRecordId?: string | null;
    subjectName?: string | null;
    unitLabel?: string | null;
    lessonTitle?: string | null;
  },
): Promise<{
  ctx: CurriculumGroundingContext;
  resolvedSubjectId: string | null;
  resolvedLessonRecordId: string | null;
}> {
  const pool = getNotificationPool();

  const [classRes, lessonRes, examsRes, weakExamsRes, weakAiRes, pendingTasksRes] = await Promise.all([
    pool.query<{ className: string; grade: string | null }>(
      `SELECT c.name AS "className", c.grade
       FROM class_members cm
       JOIN classes c ON c.id = cm.class_id
       WHERE cm.student_id = $1
       LIMIT 1`,
      [studentId],
    ),
    input.lessonRecordId
      ? pool.query<{
          id: string;
          subjectId: string;
          subjectName: string;
          unitNumber: string | null;
          unitName: string | null;
          lessonNumber: string | null;
          lessonTitle: string;
          lessonTopic: string;
          pagesRef: string | null;
          keyPoints: string[];
          homeworkInstructions: string | null;
        }>(
          `SELECT lr.id, lr.subject_id AS "subjectId", s.name AS "subjectName",
                  lr.unit_number AS "unitNumber", lr.unit_name AS "unitName",
                  lr.lesson_number AS "lessonNumber", lr.lesson_title AS "lessonTitle",
                  lr.lesson_topic AS "lessonTopic", lr.pages_ref AS "pagesRef",
                  lr.key_points AS "keyPoints", lr.homework_instructions AS "homeworkInstructions"
           FROM lesson_records lr
           JOIN subjects s ON s.id = lr.subject_id
           WHERE lr.id = $1 AND ($2::uuid[] IS NULL OR lr.school_id = ANY($2::uuid[]))
           LIMIT 1`,
          [input.lessonRecordId, schoolIds.length ? schoolIds : null],
        )
      : Promise.resolve({ rows: [] as never[] }),
    schoolIds.length
      ? pool.query<{ title: string; subjectName: string; weekEnd: string | null }>(
          `SELECT we.title, s.name AS "subjectName", we.week_end::text AS "weekEnd"
           FROM class_members cm
           JOIN weekly_exams we ON we.class_id = cm.class_id AND we.published = true
           JOIN subjects s ON s.id = we.subject_id
           WHERE cm.student_id = $1 AND we.school_id = ANY($2::uuid[])
           ORDER BY we.created_at DESC
           LIMIT 5`,
          [studentId, schoolIds],
        )
      : Promise.resolve({ rows: [] }),
    pool.query<{ weakTopics: { topicLabel?: string }[] }>(
      `SELECT weak_topics AS "weakTopics"
       FROM exam_attempts
       WHERE student_id = $1 AND status <> 'in_progress'
       ORDER BY submitted_at DESC NULLS LAST
       LIMIT 15`,
      [studentId],
    ),
    pool.query<{ weakPoints: string[] }>(
      `SELECT weak_points AS "weakPoints"
       FROM ai_mastery_attempts
       WHERE student_id = $1
       ORDER BY created_at DESC
       LIMIT 15`,
      [studentId],
    ),
    pool.query<{ title: string; subjectName: string; duration: number; isOverdue: boolean }>(
      `SELECT st.title, COALESCE(s.name, 'عام') AS "subjectName",
              COALESCE(st.estimated_minutes, 30)::int AS duration,
              (st.due_at IS NOT NULL AND st.due_at < now()) AS "isOverdue"
       FROM task_assignments ta
       JOIN study_tasks st ON st.id = ta.task_id
       LEFT JOIN subjects s ON s.id = st.subject_id
       LEFT JOIN task_progress tp ON tp.task_id = st.id AND tp.student_id = ta.student_id
       WHERE ta.student_id = $1 AND COALESCE(tp.status, 'not_started') <> 'completed'
       ORDER BY st.due_at NULLS LAST
       LIMIT 8`,
      [studentId],
    ),
  ]);

  const lesson = lessonRes.rows[0] as
    | {
        id: string;
        subjectId: string;
        subjectName: string;
        unitNumber: string | null;
        unitName: string | null;
        lessonNumber: string | null;
        lessonTitle: string;
        lessonTopic: string;
        pagesRef: string | null;
        keyPoints: string[];
        homeworkInstructions: string | null;
      }
    | undefined;

  const resolvedSubjectId = lesson?.subjectId ?? input.subjectId ?? null;
  const resolvedLessonRecordId = lesson?.id ?? null;

  let subjectName = lesson?.subjectName ?? input.subjectName?.trim() ?? "عام";
  if (!lesson && resolvedSubjectId) {
    const subRes = await pool.query<{ name: string }>(`SELECT name FROM subjects WHERE id = $1 LIMIT 1`, [
      resolvedSubjectId,
    ]);
    if (subRes.rows[0]?.name) subjectName = subRes.rows[0].name;
  }

  const [activitiesRes, libraryRes] = await Promise.all([
    resolvedLessonRecordId
      ? pool.query<{ activityType: string; prompt: string; answer: string }>(
          `SELECT activity_type AS "activityType", prompt, answer
           FROM lesson_review_activities
           WHERE lesson_record_id = $1 AND approved = true
           ORDER BY sort_order ASC
           LIMIT 10`,
          [resolvedLessonRecordId],
        )
      : Promise.resolve({ rows: [] }),
    resolvedSubjectId && schoolIds.length
      ? pool.query<{ title: string; resourceType: string; description: string | null }>(
          `SELECT title, resource_type AS "resourceType", description
           FROM subject_resources
           WHERE subject_id = $1 AND school_id = ANY($2::uuid[])
           ORDER BY created_at DESC
           LIMIT 5`,
          [resolvedSubjectId, schoolIds],
        )
      : Promise.resolve({ rows: [] }),
  ]);

  // استخراج نقاط الضعف المتكررة (>= 2 محاولات) بدون تسرّع في تصنيف الطالب من خطأ وحيد.
  const topicCounts = new Map<string, number>();
  for (const row of weakExamsRes.rows) {
    if (!Array.isArray(row.weakTopics)) continue;
    for (const item of row.weakTopics) {
      const label = typeof item?.topicLabel === "string" ? item.topicLabel.trim() : "";
      if (label) topicCounts.set(label, (topicCounts.get(label) ?? 0) + 1);
    }
  }
  for (const row of weakAiRes.rows) {
    if (!Array.isArray(row.weakPoints)) continue;
    for (const wp of row.weakPoints) {
      const label = typeof wp === "string" ? wp.trim() : "";
      if (label) topicCounts.set(label, (topicCounts.get(label) ?? 0) + 1);
    }
  }
  const weakTopics = Array.from(topicCounts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([topic]) => topic)
    .slice(0, 6);

  const ctx: CurriculumGroundingContext = {
    gradeLabel: classRes.rows[0]?.grade || classRes.rows[0]?.className || null,
    subjectName,
    unitNumber: lesson?.unitNumber ?? null,
    unitName: lesson?.unitName ?? (input.unitLabel?.trim() || null),
    lessonNumber: lesson?.lessonNumber ?? null,
    lessonTitle: lesson?.lessonTitle ?? (input.lessonTitle?.trim() || null),
    lessonTopic: lesson?.lessonTopic ?? null,
    pagesRef: lesson?.pagesRef ?? null,
    keyPoints: Array.isArray(lesson?.keyPoints) ? lesson.keyPoints : [],
    homeworkInstructions: lesson?.homeworkInstructions ?? null,
    reviewActivities: activitiesRes.rows,
    libraryResources: libraryRes.rows,
    upcomingExams: examsRes.rows,
    weakTopics,
    pendingTasksSummary: pendingTasksRes.rows,
  };

  return { ctx, resolvedSubjectId, resolvedLessonRecordId };
}

export async function getAiTutorContext(user: TutorUser) {
  const { studentId, schoolIds } = await loadStudentSchoolScope(user);
  const pool = getNotificationPool();

  const [classRes, subjectsRes, lessonsRes, sessionsRes, flashcardsRes, masteryRes, quota] = await Promise.all([
    pool.query<{ classId: string; className: string; grade: string | null; section: string | null }>(
      `SELECT c.id AS "classId", c.name AS "className", c.grade, c.section
       FROM class_members cm
       JOIN classes c ON c.id = cm.class_id
       WHERE cm.student_id = $1
       LIMIT 1`,
      [studentId],
    ),
    schoolIds.length
      ? pool.query<{ id: string; name: string; color: string | null }>(
          `SELECT id, name, color
           FROM subjects
           WHERE school_id = ANY($1::uuid[]) AND active = true
           ORDER BY name`,
          [schoolIds],
        )
      : Promise.resolve({ rows: [] }),
    schoolIds.length
      ? pool.query<{
          id: string;
          subjectId: string;
          subjectName: string;
          unitNumber: string | null;
          unitName: string | null;
          lessonNumber: string | null;
          lessonTitle: string;
          lessonTopic: string;
          pagesRef: string | null;
          lessonDate: string;
        }>(
          `SELECT lr.id, lr.subject_id AS "subjectId", s.name AS "subjectName",
                  lr.unit_number AS "unitNumber", lr.unit_name AS "unitName",
                  lr.lesson_number AS "lessonNumber", lr.lesson_title AS "lessonTitle",
                  lr.lesson_topic AS "lessonTopic", lr.pages_ref AS "pagesRef",
                  lr.lesson_date::text AS "lessonDate"
           FROM lesson_records lr
           JOIN subjects s ON s.id = lr.subject_id
           LEFT JOIN class_members cm ON cm.class_id = lr.class_id AND cm.student_id = $1
           WHERE lr.school_id = ANY($2::uuid[])
             AND lr.approved_at IS NOT NULL
             AND (cm.student_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM class_members WHERE student_id = $1))
           ORDER BY lr.lesson_date DESC, lr.created_at DESC
           LIMIT 40`,
          [studentId, schoolIds],
        )
      : Promise.resolve({ rows: [] }),
    pool.query<{
      id: string;
      serviceType: string;
      subjectName: string;
      lessonTitle: string | null;
      title: string;
      updatedAt: Date;
    }>(
      `SELECT id, service_type AS "serviceType", subject_name AS "subjectName",
              lesson_title AS "lessonTitle", title, updated_at AS "updatedAt"
       FROM ai_tutor_sessions
       WHERE student_id = $1
       ORDER BY updated_at DESC
       LIMIT 15`,
      [studentId],
    ),
    pool.query<{ total: number; dueNow: number; mastered: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE next_review_at <= now() OR mastery = 'unfamiliar')::int AS "dueNow",
              count(*) FILTER (WHERE mastery = 'known')::int AS mastered
       FROM ai_flashcards
       WHERE student_id = $1`,
      [studentId],
    ),
    pool.query<{
      id: string;
      subjectName: string;
      lessonTitle: string;
      attemptNumber: number;
      percent: number;
      mastered: boolean;
      createdAt: Date;
    }>(
      `SELECT id, subject_name AS "subjectName", lesson_title AS "lessonTitle",
              attempt_number AS "attemptNumber", percent, mastered, created_at AS "createdAt"
       FROM ai_mastery_attempts
       WHERE student_id = $1
       ORDER BY created_at DESC
       LIMIT 10`,
      [studentId],
    ),
    getStudentAiUsageCounts(studentId),
  ]);

  const externalAiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim());
  return {
    externalAiConfigured,
    quotaSummary: {
      ...quota,
      externalAiConfigured,
      visionSupported: Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim()),
    },
    classInfo: classRes.rows[0] ?? null,
    subjects: subjectsRes.rows,
    lessons: lessonsRes.rows,
    recentSessions: sessionsRes.rows.map((s) => ({
      ...s,
      updatedAt: s.updatedAt.toISOString(),
    })),
    flashcardsSummary: flashcardsRes.rows[0] ?? { total: 0, dueNow: 0, mastered: 0 },
    recentMasteryAttempts: masteryRes.rows.map((m) => ({
      ...m,
      createdAt: m.createdAt.toISOString(),
    })),
  };
}

export async function askAiTutor(
  user: TutorUser,
  input: {
    sessionId?: string | null;
    service: AiTutorServiceId;
    level?: ExplainLevel;
    subjectId?: string | null;
    lessonRecordId?: string | null;
    subjectName?: string | null;
    unitLabel?: string | null;
    lessonTitle?: string | null;
    message: string;
    imageBase64?: string | null;
    imageMimeType?: "image/jpeg" | "image/png" | "image/webp" | null;
  },
) {
  const { studentId, schoolIds, primarySchoolId } = await loadStudentSchoolScope(user);
  const pool = getNotificationPool();
  const level: ExplainLevel = input.level ?? "medium";

  // التحقق من حصة الاستخدام العادل في PostgreSQL (مستمر حتى بعد إعادة التشغيل)
  await assertDbAiTutorQuota(studentId);

  const imageAttachment: AiImageAttachment | null =
    input.imageBase64 && input.imageMimeType
      ? {
          mimeType: input.imageMimeType,
          base64Data: input.imageBase64.replace(/^data:image\/[a-z+]+;base64,/i, "").trim(),
        }
      : null;

  let sessionId = input.sessionId ?? null;
  let history: { role: "user" | "assistant"; content: string }[] = [];

  if (sessionId) {
    const owned = await pool.query<{ id: string }>(
      `SELECT id FROM ai_tutor_sessions WHERE id = $1 AND student_id = $2 LIMIT 1`,
      [sessionId, studentId],
    );
    if (!owned.rows[0]) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية الوصول إلى هذه الجلسة." });
    }
    const msgs = await pool.query<{ role: "user" | "assistant"; content: string }>(
      `SELECT role, content FROM ai_tutor_messages
       WHERE session_id = $1
       ORDER BY created_at ASC
       LIMIT 20`,
      [sessionId],
    );
    history = msgs.rows;
  }

  const { ctx, resolvedSubjectId, resolvedLessonRecordId } = await loadCurriculumContext(
    studentId,
    schoolIds,
    input,
  );

  if (!sessionId) {
    const sessionTitle =
      ctx.lessonTitle
        ? `${ctx.subjectName}: ${ctx.lessonTitle}`.slice(0, 180)
        : input.message.trim().slice(0, 140) || `جلسة ${ctx.subjectName}`;
    const created = await pool.query<{ id: string }>(
      `INSERT INTO ai_tutor_sessions (
         student_id, school_id, subject_id, lesson_record_id,
         service_type, subject_name, unit_label, lesson_title, title
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        studentId,
        primarySchoolId,
        resolvedSubjectId,
        resolvedLessonRecordId,
        input.service,
        ctx.subjectName,
        ctx.unitName || ctx.unitNumber || null,
        ctx.lessonTitle,
        sessionTitle,
      ],
    );
    sessionId = created.rows[0].id;
  } else {
    await pool.query(`UPDATE ai_tutor_sessions SET updated_at = now() WHERE id = $1`, [sessionId]);
  }

  const userContent =
    (input.message.trim() || (imageAttachment ? "تحليل صورة سؤال مرفقة" : `استخدام خدمة ${input.service}`)) +
    (imageAttachment ? " [📷 صورة مرفقة]" : "");
  const userMsgRes = await pool.query<{ id: string; createdAt: Date }>(
    `INSERT INTO ai_tutor_messages (session_id, role, content, source_basis, citations)
     VALUES ($1, 'user', $2, 'curriculum', '[]'::jsonb)
     RETURNING id, created_at AS "createdAt"`,
    [sessionId, userContent],
  );

  const aiReply = await generateAiTutorReply({
    studentId,
    service: input.service,
    level,
    userPrompt: input.message.trim() || (imageAttachment ? "حلّل صورة السؤال المرفقة واشرح الحل خطوة بخطوة." : userContent),
    history,
    ctx,
    imageAttachment,
    skipMemoryRateLimit: true,
  });

  const estimatedTokens = Math.max(
    20,
    Math.ceil((userContent.length + aiReply.content.length) / 3.5) + (imageAttachment ? 258 : 0),
  );
  await pool.query(
    `INSERT INTO ai_tutor_usage_logs (
       student_id, school_id, service_type, provider, has_image,
       prompt_chars, reply_chars, estimated_tokens
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      studentId,
      primarySchoolId,
      input.service,
      aiReply.provider,
      Boolean(imageAttachment),
      userContent.length,
      aiReply.content.length,
      estimatedTokens,
    ],
  );

  const assistantMsgRes = await pool.query<{ id: string; createdAt: Date }>(
    `INSERT INTO ai_tutor_messages (session_id, role, content, source_basis, citations)
     VALUES ($1, 'assistant', $2, $3, $4::jsonb)
     RETURNING id, created_at AS "createdAt"`,
    [sessionId, aiReply.content, aiReply.sourceBasis, JSON.stringify(aiReply.citations)],
  );

  return {
    sessionId,
    provider: aiReply.provider,
    sourceBasis: aiReply.sourceBasis,
    citations: aiReply.citations,
    userMessage: {
      id: userMsgRes.rows[0].id,
      role: "user" as const,
      content: userContent,
      createdAt: userMsgRes.rows[0].createdAt.toISOString(),
    },
    assistantMessage: {
      id: assistantMsgRes.rows[0].id,
      role: "assistant" as const,
      content: aiReply.content,
      sourceBasis: aiReply.sourceBasis,
      citations: aiReply.citations,
      createdAt: assistantMsgRes.rows[0].createdAt.toISOString(),
    },
  };
}

export async function getAiSessionMessages(user: TutorUser, input: { sessionId: string }) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const sessionRes = await pool.query<{
    id: string;
    serviceType: string;
    subjectName: string;
    lessonTitle: string | null;
    title: string;
  }>(
    `SELECT id, service_type AS "serviceType", subject_name AS "subjectName",
            lesson_title AS "lessonTitle", title
     FROM ai_tutor_sessions
     WHERE id = $1 AND student_id = $2
     LIMIT 1`,
    [input.sessionId, studentId],
  );
  if (!sessionRes.rows[0]) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض هذه الجلسة." });
  }

  const msgs = await pool.query<{
    id: string;
    role: "user" | "assistant";
    content: string;
    sourceBasis: string;
    citations: string[];
    createdAt: Date;
  }>(
    `SELECT id, role, content, source_basis AS "sourceBasis", citations, created_at AS "createdAt"
     FROM ai_tutor_messages
     WHERE session_id = $1
     ORDER BY created_at ASC
     LIMIT 80`,
    [input.sessionId],
  );

  return {
    session: sessionRes.rows[0],
    messages: msgs.rows.map((m) => ({
      ...m,
      citations: Array.isArray(m.citations) ? m.citations : [],
      createdAt: m.createdAt.toISOString(),
    })),
  };
}

export async function generateLessonFlashcards(
  user: TutorUser,
  input: {
    subjectId?: string | null;
    lessonRecordId?: string | null;
    subjectName?: string | null;
    lessonTitle?: string | null;
  },
) {
  const { studentId, schoolIds } = await loadStudentSchoolScope(user);
  const pool = getNotificationPool();
  const { ctx, resolvedSubjectId, resolvedLessonRecordId } = await loadCurriculumContext(
    studentId,
    schoolIds,
    input,
  );

  const candidates: { front: string; back: string }[] = [];
  const lessonLabel = ctx.lessonTitle || ctx.subjectName;

  for (const act of ctx.reviewActivities) {
    if (act.prompt.trim() && act.answer.trim()) {
      candidates.push({ front: act.prompt.trim(), back: act.answer.trim() });
    }
  }
  for (const kp of ctx.keyPoints) {
    if (candidates.length >= 8) break;
    candidates.push({
      front: `ما المقصود بمفهوم «${kp}» في درس ${lessonLabel}؟`,
      back: `${kp} — أحد المفاهيم الأساسية المعتمدة في درس «${lessonLabel}» (${ctx.lessonTopic || ctx.subjectName})${ctx.pagesRef ? ` · ${ctx.pagesRef}` : ""}.`,
    });
  }
  if (candidates.length === 0) {
    candidates.push(
      {
        front: `ما الفكرة المحورية لدرس «${lessonLabel}»؟`,
        back: ctx.lessonTopic || `راجع المحور الرئيسي لدرس ${lessonLabel} في مادة ${ctx.subjectName}.`,
      },
      {
        front: `اذكر تطبيقاً أو مثالاً عملياً على درس «${lessonLabel}».`,
        back: ctx.homeworkInstructions || `طبّق القاعدة الأساسية في درس ${lessonLabel} على تمرين من الكتاب.`,
      },
    );
  }

  const inserted: {
    id: string;
    front: string;
    back: string;
    mastery: FlashcardMastery;
    subjectName: string;
    lessonTitle: string;
  }[] = [];

  for (const card of candidates.slice(0, 6)) {
    const dup = await pool.query<{ id: string }>(
      `SELECT id FROM ai_flashcards WHERE student_id = $1 AND front = $2 LIMIT 1`,
      [studentId, card.front],
    );
    if (dup.rows[0]) continue;
    const row = await pool.query<{
      id: string;
      front: string;
      back: string;
      mastery: FlashcardMastery;
      subjectName: string;
      lessonTitle: string;
    }>(
      `INSERT INTO ai_flashcards (
         student_id, subject_id, lesson_record_id, subject_name, lesson_title, front, back, mastery
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'review')
       RETURNING id, front, back, mastery, subject_name AS "subjectName", lesson_title AS "lessonTitle"`,
      [studentId, resolvedSubjectId, resolvedLessonRecordId, ctx.subjectName, lessonLabel, card.front, card.back],
    );
    inserted.push(row.rows[0]);
  }

  return { createdCount: inserted.length, cards: inserted };
}

export async function listMyFlashcards(
  user: TutorUser,
  input?: { dueOnly?: boolean; subjectId?: string | null },
) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const res = await pool.query<{
    id: string;
    subjectId: string | null;
    lessonRecordId: string | null;
    subjectName: string;
    lessonTitle: string;
    front: string;
    back: string;
    mastery: FlashcardMastery;
    reviewCount: number;
    nextReviewAt: Date;
  }>(
    `SELECT id, subject_id AS "subjectId", lesson_record_id AS "lessonRecordId",
            subject_name AS "subjectName", lesson_title AS "lessonTitle",
            front, back, mastery, review_count AS "reviewCount",
            next_review_at AS "nextReviewAt"
     FROM ai_flashcards
     WHERE student_id = $1
       AND ($2::uuid IS NULL OR subject_id = $2)
       AND ($3::boolean = false OR next_review_at <= now() OR mastery = 'unfamiliar')
     ORDER BY
       CASE mastery WHEN 'unfamiliar' THEN 0 WHEN 'review' THEN 1 ELSE 2 END,
       next_review_at ASC
     LIMIT 60`,
    [studentId, input?.subjectId ?? null, Boolean(input?.dueOnly)],
  );
  return res.rows.map((r) => ({
    ...r,
    nextReviewAt: r.nextReviewAt.toISOString(),
  }));
}

export async function rateFlashcard(
  user: TutorUser,
  input: { cardId: string; mastery: FlashcardMastery },
) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const existing = await pool.query<{ id: string; reviewCount: number }>(
    `SELECT id, review_count AS "reviewCount"
     FROM ai_flashcards
     WHERE id = $1 AND student_id = $2
     LIMIT 1`,
    [input.cardId, studentId],
  );
  if (!existing.rows[0]) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية تعديل هذه البطاقة." });
  }

  const nextReviewAt = computeNextFlashcardReviewAt(input.mastery, existing.rows[0].reviewCount);
  const updated = await pool.query<{
    id: string;
    mastery: FlashcardMastery;
    reviewCount: number;
    nextReviewAt: Date;
  }>(
    `UPDATE ai_flashcards
     SET mastery = $2,
         review_count = review_count + 1,
         next_review_at = $3,
         updated_at = now()
     WHERE id = $1
     RETURNING id, mastery, review_count AS "reviewCount", next_review_at AS "nextReviewAt"`,
    [input.cardId, input.mastery, nextReviewAt],
  );
  return {
    ...updated.rows[0],
    nextReviewAt: updated.rows[0].nextReviewAt.toISOString(),
  };
}

/**
 * ينشئ اختباراً تفاعلياً (لخدمة «اختبر معلوماتي» أو «اختبرني حتى أتقن الدرس»)
 * دون إرسال الإجابات الصحيحة للواجهة قبل التسليم.
 */
export async function generateAiQuiz(
  user: TutorUser,
  input: {
    subjectId?: string | null;
    lessonRecordId?: string | null;
    subjectName?: string | null;
    lessonTitle?: string | null;
    mode: "quiz" | "mastery_loop";
    difficulty?: AiQuizDifficulty;
    questionCount?: number;
    focusTopics?: string[];
  },
) {
  const { studentId, schoolIds } = await loadStudentSchoolScope(user);
  const pool = getNotificationPool();
  const difficulty: AiQuizDifficulty = input.difficulty ?? "medium";
  const desiredCount = Math.max(2, Math.min(10, input.questionCount ?? 4));
  // تنظيف دوري للاختبارات المنتهية الصلاحية فقط لهذا الطالب
  await pool.query(
    `DELETE FROM ai_active_quizzes WHERE student_id = $1 AND expires_at <= now()`,
    [studentId],
  );

  const { ctx, resolvedSubjectId, resolvedLessonRecordId } = await loadCurriculumContext(
    studentId,
    schoolIds,
    input,
  );
  const lessonLabel = ctx.lessonTitle || ctx.subjectName;
  const focusSet = new Set((input.focusTopics ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean));

  const poolQuestions: AiQuizQuestionFull[] = [];

  // 1) سحب أسئلة حقيقية من بنك الأسئلة الخاص بالمادة والمدرسة
  if (resolvedSubjectId && schoolIds.length) {
    const bankRes = await pool.query<{
      id: string;
      topicLabel: string | null;
      questionType: string;
      prompt: string;
      options: string[] | null;
      correctAnswer: string | null;
    }>(
      `SELECT id, topic_label AS "topicLabel", question_type AS "questionType",
              prompt, options, correct_answer AS "correctAnswer"
       FROM question_bank
       WHERE school_id = ANY($1::uuid[]) AND subject_id = $2
         AND correct_answer IS NOT NULL AND length(trim(correct_answer)) > 0
       ORDER BY created_at DESC
       LIMIT 15`,
      [schoolIds, resolvedSubjectId],
    );
    for (const row of bankRes.rows) {
      const qType =
        row.questionType === "mcq" || row.questionType === "true_false" || row.questionType === "fill_blank"
          ? row.questionType
          : "short_answer";
      poolQuestions.push({
        id: `qb-${row.id}`,
        questionType: qType,
        topicLabel: row.topicLabel?.trim() || lessonLabel,
        prompt: row.prompt,
        options: Array.isArray(row.options) ? row.options : qType === "true_false" ? ["صح", "خطأ"] : null,
        correctAnswer: row.correctAnswer!.trim(),
        explanation: `الإجابة المعتمدة من بنك أسئلة ${ctx.subjectName}: ${row.correctAnswer!.trim()}.`,
      });
    }
  }

  // 2) أسئلة من أنشطة المراجعة المعتمدة للدرس
  for (let i = 0; i < ctx.reviewActivities.length; i += 1) {
    const act = ctx.reviewActivities[i];
    if (!act.prompt.trim() || !act.answer.trim()) continue;
    poolQuestions.push({
      id: `act-${i + 1}`,
      questionType: act.activityType === "true_false" ? "true_false" : "short_answer",
      topicLabel: lessonLabel,
      prompt: act.prompt.trim(),
      options: act.activityType === "true_false" ? ["صح", "خطأ"] : null,
      correctAnswer: act.answer.trim(),
      explanation: `تفسير من نشاط الدرس المعتمد: ${act.answer.trim()}.`,
    });
  }

  // 3) أسئلة مولّدة بدقة من نقاط الدرس المعتمدة وموضوعه (مع دعم التركيز على نقاط الضعف في جولات الإتقان)
  const concepts = [
    ...(input.focusTopics ?? []).filter((t) => t.trim().length > 1),
    ...ctx.keyPoints,
    ...(ctx.lessonTopic ? [ctx.lessonTopic] : []),
  ];
  const uniqueConcepts = Array.from(new Set(concepts.map((c) => c.trim()).filter(Boolean)));

  uniqueConcepts.forEach((concept, idx) => {
    poolQuestions.push({
      id: `kp-tf-${idx + 1}`,
      questionType: "true_false",
      topicLabel: concept,
      prompt: `يُعدّ مفهوم «${concept}» من المحاور الأساسية المعتمدة في درس ${lessonLabel}.`,
      options: ["صح", "خطأ"],
      correctAnswer: "صح",
      explanation: `صحيح؛ «${concept}» مذكور ضمن النقاط المعتمدة في درس «${lessonLabel}»${ctx.pagesRef ? ` (${ctx.pagesRef})` : ""}.`,
    });
    poolQuestions.push({
      id: `kp-mcq-${idx + 1}`,
      questionType: "mcq",
      topicLabel: concept,
      prompt: `أي مما يلي يرتبط مباشرة بدرس «${lessonLabel}» في مادة ${ctx.subjectName}؟`,
      options: [concept, "موضوع من فصل غير مرتبط بالدرس", "لا علاقة له بالمادة"],
      correctAnswer: concept,
      explanation: `«${concept}» هو المفهوم المرتبط بدرس «${lessonLabel}».`,
    });
  });

  // ضمان حد أدنى من الأسئلة حتى لدروس بلا نقاط مسجلة بعد
  if (poolQuestions.length < desiredCount) {
    poolQuestions.push(
      {
        id: "base-1",
        questionType: "true_false",
        topicLabel: lessonLabel,
        prompt: `تساعد مراجعة درس «${lessonLabel}» في نفس يوم شرحه على تثبيت المعلومات قبل الاختبار الأسبوعي.`,
        options: ["صح", "خطأ"],
        correctAnswer: "صح",
        explanation: "صحيح؛ المراجعة في اليوم نفسه ترفع معدل التذكر وتمنع تراكم الدروس.",
      },
      {
        id: "base-2",
        questionType: "mcq",
        topicLabel: lessonLabel,
        prompt: `ما الخطوة الأولى الموصى بها عند مذاكرة «${lessonLabel}» في مادة ${ctx.subjectName}؟`,
        options: [
          "فهم الأفكار الأساسية ثم حل تدريبات تطبيقية",
          "تأجيل الدرس بالكامل حتى ليلة الاختبار",
          "حفظ الإجابات دون فهم الخطوات",
        ],
        correctAnswer: "فهم الأفكار الأساسية ثم حل تدريبات تطبيقية",
        explanation: "الفهم ثم التطبيق العملي هو الأساس المتين لإتقان أي درس.",
      },
    );
  }

  // ترتيب الأسئلة لإعطاء الأولوية لنقاط الضعف عند إعادة جولة «اختبرني حتى أتقن الدرس»
  const sorted = poolQuestions.slice().sort((a, b) => {
    const aFocus = focusSet.has(a.topicLabel.toLowerCase()) ? 1 : 0;
    const bFocus = focusSet.has(b.topicLabel.toLowerCase()) ? 1 : 0;
    return bFocus - aFocus;
  });

  const selected = sorted.slice(0, desiredCount);
  const quizToken = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 45 * 60_000);

  await pool.query(
    `INSERT INTO ai_active_quizzes (
       token, student_id, subject_id, lesson_record_id, subject_name, lesson_title,
       mode, difficulty, questions, expires_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
    [
      quizToken,
      studentId,
      resolvedSubjectId,
      resolvedLessonRecordId,
      ctx.subjectName,
      lessonLabel,
      input.mode,
      difficulty,
      JSON.stringify(selected),
      expiresAt,
    ],
  );

  // إرجاع الأسئلة للواجهة بدون الإجابات الصحيحة إطلاقاً!
  const clientQuestions: AiQuizQuestionClient[] = selected.map((q) => ({
    id: q.id,
    questionType: q.questionType,
    topicLabel: q.topicLabel,
    prompt: q.prompt,
    options: q.options,
  }));

  return {
    quizToken,
    mode: input.mode,
    difficulty,
    subjectName: ctx.subjectName,
    lessonTitle: lessonLabel,
    durationMinutes: Math.max(5, selected.length * 2),
    questions: clientQuestions,
  };
}

export async function submitAiQuiz(
  user: TutorUser,
  input: {
    quizToken: string;
    answers: Record<string, string>;
  },
) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  // استهلاك ذري (Atomic) يمنع التسليم المكرر ويضمن البقاء بعد إعادة تشغيل الخادم
  const quizRowRes = await pool.query<{
    studentId: string;
    subjectId: string | null;
    lessonRecordId: string | null;
    subjectName: string;
    lessonTitle: string;
    mode: "quiz" | "mastery_loop";
    difficulty: AiQuizDifficulty;
    questions: AiQuizQuestionFull[];
    consumedAt: Date | null;
    expiresAt: Date;
  }>(
    `UPDATE ai_active_quizzes
     SET consumed_at = now()
     WHERE token = $1 AND student_id = $2 AND consumed_at IS NULL AND expires_at > now()
     RETURNING student_id AS "studentId",
               subject_id AS "subjectId",
               lesson_record_id AS "lessonRecordId",
               subject_name AS "subjectName",
               lesson_title AS "lessonTitle",
               mode,
               difficulty,
               questions,
               consumed_at AS "consumedAt",
               expires_at AS "expiresAt"`,
    [input.quizToken, studentId],
  );

  const stored = quizRowRes.rows[0];
  if (!stored) {
    const existsRes = await pool.query<{ studentId: string }>(
      `SELECT student_id AS "studentId" FROM ai_active_quizzes WHERE token = $1 LIMIT 1`,
      [input.quizToken],
    );
    if (existsRes.rows[0] && existsRes.rows[0].studentId !== studentId) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية تسليم هذا الاختبار." });
    }
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "انتهت صلاحية جلسة الاختبار أو تم تسليمه مسبقاً. أنشئ اختباراً جديداً.",
    });
  }

  const graded = gradeAiQuizSubmission(stored.questions, input.answers, 85);
  const prevAttemptsRes = await pool.query<{
    attemptNumber: number;
    percent: number;
    mastered: boolean;
  }>(
    `SELECT attempt_number AS "attemptNumber", percent, mastered
     FROM ai_mastery_attempts
     WHERE student_id = $1 AND lesson_title = $2 AND subject_name = $3
     ORDER BY attempt_number ASC`,
    [studentId, stored.lessonTitle, stored.subjectName],
  );
  const attemptNumber = prevAttemptsRes.rows.length + 1;

  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO ai_mastery_attempts (
       student_id, subject_id, lesson_record_id, subject_name, lesson_title,
       mode, attempt_number, difficulty, total_questions, correct_count, percent,
       weak_points, mastered
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)
     RETURNING id`,
    [
      studentId,
      stored.subjectId,
      stored.lessonRecordId,
      stored.subjectName,
      stored.lessonTitle,
      stored.mode,
      attemptNumber,
      stored.difficulty,
      graded.totalQuestions,
      graded.correctCount,
      graded.percent,
      JSON.stringify(graded.weakPoints),
      graded.mastered,
    ],
  );

  const history = [
    ...prevAttemptsRes.rows,
    { attemptNumber, percent: graded.percent, mastered: graded.mastered },
  ];

  const coachingNote = graded.mastered
    ? `ممتاز! حققت ${graded.percent}% في المحاولة #${attemptNumber} لدرس «${stored.lessonTitle}». يُعدّ هذا مؤشراً قوياً على الفهم، واحرص على مراجعة متباعدة بعد 3 أيام لتثبيت الإتقان.`
    : `حققت ${graded.percent}% في المحاولة #${attemptNumber}. راجع تفسير الأسئلة التي أخطأت فيها ثم اضغط «محاولة جديدة على نقاط الضعف» للوصول إلى الإتقان (85%+).`;

  return {
    attemptId: inserted.rows[0].id,
    attemptNumber,
    subjectName: stored.subjectName,
    lessonTitle: stored.lessonTitle,
    mode: stored.mode,
    ...graded,
    coachingNote,
    history,
  };
}

export async function getAiWeaknessReport(user: TutorUser) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const [examAttemptsRes, aiAttemptsRes] = await Promise.all([
    pool.query<{ weakTopics: { topicLabel?: string; missedCount?: number }[]; percent: number | null }>(
      `SELECT weak_topics AS "weakTopics", percent
       FROM exam_attempts
       WHERE student_id = $1 AND status <> 'in_progress'
       ORDER BY submitted_at DESC NULLS LAST
       LIMIT 30`,
      [studentId],
    ),
    pool.query<{
      subjectName: string;
      lessonTitle: string;
      percent: number;
      mastered: boolean;
      weakPoints: string[];
      attemptNumber: number;
    }>(
      `SELECT subject_name AS "subjectName", lesson_title AS "lessonTitle",
              percent, mastered, weak_points AS "weakPoints", attempt_number AS "attemptNumber"
       FROM ai_mastery_attempts
       WHERE student_id = $1
       ORDER BY created_at DESC
       LIMIT 30`,
      [studentId],
    ),
  ]);

  const counts = new Map<string, number>();
  for (const row of examAttemptsRes.rows) {
    if (!Array.isArray(row.weakTopics)) continue;
    for (const item of row.weakTopics) {
      const label = typeof item?.topicLabel === "string" ? item.topicLabel.trim() : "";
      if (label) counts.set(label, (counts.get(label) ?? 0) + Math.max(1, Number(item.missedCount) || 1));
    }
  }
  for (const row of aiAttemptsRes.rows) {
    if (!Array.isArray(row.weakPoints)) continue;
    for (const wp of row.weakPoints) {
      const label = typeof wp === "string" ? wp.trim() : "";
      if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }

  // القاعدة التربوية: لا يُصنّف الموضوع كنقطة ضعف مؤكدة من خطأ واحد فقط، بل من تكرار (>= 2).
  const confirmedWeakTopics = Array.from(counts.entries())
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([topic, occurrences]) => ({ topic, occurrences }));

  const watchTopics = Array.from(counts.entries())
    .filter(([, c]) => c === 1)
    .map(([topic, occurrences]) => ({ topic, occurrences }));

  const masteredLessons = aiAttemptsRes.rows
    .filter((r) => r.mastered)
    .map((r) => ({
      subjectName: r.subjectName,
      lessonTitle: r.lessonTitle,
      percent: r.percent,
      attemptNumber: r.attemptNumber,
    }))
    .slice(0, 8);

  return {
    totalEvaluatedAttempts: examAttemptsRes.rows.length + aiAttemptsRes.rows.length,
    confirmedWeakTopics,
    watchTopics,
    masteredLessons,
  };
}
