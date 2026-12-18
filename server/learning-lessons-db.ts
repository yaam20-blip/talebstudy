import { TRPCError } from "@trpc/server";
import {
  buildLessonReviewActivities,
  mapCategoryToLegacyTaskType,
  type HomeworkCategory,
  type LessonStatus,
  type ReviewActivityType,
} from "../shared/learning";
import { writeAuditLog } from "./audit-db";
import {
  formatDateInTimezone,
  normalizeSafeAttachmentUrl,
  TIME_ZONE,
  type LearningUser,
} from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships } from "./roles-db";

/* ============================================================================
 * 3. تسجيل الدرس واعتماده -> إنشاء المهمة المنزلية + الأنشطة + المراجعة التراكمية
 * ========================================================================== */

export async function recordAndApproveLesson(
  user: LearningUser,
  input: {
    slotId: string;
    lessonDate?: string;
    status?: LessonStatus;
    unitNumber?: string | null;
    unitName?: string | null;
    lessonNumber?: string | null;
    lessonTitle: string;
    lessonTopic: string;
    pagesRef?: string | null;
    keyPoints?: string[];
    homeworkInstructions?: string | null;
    homeworkCategory?: HomeworkCategory;
    homeworkPriority?: "عالية" | "متوسطة" | "منخفضة";
    homeworkEstimatedMinutes?: number;
    homeworkDueAt?: Date | null;
    executionState?: "not_taught" | "partially_taught" | "fully_taught" | "needs_continuation";
    teacherNotes?: string | null;
    attachmentUrl?: string | null;
    approve: boolean;
    autoApproveActivities?: boolean;
    enableCumulativeReview?: boolean;
  },
) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const client = await pool.connect();

  const lessonDate = input.lessonDate ?? formatDateInTimezone().dateStr;
  const homeworkCategory: HomeworkCategory = input.homeworkCategory ?? "مراجعة درس";
  const homeworkPriority = input.homeworkPriority ?? "متوسطة";
  const homeworkEstimatedMinutes = input.homeworkEstimatedMinutes ?? 30;
  const keyPoints = (input.keyPoints ?? []).map((p) => p.trim()).filter(Boolean).slice(0, 12);
  const executionState =
    input.executionState ?? (input.approve ? "fully_taught" : "partially_taught");
  const nextStatus: LessonStatus =
    input.status ?? (executionState === "fully_taught" || input.approve ? "completed" : "in_progress");
  const safeLessonAttachment = normalizeSafeAttachmentUrl(input.attachmentUrl);

  try {
    await client.query("BEGIN");

    const slotRes = await client.query<{
      id: string;
      schoolId: string;
      classId: string;
      subjectId: string;
      subjectName: string;
      teacherId: string;
      className: string;
      section: string | null;
    }>(
      `SELECT ts.id, ts.school_id AS "schoolId", ts.class_id AS "classId",
              ts.subject_id AS "subjectId", s.name AS "subjectName",
              ts.teacher_id AS "teacherId", c.name AS "className", c.section
       FROM timetable_slots ts
       JOIN subjects s ON s.id = ts.subject_id
       JOIN classes c ON c.id = ts.class_id
       WHERE ts.id = $1 AND ts.active = true
       LIMIT 1`,
      [input.slotId],
    );
    const slot = slotRes.rows[0];
    if (!slot) {
      throw new TRPCError({ code: "NOT_FOUND", message: "الحصة غير موجودة في الجدول." });
    }

    const memberships = await getRoleMemberships(user);
    const isAdmin = memberships.some((m) => m.schoolId === slot.schoolId && m.role === "school_admin");
    const isAssignedTeacher =
      slot.teacherId === actorId &&
      memberships.some((m) => m.schoolId === slot.schoolId && m.role === "teacher");

    if (!isAdmin && !isAssignedTeacher) {
      throw new TRPCError({ code: "FORBIDDEN", message: "يمكن للمعلم المكلف بهذه الحصة أو مدير المدرسة فقط تسجيل الدرس." });
    }

    const defaultDueAt = input.homeworkDueAt ?? new Date(Date.now() + 24 * 60 * 60_000);
    const instructions =
      input.homeworkInstructions?.trim() ||
      `مراجعة درس «${input.lessonTitle.trim()}» (${input.lessonTopic.trim()})${input.pagesRef?.trim() ? ` — الصفحات: ${input.pagesRef.trim()}` : ""} وحفظ المصطلحات الأساسية وحل أسئلة المراجعة.`;

    const recordRes = await client.query<{
      id: string;
      approvedAt: Date | null;
    }>(
      `INSERT INTO lesson_records (
         school_id, slot_id, class_id, subject_id, teacher_id, lesson_date,
         status, execution_state, teacher_notes, attachment_url,
         unit_number, unit_name, lesson_number, lesson_title, lesson_topic, pages_ref, key_points,
         homework_instructions, homework_category, homework_priority,
         homework_estimated_minutes, homework_due_at, approved_at, updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6::date,
         $7, $21, $22, $23,
         $8, $9, $10, $11, $12, $13, $14::jsonb,
         $15, $16, $17,
         $18, $19, CASE WHEN $20::boolean THEN now() ELSE NULL END, now()
       )
       ON CONFLICT (slot_id, lesson_date) DO UPDATE SET
         status = EXCLUDED.status,
         execution_state = EXCLUDED.execution_state,
         teacher_notes = EXCLUDED.teacher_notes,
         attachment_url = EXCLUDED.attachment_url,
         unit_number = EXCLUDED.unit_number,
         unit_name = EXCLUDED.unit_name,
         lesson_number = EXCLUDED.lesson_number,
         lesson_title = EXCLUDED.lesson_title,
         lesson_topic = EXCLUDED.lesson_topic,
         pages_ref = EXCLUDED.pages_ref,
         key_points = EXCLUDED.key_points,
         homework_instructions = EXCLUDED.homework_instructions,
         homework_category = EXCLUDED.homework_category,
         homework_priority = EXCLUDED.homework_priority,
         homework_estimated_minutes = EXCLUDED.homework_estimated_minutes,
         homework_due_at = EXCLUDED.homework_due_at,
         approved_at = CASE
           WHEN $20::boolean THEN COALESCE(lesson_records.approved_at, now())
           ELSE lesson_records.approved_at
         END,
         updated_at = now()
       RETURNING id, approved_at AS "approvedAt"`,
      [
        slot.schoolId,
        slot.id,
        slot.classId,
        slot.subjectId,
        slot.teacherId,
        lessonDate,
        nextStatus,
        input.unitNumber?.trim() || null,
        input.unitName?.trim() || null,
        input.lessonNumber?.trim() || null,
        input.lessonTitle.trim(),
        input.lessonTopic.trim(),
        input.pagesRef?.trim() || null,
        JSON.stringify(keyPoints),
        instructions,
        homeworkCategory,
        homeworkPriority,
        homeworkEstimatedMinutes,
        defaultDueAt,
        input.approve,
        executionState,
        input.teacherNotes?.trim() || null,
        safeLessonAttachment,
      ],
    );

    const lessonRecordId = recordRes.rows[0].id;
    let primaryTaskId: string | null = null;
    let assignedStudentCount = 0;
    let reviewActivityCount = 0;
    const cumulativeTaskIds: string[] = [];

    // القاعدة الذهبية: لا تُنشأ المهمة المنزلية إلا بعد اعتماد المعلم للدرس فقط.
    if (input.approve) {
      const legacyType = mapCategoryToLegacyTaskType(homeworkCategory);
      const taskTitle = `${input.lessonTitle.trim()} — ${slot.subjectName}`;

      // 1) إنشاء أو تحديث المهمة المنزلية الأساسية بدون أي تكرار (Rule #4 & #6).
      const existingPrimary = await client.query<{ id: string }>(
        `SELECT id FROM study_tasks
         WHERE lesson_record_id = $1 AND review_cycle_day IS NULL
         LIMIT 1`,
        [lessonRecordId],
      );

      if (existingPrimary.rows[0]) {
        primaryTaskId = existingPrimary.rows[0].id;
        await client.query(
          `UPDATE study_tasks
           SET title = $2,
               type = $3::task_type,
               category = $4,
               description = $5,
               lesson_topic = $6,
               unit_number = $7,
               unit_name = $8,
               lesson_number = $9,
               lesson_title = $10,
               pages_ref = $11,
               due_at = $12,
               estimated_minutes = $13,
               priority = $14,
               assigned_date = COALESCE(assigned_date, $15::date),
               execution_date = COALESCE(execution_date, $15::date),
               attachment_url = COALESCE($16, attachment_url),
               publish_status = 'published',
               updated_at = now()
           WHERE id = $1`,
          [
            primaryTaskId,
            taskTitle,
            legacyType,
            homeworkCategory,
            instructions,
            input.lessonTopic.trim(),
            input.unitNumber?.trim() || null,
            input.unitName?.trim() || null,
            input.lessonNumber?.trim() || null,
            input.lessonTitle.trim(),
            input.pagesRef?.trim() || null,
            defaultDueAt,
            homeworkEstimatedMinutes,
            homeworkPriority,
            lessonDate,
            safeLessonAttachment,
          ],
        );
      } else {
        const insertedTask = await client.query<{ id: string }>(
          `INSERT INTO study_tasks (
             school_id, class_id, subject_id, created_by, title, type, category, task_kind, publish_status,
             description, lesson_record_id, lesson_topic, unit_number, unit_name, lesson_number, lesson_title, pages_ref,
             assigned_date, execution_date, attachment_url,
             review_cycle_day, due_at, estimated_minutes, priority
           )
           VALUES ($1, $2, $3, $4, $5, $6::task_type, $7, 'homework', 'published', $8, $9, $10, $11, $12, $13, $14, $15, $19::date, $19::date, $20, NULL, $16, $17, $18)
           RETURNING id`,
          [
            slot.schoolId,
            slot.classId,
            slot.subjectId,
            actorId,
            taskTitle,
            legacyType,
            homeworkCategory,
            instructions,
            lessonRecordId,
            input.lessonTopic.trim(),
            input.unitNumber?.trim() || null,
            input.unitName?.trim() || null,
            input.lessonNumber?.trim() || null,
            input.lessonTitle.trim(),
            input.pagesRef?.trim() || null,
            defaultDueAt,
            homeworkEstimatedMinutes,
            homeworkPriority,
            lessonDate,
            safeLessonAttachment,
          ],
        );
        primaryTaskId = insertedTask.rows[0].id;
      }

      // 2) إسناد المهمة لطلاب الصف والشعبة المعنيين فقط (Rule #3).
      const studentsRes = await client.query<{ id: string }>(
        `SELECT cm.student_id AS id
         FROM class_members cm
         JOIN school_memberships sm ON sm.user_id = cm.student_id
         WHERE cm.class_id = $1
           AND sm.school_id = $2
           AND sm.role = 'student'
           AND sm.active = true`,
        [slot.classId, slot.schoolId],
      );
      const studentIds = studentsRes.rows.map((r) => r.id);
      assignedStudentCount = studentIds.length;

      if (studentIds.length > 0 && primaryTaskId) {
        await client.query(
          `INSERT INTO task_assignments (task_id, student_id)
           SELECT $1::uuid, UNNEST($2::uuid[])
           ON CONFLICT (task_id, student_id) DO NOTHING`,
          [primaryTaskId, studentIds],
        );

        // جدولة إشعار لطلاب الصف المعنيين فقط (يظهر في الصندوق الداخلي ويُرسل كـ Push عبر العامل المجدول).
        await client.query(
          `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
           SELECT uid, 'lesson-homework', $2, $3, $4::jsonb, now(), ('lesson-hw:' || $5 || ':' || uid::text), 'queued'
           FROM UNNEST($1::uuid[]) AS uid
           ON CONFLICT (dedupe_key) DO NOTHING`,
          [
            studentIds,
            `مهمة جديدة في ${slot.subjectName}`,
            `تم اعتماد درس «${input.lessonTitle.trim()}» (${input.lessonTopic.trim()}) وإضافة مهمته إلى خطتك اليومية.`,
            JSON.stringify({ taskId: primaryTaskId, lessonRecordId, subjectName: slot.subjectName }),
            lessonRecordId,
          ],
        );
      }

      // 3) إنشاء أنشطة مراجعة مرتبطة فعليًا بموضوع الدرس (إذا لم تكن منشأة مسبقًا).
      const existingActivities = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM lesson_review_activities WHERE lesson_record_id = $1`,
        [lessonRecordId],
      );
      if ((existingActivities.rows[0]?.count ?? 0) === 0) {
        const generated = buildLessonReviewActivities({
          subjectName: slot.subjectName,
          lessonTitle: input.lessonTitle,
          lessonTopic: input.lessonTopic,
          unitName: input.unitName,
          pagesRef: input.pagesRef,
          keyPoints,
        });
        for (const act of generated) {
          await client.query(
            `INSERT INTO lesson_review_activities (lesson_record_id, activity_type, prompt, options, answer, approved, sort_order)
             VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
            [
              lessonRecordId,
              act.activityType,
              act.prompt,
              act.options ? JSON.stringify(act.options) : null,
              act.answer,
              Boolean(input.autoApproveActivities ?? true),
              act.sortOrder,
            ],
          );
        }
        reviewActivityCount = generated.length;
      } else {
        reviewActivityCount = existingActivities.rows[0].count;
      }

      // 4) خطة المراجعة المتباعدة الكاملة (+1 / +3 / +7 / +14 يوماً) بدون أي تكرار.
      if (input.enableCumulativeReview !== false) {
        const baseTime = defaultDueAt.getTime();
        const spacedPlan: { day: number; label: string; guidance: string; minutes: number }[] = [
          { day: 1, label: "اليوم التالي (+1)", guidance: "استرجاع سريع لأهم نقاط الدرس دون النظر للكتاب", minutes: 10 },
          { day: 3, label: "بعد 3 أيام", guidance: "حل أسئلة وتدريبات تطبيقية على موضوع الدرس", minutes: 15 },
          { day: 7, label: "بعد 7 أيام", guidance: "اختبار ذاتي قصير لقياس ثبات الفهم", minutes: 20 },
          { day: 14, label: "بعد 14 يوماً", guidance: "مراجعة شاملة وتثبيت طويل المدى قبل الاختبارات", minutes: 25 },
        ];
        for (const step of spacedPlan) {
          const cycleDay = step.day;
          const cycleDue = new Date(baseTime + cycleDay * 24 * 60 * 60_000);
          const cycleTitle = `مراجعة متباعدة (${step.label}): ${input.lessonTitle.trim()}`;
          const cycleDesc = `${step.guidance} — موضوع «${input.lessonTopic.trim()}» في مادة ${slot.subjectName}.`;

          const existingCycle = await client.query<{ id: string }>(
            `SELECT id FROM study_tasks
             WHERE lesson_record_id = $1 AND review_cycle_day = $2
             LIMIT 1`,
            [lessonRecordId, cycleDay],
          );

          let cycleTaskId: string;
          if (existingCycle.rows[0]) {
            cycleTaskId = existingCycle.rows[0].id;
            await client.query(
              `UPDATE study_tasks
               SET title = $2, description = $3, lesson_topic = $4, unit_number = $5, unit_name = $6, lesson_number = $7, lesson_title = $8, pages_ref = $9, due_at = $10, estimated_minutes = $11, updated_at = now()
               WHERE id = $1`,
              [
                cycleTaskId,
                cycleTitle,
                cycleDesc,
                input.lessonTopic.trim(),
                input.unitNumber?.trim() || null,
                input.unitName?.trim() || null,
                input.lessonNumber?.trim() || null,
                input.lessonTitle.trim(),
                input.pagesRef?.trim() || null,
                cycleDue,
                step.minutes,
              ],
            );
          } else {
            const insertedCycle = await client.query<{ id: string }>(
              `INSERT INTO study_tasks (
                 school_id, class_id, subject_id, created_by, title, type, category,
                 description, lesson_record_id, lesson_topic, unit_number, unit_name, lesson_number, lesson_title, pages_ref,
                 review_cycle_day, due_at, estimated_minutes, priority
               )
               VALUES ($1, $2, $3, $4, $5, 'درس'::task_type, 'مراجعة درس', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'متوسطة')
               RETURNING id`,
              [
                slot.schoolId,
                slot.classId,
                slot.subjectId,
                actorId,
                cycleTitle,
                cycleDesc,
                lessonRecordId,
                input.lessonTopic.trim(),
                input.unitNumber?.trim() || null,
                input.unitName?.trim() || null,
                input.lessonNumber?.trim() || null,
                input.lessonTitle.trim(),
                input.pagesRef?.trim() || null,
                cycleDay,
                cycleDue,
                step.minutes,
              ],
            );
            cycleTaskId = insertedCycle.rows[0].id;
          }

          cumulativeTaskIds.push(cycleTaskId);
          if (studentIds.length > 0) {
            await client.query(
              `INSERT INTO task_assignments (task_id, student_id)
               SELECT $1::uuid, UNNEST($2::uuid[])
               ON CONFLICT (task_id, student_id) DO NOTHING`,
              [cycleTaskId, studentIds],
            );
          }
        }
      }
    }

    await writeAuditLog(
      {
        schoolId: slot.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: input.approve ? "lesson.approve" : "lesson.save_draft",
        targetType: "lesson_record",
        targetId: lessonRecordId,
        after: {
          lessonTitle: input.lessonTitle,
          lessonTopic: input.lessonTopic,
          approved: input.approve,
          primaryTaskId,
          assignedStudentCount,
          reviewActivityCount,
          cumulativeCount: cumulativeTaskIds.length,
        },
      },
      client,
    );

    await client.query("COMMIT");
    return {
      lessonRecordId,
      approved: input.approve,
      status: nextStatus,
      primaryTaskId,
      assignedStudentCount,
      reviewActivityCount,
      cumulativeTaskIds,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/* ============================================================================
 * 4. أنشطة المراجعة المرتبطة بموضوع الدرس واعتماد المعلم
 * ========================================================================== */

export async function listLessonReviewActivities(
  user: LearningUser,
  input: { lessonRecordId: string },
) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const lessonRes = await pool.query<{
    schoolId: string;
    classId: string;
    teacherId: string;
  }>(
    `SELECT school_id AS "schoolId", class_id AS "classId", teacher_id AS "teacherId"
     FROM lesson_records WHERE id = $1 LIMIT 1`,
    [input.lessonRecordId],
  );
  const lesson = lessonRes.rows[0];
  if (!lesson) {
    throw new TRPCError({ code: "NOT_FOUND", message: "سجل الدرس غير موجود." });
  }

  const memberships = await getRoleMemberships(user);
  const isStaff =
    lesson.teacherId === actorId ||
    memberships.some((m) => m.schoolId === lesson.schoolId && m.role === "school_admin");

  if (!isStaff) {
    const allowed = await pool.query(
      `SELECT 1 FROM class_members WHERE class_id = $1 AND student_id = $2
       UNION ALL
       SELECT 1 FROM parent_student_links psl
       JOIN class_members cm ON cm.student_id = psl.student_id
       WHERE cm.class_id = $1 AND psl.parent_id = $2
       LIMIT 1`,
      [lesson.classId, actorId],
    );
    if (!allowed.rows[0]) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض أنشطة هذا الدرس." });
    }
  }

  const res = await pool.query<{
    id: string;
    lessonRecordId: string;
    activityType: ReviewActivityType;
    prompt: string;
    options: string[] | null;
    answer: string | null;
    approved: boolean;
    sortOrder: number;
  }>(
    `SELECT id, lesson_record_id AS "lessonRecordId", activity_type AS "activityType",
            prompt, options, answer, approved, sort_order AS "sortOrder"
     FROM lesson_review_activities
     WHERE lesson_record_id = $1
       AND ($2::boolean OR approved = true)
     ORDER BY sort_order, created_at`,
    [input.lessonRecordId, isStaff],
  );

  return res.rows;
}

export async function setReviewActivityApproval(
  user: LearningUser,
  input: {
    activityId: string;
    approved: boolean;
    prompt?: string;
    answer?: string;
  },
) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const existing = await pool.query<{ schoolId: string; teacherId: string }>(
    `SELECT lr.school_id AS "schoolId", lr.teacher_id AS "teacherId"
     FROM lesson_review_activities lra
     JOIN lesson_records lr ON lr.id = lra.lesson_record_id
     WHERE lra.id = $1 LIMIT 1`,
    [input.activityId],
  );
  const row = existing.rows[0];
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "نشاط المراجعة غير موجود." });

  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === row.schoolId && m.role === "school_admin");
  if (!isAdmin && row.teacherId !== actorId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "يمكن للمعلم المالك للدرس فقط تعديل أو اعتماد النشاط." });
  }

  const updated = await pool.query(
    `UPDATE lesson_review_activities
     SET approved = $2,
         prompt = COALESCE($3, prompt),
         answer = COALESCE($4, answer)
     WHERE id = $1
     RETURNING id, approved, prompt, answer`,
    [input.activityId, input.approved, input.prompt?.trim() ?? null, input.answer?.trim() ?? null],
  );
  return updated.rows[0];
}

/* ============================================================================
 * 5. مؤقت المذاكرة الفعلي + هدف المذاكرة اليومي + ملخص لوحة الطالب
 * ========================================================================== */

export async function recordStudySession(
  user: LearningUser,
  input: {
    taskId: string;
    startedAt: Date;
    endedAt?: Date;
    durationSeconds: number;
    markCompleted: boolean;
    attachmentUrl?: string | null;
  },
) {
  const safeAttachment = normalizeSafeAttachmentUrl(input.attachmentUrl);
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const assigned = await client.query(
      `SELECT 1 FROM task_assignments WHERE task_id = $1 AND student_id = $2 LIMIT 1`,
      [input.taskId, studentId],
    );
    if (!assigned.rows[0]) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكنك تسجيل جلسة مذاكرة لمهمة غير مسندة إليك." });
    }

    const durationMinutes =
      input.durationSeconds > 0 ? Math.max(1, Math.round(input.durationSeconds / 60)) : 0;
    const endedAt = input.endedAt ?? new Date();
    const status = input.markCompleted ? "completed" : "in_progress";
    const completedAt = input.markCompleted ? endedAt : null;

    const sessionRes = await client.query<{ id: string }>(
      `INSERT INTO study_sessions (student_id, task_id, started_at, ended_at, duration_seconds, duration_minutes, completed_task)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [studentId, input.taskId, input.startedAt, endedAt, input.durationSeconds, durationMinutes, input.markCompleted],
    );

    const progressRes = await client.query(
      `INSERT INTO task_progress (task_id, student_id, status, minutes_spent, started_at, completed_at, attachment_url, updated_at)
       VALUES ($1, $2, $3::task_status, $4, $5, $6, $7, now())
       ON CONFLICT (task_id, student_id) DO UPDATE SET
         status = EXCLUDED.status,
         minutes_spent = task_progress.minutes_spent + EXCLUDED.minutes_spent,
         started_at = COALESCE(task_progress.started_at, EXCLUDED.started_at),
         completed_at = CASE WHEN EXCLUDED.status = 'completed' THEN COALESCE(EXCLUDED.completed_at, now()) ELSE NULL END,
         attachment_url = COALESCE($7, task_progress.attachment_url),
         updated_at = now()
       RETURNING task_id AS "taskId", status, minutes_spent AS "minutesSpent",
                 started_at AS "startedAt", completed_at AS "completedAt",
                 attachment_url AS "attachmentUrl"`,
      [
        input.taskId,
        studentId,
        status,
        durationMinutes,
        input.startedAt,
        completedAt,
        safeAttachment,
      ],
    );

    await client.query("COMMIT");
    return {
      sessionId: sessionRes.rows[0].id,
      addedMinutes: durationMinutes,
      progress: progressRes.rows[0],
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function setDailyStudyGoal(user: LearningUser, dailyGoalMinutes: number) {
  const userId = await ensureNotificationUser(user);
  const clamped = Math.min(600, Math.max(10, Math.round(dailyGoalMinutes)));
  const res = await getNotificationPool().query<{ dailyStudyGoalMinutes: number }>(
    `UPDATE app_users SET daily_study_goal_minutes = $2, updated_at = now()
     WHERE id = $1
     RETURNING daily_study_goal_minutes AS "dailyStudyGoalMinutes"`,
    [userId, clamped],
  );
  return res.rows[0];
}

export async function getStudentDashboardSummary(user: LearningUser) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const { dateStr } = formatDateInTimezone();

  const [profileRes, classRes, todayStudyRes, statsRes] = await Promise.all([
    pool.query<{ name: string | null; avatarUrl: string | null; dailyStudyGoalMinutes: number }>(
      `SELECT name, avatar_url AS "avatarUrl", COALESCE(daily_study_goal_minutes, 90) AS "dailyStudyGoalMinutes"
       FROM app_users WHERE id = $1 LIMIT 1`,
      [studentId],
    ),
    pool.query<{ classId: string; className: string; grade: string | null; section: string | null; semester: string | null; schoolName: string }>(
      `SELECT c.id AS "classId", c.name AS "className", c.grade, c.section, c.semester, s.name AS "schoolName"
       FROM class_members cm
       JOIN classes c ON c.id = cm.class_id
       JOIN schools s ON s.id = c.school_id
       WHERE cm.student_id = $1
       LIMIT 1`,
      [studentId],
    ),
    pool.query<{ studiedMinutesToday: number; sessionsToday: number }>(
      `SELECT COALESCE(SUM(duration_minutes), 0)::int AS "studiedMinutesToday",
              count(*)::int AS "sessionsToday"
       FROM study_sessions
       WHERE student_id = $1
         AND (started_at AT TIME ZONE $2)::date = $3::date`,
      [studentId, TIME_ZONE, dateStr],
    ),
    pool.query<{
      totalTasks: number;
      completedTasks: number;
      inProgressTasks: number;
      overdueTasks: number;
      homeworkTotal: number;
      homeworkCompleted: number;
      reviewTotal: number;
      reviewCompleted: number;
      cumulativePending: number;
    }>(
      `SELECT count(*)::int AS "totalTasks",
              count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS "completedTasks",
              count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'in_progress')::int AS "inProgressTasks",
              count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now())::int AS "overdueTasks",
              count(*) FILTER (WHERE st.category IN ('واجب مدرسي', 'حل تدريبات', 'مهمة علاجية', 'مهمة إثرائية'))::int AS "homeworkTotal",
              count(*) FILTER (WHERE st.category IN ('واجب مدرسي', 'حل تدريبات', 'مهمة علاجية', 'مهمة إثرائية') AND COALESCE(tp.status, 'not_started') = 'completed')::int AS "homeworkCompleted",
              count(*) FILTER (WHERE st.category IN ('مراجعة درس', 'حفظ مصطلحات', 'استعداد لاختبار', 'تحضير وقراءة'))::int AS "reviewTotal",
              count(*) FILTER (WHERE st.category IN ('مراجعة درس', 'حفظ مصطلحات', 'استعداد لاختبار', 'تحضير وقراءة') AND COALESCE(tp.status, 'not_started') = 'completed')::int AS "reviewCompleted",
              count(*) FILTER (WHERE st.review_cycle_day IS NOT NULL AND COALESCE(tp.status, 'not_started') <> 'completed')::int AS "cumulativePending"
       FROM task_assignments ta
       JOIN study_tasks st ON st.id = ta.task_id
       LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
       WHERE ta.student_id = $1`,
      [studentId],
    ),
  ]);

  const profile = profileRes.rows[0];
  const cls = classRes.rows[0] ?? null;
  const studyToday = todayStudyRes.rows[0] ?? { studiedMinutesToday: 0, sessionsToday: 0 };
  const stats = statsRes.rows[0] ?? {
    totalTasks: 0,
    completedTasks: 0,
    inProgressTasks: 0,
    overdueTasks: 0,
    homeworkTotal: 0,
    homeworkCompleted: 0,
    reviewTotal: 0,
    reviewCompleted: 0,
    cumulativePending: 0,
  };

  const goalMinutes = profile?.dailyStudyGoalMinutes ?? 90;
  const remainingTasks = Math.max(0, stats.totalTasks - stats.completedTasks);
  const overallPercent = stats.totalTasks ? Math.round((stats.completedTasks / stats.totalTasks) * 100) : 0;
  const homeworkPercent = stats.homeworkTotal ? Math.round((stats.homeworkCompleted / stats.homeworkTotal) * 100) : 0;
  const reviewPercent = stats.reviewTotal ? Math.round((stats.reviewCompleted / stats.reviewTotal) * 100) : 0;
  const goalPercent = Math.min(100, Math.round((studyToday.studiedMinutesToday / Math.max(1, goalMinutes)) * 100));

  return {
    studentName: profile?.name ?? user.name ?? "الطالب",
    avatarUrl: profile?.avatarUrl ?? null,
    classInfo: cls,
    dailyStudyGoalMinutes: goalMinutes,
    studiedMinutesToday: studyToday.studiedMinutesToday,
    sessionsToday: studyToday.sessionsToday,
    goalPercent,
    overallPercent,
    homeworkPercent,
    reviewPercent,
    totalTasks: stats.totalTasks,
    completedTasks: stats.completedTasks,
    remainingTasks,
    inProgressTasks: stats.inProgressTasks,
    overdueTasks: stats.overdueTasks,
    cumulativePending: stats.cumulativePending,
  };
}

/* ============================================================================
 * 6. لوحة متابعة المعلم + التغذية الراجعة للطلاب
 * ========================================================================== */

export async function getTeacherTaskTracking(user: LearningUser, input: { taskId: string }) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const taskRes = await pool.query<{
    id: string;
    schoolId: string;
    createdBy: string;
    title: string;
    category: string;
    lessonTopic: string | null;
    dueAt: Date | null;
    estimatedMinutes: number;
    maxScore: number | null;
    executionDate: string | null;
    publishStatus: string;
    subjectName: string | null;
    className: string | null;
    classSection: string | null;
  }>(
    `SELECT st.id, st.school_id AS "schoolId", st.created_by AS "createdBy",
            st.title, st.category, st.lesson_topic AS "lessonTopic",
            st.due_at AS "dueAt", st.estimated_minutes AS "estimatedMinutes",
            st.max_score::float AS "maxScore",
            st.execution_date::text AS "executionDate",
            COALESCE(st.publish_status, 'published') AS "publishStatus",
            s.name AS "subjectName", c.name AS "className", c.section AS "classSection"
     FROM study_tasks st
     LEFT JOIN subjects s ON s.id = st.subject_id
     LEFT JOIN classes c ON c.id = st.class_id
     WHERE st.id = $1 LIMIT 1`,
    [input.taskId],
  );
  const task = taskRes.rows[0];
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "المهمة غير موجودة." });

  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === task.schoolId && m.role === "school_admin");
  if (!isAdmin && task.createdBy !== actorId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية متابعة هذه المهمة." });
  }

  const studentsRes = await pool.query<{
    studentId: string;
    studentOpenId: string;
    studentName: string;
    status: "not_started" | "in_progress" | "completed";
    minutesSpent: number;
    completedAt: Date | null;
    attachmentUrl: string | null;
    teacherFeedback: string | null;
    score: number | null;
    gradedAt: Date | null;
    returnedForRevision: boolean;
  }>(
    `SELECT ta.student_id AS "studentId", au.open_id AS "studentOpenId",
            COALESCE(au.name, au.open_id) AS "studentName",
            COALESCE(tp.status, 'not_started') AS status,
            COALESCE(tp.minutes_spent, 0)::int AS "minutesSpent",
            tp.completed_at AS "completedAt",
            tp.attachment_url AS "attachmentUrl",
            tp.teacher_feedback AS "teacherFeedback",
            tp.score::float AS "score",
            tp.graded_at AS "gradedAt",
            COALESCE(tp.returned_for_revision, false) AS "returnedForRevision"
     FROM task_assignments ta
     JOIN app_users au ON au.id = ta.student_id
     LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
     WHERE ta.task_id = $1
     ORDER BY COALESCE(tp.status, 'not_started'), au.name NULLS LAST`,
    [input.taskId],
  );

  const nowMs = Date.now();
  const dueMs = task.dueAt ? new Date(task.dueAt).getTime() : null;
  const students = studentsRes.rows.map((s) => ({
    ...s,
    completedAt: s.completedAt ? s.completedAt.toISOString() : null,
    gradedAt: s.gradedAt ? s.gradedAt.toISOString() : null,
    isOverdue: Boolean(dueMs && dueMs < nowMs && s.status !== "completed"),
  }));

  const completedCount = students.filter((s) => s.status === "completed").length;
  const inProgressCount = students.filter((s) => s.status === "in_progress").length;
  const notStartedCount = students.filter((s) => s.status === "not_started").length;
  const overdueCount = students.filter((s) => s.isOverdue).length;
  const totalStudyMinutes = students.reduce((acc, s) => acc + s.minutesSpent, 0);

  return {
    task: {
      ...task,
      dueAt: task.dueAt ? task.dueAt.toISOString() : null,
    },
    summary: {
      totalStudents: students.length,
      completedCount,
      inProgressCount,
      notStartedCount,
      overdueCount,
      completionRate: students.length ? Math.round((completedCount / students.length) * 100) : 0,
      totalStudyMinutes,
    },
    students,
  };
}

export async function addTeacherFeedback(
  user: LearningUser,
  input: {
    taskId: string;
    studentId: string;
    feedback: string;
    score?: number | null;
    returnForRevision?: boolean;
  },
) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const taskRes = await pool.query<{ schoolId: string; createdBy: string; title: string }>(
    `SELECT school_id AS "schoolId", created_by AS "createdBy", title
     FROM study_tasks WHERE id = $1 LIMIT 1`,
    [input.taskId],
  );
  const task = taskRes.rows[0];
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "المهمة غير موجودة." });

  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === task.schoolId && m.role === "school_admin");
  if (!isAdmin && task.createdBy !== actorId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إضافة تغذية راجعة لهذه المهمة." });
  }

  const assigned = await pool.query(
    `SELECT 1 FROM task_assignments WHERE task_id = $1 AND student_id = $2 LIMIT 1`,
    [input.taskId, input.studentId],
  );
  if (!assigned.rows[0]) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الطالب غير مسند لهذه المهمة." });
  }

  const trimmed = input.feedback.trim();
  const returnForRevision = Boolean(input.returnForRevision);
  const hasScore = input.score !== undefined && input.score !== null;
  const updated = await pool.query(
    `INSERT INTO task_progress (
       task_id, student_id, status, teacher_feedback, feedback_at, score, graded_at, returned_for_revision, updated_at
     )
     VALUES (
       $1, $2, CASE WHEN $6::boolean THEN 'in_progress'::task_status ELSE 'not_started'::task_status END,
       $3, now(), $4, CASE WHEN $5::boolean THEN now() ELSE NULL END, $6, now()
     )
     ON CONFLICT (task_id, student_id) DO UPDATE SET
       teacher_feedback = EXCLUDED.teacher_feedback,
       feedback_at = now(),
       score = CASE WHEN $5::boolean THEN $4 ELSE task_progress.score END,
       graded_at = CASE WHEN $5::boolean THEN now() ELSE task_progress.graded_at END,
       returned_for_revision = $6,
       status = CASE WHEN $6::boolean THEN 'in_progress'::task_status ELSE task_progress.status END,
       updated_at = now()
     RETURNING task_id AS "taskId", student_id AS "studentId",
               teacher_feedback AS "teacherFeedback", feedback_at AS "feedbackAt",
               score::float AS "score", graded_at AS "gradedAt",
               returned_for_revision AS "returnedForRevision"`,
    [input.taskId, input.studentId, trimmed, hasScore ? input.score : null, hasScore, returnForRevision],
  );

  await pool.query(
    `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, status)
     VALUES ($1, $2, $3, $4, $5::jsonb, now(), 'queued')`,
    [
      input.studentId,
      returnForRevision ? "homework-returned" : "teacher-feedback",
      returnForRevision
        ? `تم إرجاع واجب «${task.title}» للمراجعة`
        : hasScore
          ? `تم تقييم واجب «${task.title}» (${input.score})`
          : `ملاحظة جديدة من المعلم على «${task.title}»`,
      trimmed,
      JSON.stringify({ taskId: input.taskId, score: hasScore ? input.score : null, returnForRevision }),
    ],
  );

  return updated.rows[0];
}
