import { TRPCError } from "@trpc/server";
import { writeAuditLog } from "./audit-db";
import type { ExamQuestionType } from "./exams-db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships } from "./roles-db";

export const QUESTION_DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type QuestionDifficulty = (typeof QUESTION_DIFFICULTIES)[number];

type BankUser = { openId: string; name?: string | null; email?: string | null };

async function requireStaffInSchool(
  user: BankUser,
  schoolId: string,
): Promise<{ actorId: string; isAdmin: boolean }> {
  const actorId = await ensureNotificationUser(user);
  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === schoolId && m.role === "school_admin");
  const isTeacher = memberships.some((m) => m.schoolId === schoolId && m.role === "teacher");
  if (!isAdmin && !isTeacher) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "يمكن للمعلمين وإدارة المدرسة فقط استخدام بنك الأسئلة.",
    });
  }
  return { actorId, isAdmin };
}

export async function listBankQuestions(
  user: BankUser,
  input: {
    schoolId: string;
    subjectId?: string;
    difficulty?: QuestionDifficulty;
    search?: string;
  },
) {
  await requireStaffInSchool(user, input.schoolId);
  const pool = getNotificationPool();
  const search = input.search?.trim() ? `%${input.search.trim()}%` : null;

  const res = await pool.query<{
    id: string;
    schoolId: string;
    subjectId: string;
    subjectName: string;
    createdBy: string;
    authorName: string;
    topicLabel: string;
    difficulty: QuestionDifficulty;
    questionType: ExamQuestionType;
    prompt: string;
    options: string[] | null;
    correctAnswer: string | null;
    points: number;
    createdAt: Date;
  }>(
    `SELECT qb.id,
            qb.school_id AS "schoolId",
            qb.subject_id AS "subjectId",
            s.name AS "subjectName",
            qb.created_by AS "createdBy",
            COALESCE(au.name, au.open_id) AS "authorName",
            qb.topic_label AS "topicLabel",
            qb.difficulty,
            qb.question_type AS "questionType",
            qb.prompt,
            qb.options,
            qb.correct_answer AS "correctAnswer",
            qb.points,
            qb.created_at AS "createdAt"
     FROM question_bank qb
     JOIN subjects s ON s.id = qb.subject_id
     JOIN app_users au ON au.id = qb.created_by
     WHERE qb.school_id = $1
       AND ($2::uuid IS NULL OR qb.subject_id = $2)
       AND ($3::varchar IS NULL OR qb.difficulty = $3)
       AND ($4::text IS NULL OR qb.prompt ILIKE $4 OR qb.topic_label ILIKE $4)
     ORDER BY qb.created_at DESC
     LIMIT 100`,
    [input.schoolId, input.subjectId ?? null, input.difficulty ?? null, search],
  );

  return res.rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function createBankQuestion(
  user: BankUser,
  input: {
    schoolId: string;
    subjectId: string;
    topicLabel: string;
    difficulty?: QuestionDifficulty;
    questionType: ExamQuestionType;
    prompt: string;
    options?: string[] | null;
    correctAnswer?: string | null;
    points?: number;
  },
) {
  const { actorId } = await requireStaffInSchool(user, input.schoolId);
  const pool = getNotificationPool();

  const validSubject = await pool.query(
    `SELECT 1 FROM subjects WHERE id = $1 AND school_id = $2 AND active = true LIMIT 1`,
    [input.subjectId, input.schoolId],
  );
  if (!validSubject.rows[0]) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "المادة غير نشطة أو لا تتبع المدرسة المحددة." });
  }

  const options =
    input.questionType === "mcq" && Array.isArray(input.options)
      ? input.options.map((o) => o.trim()).filter(Boolean).slice(0, 6)
      : input.questionType === "true_false"
        ? ["صح", "خطأ"]
        : null;

  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO question_bank (
       school_id, subject_id, created_by, topic_label, difficulty,
       question_type, prompt, options, correct_answer, points
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
     RETURNING id`,
    [
      input.schoolId,
      input.subjectId,
      actorId,
      input.topicLabel.trim(),
      input.difficulty ?? "medium",
      input.questionType,
      input.prompt.trim(),
      options ? JSON.stringify(options) : null,
      input.correctAnswer?.trim() || null,
      input.points ?? 2,
    ],
  );

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "question_bank.create",
    targetType: "question_bank",
    targetId: inserted.rows[0].id,
    after: {
      subjectId: input.subjectId,
      topicLabel: input.topicLabel.trim(),
      difficulty: input.difficulty ?? "medium",
    },
  });

  return { id: inserted.rows[0].id };
}

export async function deleteBankQuestion(user: BankUser, input: { questionId: string }) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const existing = await pool.query<{ id: string; schoolId: string; createdBy: string }>(
    `SELECT id, school_id AS "schoolId", created_by AS "createdBy"
     FROM question_bank WHERE id = $1 LIMIT 1`,
    [input.questionId],
  );
  const row = existing.rows[0];
  if (!row) {
    throw new TRPCError({ code: "NOT_FOUND", message: "السؤال غير موجود في بنك الأسئلة." });
  }

  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === row.schoolId && m.role === "school_admin");
  if (!isAdmin && row.createdBy !== actorId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية حذف هذا السؤال." });
  }

  await pool.query(`DELETE FROM question_bank WHERE id = $1`, [input.questionId]);
  await writeAuditLog({
    schoolId: row.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "question_bank.delete",
    targetType: "question_bank",
    targetId: input.questionId,
  });

  return { deleted: true as const };
}
