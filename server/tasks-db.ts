import { TRPCError } from "@trpc/server";
import { writeAuditLog } from "./audit-db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships, type SchoolRole } from "./roles-db";

type TaskUser = { openId: string; name?: string | null; email?: string | null };
async function userId(user: TaskUser) {
  return ensureNotificationUser(user);
}

async function requireSchoolRole(user: TaskUser, schoolId: string, roles: SchoolRole[]) {
  const memberships = await getRoleMemberships(user);
  const membership = memberships.find((item) => item.schoolId === schoolId && roles.includes(item.role));
  if (!membership) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية الوصول إلى هذه المدرسة." });
  return membership;
}

export async function listTasksForUser(
  user: TaskUser,
  schoolId?: string,
  asRole?: SchoolRole,
  pagination?: { limit?: number; offset?: number },
) {
  const id = await userId(user);
  const memberships = await getRoleMemberships(user);
  const allowedSchoolIds = new Set(memberships.map((item) => item.schoolId));
  if (schoolId && !allowedSchoolIds.has(schoolId)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية الوصول إلى هذه المدرسة." });
  }
  const scopedMemberships = schoolId
    ? memberships.filter((item) => item.schoolId === schoolId)
    : memberships;
  const schoolIds = Array.from(new Set(scopedMemberships.map((item) => item.schoolId)));
  if (!schoolIds.length) return [];

  const limit = Math.min(Math.max(pagination?.limit ?? 100, 1), 200);
  const offset = Math.max(pagination?.offset ?? 0, 0);

  const roles = new Set(scopedMemberships.map((item) => item.role));
  const effectiveRole: SchoolRole =
    asRole && roles.has(asRole)
      ? asRole
      : roles.has("student")
        ? "student"
        : roles.has("parent")
          ? "parent"
          : roles.has("teacher")
            ? "teacher"
            : "school_admin";

  let result;
  if (effectiveRole === "student") {
    result = await getNotificationPool().query(
      `SELECT st.id, st.school_id AS "schoolId", st.class_id AS "classId", st.subject_id AS "subjectId", st.title, st.type,
              COALESCE(st.category, 'واجب مدرسي') AS category,
              st.description, st.lesson_record_id AS "lessonRecordId", st.lesson_topic AS "lessonTopic",
              st.unit_number AS "unitNumber", st.unit_name AS "unitName",
              st.lesson_number AS "lessonNumber", st.lesson_title AS "lessonTitle",
              st.pages_ref AS "pagesRef", st.review_cycle_day AS "reviewCycleDay",
              COALESCE(st.publish_status, 'published') AS "publishStatus",
              COALESCE(st.task_kind, 'homework') AS "taskKind",
              st.assigned_date::text AS "assignedDate", st.execution_date::text AS "executionDate",
              st.start_time AS "startTime", st.end_time AS "endTime",
              st.attachment_url AS "taskAttachmentUrl", st.max_score::float AS "maxScore",
              COALESCE(st.submission_method, 'app') AS "submissionMethod",
              st.due_at AS "dueAt", st.created_at AS "createdAt", COALESCE(st.estimated_minutes, 30) AS "estimatedMinutes",
              s.name AS "subjectName", s.color AS "subjectColor", COALESCE(creator.name, creator.open_id) AS "teacherName",
              st.priority, COALESCE(tp.status, 'not_started') AS status,
              COALESCE(tp.minutes_spent, 0) AS "minutesSpent", tp.completed_at AS "completedAt",
              tp.attachment_url AS "attachmentUrl", tp.teacher_feedback AS "teacherFeedback",
              tp.score::float AS "score", tp.graded_at AS "gradedAt",
              COALESCE(tp.returned_for_revision, false) AS "returnedForRevision",
              sts.planned_date::text AS "plannedDate",
              sts.planned_start_time AS "plannedStartTime",
              sts.planned_end_time AS "plannedEndTime",
              sts.status AS "rescheduleStatus"
       FROM study_tasks st JOIN task_assignments ta ON ta.task_id = st.id
       LEFT JOIN subjects s ON s.id = st.subject_id
       LEFT JOIN app_users creator ON creator.id = st.created_by
       LEFT JOIN task_progress tp ON tp.task_id = st.id AND tp.student_id = ta.student_id
       LEFT JOIN student_task_schedules sts ON sts.task_id = st.id AND sts.student_id = ta.student_id
       WHERE ta.student_id = $1 AND st.school_id = ANY($2::uuid[])
         AND COALESCE(st.publish_status, 'published') = 'published'
       ORDER BY st.due_at NULLS LAST, st.created_at DESC
       LIMIT $3 OFFSET $4`,
      [id, schoolIds, limit, offset],
    );
  } else if (effectiveRole === "parent") {
    result = await getNotificationPool().query(
      `SELECT st.id, st.school_id AS "schoolId", st.class_id AS "classId", st.subject_id AS "subjectId", st.title, st.type,
              COALESCE(st.category, 'واجب مدرسي') AS category,
              st.description, st.lesson_record_id AS "lessonRecordId", st.lesson_topic AS "lessonTopic",
              st.unit_number AS "unitNumber", st.unit_name AS "unitName",
              st.lesson_number AS "lessonNumber", st.lesson_title AS "lessonTitle",
              st.pages_ref AS "pagesRef", st.review_cycle_day AS "reviewCycleDay",
              st.due_at AS "dueAt", st.created_at AS "createdAt", COALESCE(st.estimated_minutes, 30) AS "estimatedMinutes",
              s.name AS "subjectName", s.color AS "subjectColor", COALESCE(creator.name, creator.open_id) AS "teacherName",
              st.priority, COALESCE(tp.status, 'not_started') AS status, COALESCE(tp.minutes_spent, 0) AS "minutesSpent",
              tp.completed_at AS "completedAt", tp.attachment_url AS "attachmentUrl", tp.teacher_feedback AS "teacherFeedback",
              sts.planned_date::text AS "plannedDate",
              sts.planned_start_time AS "plannedStartTime",
              sts.planned_end_time AS "plannedEndTime",
              sts.status AS "rescheduleStatus",
              ta.student_id AS "studentId", student.name AS "studentName"
       FROM parent_student_links psl
       JOIN task_assignments ta ON ta.student_id = psl.student_id
       JOIN study_tasks st ON st.id = ta.task_id
       JOIN app_users student ON student.id = ta.student_id
       LEFT JOIN subjects s ON s.id = st.subject_id
       LEFT JOIN app_users creator ON creator.id = st.created_by
       LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
       LEFT JOIN student_task_schedules sts ON sts.task_id = ta.task_id AND sts.student_id = ta.student_id
       WHERE psl.parent_id = $1 AND st.school_id = ANY($2::uuid[])
         AND COALESCE(st.publish_status, 'published') = 'published'
       ORDER BY st.due_at NULLS LAST, st.created_at DESC
       LIMIT $3 OFFSET $4`,
      [id, schoolIds, limit, offset],
    );
  } else if (effectiveRole === "school_admin") {
    result = await getNotificationPool().query(
      `SELECT st.id, st.school_id AS "schoolId", st.class_id AS "classId", st.subject_id AS "subjectId", st.title, st.type,
              COALESCE(st.category, 'واجب مدرسي') AS category,
              st.description, st.lesson_record_id AS "lessonRecordId", st.lesson_topic AS "lessonTopic",
              st.unit_number AS "unitNumber", st.unit_name AS "unitName",
              st.lesson_number AS "lessonNumber", st.lesson_title AS "lessonTitle",
              st.pages_ref AS "pagesRef", st.review_cycle_day AS "reviewCycleDay",
              st.due_at AS "dueAt", COALESCE(st.estimated_minutes, 30) AS "estimatedMinutes",
              s.name AS "subjectName", s.color AS "subjectColor", COALESCE(creator.name, creator.open_id) AS "teacherName",
              st.priority, st.created_at AS "createdAt"
       FROM study_tasks st
       LEFT JOIN subjects s ON s.id = st.subject_id
       LEFT JOIN app_users creator ON creator.id = st.created_by
       WHERE st.school_id = ANY($1::uuid[])
       ORDER BY st.due_at NULLS LAST, st.created_at DESC
       LIMIT $2 OFFSET $3`,
      [schoolIds, limit, offset],
    );
  } else {
    result = await getNotificationPool().query(
      `SELECT st.id, st.school_id AS "schoolId", st.class_id AS "classId", st.subject_id AS "subjectId", st.title, st.type,
              COALESCE(st.category, 'واجب مدرسي') AS category,
              st.description, st.lesson_record_id AS "lessonRecordId", st.lesson_topic AS "lessonTopic",
              st.unit_number AS "unitNumber", st.unit_name AS "unitName",
              st.lesson_number AS "lessonNumber", st.lesson_title AS "lessonTitle",
              st.pages_ref AS "pagesRef", st.review_cycle_day AS "reviewCycleDay",
              COALESCE(st.publish_status, 'published') AS "publishStatus",
              COALESCE(st.task_kind, 'homework') AS "taskKind",
              st.assigned_date::text AS "assignedDate",
              st.execution_date::text AS "executionDate",
              st.start_time AS "startTime",
              st.end_time AS "endTime",
              st.attachment_url AS "taskAttachmentUrl",
              st.max_score::float AS "maxScore",
              COALESCE(st.submission_method, 'app') AS "submissionMethod",
              c.name AS "className", c.section AS "classSection",
              st.due_at AS "dueAt", COALESCE(st.estimated_minutes, 30) AS "estimatedMinutes",
              s.name AS "subjectName", s.color AS "subjectColor", COALESCE(creator.name, creator.open_id) AS "teacherName",
              st.priority, st.created_at AS "createdAt",
              COALESCE(stats.assigned_count, 0)::int AS "assignedCount",
              COALESCE(stats.completed_count, 0)::int AS "completedCount",
              COALESCE(stats.in_progress_count, 0)::int AS "inProgressCount",
              COALESCE(stats.needs_review_count, 0)::int AS "needsReviewCount"
       FROM study_tasks st
       LEFT JOIN subjects s ON s.id = st.subject_id
       LEFT JOIN classes c ON c.id = st.class_id
       LEFT JOIN app_users creator ON creator.id = st.created_by
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS assigned_count,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS completed_count,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'in_progress')::int AS in_progress_count,
                count(*) FILTER (
                  WHERE (COALESCE(tp.status, 'not_started') = 'completed' OR tp.attachment_url IS NOT NULL)
                    AND tp.graded_at IS NULL
                    AND tp.teacher_feedback IS NULL
                )::int AS needs_review_count
         FROM task_assignments ta
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE ta.task_id = st.id
       ) stats ON true
       WHERE st.created_by = $1 AND st.school_id = ANY($2::uuid[])
       ORDER BY COALESCE(st.execution_date, st.due_at::date, st.created_at::date) DESC, st.created_at DESC
       LIMIT $3 OFFSET $4`,
      [id, schoolIds, limit, offset],
    );
  }
  return result.rows;
}

export async function createTask(
  user: TaskUser,
  input: {
    schoolId: string;
    classId?: string;
    subjectId?: string;
    title: string;
    type: "درس" | "واجب" | "امتحان";
    taskKind?: string;
    category?: string;
    publishStatus?: "draft" | "published";
    description?: string;
    lessonRecordId?: string | null;
    unitNumber?: string | null;
    unitName?: string | null;
    lessonNumber?: string | null;
    lessonTitle?: string | null;
    assignedDate?: string | null;
    executionDate?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    attachmentUrl?: string | null;
    maxScore?: number | null;
    submissionMethod?: string | null;
    dueAt?: Date;
    estimatedMinutes?: number;
    priority?: string;
    studentIds: string[];
    idempotencyKey?: string;
  },
) {
  const membership = await requireSchoolRole(user, input.schoolId, ["teacher", "school_admin"]);
  const creatorId = await userId(user);
  const publishStatus = input.publishStatus ?? "published";
  if (publishStatus === "published" && input.studentIds.length === 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "يجب تحديد طالب واحد على الأقل قبل نشر المهمة." });
  }
  const resolvedDueAt =
    input.dueAt ??
    (input.executionDate
      ? new Date(`${input.executionDate}T${input.endTime || input.startTime || "23:59"}:00+03:00`)
      : null);
  const db = getNotificationPool();
  const client = await db.connect();
  const taskSelect = `st.id, st.school_id AS "schoolId", st.class_id AS "classId", st.subject_id AS "subjectId", st.title, st.type,
              COALESCE(st.category, 'واجب مدرسي') AS category,
              COALESCE(st.task_kind, 'homework') AS "taskKind",
              COALESCE(st.publish_status, 'published') AS "publishStatus",
              st.description, st.lesson_record_id AS "lessonRecordId",
              st.unit_number AS "unitNumber", st.unit_name AS "unitName",
              st.lesson_number AS "lessonNumber", st.lesson_title AS "lessonTitle",
              st.assigned_date::text AS "assignedDate", st.execution_date::text AS "executionDate",
              st.start_time AS "startTime", st.end_time AS "endTime",
              st.attachment_url AS "attachmentUrl", st.max_score::float AS "maxScore",
              COALESCE(st.submission_method, 'app') AS "submissionMethod",
              st.due_at AS "dueAt", COALESCE(st.estimated_minutes, 30) AS "estimatedMinutes",
              st.priority, st.idempotency_key AS "idempotencyKey"`;
  // RETURNING لا يرى اسم الجدول st لأنه لا يوجد FROM في جملة INSERT.
  const taskReturning = `id, school_id AS "schoolId", class_id AS "classId", subject_id AS "subjectId", title, type,
              COALESCE(category, 'واجب مدرسي') AS category,
              COALESCE(task_kind, 'homework') AS "taskKind",
              COALESCE(publish_status, 'published') AS "publishStatus",
              description, lesson_record_id AS "lessonRecordId",
              unit_number AS "unitNumber", unit_name AS "unitName",
              lesson_number AS "lessonNumber", lesson_title AS "lessonTitle",
              assigned_date::text AS "assignedDate", execution_date::text AS "executionDate",
              start_time AS "startTime", end_time AS "endTime",
              attachment_url AS "attachmentUrl", max_score::float AS "maxScore",
              COALESCE(submission_method, 'app') AS "submissionMethod",
              due_at AS "dueAt", COALESCE(estimated_minutes, 30) AS "estimatedMinutes",
              priority, idempotency_key AS "idempotencyKey"`;
  try {
    await client.query("BEGIN");

    // إعادة المحاولة بنفس المفتاح تعيد المهمة الأصلية بدل إنشاء نسخة مكررة.
    if (input.idempotencyKey) {
      const existing = await client.query(
        `SELECT ${taskSelect} FROM study_tasks st
         WHERE st.school_id = $1 AND st.created_by = $2 AND st.idempotency_key = $3 LIMIT 1`,
        [input.schoolId, creatorId, input.idempotencyKey],
      );
      if (existing.rows[0]) {
        await client.query("COMMIT");
        return existing.rows[0];
      }
    }

    if (membership.role === "teacher") {
      if (!input.classId || !input.subjectId) throw new TRPCError({ code: "BAD_REQUEST", message: "يجب تحديد الصف والمادة للمهمة." });
      const assignment = await client.query(
        `SELECT 1 FROM teaching_assignments WHERE teacher_id = $1 AND class_id = $2 AND subject_id = $3 AND active = true LIMIT 1`,
        [creatorId, input.classId, input.subjectId],
      );
      if (!assignment.rows[0]) throw new TRPCError({ code: "FORBIDDEN", message: "المعلم غير مكلف بهذا الصف والمادة." });
    }
    if (input.classId) {
      const validClass = await client.query(`SELECT 1 FROM classes WHERE id = $1 AND school_id = $2`, [input.classId, input.schoolId]);
      if (!validClass.rows[0]) throw new TRPCError({ code: "BAD_REQUEST", message: "الصف لا يتبع المدرسة المحددة." });
    }
    if (input.subjectId) {
      const validSubject = await client.query(`SELECT 1 FROM subjects WHERE id = $1 AND school_id = $2 AND active = true`, [input.subjectId, input.schoolId]);
      if (!validSubject.rows[0]) throw new TRPCError({ code: "BAD_REQUEST", message: "المادة غير نشطة أو لا تتبع المدرسة." });
    }
    const task = await client.query(
      `INSERT INTO study_tasks (
         school_id, class_id, subject_id, created_by, title, type, category, task_kind, publish_status,
         description, lesson_record_id, unit_number, unit_name, lesson_number, lesson_title,
         assigned_date, execution_date, start_time, end_time, attachment_url, max_score, submission_method,
         due_at, estimated_minutes, priority, idempotency_key
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9,
         $10, $11, $12, $13, $14, $15,
         $16::date, $17::date, $18, $19, $20, $21, $22,
         $23, $24, $25, $26
       )
       ON CONFLICT (school_id, created_by, idempotency_key) DO NOTHING
       RETURNING ${taskReturning}`,
      [
        input.schoolId,
        input.classId ?? null,
        input.subjectId ?? null,
        creatorId,
        input.title.trim(),
        input.type,
        input.category ?? (input.type === "واجب" ? "واجب مدرسي" : input.type === "امتحان" ? "استعداد لاختبار" : "مراجعة درس"),
        input.taskKind ?? (input.type === "واجب" ? "homework" : input.type === "امتحان" ? "exam" : "lesson_log"),
        publishStatus,
        input.description?.trim() || null,
        input.lessonRecordId ?? null,
        input.unitNumber?.trim() || null,
        input.unitName?.trim() || null,
        input.lessonNumber?.trim() || null,
        input.lessonTitle?.trim() || null,
        input.assignedDate ?? null,
        input.executionDate ?? null,
        input.startTime ?? null,
        input.endTime ?? null,
        input.attachmentUrl?.trim() || null,
        input.maxScore ?? null,
        input.submissionMethod ?? "app",
        resolvedDueAt,
        input.estimatedMinutes ?? 30,
        input.priority ?? "متوسطة",
        input.idempotencyKey ?? null,
      ],
    );

    // إذا سبق طلب متزامن إنشاء المهمة بنفس المفتاح، أعِد النسخة الموجودة.
    if (!task.rows[0]) {
      const existing = await client.query(
        `SELECT ${taskSelect} FROM study_tasks st
         WHERE st.school_id = $1 AND st.created_by = $2 AND st.idempotency_key = $3 LIMIT 1`,
        [input.schoolId, creatorId, input.idempotencyKey ?? null],
      );
      await client.query("COMMIT");
      return existing.rows[0];
    }

    // تحقق جماعي واحد من كل الطلاب ثم إدراج جماعي واحد بدل استعلامين لكل طالب.
    const openIds = Array.from(new Set(input.studentIds));
    let studentDbIds: string[] = [];
    if (openIds.length > 0) {
      const students = await client.query<{ id: string }>(
        `SELECT au.id FROM app_users au
         JOIN school_memberships sm ON sm.user_id = au.id
         WHERE au.open_id = ANY($1::text[]) AND sm.school_id = $2 AND sm.role = 'student' AND sm.active = true
           AND ($3::uuid IS NULL OR EXISTS (
             SELECT 1 FROM class_members cm WHERE cm.student_id = au.id AND cm.class_id = $3
           ))`,
        [openIds, input.schoolId, input.classId ?? null],
      );
      studentDbIds = Array.from(new Set(students.rows.map((row) => row.id)));
      if (studentDbIds.length !== openIds.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "أحد الطلاب غير مرتبط بالمدرسة." });
      }
      await client.query(
        `INSERT INTO task_assignments (task_id, student_id)
         SELECT $1::uuid, UNNEST($2::uuid[]) ON CONFLICT DO NOTHING`,
        [task.rows[0].id, studentDbIds],
      );
    }
    if (publishStatus === "published" && studentDbIds.length > 0) {
      await client.query(
        `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
         SELECT uid, 'teacher-task-published', $2, $3, $4::jsonb, now(), ('task-pub:' || $5 || ':' || uid::text), 'queued'
         FROM UNNEST($1::uuid[]) AS uid
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          studentDbIds,
          `مهمة جديدة: ${input.title.trim()}`,
          input.executionDate
            ? `أضاف المعلم مهمة جديدة مجدولة لتاريخ ${input.executionDate}${input.startTime ? ` (${input.startTime})` : ""}.`
            : `أضاف المعلم مهمة جديدة في خطتك الدراسية.`,
          JSON.stringify({ taskId: task.rows[0].id, executionDate: input.executionDate ?? null }),
          task.rows[0].id,
        ],
      );
    }
    await writeAuditLog(
      {
        schoolId: input.schoolId,
        actorOpenId: user.openId,
        action: "task.create",
        targetType: "task",
        targetId: task.rows[0].id as string,
        after: { title: input.title, type: input.type, classId: input.classId ?? null, subjectId: input.subjectId ?? null, students: input.studentIds.length },
        metadata: { idempotencyKey: input.idempotencyKey ?? null },
      },
      client,
    );
    await client.query("COMMIT");
    return task.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function updateTaskProgress(user: TaskUser, input: { taskId: string; status: "not_started" | "in_progress" | "completed"; minutesSpent?: number }) {
  const studentId = await userId(user);
  const assignment = await getNotificationPool().query(`SELECT 1 FROM task_assignments WHERE task_id = $1 AND student_id = $2`, [input.taskId, studentId]);
  if (!assignment.rows[0]) throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكنك تعديل تقدم مهمة غير مسندة إليك." });
  const completedAt = input.status === "completed" ? new Date() : null;
  const result = await getNotificationPool().query(
    `INSERT INTO task_progress (task_id, student_id, status, minutes_spent, completed_at, updated_at)
     VALUES ($1, $2, $3, COALESCE($4, 0), $5, now())
     ON CONFLICT (task_id, student_id) DO UPDATE SET
       status = EXCLUDED.status,
       minutes_spent = COALESCE($4, task_progress.minutes_spent),
       completed_at = EXCLUDED.completed_at,
       updated_at = now()
     RETURNING task_id AS "taskId", student_id AS "studentId", status, minutes_spent AS "minutesSpent", completed_at AS "completedAt", updated_at AS "updatedAt"`,
    [input.taskId, studentId, input.status, input.minutesSpent ?? null, completedAt],
  );
  return result.rows[0];
}

async function assertCanManageTask(user: TaskUser, taskId: string) {
  const actorId = await userId(user);
  const existing = await getNotificationPool().query<{
    id: string;
    schoolId: string;
    createdBy: string;
    title: string;
    type: string;
  }>(
    `SELECT id, school_id AS "schoolId", created_by AS "createdBy", title, type
     FROM study_tasks WHERE id = $1 LIMIT 1`,
    [taskId],
  );
  const task = existing.rows[0];
  if (!task) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المهمة غير موجودة." });
  }
  const memberships = await getRoleMemberships(user);
  const isSchoolAdmin = memberships.some((item) => item.schoolId === task.schoolId && item.role === "school_admin");
  const isCreatorTeacher =
    task.createdBy === actorId &&
    memberships.some((item) => item.schoolId === task.schoolId && (item.role === "teacher" || item.role === "school_admin"));

  if (!isSchoolAdmin && !isCreatorTeacher) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية تعديل أو حذف هذه المهمة." });
  }
  return { actorId, task };
}

export async function updateTask(
  user: TaskUser,
  input: {
    taskId: string;
    title?: string;
    type?: "درس" | "واجب" | "امتحان";
    taskKind?: string;
    category?: string;
    publishStatus?: "draft" | "published" | "unpublished";
    description?: string | null;
    unitNumber?: string | null;
    unitName?: string | null;
    lessonNumber?: string | null;
    lessonTitle?: string | null;
    executionDate?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    attachmentUrl?: string | null;
    maxScore?: number | null;
    submissionMethod?: string | null;
    dueAt?: Date | null;
    estimatedMinutes?: number;
    priority?: "عالية" | "متوسطة" | "منخفضة";
  },
) {
  const { task } = await assertCanManageTask(user, input.taskId);
  const result = await getNotificationPool().query(
    `UPDATE study_tasks
     SET title = COALESCE($2, title),
         type = COALESCE($3::task_type, type),
         description = CASE WHEN $4::boolean THEN $5 ELSE description END,
         due_at = CASE WHEN $6::boolean THEN $7 ELSE due_at END,
         estimated_minutes = COALESCE($8, estimated_minutes),
         priority = COALESCE($9, priority),
         unit_number = CASE WHEN $10::boolean THEN $11 ELSE unit_number END,
         unit_name = CASE WHEN $12::boolean THEN $13 ELSE unit_name END,
         lesson_number = CASE WHEN $14::boolean THEN $15 ELSE lesson_number END,
         lesson_title = CASE WHEN $16::boolean THEN $17 ELSE lesson_title END,
         publish_status = COALESCE($18, publish_status),
         task_kind = COALESCE($19, task_kind),
         category = COALESCE($20, category),
         execution_date = CASE WHEN $21::boolean THEN $22::date ELSE execution_date END,
         start_time = CASE WHEN $23::boolean THEN $24 ELSE start_time END,
         end_time = CASE WHEN $25::boolean THEN $26 ELSE end_time END,
         attachment_url = CASE WHEN $27::boolean THEN $28 ELSE attachment_url END,
         max_score = CASE WHEN $29::boolean THEN $30 ELSE max_score END,
         submission_method = COALESCE($31, submission_method),
         updated_at = now()
     WHERE id = $1
     RETURNING id, school_id AS "schoolId", class_id AS "classId", subject_id AS "subjectId",
               title, type, COALESCE(category, 'واجب مدرسي') AS category,
               COALESCE(task_kind, 'homework') AS "taskKind",
               COALESCE(publish_status, 'published') AS "publishStatus",
               description, unit_number AS "unitNumber", unit_name AS "unitName",
               lesson_number AS "lessonNumber", lesson_title AS "lessonTitle",
               execution_date::text AS "executionDate", start_time AS "startTime", end_time AS "endTime",
               attachment_url AS "attachmentUrl", max_score::float AS "maxScore",
               COALESCE(submission_method, 'app') AS "submissionMethod",
               due_at AS "dueAt",
               COALESCE(estimated_minutes, 30) AS "estimatedMinutes", priority`,
    [
      input.taskId,
      input.title?.trim() ?? null,
      input.type ?? null,
      input.description !== undefined,
      input.description === undefined ? null : input.description?.trim() || null,
      input.dueAt !== undefined,
      input.dueAt ?? null,
      input.estimatedMinutes ?? null,
      input.priority ?? null,
      input.unitNumber !== undefined,
      input.unitNumber === undefined ? null : input.unitNumber?.trim() || null,
      input.unitName !== undefined,
      input.unitName === undefined ? null : input.unitName?.trim() || null,
      input.lessonNumber !== undefined,
      input.lessonNumber === undefined ? null : input.lessonNumber?.trim() || null,
      input.lessonTitle !== undefined,
      input.lessonTitle === undefined ? null : input.lessonTitle?.trim() || null,
      input.publishStatus ?? null,
      input.taskKind ?? null,
      input.category ?? null,
      input.executionDate !== undefined,
      input.executionDate ?? null,
      input.startTime !== undefined,
      input.startTime ?? null,
      input.endTime !== undefined,
      input.endTime ?? null,
      input.attachmentUrl !== undefined,
      input.attachmentUrl === undefined ? null : input.attachmentUrl?.trim() || null,
      input.maxScore !== undefined,
      input.maxScore ?? null,
      input.submissionMethod ?? null,
    ],
  );
  if (result.rows[0]?.publishStatus === "published" && (input.dueAt !== undefined || input.executionDate !== undefined || input.title !== undefined)) {
    await getNotificationPool().query(
      `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, status)
       SELECT ta.student_id, 'task-updated', $2, $3, $4::jsonb, now(), 'queued'
       FROM task_assignments ta
       WHERE ta.task_id = $1`,
      [
        input.taskId,
        `تحديث على مهمة «${result.rows[0].title}»`,
        input.executionDate
          ? `قام المعلم بتحديث موعد/تفاصيل المهمة لتاريخ ${input.executionDate}.`
          : `قام المعلم بتحديث تفاصيل أو موعد هذه المهمة.`,
        JSON.stringify({ taskId: input.taskId }),
      ],
    );
  }
  await writeAuditLog({
    schoolId: task.schoolId,
    actorOpenId: user.openId,
    action: "task.update",
    targetType: "task",
    targetId: task.id,
    before: { title: task.title, type: task.type },
    after: result.rows[0],
  });
  return result.rows[0];
}

export async function deleteTask(user: TaskUser, input: { taskId: string }) {
  const { task } = await assertCanManageTask(user, input.taskId);
  const result = await getNotificationPool().query(
    `DELETE FROM study_tasks WHERE id = $1 RETURNING id`,
    [input.taskId],
  );
  if (!result.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المهمة غير موجودة." });
  }
  await writeAuditLog({
    schoolId: task.schoolId,
    actorOpenId: user.openId,
    action: "task.delete",
    targetType: "task",
    targetId: task.id,
    before: { title: task.title, type: task.type },
  });
  return { id: task.id, deleted: true as const };
}
