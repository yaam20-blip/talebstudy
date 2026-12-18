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
              st.due_at AS "dueAt", st.created_at AS "createdAt", COALESCE(st.estimated_minutes, 30) AS "estimatedMinutes",
              s.name AS "subjectName", s.color AS "subjectColor", COALESCE(creator.name, creator.open_id) AS "teacherName",
              st.priority, COALESCE(tp.status, 'not_started') AS status,
              COALESCE(tp.minutes_spent, 0) AS "minutesSpent", tp.completed_at AS "completedAt",
              tp.attachment_url AS "attachmentUrl", tp.teacher_feedback AS "teacherFeedback",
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
              st.due_at AS "dueAt", COALESCE(st.estimated_minutes, 30) AS "estimatedMinutes",
              s.name AS "subjectName", s.color AS "subjectColor", COALESCE(creator.name, creator.open_id) AS "teacherName",
              st.priority, st.created_at AS "createdAt"
       FROM study_tasks st
       LEFT JOIN subjects s ON s.id = st.subject_id
       LEFT JOIN app_users creator ON creator.id = st.created_by
       WHERE st.created_by = $1 AND st.school_id = ANY($2::uuid[])
       ORDER BY st.due_at NULLS LAST, st.created_at DESC
       LIMIT $3 OFFSET $4`,
      [id, schoolIds, limit, offset],
    );
  }
  return result.rows;
}

export async function createTask(user: TaskUser, input: { schoolId: string; classId?: string; subjectId?: string; title: string; type: "درس" | "واجب" | "امتحان"; description?: string; unitNumber?: string | null; unitName?: string | null; lessonNumber?: string | null; lessonTitle?: string | null; dueAt?: Date; estimatedMinutes?: number; priority?: string; studentIds: string[]; idempotencyKey?: string }) {
  const membership = await requireSchoolRole(user, input.schoolId, ["teacher", "school_admin"]);
  const creatorId = await userId(user);
  const db = getNotificationPool();
  const client = await db.connect();
  const taskSelect = `st.id, st.school_id AS "schoolId", st.class_id AS "classId", st.subject_id AS "subjectId", st.title, st.type,
              st.description, st.unit_number AS "unitNumber", st.unit_name AS "unitName",
              st.lesson_number AS "lessonNumber", st.lesson_title AS "lessonTitle",
              st.due_at AS "dueAt", COALESCE(st.estimated_minutes, 30) AS "estimatedMinutes",
              st.priority, st.idempotency_key AS "idempotencyKey"`;
  // RETURNING لا يرى اسم الجدول st لأنه لا يوجد FROM في جملة INSERT.
  const taskReturning = `id, school_id AS "schoolId", class_id AS "classId", subject_id AS "subjectId", title, type,
              description, unit_number AS "unitNumber", unit_name AS "unitName",
              lesson_number AS "lessonNumber", lesson_title AS "lessonTitle",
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
      `INSERT INTO study_tasks (school_id, class_id, subject_id, created_by, title, type, description, unit_number, unit_name, lesson_number, lesson_title, due_at, estimated_minutes, priority, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (school_id, created_by, idempotency_key) DO NOTHING
       RETURNING ${taskReturning}`,
      [
        input.schoolId,
        input.classId ?? null,
        input.subjectId ?? null,
        creatorId,
        input.title.trim(),
        input.type,
        input.description?.trim() || null,
        input.unitNumber?.trim() || null,
        input.unitName?.trim() || null,
        input.lessonNumber?.trim() || null,
        input.lessonTitle?.trim() || null,
        input.dueAt ?? null,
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
    const students = await client.query<{ id: string }>(
      `SELECT au.id FROM app_users au
       JOIN school_memberships sm ON sm.user_id = au.id
       WHERE au.open_id = ANY($1::text[]) AND sm.school_id = $2 AND sm.role = 'student' AND sm.active = true
         AND ($3::uuid IS NULL OR EXISTS (
           SELECT 1 FROM class_members cm WHERE cm.student_id = au.id AND cm.class_id = $3
         ))`,
      [openIds, input.schoolId, input.classId ?? null],
    );
    const studentDbIds = Array.from(new Set(students.rows.map((row) => row.id)));
    if (studentDbIds.length !== openIds.length) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "أحد الطلاب غير مرتبط بالمدرسة." });
    }
    await client.query(
      `INSERT INTO task_assignments (task_id, student_id)
       SELECT $1::uuid, UNNEST($2::uuid[]) ON CONFLICT DO NOTHING`,
      [task.rows[0].id, studentDbIds],
    );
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
    description?: string | null;
    unitNumber?: string | null;
    unitName?: string | null;
    lessonNumber?: string | null;
    lessonTitle?: string | null;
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
         updated_at = now()
     WHERE id = $1
     RETURNING id, school_id AS "schoolId", class_id AS "classId", subject_id AS "subjectId",
               title, type, description, unit_number AS "unitNumber", unit_name AS "unitName",
               lesson_number AS "lessonNumber", lesson_title AS "lessonTitle",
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
    ],
  );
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
