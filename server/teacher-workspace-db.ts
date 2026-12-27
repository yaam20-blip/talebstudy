import { TRPCError } from "@trpc/server";
import {
  buildStructuredTeacherAiDraft,
  computeCurriculumProgress,
  evaluateClassHomeworkLoad,
  type LessonExecutionState,
  type PublishStatus,
  type TeacherAiTool,
} from "../shared/teacher-dashboard";
import { scrubPiiForAi } from "./ai-tutor-provider";
import { writeAuditLog } from "./audit-db";
import { recordAndApproveLesson } from "./learning-lessons-db";
import {
  computeSlotRuntimeStatus,
  dayOfWeekFromDateStr,
  formatDateInTimezone,
  normalizeSafeAttachmentUrl,
  type LearningUser,
} from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships } from "./roles-db";

async function resolveTeacherContext(user: LearningUser, schoolId?: string) {
  const teacherId = await ensureNotificationUser(user);
  const memberships = await getRoleMemberships(user);
  const teacherMemberships = memberships.filter(
    (m) => m.role === "teacher" || m.role === "school_admin",
  );
  if (schoolId && !teacherMemberships.some((m) => m.schoolId === schoolId)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية المعلم في هذه المدرسة." });
  }
  const schoolIds = schoolId
    ? [schoolId]
    : Array.from(new Set(teacherMemberships.map((m) => m.schoolId)));
  return { teacherId, schoolIds };
}

async function assertTeacherAssignedClassSubject(
  teacherId: string,
  schoolId: string,
  classId: string,
  subjectId?: string,
) {
  const res = await getNotificationPool().query(
    `SELECT 1
     FROM teaching_assignments ta
     JOIN classes c ON c.id = ta.class_id AND c.school_id = $2
     WHERE ta.teacher_id = $1
       AND ta.class_id = $3
       AND ($4::uuid IS NULL OR ta.subject_id = $4)
       AND ta.active = true
     LIMIT 1`,
    [teacherId, schoolId, classId, subjectId ?? null],
  );
  if (!res.rows[0]) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "هذا الصف أو المادة غير مسندة إليك حالياً.",
    });
  }
}

function addDaysToDateKey(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + delta));
  return dt.toISOString().slice(0, 10);
}

/* ============================================================================
 * 1. لوحة التحكم الذكية للمعلم (إحصاءات + تقويم + جدول يومي/أسبوعي)
 * ========================================================================== */

export async function getTeacherSmartDashboard(
  user: LearningUser,
  input?: { date?: string; schoolId?: string },
) {
  const { teacherId, schoolIds } = await resolveTeacherContext(user, input?.schoolId);
  const nowInfo = formatDateInTimezone();
  const selectedDate = input?.date ?? nowInfo.dateStr;
  const selectedDayOfWeek = dayOfWeekFromDateStr(selectedDate);
  const weekStartDate = addDaysToDateKey(selectedDate, -selectedDayOfWeek);
  const monthStart = `${selectedDate.slice(0, 7)}-01`;
  const monthEnd = addDaysToDateKey(
    `${selectedDate.slice(0, 7)}-01`,
    35,
  );

  if (!schoolIds.length) {
    return {
      selectedDate,
      todayDate: nowInfo.dateStr,
      selectedDayOfWeek,
      kpis: {
        classesCount: 0,
        studentsCount: 0,
        todayPeriodsCount: 0,
        executedPeriodsCount: 0,
        recordedLessonsCount: 0,
        publishedTasksCount: 0,
        draftTasksCount: 0,
        upcomingExamsCount: 0,
        pendingReviewCount: 0,
      },
      weeklySlots: [],
      calendarMarkers: [],
      recentLessons: [],
    };
  }

  const pool = getNotificationPool();
  const [
    classStudentRes,
    weeklySlotsRes,
    tasksCountRes,
    examsCountRes,
    pendingReviewRes,
    recordedLessonsRes,
    monthTasksRes,
    monthExamsRes,
    recentLessonsRes,
  ] = await Promise.all([
    pool.query<{ classesCount: number; studentsCount: number }>(
      `SELECT count(DISTINCT ta.class_id)::int AS "classesCount",
              count(DISTINCT cm.student_id)::int AS "studentsCount"
       FROM teaching_assignments ta
       JOIN classes c ON c.id = ta.class_id AND c.school_id = ANY($2::uuid[])
       LEFT JOIN class_members cm ON cm.class_id = ta.class_id
       WHERE ta.teacher_id = $1 AND ta.active = true`,
      [teacherId, schoolIds],
    ),
    pool.query<{
      slotId: string;
      schoolId: string;
      classId: string;
      className: string;
      grade: string | null;
      section: string | null;
      semester: string | null;
      subjectId: string;
      subjectName: string;
      subjectColor: string | null;
      teacherId: string;
      teacherName: string;
      dayOfWeek: number;
      periodNumber: number;
      startTime: string;
      endTime: string;
      room: string | null;
      studentCount: number;
      lessonRecordId: string | null;
      explicitStatus: string | null;
      executionState: string | null;
      unitNumber: string | null;
      unitName: string | null;
      lessonNumber: string | null;
      lessonTitle: string | null;
      lessonTopic: string | null;
      pagesRef: string | null;
      keyPoints: string[] | null;
      homeworkInstructions: string | null;
      homeworkCategory: string | null;
      homeworkPriority: string | null;
      homeworkEstimatedMinutes: number | null;
      teacherNotes: string | null;
      attachmentUrl: string | null;
      approvedAt: Date | null;
      generatedTaskId: string | null;
    }>(
      `SELECT ts.id AS "slotId", ts.school_id AS "schoolId", ts.class_id AS "classId",
              c.name AS "className", c.grade, c.section, c.semester,
              ts.subject_id AS "subjectId", s.name AS "subjectName", s.color AS "subjectColor",
              ts.teacher_id AS "teacherId", COALESCE(t.name, t.open_id) AS "teacherName",
              ts.day_of_week AS "dayOfWeek", ts.period_number AS "periodNumber",
              ts.start_time AS "startTime", ts.end_time AS "endTime", ts.room,
              COALESCE(stu.cnt, 0)::int AS "studentCount",
              lr.id AS "lessonRecordId", lr.status AS "explicitStatus",
              COALESCE(lr.execution_state, CASE WHEN lr.approved_at IS NOT NULL THEN 'fully_taught' ELSE 'not_taught' END) AS "executionState",
              lr.unit_number AS "unitNumber", lr.unit_name AS "unitName",
              lr.lesson_number AS "lessonNumber", lr.lesson_title AS "lessonTitle",
              lr.lesson_topic AS "lessonTopic", lr.pages_ref AS "pagesRef",
              lr.key_points AS "keyPoints", lr.homework_instructions AS "homeworkInstructions",
              COALESCE(lr.homework_category, 'مراجعة درس') AS "homeworkCategory",
              COALESCE(lr.homework_priority, 'متوسطة') AS "homeworkPriority",
              COALESCE(lr.homework_estimated_minutes, 30)::int AS "homeworkEstimatedMinutes",
              lr.teacher_notes AS "teacherNotes", lr.attachment_url AS "attachmentUrl",
              lr.approved_at AS "approvedAt",
              st.id AS "generatedTaskId"
       FROM timetable_slots ts
       JOIN classes c ON c.id = ts.class_id
       JOIN subjects s ON s.id = ts.subject_id
       JOIN app_users t ON t.id = ts.teacher_id
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS cnt FROM class_members cm WHERE cm.class_id = ts.class_id
       ) stu ON true
       LEFT JOIN lesson_records lr
         ON lr.slot_id = ts.id
        AND lr.lesson_date = ($3::date + ts.day_of_week * interval '1 day')::date
       LEFT JOIN study_tasks st ON st.lesson_record_id = lr.id AND st.review_cycle_day IS NULL
       WHERE ts.teacher_id = $1
         AND ts.school_id = ANY($2::uuid[])
         AND ts.active = true
       ORDER BY ts.day_of_week, ts.period_number`,
      [teacherId, schoolIds, weekStartDate],
    ),
    pool.query<{ publishedCount: number; draftCount: number }>(
      `SELECT count(*) FILTER (WHERE COALESCE(publish_status, 'published') = 'published')::int AS "publishedCount",
              count(*) FILTER (WHERE COALESCE(publish_status, 'published') = 'draft')::int AS "draftCount"
       FROM study_tasks
       WHERE created_by = $1 AND school_id = ANY($2::uuid[])`,
      [teacherId, schoolIds],
    ),
    pool.query<{ upcomingCount: number }>(
      `SELECT count(*)::int AS "upcomingCount"
       FROM weekly_exams
       WHERE created_by = $1
         AND school_id = ANY($2::uuid[])
         AND (scheduled_at IS NULL OR scheduled_at::date >= $3::date)`,
      [teacherId, schoolIds, selectedDate],
    ),
    pool.query<{ pendingCount: number }>(
      `SELECT count(*)::int AS "pendingCount"
       FROM study_tasks st
       JOIN task_assignments ta ON ta.task_id = st.id
       JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
       WHERE st.created_by = $1
         AND st.school_id = ANY($2::uuid[])
         AND COALESCE(st.publish_status, 'published') = 'published'
         AND (tp.status = 'completed' OR tp.attachment_url IS NOT NULL)
         AND tp.graded_at IS NULL
         AND tp.teacher_feedback IS NULL`,
      [teacherId, schoolIds],
    ),
    pool.query<{ recordedCount: number }>(
      `SELECT count(*)::int AS "recordedCount"
       FROM lesson_records
       WHERE teacher_id = $1 AND school_id = ANY($2::uuid[])`,
      [teacherId, schoolIds],
    ),
    pool.query<{ dateKey: string; taskCount: number }>(
      `SELECT COALESCE(execution_date, due_at::date, created_at::date)::text AS "dateKey",
              count(*)::int AS "taskCount"
       FROM study_tasks
       WHERE created_by = $1
         AND school_id = ANY($2::uuid[])
         AND COALESCE(execution_date, due_at::date, created_at::date) BETWEEN $3::date AND $4::date
       GROUP BY 1`,
      [teacherId, schoolIds, monthStart, monthEnd],
    ),
    pool.query<{ dateKey: string; examCount: number }>(
      `SELECT scheduled_at::date::text AS "dateKey", count(*)::int AS "examCount"
       FROM weekly_exams
       WHERE created_by = $1
         AND school_id = ANY($2::uuid[])
         AND scheduled_at IS NOT NULL
         AND scheduled_at::date BETWEEN $3::date AND $4::date
       GROUP BY 1`,
      [teacherId, schoolIds, monthStart, monthEnd],
    ),
    pool.query<{
      id: string;
      classId: string;
      className: string;
      section: string | null;
      subjectId: string;
      subjectName: string;
      lessonDate: string;
      unitNumber: string | null;
      unitName: string | null;
      lessonNumber: string | null;
      lessonTitle: string;
      lessonTopic: string;
      executionState: string;
      approvedAt: Date | null;
    }>(
      `SELECT lr.id, lr.class_id AS "classId", c.name AS "className", c.section,
              lr.subject_id AS "subjectId", s.name AS "subjectName",
              lr.lesson_date::text AS "lessonDate",
              lr.unit_number AS "unitNumber", lr.unit_name AS "unitName",
              lr.lesson_number AS "lessonNumber", lr.lesson_title AS "lessonTitle",
              lr.lesson_topic AS "lessonTopic",
              COALESCE(lr.execution_state, CASE WHEN lr.approved_at IS NOT NULL THEN 'fully_taught' ELSE 'not_taught' END) AS "executionState",
              lr.approved_at AS "approvedAt"
       FROM lesson_records lr
       JOIN classes c ON c.id = lr.class_id
       JOIN subjects s ON s.id = lr.subject_id
       WHERE lr.teacher_id = $1 AND lr.school_id = ANY($2::uuid[])
       ORDER BY lr.lesson_date DESC, lr.updated_at DESC
       LIMIT 15`,
      [teacherId, schoolIds],
    ),
  ]);

  const weeklySlots = weeklySlotsRes.rows.map((row) => {
    const slotDate = addDaysToDateKey(weekStartDate, Number(row.dayOfWeek));
    const isToday = slotDate === nowInfo.dateStr;
    const runtime = computeSlotRuntimeStatus(
      (row.explicitStatus as "not_started" | "in_progress" | "completed" | "cancelled" | null) ?? null,
      row.startTime,
      row.endTime,
      isToday,
      nowInfo.hhmm,
    );
    return {
      ...row,
      dayOfWeek: Number(row.dayOfWeek),
      periodNumber: Number(row.periodNumber),
      lessonDate: slotDate,
      status: runtime.status,
      isCurrentPeriod: runtime.isCurrent,
      isNextPeriod: false,
      keyPoints: Array.isArray(row.keyPoints) ? row.keyPoints : [],
      homeworkCategory: (row.homeworkCategory ?? "مراجعة درس") as import("../shared/learning").HomeworkCategory,
      homeworkPriority: row.homeworkPriority ?? "متوسطة",
      homeworkEstimatedMinutes: Number(row.homeworkEstimatedMinutes ?? 30),
      executionState: (row.executionState as LessonExecutionState) ?? "not_taught",
      approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    };
  });

  const selectedDaySlots = weeklySlots.filter((s) => s.dayOfWeek === selectedDayOfWeek);
  const executedPeriodsCount = selectedDaySlots.filter(
    (s) => s.executionState === "fully_taught" || s.executionState === "partially_taught" || Boolean(s.approvedAt),
  ).length;

  const markerMap = new Map<string, { date: string; taskCount: number; examCount: number }>();
  for (const row of monthTasksRes.rows) {
    markerMap.set(row.dateKey, { date: row.dateKey, taskCount: row.taskCount, examCount: 0 });
  }
  for (const row of monthExamsRes.rows) {
    const prev = markerMap.get(row.dateKey) ?? { date: row.dateKey, taskCount: 0, examCount: 0 };
    markerMap.set(row.dateKey, { ...prev, examCount: row.examCount });
  }

  return {
    selectedDate,
    todayDate: nowInfo.dateStr,
    selectedDayOfWeek,
    kpis: {
      classesCount: classStudentRes.rows[0]?.classesCount ?? 0,
      studentsCount: classStudentRes.rows[0]?.studentsCount ?? 0,
      todayPeriodsCount: selectedDaySlots.length,
      executedPeriodsCount,
      recordedLessonsCount: recordedLessonsRes.rows[0]?.recordedCount ?? 0,
      publishedTasksCount: tasksCountRes.rows[0]?.publishedCount ?? 0,
      draftTasksCount: tasksCountRes.rows[0]?.draftCount ?? 0,
      upcomingExamsCount: examsCountRes.rows[0]?.upcomingCount ?? 0,
      pendingReviewCount: pendingReviewRes.rows[0]?.pendingCount ?? 0,
    },
    weeklySlots,
    calendarMarkers: Array.from(markerMap.values()),
    recentLessons: recentLessonsRes.rows.map((r) => ({
      ...r,
      executionState: (r.executionState as LessonExecutionState) ?? "not_taught",
      approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
    })),
  };
}

/* ============================================================================
 * 2. فحص حمل الواجبات على الصف (التوزيع الذكي لمنع تكديس الواجبات)
 * ========================================================================== */

export async function checkClassHomeworkLoad(
  user: LearningUser,
  input: {
    schoolId: string;
    classId: string;
    targetDate: string;
    estimatedMinutes?: number;
  },
) {
  const { teacherId } = await resolveTeacherContext(user, input.schoolId);
  await assertTeacherAssignedClassSubject(teacherId, input.schoolId, input.classId);

  const dates = Array.from({ length: 7 }, (_, i) => addDaysToDateKey(input.targetDate, i));
  const endDate = dates[dates.length - 1];

  const res = await getNotificationPool().query<{
    dateKey: string;
    taskCount: number;
    totalMinutes: number;
  }>(
    `SELECT COALESCE(execution_date, due_at::date)::text AS "dateKey",
            count(*)::int AS "taskCount",
            COALESCE(SUM(estimated_minutes), 0)::int AS "totalMinutes"
     FROM study_tasks
     WHERE school_id = $1
       AND class_id = $2
       AND COALESCE(publish_status, 'published') = 'published'
       AND COALESCE(execution_date, due_at::date) BETWEEN $3::date AND $4::date
     GROUP BY 1`,
    [input.schoolId, input.classId, input.targetDate, endDate],
  );

  const byDate = new Map(res.rows.map((r) => [r.dateKey, r]));
  const dailyLoads = dates
    .filter((d) => {
      const dow = dayOfWeekFromDateStr(d);
      return dow !== 5 && dow !== 6; // استبعاد الجمعة والسبت من الاقتراح ما لم يكن التاريخ المختار هو المستهدف
    })
    .map((d) => ({
      date: d,
      taskCount: byDate.get(d)?.taskCount ?? 0,
      totalMinutes: byDate.get(d)?.totalMinutes ?? 0,
    }));

  if (!dailyLoads.some((d) => d.date === input.targetDate)) {
    dailyLoads.unshift({
      date: input.targetDate,
      taskCount: byDate.get(input.targetDate)?.taskCount ?? 0,
      totalMinutes: byDate.get(input.targetDate)?.totalMinutes ?? 0,
    });
  }

  return evaluateClassHomeworkLoad(input.targetDate, input.estimatedMinutes ?? 30, dailyLoads);
}

/* ============================================================================
 * 3. نشر مسودة أو إلغاء نشر مهمة مع إشعار الطلاب المعنيين
 * ========================================================================== */

export async function toggleTeacherTaskPublish(
  user: LearningUser,
  input: { taskId: string; publishStatus: PublishStatus },
) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const existingRes = await pool.query<{
    id: string;
    schoolId: string;
    classId: string | null;
    createdBy: string;
    title: string;
    publishStatus: string;
    executionDate: string | null;
  }>(
    `SELECT id, school_id AS "schoolId", class_id AS "classId", created_by AS "createdBy",
            title, COALESCE(publish_status, 'published') AS "publishStatus",
            execution_date::text AS "executionDate"
     FROM study_tasks WHERE id = $1 LIMIT 1`,
    [input.taskId],
  );
  const task = existingRes.rows[0];
  if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "المهمة غير موجودة." });

  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === task.schoolId && m.role === "school_admin");
  if (!isAdmin && task.createdBy !== actorId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية تغيير حالة نشر هذه المهمة." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (input.publishStatus === "published") {
      const assigned = await client.query<{ studentId: string }>(
        `SELECT student_id AS "studentId" FROM task_assignments WHERE task_id = $1`,
        [task.id],
      );
      let studentIds = assigned.rows.map((r) => r.studentId);
      if (!studentIds.length && task.classId) {
        const classStudents = await client.query<{ studentId: string }>(
          `SELECT cm.student_id AS "studentId"
           FROM class_members cm
           JOIN school_memberships sm ON sm.user_id = cm.student_id
           WHERE cm.class_id = $1 AND sm.school_id = $2 AND sm.role = 'student' AND sm.active = true`,
          [task.classId, task.schoolId],
        );
        studentIds = classStudents.rows.map((r) => r.studentId);
        if (studentIds.length) {
          await client.query(
            `INSERT INTO task_assignments (task_id, student_id)
             SELECT $1::uuid, UNNEST($2::uuid[]) ON CONFLICT DO NOTHING`,
            [task.id, studentIds],
          );
        }
      }
      if (!studentIds.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن نشر المسودة قبل تحديد طلاب الصف المستهدفين.",
        });
      }

      await client.query(
        `UPDATE study_tasks SET publish_status = 'published', updated_at = now() WHERE id = $1`,
        [task.id],
      );
      await client.query(
        `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
         SELECT uid, 'teacher-task-published', $2, $3, $4::jsonb, now(), ('task-pub:' || $5 || ':' || uid::text), 'queued'
         FROM UNNEST($1::uuid[]) AS uid
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          studentIds,
          `مهمة جديدة: ${task.title}`,
          task.executionDate
            ? `نشر المعلم مهمة مجدولة لتاريخ ${task.executionDate}.`
            : `نشر المعلم مهمة جديدة في خطتك الدراسية.`,
          JSON.stringify({ taskId: task.id }),
          task.id,
        ],
      );
    } else {
      await client.query(
        `UPDATE study_tasks SET publish_status = $2, updated_at = now() WHERE id = $1`,
        [task.id, input.publishStatus],
      );
    }

    await writeAuditLog(
      {
        schoolId: task.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: "task.publish_status",
        targetType: "task",
        targetId: task.id,
        before: { publishStatus: task.publishStatus },
        after: { publishStatus: input.publishStatus },
      },
      client,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return { id: task.id, publishStatus: input.publishStatus };
}

/* ============================================================================
 * 4. دفتر التحضير الإلكتروني (CRUD + تحويل مباشر إلى درس منفّذ)
 * ========================================================================== */

export async function listTeacherLessonPreps(
  user: LearningUser,
  input?: { schoolId?: string; classId?: string; subjectId?: string },
) {
  const { teacherId, schoolIds } = await resolveTeacherContext(user, input?.schoolId);
  if (!schoolIds.length) return [];

  const res = await getNotificationPool().query<{
    id: string;
    schoolId: string;
    classId: string;
    className: string;
    section: string | null;
    subjectId: string;
    subjectName: string;
    slotId: string | null;
    prepDate: string;
    unitNumber: string | null;
    unitName: string | null;
    lessonNumber: string | null;
    lessonTitle: string;
    objectives: string | null;
    warmUp: string | null;
    teachingAids: string | null;
    strategies: string | null;
    explanationSteps: string | null;
    assessmentQuestions: string | null;
    homeworkPlan: string | null;
    attachmentUrl: string | null;
    status: "draft" | "ready" | "converted";
    convertedLessonRecordId: string | null;
    updatedAt: Date;
  }>(
    `SELECT p.id, p.school_id AS "schoolId", p.class_id AS "classId",
            c.name AS "className", c.section,
            p.subject_id AS "subjectId", s.name AS "subjectName",
            p.slot_id AS "slotId", p.prep_date::text AS "prepDate",
            p.unit_number AS "unitNumber", p.unit_name AS "unitName",
            p.lesson_number AS "lessonNumber", p.lesson_title AS "lessonTitle",
            p.objectives, p.warm_up AS "warmUp", p.teaching_aids AS "teachingAids",
            p.strategies, p.explanation_steps AS "explanationSteps",
            p.assessment_questions AS "assessmentQuestions",
            p.homework_plan AS "homeworkPlan",
            p.attachment_url AS "attachmentUrl",
            p.status, p.converted_lesson_record_id AS "convertedLessonRecordId",
            p.updated_at AS "updatedAt"
     FROM teacher_lesson_preps p
     JOIN classes c ON c.id = p.class_id
     JOIN subjects s ON s.id = p.subject_id
     WHERE p.teacher_id = $1
       AND p.school_id = ANY($2::uuid[])
       AND ($3::uuid IS NULL OR p.class_id = $3)
       AND ($4::uuid IS NULL OR p.subject_id = $4)
     ORDER BY p.prep_date DESC, p.updated_at DESC
     LIMIT 60`,
    [teacherId, schoolIds, input?.classId ?? null, input?.subjectId ?? null],
  );

  return res.rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
}

export async function upsertTeacherLessonPrep(
  user: LearningUser,
  input: {
    id?: string;
    schoolId: string;
    classId: string;
    subjectId: string;
    slotId?: string | null;
    prepDate: string;
    unitNumber?: string | null;
    unitName?: string | null;
    lessonNumber?: string | null;
    lessonTitle: string;
    objectives?: string | null;
    warmUp?: string | null;
    teachingAids?: string | null;
    strategies?: string | null;
    explanationSteps?: string | null;
    assessmentQuestions?: string | null;
    homeworkPlan?: string | null;
    attachmentUrl?: string | null;
    status?: "draft" | "ready";
  },
) {
  const { teacherId } = await resolveTeacherContext(user, input.schoolId);
  await assertTeacherAssignedClassSubject(teacherId, input.schoolId, input.classId, input.subjectId);
  const safeAttachment = normalizeSafeAttachmentUrl(input.attachmentUrl);
  const pool = getNotificationPool();

  if (input.id) {
    const updated = await pool.query<{ id: string }>(
      `UPDATE teacher_lesson_preps
       SET class_id = $3, subject_id = $4, slot_id = $5, prep_date = $6::date,
           unit_number = $7, unit_name = $8, lesson_number = $9, lesson_title = $10,
           objectives = $11, warm_up = $12, teaching_aids = $13, strategies = $14,
           explanation_steps = $15, assessment_questions = $16, homework_plan = $17,
           attachment_url = $18, status = COALESCE($19, status), updated_at = now()
       WHERE id = $1 AND teacher_id = $2
       RETURNING id`,
      [
        input.id,
        teacherId,
        input.classId,
        input.subjectId,
        input.slotId ?? null,
        input.prepDate,
        input.unitNumber?.trim() || null,
        input.unitName?.trim() || null,
        input.lessonNumber?.trim() || null,
        input.lessonTitle.trim(),
        input.objectives?.trim() || null,
        input.warmUp?.trim() || null,
        input.teachingAids?.trim() || null,
        input.strategies?.trim() || null,
        input.explanationSteps?.trim() || null,
        input.assessmentQuestions?.trim() || null,
        input.homeworkPlan?.trim() || null,
        safeAttachment,
        input.status ?? "ready",
      ],
    );
    if (!updated.rows[0]) {
      throw new TRPCError({ code: "NOT_FOUND", message: "التحضير غير موجود أو لا يخص حسابك." });
    }
    return { id: updated.rows[0].id };
  }

  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO teacher_lesson_preps (
       school_id, teacher_id, class_id, subject_id, slot_id, prep_date,
       unit_number, unit_name, lesson_number, lesson_title,
       objectives, warm_up, teaching_aids, strategies, explanation_steps,
       assessment_questions, homework_plan, attachment_url, status
     )
     VALUES ($1,$2,$3,$4,$5,$6::date,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
     RETURNING id`,
    [
      input.schoolId,
      teacherId,
      input.classId,
      input.subjectId,
      input.slotId ?? null,
      input.prepDate,
      input.unitNumber?.trim() || null,
      input.unitName?.trim() || null,
      input.lessonNumber?.trim() || null,
      input.lessonTitle.trim(),
      input.objectives?.trim() || null,
      input.warmUp?.trim() || null,
      input.teachingAids?.trim() || null,
      input.strategies?.trim() || null,
      input.explanationSteps?.trim() || null,
      input.assessmentQuestions?.trim() || null,
      input.homeworkPlan?.trim() || null,
      safeAttachment,
      input.status ?? "ready",
    ],
  );
  return { id: inserted.rows[0].id };
}

export async function deleteTeacherLessonPrep(user: LearningUser, input: { prepId: string }) {
  const teacherId = await ensureNotificationUser(user);
  const res = await getNotificationPool().query<{ id: string }>(
    `DELETE FROM teacher_lesson_preps WHERE id = $1 AND teacher_id = $2 RETURNING id`,
    [input.prepId, teacherId],
  );
  if (!res.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "التحضير غير موجود أو لا يخص حسابك." });
  }
  return { deleted: true as const };
}

export async function convertLessonPrepToExecutedLesson(
  user: LearningUser,
  input: {
    prepId: string;
    slotId?: string | null;
    lessonDate?: string;
    executionState?: LessonExecutionState;
    approveHomework?: boolean;
    homeworkEstimatedMinutes?: number;
    enableCumulativeReview?: boolean;
  },
) {
  const teacherId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const prepRes = await pool.query<{
    id: string;
    schoolId: string;
    classId: string;
    subjectId: string;
    slotId: string | null;
    prepDate: string;
    unitNumber: string | null;
    unitName: string | null;
    lessonNumber: string | null;
    lessonTitle: string;
    objectives: string | null;
    explanationSteps: string | null;
    homeworkPlan: string | null;
    attachmentUrl: string | null;
  }>(
    `SELECT id, school_id AS "schoolId", class_id AS "classId", subject_id AS "subjectId",
            slot_id AS "slotId", prep_date::text AS "prepDate",
            unit_number AS "unitNumber", unit_name AS "unitName",
            lesson_number AS "lessonNumber", lesson_title AS "lessonTitle",
            objectives, explanation_steps AS "explanationSteps",
            homework_plan AS "homeworkPlan", attachment_url AS "attachmentUrl"
     FROM teacher_lesson_preps
     WHERE id = $1 AND teacher_id = $2
     LIMIT 1`,
    [input.prepId, teacherId],
  );
  const prep = prepRes.rows[0];
  if (!prep) {
    throw new TRPCError({ code: "NOT_FOUND", message: "التحضير غير موجود أو لا يخص حسابك." });
  }

  let resolvedSlotId = input.slotId ?? prep.slotId;
  if (!resolvedSlotId) {
    const slotFallback = await pool.query<{ id: string }>(
      `SELECT id FROM timetable_slots
       WHERE teacher_id = $1 AND class_id = $2 AND subject_id = $3 AND active = true
       ORDER BY day_of_week, period_number
       LIMIT 1`,
      [teacherId, prep.classId, prep.subjectId],
    );
    resolvedSlotId = slotFallback.rows[0]?.id ?? null;
  }

  if (!resolvedSlotId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "لا توجد حصة مجدولة مرتبطة بهذا الصف والمادة في الجدول المدرسي لتحويل التحضير إليها.",
    });
  }

  const keyPoints = (prep.objectives ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-•*\d.)\s]+/, "").trim())
    .filter(Boolean)
    .slice(0, 8);

  const recorded = await recordAndApproveLesson(user, {
    slotId: resolvedSlotId,
    lessonDate: input.lessonDate ?? prep.prepDate,
    unitNumber: prep.unitNumber,
    unitName: prep.unitName,
    lessonNumber: prep.lessonNumber,
    lessonTitle: prep.lessonTitle,
    lessonTopic: prep.explanationSteps?.slice(0, 380) || prep.objectives?.slice(0, 380) || prep.lessonTitle,
    keyPoints,
    homeworkInstructions: prep.homeworkPlan,
    homeworkCategory: "واجب مدرسي",
    homeworkEstimatedMinutes: input.homeworkEstimatedMinutes ?? 30,
    executionState: input.executionState ?? "fully_taught",
    attachmentUrl: prep.attachmentUrl,
    approve: input.approveHomework ?? true,
    autoApproveActivities: true,
    enableCumulativeReview: input.enableCumulativeReview ?? true,
  });

  await pool.query(
    `UPDATE teacher_lesson_preps
     SET status = 'converted', converted_lesson_record_id = $2, updated_at = now()
     WHERE id = $1`,
    [prep.id, recorded.lessonRecordId],
  );

  return {
    prepId: prep.id,
    lessonRecordId: recorded.lessonRecordId,
    primaryTaskId: recorded.primaryTaskId,
    assignedStudentCount: recorded.assignedStudentCount,
  };
}

/* ============================================================================
 * 5. متابعة تنفيذ المنهج والتقارير التحليلية للمعلم
 * ========================================================================== */

export async function getTeacherCurriculumAndReports(
  user: LearningUser,
  input?: {
    schoolId?: string;
    classId?: string;
    subjectId?: string;
    period?: "daily" | "weekly" | "monthly";
  },
) {
  const { teacherId, schoolIds } = await resolveTeacherContext(user, input?.schoolId);
  const period = input?.period ?? "weekly";
  const daysBack = period === "daily" ? 1 : period === "monthly" ? 30 : 7;

  if (!schoolIds.length) {
    return {
      period,
      curriculum: [],
      report: {
        executedLessonsCount: 0,
        publishedTasksCount: 0,
        submissionRate: 0,
        completionRate: 0,
        avgExamScore: null as number | null,
        topStudents: [],
        supportStudents: [],
        topicsNeedingReview: [],
      },
    };
  }

  const pool = getNotificationPool();
  const [curriculumRows, periodLessonsRes, periodTasksRes, studentPerfRes, examAvgRes, reviewTopicsRes] =
    await Promise.all([
      pool.query<{
        classId: string;
        className: string;
        section: string | null;
        subjectId: string;
        subjectName: string;
        weeklySlotsCount: number;
        fullyTaughtCount: number;
        partiallyTaughtCount: number;
        needsContinuationCount: number;
        plannedPrepsCount: number;
      }>(
        `SELECT ta.class_id AS "classId", c.name AS "className", c.section,
                ta.subject_id AS "subjectId", s.name AS "subjectName",
                COALESCE(slots.cnt, 0)::int AS "weeklySlotsCount",
                COALESCE(lr.fully_cnt, 0)::int AS "fullyTaughtCount",
                COALESCE(lr.partial_cnt, 0)::int AS "partiallyTaughtCount",
                COALESCE(lr.cont_cnt, 0)::int AS "needsContinuationCount",
                COALESCE(pr.prep_cnt, 0)::int AS "plannedPrepsCount"
         FROM teaching_assignments ta
         JOIN classes c ON c.id = ta.class_id AND c.school_id = ANY($2::uuid[])
         JOIN subjects s ON s.id = ta.subject_id
         LEFT JOIN LATERAL (
           SELECT count(*)::int AS cnt FROM timetable_slots ts
           WHERE ts.teacher_id = ta.teacher_id AND ts.class_id = ta.class_id AND ts.subject_id = ta.subject_id AND ts.active = true
         ) slots ON true
         LEFT JOIN LATERAL (
           SELECT count(*) FILTER (WHERE COALESCE(execution_state, CASE WHEN approved_at IS NOT NULL THEN 'fully_taught' ELSE 'not_taught' END) = 'fully_taught')::int AS fully_cnt,
                  count(*) FILTER (WHERE execution_state = 'partially_taught')::int AS partial_cnt,
                  count(*) FILTER (WHERE execution_state = 'needs_continuation')::int AS cont_cnt
           FROM lesson_records lr
           WHERE lr.teacher_id = ta.teacher_id AND lr.class_id = ta.class_id AND lr.subject_id = ta.subject_id
         ) lr ON true
         LEFT JOIN LATERAL (
           SELECT count(*)::int AS prep_cnt
           FROM teacher_lesson_preps p
           WHERE p.teacher_id = ta.teacher_id AND p.class_id = ta.class_id AND p.subject_id = ta.subject_id AND p.status <> 'converted'
         ) pr ON true
         WHERE ta.teacher_id = $1
           AND ta.active = true
           AND ($3::uuid IS NULL OR ta.class_id = $3)
           AND ($4::uuid IS NULL OR ta.subject_id = $4)
         ORDER BY c.name, s.name`,
        [teacherId, schoolIds, input?.classId ?? null, input?.subjectId ?? null],
      ),
      pool.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt
         FROM lesson_records
         WHERE teacher_id = $1
           AND school_id = ANY($2::uuid[])
           AND lesson_date >= current_date - ($3::int * interval '1 day')
           AND ($4::uuid IS NULL OR class_id = $4)
           AND ($5::uuid IS NULL OR subject_id = $5)`,
        [teacherId, schoolIds, daysBack, input?.classId ?? null, input?.subjectId ?? null],
      ),
      pool.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt
         FROM study_tasks
         WHERE created_by = $1
           AND school_id = ANY($2::uuid[])
           AND COALESCE(publish_status, 'published') = 'published'
           AND created_at >= now() - ($3::int * interval '1 day')
           AND ($4::uuid IS NULL OR class_id = $4)
           AND ($5::uuid IS NULL OR subject_id = $5)`,
        [teacherId, schoolIds, daysBack, input?.classId ?? null, input?.subjectId ?? null],
      ),
      pool.query<{
        studentId: string;
        studentName: string;
        className: string | null;
        totalTasks: number;
        completedTasks: number;
        submittedAttachments: number;
        overdueCount: number;
      }>(
        `SELECT au.id AS "studentId", COALESCE(au.name, au.open_id) AS "studentName",
                MAX(c.name) AS "className",
                count(ta.task_id)::int AS "totalTasks",
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS "completedTasks",
                count(*) FILTER (WHERE tp.attachment_url IS NOT NULL OR COALESCE(tp.status, 'not_started') = 'completed')::int AS "submittedAttachments",
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now())::int AS "overdueCount"
         FROM study_tasks st
         JOIN task_assignments ta ON ta.task_id = st.id
         JOIN app_users au ON au.id = ta.student_id
         LEFT JOIN classes c ON c.id = st.class_id
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE st.created_by = $1
           AND st.school_id = ANY($2::uuid[])
           AND COALESCE(st.publish_status, 'published') = 'published'
           AND st.created_at >= now() - ($3::int * interval '1 day')
           AND ($4::uuid IS NULL OR st.class_id = $4)
           AND ($5::uuid IS NULL OR st.subject_id = $5)
         GROUP BY au.id, au.name, au.open_id`,
        [teacherId, schoolIds, daysBack, input?.classId ?? null, input?.subjectId ?? null],
      ),
      pool.query<{ avgPct: number | null }>(
        `SELECT ROUND(AVG(ea.percent))::int AS "avgPct"
         FROM exam_attempts ea
         JOIN weekly_exams we ON we.id = ea.exam_id
         WHERE we.created_by = $1
           AND we.school_id = ANY($2::uuid[])
           AND ea.status IN ('submitted', 'graded')
           AND ea.submitted_at >= now() - ($3::int * interval '1 day')
           AND ($4::uuid IS NULL OR we.class_id = $4)
           AND ($5::uuid IS NULL OR we.subject_id = $5)`,
        [teacherId, schoolIds, daysBack, input?.classId ?? null, input?.subjectId ?? null],
      ),
      pool.query<{ lessonTitle: string; subjectName: string; reason: string }>(
        `SELECT lr.lesson_title AS "lessonTitle", s.name AS "subjectName",
                CASE WHEN lr.execution_state = 'needs_continuation' THEN 'يحتاج إلى استكمال الشرح'
                     ELSE 'تم شرحه جزئياً' END AS reason
         FROM lesson_records lr
         JOIN subjects s ON s.id = lr.subject_id
         WHERE lr.teacher_id = $1
           AND lr.school_id = ANY($2::uuid[])
           AND lr.execution_state IN ('needs_continuation', 'partially_taught')
           AND ($3::uuid IS NULL OR lr.class_id = $3)
           AND ($4::uuid IS NULL OR lr.subject_id = $4)
         ORDER BY lr.lesson_date DESC
         LIMIT 6`,
        [teacherId, schoolIds, input?.classId ?? null, input?.subjectId ?? null],
      ),
    ]);

  const students = studentPerfRes.rows.map((s) => ({
    ...s,
    completionRate: s.totalTasks ? Math.round((s.completedTasks / s.totalTasks) * 100) : 0,
  }));

  const totalAssigned = students.reduce((acc, s) => acc + s.totalTasks, 0);
  const totalCompleted = students.reduce((acc, s) => acc + s.completedTasks, 0);
  const totalSubmitted = students.reduce((acc, s) => acc + s.submittedAttachments, 0);

  const topStudents = [...students]
    .filter((s) => s.totalTasks > 0 && s.completionRate >= 75)
    .sort((a, b) => b.completionRate - a.completionRate)
    .slice(0, 5)
    .map((s) => ({ studentId: s.studentId, name: s.studentName, completionRate: s.completionRate }));

  const supportStudents = [...students]
    .filter((s) => s.totalTasks > 0 && (s.completionRate < 60 || s.overdueCount > 0))
    .sort((a, b) => a.completionRate - b.completionRate || b.overdueCount - a.overdueCount)
    .slice(0, 6)
    .map((s) => ({
      studentId: s.studentId,
      name: s.studentName,
      completionRate: s.completionRate,
      overdueCount: s.overdueCount,
    }));

  return {
    period,
    curriculum: computeCurriculumProgress(curriculumRows.rows),
    report: {
      executedLessonsCount: periodLessonsRes.rows[0]?.cnt ?? 0,
      publishedTasksCount: periodTasksRes.rows[0]?.cnt ?? 0,
      submissionRate: totalAssigned ? Math.round((totalSubmitted / totalAssigned) * 100) : 0,
      completionRate: totalAssigned ? Math.round((totalCompleted / totalAssigned) * 100) : 0,
      avgExamScore: examAvgRes.rows[0]?.avgPct ?? null,
      topStudents,
      supportStudents,
      topicsNeedingReview: reviewTopicsRes.rows,
    },
  };
}

/* ============================================================================
 * 6. مساعد المعلم الذكي (مرتبط بالمنهج الفعلي وبيانات الفصل)
 * ========================================================================== */

export async function runTeacherAiAssistant(
  user: LearningUser,
  input: {
    schoolId: string;
    classId: string;
    subjectId: string;
    lessonRecordId?: string | null;
    lessonTitle?: string | null;
    tool: TeacherAiTool;
    customPrompt?: string | null;
  },
) {
  const { teacherId } = await resolveTeacherContext(user, input.schoolId);
  await assertTeacherAssignedClassSubject(teacherId, input.schoolId, input.classId, input.subjectId);

  const pool = getNotificationPool();
  const [metaRes, lessonRes, reports] = await Promise.all([
    pool.query<{ className: string; section: string | null; subjectName: string }>(
      `SELECT c.name AS "className", c.section, s.name AS "subjectName"
       FROM classes c, subjects s
       WHERE c.id = $1 AND s.id = $2
       LIMIT 1`,
      [input.classId, input.subjectId],
    ),
    input.lessonRecordId
      ? pool.query<{
          lessonTitle: string;
          lessonTopic: string;
          unitName: string | null;
          pagesRef: string | null;
          keyPoints: string[];
        }>(
          `SELECT lesson_title AS "lessonTitle", lesson_topic AS "lessonTopic",
                  unit_name AS "unitName", pages_ref AS "pagesRef", key_points AS "keyPoints"
           FROM lesson_records WHERE id = $1 AND teacher_id = $2 LIMIT 1`,
          [input.lessonRecordId, teacherId],
        )
      : pool.query<{
          lessonTitle: string;
          lessonTopic: string;
          unitName: string | null;
          pagesRef: string | null;
          keyPoints: string[];
        }>(
          `SELECT lesson_title AS "lessonTitle", lesson_topic AS "lessonTopic",
                  unit_name AS "unitName", pages_ref AS "pagesRef", key_points AS "keyPoints"
           FROM lesson_records
           WHERE teacher_id = $1 AND class_id = $2 AND subject_id = $3
           ORDER BY lesson_date DESC LIMIT 1`,
          [teacherId, input.classId, input.subjectId],
        ),
    getTeacherCurriculumAndReports(user, {
      schoolId: input.schoolId,
      classId: input.classId,
      subjectId: input.subjectId,
      period: "weekly",
    }),
  ]);

  const classMeta = metaRes.rows[0] ?? { className: "الصف", section: null, subjectName: "المادة" };
  const lesson = lessonRes.rows[0] ?? null;
  const classLabel = `${classMeta.className}${classMeta.section ? ` (${classMeta.section})` : ""}`;

  const structured = buildStructuredTeacherAiDraft({
    tool: input.tool,
    subjectName: classMeta.subjectName,
    className: classLabel,
    lessonTitle: input.lessonTitle?.trim() || lesson?.lessonTitle,
    lessonTopic: lesson?.lessonTopic,
    unitName: lesson?.unitName,
    pagesRef: lesson?.pagesRef,
    keyPoints: Array.isArray(lesson?.keyPoints) ? lesson.keyPoints : [],
    stats: {
      totalStudents:
        reports.report.topStudents.length + reports.report.supportStudents.length,
      completionRate: reports.report.completionRate,
      avgExamScore: reports.report.avgExamScore,
      supportStudents: reports.report.supportStudents,
      topStudents: reports.report.topStudents,
      executedLessonsCount: reports.report.executedLessonsCount,
      publishedTasksCount: reports.report.publishedTasksCount,
    },
  });

  // إذا توفر مفتاح Gemini على الخادم، نولّد صياغة أغنى مع الحفاظ الصارم على الخصوصية (بدون إرسال PII).
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    try {
      const model = process.env.AI_TUTOR_MODEL?.trim() || "gemini-2.5-flash";
      const safePrompt = scrubPiiForAi(
        [
          `أنت مساعد تعليمي ذكي للمعلم في منصة مساري التعليمي. اكتب بالعربية الفصحى المبسطة والمنظمة.`,
          `المادة: ${classMeta.subjectName} | الصف: ${classLabel}`,
          `الدرس: ${input.lessonTitle?.trim() || lesson?.lessonTitle || "درس المنهج الحالي"}`,
          lesson?.lessonTopic ? `الموضوع: ${lesson.lessonTopic}` : "",
          lesson?.pagesRef ? `الصفحات: ${lesson.pagesRef}` : "",
          `المطلوب (${structured.title}): ${input.customPrompt?.trim() || structured.content}`,
          `التزم بالمنهج المذكور فقط ولا تخترع معلومات خارجية، وصِغ مسودة قابلة لمراجعة المعلم قبل النشر.`,
        ]
          .filter(Boolean)
          .join("\n"),
      );
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": geminiKey,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: safePrompt }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: 900 },
          }),
          signal: AbortSignal.timeout(25_000),
        },
      );
      if (resp.ok) {
        const json = (await resp.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        const aiText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (aiText) {
          return {
            ...structured,
            content: aiText,
            provider: "gemini" as const,
          };
        }
      }
    } catch {
      // السقوط الآمن إلى المسودة المنهجية المنظمة
    }
  }

  return {
    ...structured,
    provider: "curriculum-engine" as const,
  };
}
