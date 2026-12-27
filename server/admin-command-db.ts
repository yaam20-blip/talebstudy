import { TRPCError } from "@trpc/server";
import {
  buildAdminAlerts,
  buildAdminSmartAssistantAnswer,
  classifyAdminPeriodState,
  hasAdminCapability,
  type AdminCapability,
  type AdminSubRole,
} from "../shared/admin-dashboard";
import { computeCurriculumProgress } from "../shared/teacher-dashboard";
import { writeAuditLog } from "./audit-db";
import {
  dayOfWeekFromDateStr,
  formatDateInTimezone,
  normalizeSafeAttachmentUrl,
  type LearningUser,
} from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { checkSchoolModulePermission } from "./platform-governance-db";
import type { RbacAction, RbacModule } from "../shared/user-management";

const ADMIN_CAPABILITY_TO_RBAC: Record<AdminCapability, [RbacModule, RbacAction]> = {
  view_command_center: ["dashboard", "view"],
  supervise_teachers: ["teachers", "view"],
  supervise_curriculum: ["study_plans", "view"],
  supervise_students: ["students", "view"],
  supervise_parents: ["parents", "view"],
  manage_exams_oversight: ["exams", "manage"],
  manage_timetable_oversight: ["timetables", "manage"],
  manage_actions: ["students", "edit"],
  publish_announcements: ["notifications", "create"],
  manage_sub_roles: ["user_management", "manage"],
};

async function requireAdminCapability(
  user: LearningUser,
  schoolId: string,
  capability: AdminCapability,
): Promise<{ actorId: string; subRole: AdminSubRole }> {
  const actorId = await ensureNotificationUser(user);
  const res = await getNotificationPool().query<{ adminSubRole: string }>(
    `SELECT COALESCE(admin_sub_role, 'principal') AS "adminSubRole"
     FROM school_memberships
     WHERE user_id = $1 AND school_id = $2 AND role = 'school_admin' AND active = true
     LIMIT 1`,
    [actorId, schoolId],
  );
  const row = res.rows[0];
  if (row) {
    const subRole = (row.adminSubRole || "principal") as AdminSubRole;
    if (hasAdminCapability(subRole, capability)) {
      return { actorId, subRole };
    }
  }
  const [mod, act] = ADMIN_CAPABILITY_TO_RBAC[capability] ?? ["dashboard", "view"];
  const delegatedOrCustomAllowed = await checkSchoolModulePermission(actorId, schoolId, mod, act);
  if (delegatedOrCustomAllowed) {
    return {
      actorId,
      subRole: (row?.adminSubRole || "supervisor") as AdminSubRole,
    };
  }
  throw new TRPCError({
    code: "FORBIDDEN",
    message: row
      ? "صلاحيتك الإدارية الفرعية لا تشمل تنفيذ هذه العملية."
      : "هذه العملية مخصصة لإدارة المدرسة أو أصحاب التفويض المعتمد فقط.",
  });
}

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + delta));
  return dt.toISOString().slice(0, 10);
}

/* ============================================================================
 * 1. لوحة القيادة الإدارية الرئيسية + التقويم الإداري + مركز التنبيهات
 * ========================================================================== */

export async function getAdminCommandOverview(
  user: LearningUser,
  input: {
    schoolId: string;
    date?: string;
    classId?: string;
    subjectId?: string;
    teacherId?: string;
  },
) {
  const { subRole } = await requireAdminCapability(user, input.schoolId, "view_command_center");
  const pool = getNotificationPool();
  const nowInfo = formatDateInTimezone();
  const selectedDate = input.date ?? nowInfo.dateStr;
  const dayOfWeek = dayOfWeekFromDateStr(selectedDate);
  const monthStart = `${selectedDate.slice(0, 7)}-01`;
  const monthEnd = addDays(monthStart, 35);

  const [
    countsRes,
    dayPeriodsRes,
    tasksAggRes,
    examsRes,
    absencesRes,
    ungradedRes,
    openActionsRes,
    curriculumRawRes,
    classPerfRes,
    monthMarkersRes,
    filterOptionsRes,
  ] = await Promise.all([
    pool.query<{
      studentsCount: number;
      teachersCount: number;
      parentsCount: number;
      classesCount: number;
      recordedLessonsCount: number;
    }>(
      `SELECT
         (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE school_id = $1 AND role = 'student' AND active = true) AS "studentsCount",
         (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE school_id = $1 AND role = 'teacher' AND active = true) AS "teachersCount",
         (SELECT count(DISTINCT psl.parent_id)::int
          FROM parent_student_links psl
          JOIN school_memberships sm ON sm.user_id = psl.student_id AND sm.school_id = $1 AND sm.role = 'student' AND sm.active = true) AS "parentsCount",
         (SELECT count(*)::int FROM classes WHERE school_id = $1) AS "classesCount",
         (SELECT count(*)::int FROM lesson_records
          WHERE school_id = $1
            AND ($2::uuid IS NULL OR class_id = $2)
            AND ($3::uuid IS NULL OR subject_id = $3)
            AND ($4::uuid IS NULL OR teacher_id = $4)) AS "recordedLessonsCount"`,
      [input.schoolId, input.classId ?? null, input.subjectId ?? null, input.teacherId ?? null],
    ),
    pool.query<{
      slotId: string;
      periodNumber: number;
      startTime: string;
      endTime: string;
      room: string | null;
      classId: string;
      className: string;
      section: string | null;
      subjectId: string;
      subjectName: string;
      teacherId: string;
      teacherName: string;
      lessonRecordId: string | null;
      status: string | null;
      executionState: string | null;
      lessonTitle: string | null;
      lessonTopic: string | null;
      approvedAt: Date | null;
    }>(
      `SELECT ts.id AS "slotId", ts.period_number AS "periodNumber",
              ts.start_time AS "startTime", ts.end_time AS "endTime", ts.room,
              ts.class_id AS "classId", c.name AS "className", c.section,
              ts.subject_id AS "subjectId", s.name AS "subjectName",
              ts.teacher_id AS "teacherId", COALESCE(t.name, t.open_id) AS "teacherName",
              lr.id AS "lessonRecordId", lr.status,
              lr.execution_state AS "executionState",
              lr.lesson_title AS "lessonTitle", lr.lesson_topic AS "lessonTopic",
              lr.approved_at AS "approvedAt"
       FROM timetable_slots ts
       JOIN classes c ON c.id = ts.class_id
       JOIN subjects s ON s.id = ts.subject_id
       JOIN app_users t ON t.id = ts.teacher_id
       LEFT JOIN lesson_records lr ON lr.slot_id = ts.id AND lr.lesson_date = $2::date
       WHERE ts.school_id = $1
         AND ts.active = true
         AND ts.day_of_week = $3
         AND ($4::uuid IS NULL OR ts.class_id = $4)
         AND ($5::uuid IS NULL OR ts.subject_id = $5)
         AND ($6::uuid IS NULL OR ts.teacher_id = $6)
       ORDER BY ts.period_number, c.name`,
      [input.schoolId, selectedDate, dayOfWeek, input.classId ?? null, input.subjectId ?? null, input.teacherId ?? null],
    ),
    pool.query<{ publishedCount: number; overdueCount: number }>(
      `SELECT
         count(*) FILTER (WHERE COALESCE(st.publish_status, 'published') = 'published')::int AS "publishedCount",
         count(*) FILTER (
           WHERE COALESCE(st.publish_status, 'published') = 'published'
             AND st.due_at IS NOT NULL AND st.due_at < now()
             AND EXISTS (
               SELECT 1 FROM task_assignments ta
               LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
               WHERE ta.task_id = st.id AND COALESCE(tp.status, 'not_started') <> 'completed'
             )
         )::int AS "overdueCount"
       FROM study_tasks st
       WHERE st.school_id = $1
         AND ($2::uuid IS NULL OR st.class_id = $2)
         AND ($3::uuid IS NULL OR st.subject_id = $3)
         AND ($4::uuid IS NULL OR st.created_by = $4)`,
      [input.schoolId, input.classId ?? null, input.subjectId ?? null, input.teacherId ?? null],
    ),
    pool.query<{ upcomingCount: number }>(
      `SELECT count(*)::int AS "upcomingCount"
       FROM weekly_exams
       WHERE school_id = $1 AND published = true
         AND (scheduled_at IS NULL OR scheduled_at::date >= $2::date)
         AND ($3::uuid IS NULL OR class_id = $3)
         AND ($4::uuid IS NULL OR subject_id = $4)
         AND ($5::uuid IS NULL OR created_by = $5)`,
      [input.schoolId, selectedDate, input.classId ?? null, input.subjectId ?? null, input.teacherId ?? null],
    ),
    pool.query<{
      studentId: string;
      studentName: string;
      className: string;
      subjectName: string;
      periodNumber: number;
      status: string;
      note: string | null;
    }>(
      `SELECT ar.student_id AS "studentId", COALESCE(u.name, u.open_id) AS "studentName",
              c.name AS "className", s.name AS "subjectName",
              ts.period_number AS "periodNumber", ar.status, ar.note
       FROM attendance_records ar
       JOIN timetable_slots ts ON ts.id = ar.slot_id
       JOIN app_users u ON u.id = ar.student_id
       JOIN classes c ON c.id = ts.class_id
       JOIN subjects s ON s.id = ts.subject_id
       WHERE ar.school_id = $1
         AND ar.lesson_date = $2::date
         AND ar.status IN ('absent', 'late', 'excused')
         AND ($3::uuid IS NULL OR ts.class_id = $3)
         AND ($4::uuid IS NULL OR ts.subject_id = $4)
         AND ($5::uuid IS NULL OR ts.teacher_id = $5)
       ORDER BY ts.period_number, u.name`,
      [input.schoolId, selectedDate, input.classId ?? null, input.subjectId ?? null, input.teacherId ?? null],
    ),
    pool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt
       FROM study_tasks st
       JOIN task_assignments ta ON ta.task_id = st.id
       JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
       WHERE st.school_id = $1
         AND COALESCE(st.publish_status, 'published') = 'published'
         AND (tp.status = 'completed' OR tp.attachment_url IS NOT NULL)
         AND tp.graded_at IS NULL
         AND tp.teacher_feedback IS NULL`,
      [input.schoolId],
    ),
    pool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt
       FROM admin_follow_up_actions
       WHERE school_id = $1 AND status IN ('open', 'in_progress')`,
      [input.schoolId],
    ),
    pool.query<{
      classId: string;
      className: string;
      section: string | null;
      subjectId: string;
      subjectName: string;
      teacherId: string;
      teacherName: string;
      weeklySlotsCount: number;
      fullyTaughtCount: number;
      partiallyTaughtCount: number;
      needsContinuationCount: number;
      plannedPrepsCount: number;
    }>(
      `SELECT ta.class_id AS "classId", c.name AS "className", c.section,
              ta.subject_id AS "subjectId", s.name AS "subjectName",
              ta.teacher_id AS "teacherId", COALESCE(t.name, t.open_id) AS "teacherName",
              COALESCE(slots.cnt, 0)::int AS "weeklySlotsCount",
              COALESCE(lr.fully_cnt, 0)::int AS "fullyTaughtCount",
              COALESCE(lr.partial_cnt, 0)::int AS "partiallyTaughtCount",
              COALESCE(lr.cont_cnt, 0)::int AS "needsContinuationCount",
              COALESCE(pr.prep_cnt, 0)::int AS "plannedPrepsCount"
       FROM teaching_assignments ta
       JOIN classes c ON c.id = ta.class_id AND c.school_id = $1
       JOIN subjects s ON s.id = ta.subject_id
       JOIN app_users t ON t.id = ta.teacher_id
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
         SELECT count(*)::int AS prep_cnt FROM teacher_lesson_preps p
         WHERE p.teacher_id = ta.teacher_id AND p.class_id = ta.class_id AND p.subject_id = ta.subject_id AND p.status <> 'converted'
       ) pr ON true
       WHERE ta.active = true`,
      [input.schoolId],
    ),
    pool.query<{ classId: string; className: string; total: number; completed: number }>(
      `SELECT c.id AS "classId", c.name AS "className",
              count(ta.task_id)::int AS total,
              count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS completed
       FROM classes c
       LEFT JOIN study_tasks st ON st.class_id = c.id AND COALESCE(st.publish_status, 'published') = 'published'
       LEFT JOIN task_assignments ta ON ta.task_id = st.id
       LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
       WHERE c.school_id = $1
       GROUP BY c.id, c.name`,
      [input.schoolId],
    ),
    pool.query<{ dateKey: string; taskCount: number; examCount: number; overdueCount: number }>(
      `SELECT dates.d AS "dateKey",
              COALESCE(t.cnt, 0)::int AS "taskCount",
              COALESCE(e.cnt, 0)::int AS "examCount",
              COALESCE(t.over_cnt, 0)::int AS "overdueCount"
       FROM (
         SELECT COALESCE(execution_date, due_at::date, created_at::date)::text AS d
         FROM study_tasks
         WHERE school_id = $1 AND COALESCE(execution_date, due_at::date, created_at::date) BETWEEN $2::date AND $3::date
         UNION
         SELECT scheduled_at::date::text AS d
         FROM weekly_exams
         WHERE school_id = $1 AND scheduled_at IS NOT NULL AND scheduled_at::date BETWEEN $2::date AND $3::date
       ) dates
       LEFT JOIN (
         SELECT COALESCE(execution_date, due_at::date, created_at::date)::text AS d,
                count(*)::int AS cnt,
                count(*) FILTER (WHERE due_at IS NOT NULL AND due_at < now())::int AS over_cnt
         FROM study_tasks
         WHERE school_id = $1 AND COALESCE(publish_status, 'published') = 'published'
         GROUP BY 1
       ) t ON t.d = dates.d
       LEFT JOIN (
         SELECT scheduled_at::date::text AS d, count(*)::int AS cnt
         FROM weekly_exams
         WHERE school_id = $1 AND published = true AND scheduled_at IS NOT NULL
         GROUP BY 1
       ) e ON e.d = dates.d`,
      [input.schoolId, monthStart, monthEnd],
    ),
    Promise.all([
      pool.query<{ id: string; name: string; section: string | null }>(
        `SELECT id, name, section FROM classes WHERE school_id = $1 ORDER BY grade NULLS LAST, name`,
        [input.schoolId],
      ),
      pool.query<{ id: string; name: string }>(
        `SELECT id, name FROM subjects WHERE school_id = $1 AND active = true ORDER BY name`,
        [input.schoolId],
      ),
      pool.query<{ id: string; name: string }>(
        `SELECT au.id, COALESCE(au.name, au.open_id) AS name
         FROM school_memberships sm JOIN app_users au ON au.id = sm.user_id
         WHERE sm.school_id = $1 AND sm.role = 'teacher' AND sm.active = true
         ORDER BY name`,
        [input.schoolId],
      ),
    ]),
  ]);

  const isFutureDate = selectedDate > nowInfo.dateStr;
  const isToday = selectedDate === nowInfo.dateStr;

  const periods = dayPeriodsRes.rows.map((p) => {
    const isUpcoming = isFutureDate || (isToday && p.startTime > nowInfo.hhmm);
    const classified = classifyAdminPeriodState({
      lessonRecordId: p.lessonRecordId,
      status: p.status,
      executionState: p.executionState,
      approvedAt: p.approvedAt ? p.approvedAt.toISOString() : null,
      isFutureOrUpcoming: isUpcoming,
    });
    return {
      ...p,
      approvedAt: p.approvedAt ? p.approvedAt.toISOString() : null,
      adminState: classified.state,
      adminStateLabel: classified.label,
      adminStateColor: classified.color,
      adminStateBg: classified.bg,
    };
  });

  const executedPeriodsToday = periods.filter((p) => p.adminState === "executed" || p.adminState === "partial").length;
  const notExecutedPeriodsToday = periods.filter((p) => p.adminState === "not_executed").length;
  const notUpdatedPeriodsToday = periods.filter((p) => p.adminState === "status_not_updated").length;

  const curriculumProgress = computeCurriculumProgress(curriculumRawRes.rows);
  const laggingCurriculum = curriculumProgress
    .filter((c) => c.paceStatus === "behind")
    .map((c) => {
      const src = curriculumRawRes.rows.find((r) => r.classId === c.classId && r.subjectId === c.subjectId);
      return {
        subjectName: c.subjectName,
        className: c.className,
        teacherName: src?.teacherName ?? "المعلم",
        completionPercent: c.completionPercent,
      };
    });

  const lowCompletionClasses = classPerfRes.rows
    .filter((c) => c.total > 0)
    .map((c) => ({
      classId: c.classId,
      className: c.className,
      completionRate: Math.round((c.completed / c.total) * 100),
    }))
    .filter((c) => c.completionRate < 55);

  const absencesTodayCount = absencesRes.rows.filter((a) => a.status === "absent").length;
  const alerts = buildAdminAlerts({
    date: selectedDate,
    unupdatedPeriodsCount: notUpdatedPeriodsToday,
    ungradedHomeworkCount: ungradedRes.rows[0]?.cnt ?? 0,
    overdueTasksCount: tasksAggRes.rows[0]?.overdueCount ?? 0,
    absencesTodayCount,
    upcomingExamsCount: examsRes.rows[0]?.upcomingCount ?? 0,
    laggingCurriculum,
    lowCompletionClasses,
  });

  const c = countsRes.rows[0] ?? {
    studentsCount: 0,
    teachersCount: 0,
    parentsCount: 0,
    classesCount: 0,
    recordedLessonsCount: 0,
  };

  return {
    selectedDate,
    todayDate: nowInfo.dateStr,
    subRole,
    kpis: {
      studentsCount: c.studentsCount,
      teachersCount: c.teachersCount,
      parentsCount: c.parentsCount,
      classesCount: c.classesCount,
      scheduledPeriodsToday: periods.length,
      executedPeriodsToday,
      notExecutedPeriodsToday,
      notUpdatedPeriodsToday,
      recordedLessonsCount: c.recordedLessonsCount,
      publishedTasksCount: tasksAggRes.rows[0]?.publishedCount ?? 0,
      upcomingExamsCount: examsRes.rows[0]?.upcomingCount ?? 0,
      overdueTasksCount: tasksAggRes.rows[0]?.overdueCount ?? 0,
      ungradedHomeworkCount: ungradedRes.rows[0]?.cnt ?? 0,
      absencesTodayCount,
      openActionsCount: openActionsRes.rows[0]?.cnt ?? 0,
      alertsCount: alerts.length,
    },
    periods,
    absencesToday: absencesRes.rows,
    alerts,
    calendarMarkers: monthMarkersRes.rows,
    filters: {
      classes: filterOptionsRes[0].rows,
      subjects: filterOptionsRes[1].rows,
      teachers: filterOptionsRes[2].rows,
    },
  };
}

/* ============================================================================
 * 2. متابعة أداء المعلمين + الملف الإشرافي + متابعة المنهج المدرسي
 * ========================================================================== */

export async function getAdminTeachersAndCurriculum(
  user: LearningUser,
  input: { schoolId: string; classId?: string; subjectId?: string; teacherId?: string },
) {
  await requireAdminCapability(user, input.schoolId, "supervise_teachers");
  const pool = getNotificationPool();

  const [teachersRes, curriculumRows] = await Promise.all([
    pool.query<{
      teacherId: string;
      teacherName: string;
      email: string | null;
      subjectsList: string[];
      classesList: string[];
      weeklyPeriods: number;
      executedLessons: number;
      partialLessons: number;
      cancelledLessons: number;
      publishedTasks: number;
      gradedSubmissions: number;
      examsCreated: number;
      prepsCount: number;
      openNotesCount: number;
    }>(
      `SELECT au.id AS "teacherId", COALESCE(au.name, au.open_id) AS "teacherName", au.email,
              COALESCE(ARRAY_AGG(DISTINCT s.name) FILTER (WHERE s.name IS NOT NULL), '{}') AS "subjectsList",
              COALESCE(ARRAY_AGG(DISTINCT c.name) FILTER (WHERE c.name IS NOT NULL), '{}') AS "classesList",
              (SELECT count(*)::int FROM timetable_slots ts WHERE ts.teacher_id = au.id AND ts.school_id = $1 AND ts.active = true) AS "weeklyPeriods",
              (SELECT count(*)::int FROM lesson_records lr WHERE lr.teacher_id = au.id AND lr.school_id = $1 AND COALESCE(lr.execution_state, CASE WHEN lr.approved_at IS NOT NULL THEN 'fully_taught' ELSE 'not_taught' END) = 'fully_taught') AS "executedLessons",
              (SELECT count(*)::int FROM lesson_records lr WHERE lr.teacher_id = au.id AND lr.school_id = $1 AND lr.execution_state IN ('partially_taught', 'needs_continuation')) AS "partialLessons",
              (SELECT count(*)::int FROM lesson_records lr WHERE lr.teacher_id = au.id AND lr.school_id = $1 AND lr.status = 'cancelled') AS "cancelledLessons",
              (SELECT count(*)::int FROM study_tasks st WHERE st.created_by = au.id AND st.school_id = $1 AND COALESCE(st.publish_status, 'published') = 'published') AS "publishedTasks",
              (SELECT count(*)::int FROM task_progress tp JOIN study_tasks st ON st.id = tp.task_id WHERE st.created_by = au.id AND st.school_id = $1 AND (tp.graded_at IS NOT NULL OR tp.teacher_feedback IS NOT NULL)) AS "gradedSubmissions",
              (SELECT count(*)::int FROM weekly_exams we WHERE we.created_by = au.id AND we.school_id = $1) AS "examsCreated",
              (SELECT count(*)::int FROM teacher_lesson_preps p WHERE p.teacher_id = au.id AND p.school_id = $1) AS "prepsCount",
              (SELECT count(*)::int FROM admin_follow_up_actions a WHERE a.target_id = au.id AND a.school_id = $1 AND a.status IN ('open', 'in_progress')) AS "openNotesCount"
       FROM school_memberships sm
       JOIN app_users au ON au.id = sm.user_id
       LEFT JOIN teaching_assignments ta ON ta.teacher_id = au.id AND ta.active = true
       LEFT JOIN classes c ON c.id = ta.class_id AND c.school_id = $1
       LEFT JOIN subjects s ON s.id = ta.subject_id AND s.school_id = $1
       WHERE sm.school_id = $1 AND sm.role = 'teacher' AND sm.active = true
         AND ($2::uuid IS NULL OR au.id = $2)
       GROUP BY au.id, au.name, au.open_id, au.email
       ORDER BY "teacherName"`,
      [input.schoolId, input.teacherId ?? null],
    ),
    pool.query<{
      classId: string;
      className: string;
      section: string | null;
      subjectId: string;
      subjectName: string;
      teacherId: string;
      teacherName: string;
      weeklySlotsCount: number;
      fullyTaughtCount: number;
      partiallyTaughtCount: number;
      needsContinuationCount: number;
      plannedPrepsCount: number;
      lastLessonDate: string | null;
    }>(
      `SELECT ta.class_id AS "classId", c.name AS "className", c.section,
              ta.subject_id AS "subjectId", s.name AS "subjectName",
              ta.teacher_id AS "teacherId", COALESCE(t.name, t.open_id) AS "teacherName",
              COALESCE(slots.cnt, 0)::int AS "weeklySlotsCount",
              COALESCE(lr.fully_cnt, 0)::int AS "fullyTaughtCount",
              COALESCE(lr.partial_cnt, 0)::int AS "partiallyTaughtCount",
              COALESCE(lr.cont_cnt, 0)::int AS "needsContinuationCount",
              COALESCE(pr.prep_cnt, 0)::int AS "plannedPrepsCount",
              lr.last_date::text AS "lastLessonDate"
       FROM teaching_assignments ta
       JOIN classes c ON c.id = ta.class_id AND c.school_id = $1
       JOIN subjects s ON s.id = ta.subject_id
       JOIN app_users t ON t.id = ta.teacher_id
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS cnt FROM timetable_slots ts
         WHERE ts.teacher_id = ta.teacher_id AND ts.class_id = ta.class_id AND ts.subject_id = ta.subject_id AND ts.active = true
       ) slots ON true
       LEFT JOIN LATERAL (
         SELECT count(*) FILTER (WHERE COALESCE(execution_state, CASE WHEN approved_at IS NOT NULL THEN 'fully_taught' ELSE 'not_taught' END) = 'fully_taught')::int AS fully_cnt,
                count(*) FILTER (WHERE execution_state = 'partially_taught')::int AS partial_cnt,
                count(*) FILTER (WHERE execution_state = 'needs_continuation')::int AS cont_cnt,
                MAX(lesson_date) AS last_date
         FROM lesson_records lr
         WHERE lr.teacher_id = ta.teacher_id AND lr.class_id = ta.class_id AND lr.subject_id = ta.subject_id
       ) lr ON true
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS prep_cnt FROM teacher_lesson_preps p
         WHERE p.teacher_id = ta.teacher_id AND p.class_id = ta.class_id AND p.subject_id = ta.subject_id AND p.status <> 'converted'
       ) pr ON true
       WHERE ta.active = true
         AND ($2::uuid IS NULL OR ta.class_id = $2)
         AND ($3::uuid IS NULL OR ta.subject_id = $3)
         AND ($4::uuid IS NULL OR ta.teacher_id = $4)
       ORDER BY c.name, s.name`,
      [input.schoolId, input.classId ?? null, input.subjectId ?? null, input.teacherId ?? null],
    ),
  ]);

  const curriculum = computeCurriculumProgress(curriculumRows.rows).map((item, idx) => ({
    ...item,
    teacherId: curriculumRows.rows[idx]?.teacherId ?? "",
    teacherName: curriculumRows.rows[idx]?.teacherName ?? "المعلم",
    lastLessonDate: curriculumRows.rows[idx]?.lastLessonDate ?? null,
  }));

  const teachers = teachersRes.rows.map((t) => {
    const teacherCurr = curriculum.filter((c) => c.teacherId === t.teacherId);
    const avgPlanRate = teacherCurr.length
      ? Math.round(teacherCurr.reduce((acc, c) => acc + c.completionPercent, 0) / teacherCurr.length)
      : 0;
    return {
      ...t,
      planExecutionPercent: avgPlanRate,
    };
  });

  return { teachers, curriculum };
}

/* ============================================================================
 * 3. متابعة الطلاب (المدرسة -> الصف -> الشعبة -> الطالب) + مشاركة أولياء الأمور
 * ========================================================================== */

export async function getAdminStudentsAndParents(
  user: LearningUser,
  input: { schoolId: string; classId?: string },
) {
  await requireAdminCapability(user, input.schoolId, "supervise_students");
  const pool = getNotificationPool();

  const [studentsRes, parentsRes] = await Promise.all([
    pool.query<{
      studentId: string;
      studentName: string;
      classId: string | null;
      className: string | null;
      section: string | null;
      totalTasks: number;
      completedTasks: number;
      overdueTasks: number;
      absences14d: number;
      avgExamPercent: number | null;
      hasParentLinked: boolean;
    }>(
      `SELECT au.id AS "studentId", COALESCE(au.name, au.open_id) AS "studentName",
              cm.class_id AS "classId", c.name AS "className", c.section,
              COALESCE(t.total_cnt, 0)::int AS "totalTasks",
              COALESCE(t.done_cnt, 0)::int AS "completedTasks",
              COALESCE(t.over_cnt, 0)::int AS "overdueTasks",
              COALESCE(att.abs_cnt, 0)::int AS "absences14d",
              ex.avg_pct::int AS "avgExamPercent",
              EXISTS (SELECT 1 FROM parent_student_links psl WHERE psl.student_id = au.id) AS "hasParentLinked"
       FROM school_memberships sm
       JOIN app_users au ON au.id = sm.user_id
       LEFT JOIN class_members cm ON cm.student_id = au.id
       LEFT JOIN classes c ON c.id = cm.class_id AND c.school_id = $1
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS total_cnt,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS done_cnt,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now())::int AS over_cnt
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id AND st.school_id = $1 AND COALESCE(st.publish_status, 'published') = 'published'
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE ta.student_id = au.id
       ) t ON true
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS abs_cnt
         FROM attendance_records ar
         WHERE ar.student_id = au.id AND ar.school_id = $1 AND ar.status IN ('absent', 'excused')
           AND ar.lesson_date >= current_date - INTERVAL '14 days'
       ) att ON true
       LEFT JOIN LATERAL (
         SELECT ROUND(AVG(ea.percent)) AS avg_pct
         FROM exam_attempts ea
         JOIN weekly_exams we ON we.id = ea.exam_id AND we.school_id = $1
         WHERE ea.student_id = au.id AND ea.status IN ('submitted', 'graded')
       ) ex ON true
       WHERE sm.school_id = $1 AND sm.role = 'student' AND sm.active = true
         AND ($2::uuid IS NULL OR cm.class_id = $2)
       ORDER BY c.name NULLS LAST, "studentName"`,
      [input.schoolId, input.classId ?? null],
    ),
    pool.query<{
      parentId: string;
      parentName: string;
      email: string | null;
      lastSignedIn: Date | null;
      childrenNames: string[];
      childrenOverdue: number;
      feedbackCount: number;
    }>(
      `SELECT p.id AS "parentId", COALESCE(p.name, p.open_id) AS "parentName",
              p.email, p.last_signed_in AS "lastSignedIn",
              COALESCE(ARRAY_AGG(DISTINCT COALESCE(stu.name, stu.open_id)), '{}') AS "childrenNames",
              COALESCE(SUM(over_tbl.cnt), 0)::int AS "childrenOverdue",
              COALESCE(SUM(fb_tbl.cnt), 0)::int AS "feedbackCount"
       FROM school_memberships sm
       JOIN app_users p ON p.id = sm.user_id
       JOIN parent_student_links psl ON psl.parent_id = p.id
       JOIN app_users stu ON stu.id = psl.student_id
       JOIN school_memberships stu_sm ON stu_sm.user_id = stu.id AND stu_sm.school_id = $1 AND stu_sm.role = 'student'
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS cnt
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id AND st.school_id = $1 AND COALESCE(st.publish_status, 'published') = 'published'
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE ta.student_id = stu.id AND COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now()
       ) over_tbl ON true
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS cnt FROM task_progress tp
         JOIN study_tasks st ON st.id = tp.task_id AND st.school_id = $1
         WHERE tp.student_id = stu.id AND tp.teacher_feedback IS NOT NULL
       ) fb_tbl ON true
       WHERE sm.school_id = $1 AND sm.role = 'parent' AND sm.active = true
       GROUP BY p.id, p.name, p.open_id, p.email, p.last_signed_in
       ORDER BY "parentName"`,
      [input.schoolId],
    ),
  ]);

  const students = studentsRes.rows.map((s) => {
    const completionRate = s.totalTasks ? Math.round((s.completedTasks / s.totalTasks) * 100) : 0;
    const needsSupport =
      s.overdueTasks >= 2 ||
      s.absences14d >= 2 ||
      (s.totalTasks > 0 && completionRate < 55) ||
      (s.avgExamPercent !== null && s.avgExamPercent < 65);
    return {
      ...s,
      completionRate,
      needsSupport,
    };
  });

  const nowMs = Date.now();
  const parents = parentsRes.rows.map((p) => {
    const recentlyActive = Boolean(
      p.lastSignedIn && nowMs - new Date(p.lastSignedIn).getTime() <= 14 * 86_400_000,
    );
    return {
      ...p,
      lastSignedIn: p.lastSignedIn ? p.lastSignedIn.toISOString() : null,
      recentlyActive,
    };
  });

  return {
    students,
    supportCount: students.filter((s) => s.needsSupport).length,
    parents,
    activeParentsCount: parents.filter((p) => p.recentlyActive).length,
  };
}

/* ============================================================================
 * 4. مركز المهام والاختبارات الإشرافي على مستوى المدرسة
 * ========================================================================== */

export async function getAdminTasksAndExamsHub(
  user: LearningUser,
  input: { schoolId: string; date?: string; classId?: string; subjectId?: string; teacherId?: string },
) {
  await requireAdminCapability(user, input.schoolId, "view_command_center");
  const pool = getNotificationPool();

  const [tasksRes, examsRes] = await Promise.all([
    pool.query<{
      id: string;
      title: string;
      taskKind: string;
      category: string;
      publishStatus: string;
      executionDate: string | null;
      dueAt: Date | null;
      className: string | null;
      section: string | null;
      subjectName: string | null;
      teacherName: string;
      assignedCount: number;
      completedCount: number;
      overdueCount: number;
    }>(
      `SELECT st.id, st.title, COALESCE(st.task_kind, 'homework') AS "taskKind",
              COALESCE(st.category, 'واجب مدرسي') AS category,
              COALESCE(st.publish_status, 'published') AS "publishStatus",
              COALESCE(st.execution_date, st.due_at::date)::text AS "executionDate",
              st.due_at AS "dueAt",
              c.name AS "className", c.section,
              s.name AS "subjectName",
              COALESCE(t.name, t.open_id) AS "teacherName",
              COALESCE(agg.assigned_cnt, 0)::int AS "assignedCount",
              COALESCE(agg.done_cnt, 0)::int AS "completedCount",
              COALESCE(agg.over_cnt, 0)::int AS "overdueCount"
       FROM study_tasks st
       LEFT JOIN classes c ON c.id = st.class_id
       LEFT JOIN subjects s ON s.id = st.subject_id
       LEFT JOIN app_users t ON t.id = st.created_by
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS assigned_cnt,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS done_cnt,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now())::int AS over_cnt
         FROM task_assignments ta
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE ta.task_id = st.id
       ) agg ON true
       WHERE st.school_id = $1
         AND ($2::date IS NULL OR COALESCE(st.execution_date, st.due_at::date) = $2::date)
         AND ($3::uuid IS NULL OR st.class_id = $3)
         AND ($4::uuid IS NULL OR st.subject_id = $4)
         AND ($5::uuid IS NULL OR st.created_by = $5)
       ORDER BY COALESCE(st.execution_date, st.due_at::date, st.created_at::date) DESC
       LIMIT 50`,
      [input.schoolId, input.date ?? null, input.classId ?? null, input.subjectId ?? null, input.teacherId ?? null],
    ),
    pool.query<{
      id: string;
      title: string;
      examKind: string;
      className: string;
      section: string | null;
      subjectName: string;
      teacherName: string;
      scheduledAt: Date | null;
      opensAt: Date | null;
      closesAt: Date | null;
      targetStudents: number;
      submittedCount: number;
      gradedCount: number;
      pendingGradingCount: number;
      approvedAvgPercent: number | null;
    }>(
      `SELECT we.id, we.title, we.exam_kind AS "examKind",
              c.name AS "className", c.section,
              s.name AS "subjectName",
              COALESCE(t.name, t.open_id) AS "teacherName",
              we.scheduled_at AS "scheduledAt",
              we.opens_at AS "opensAt", we.closes_at AS "closesAt",
              (SELECT count(*)::int FROM class_members cm WHERE cm.class_id = we.class_id) AS "targetStudents",
              (SELECT count(*)::int FROM exam_attempts ea WHERE ea.exam_id = we.id AND ea.status IN ('submitted', 'graded')) AS "submittedCount",
              (SELECT count(*)::int FROM exam_attempts ea WHERE ea.exam_id = we.id AND ea.status = 'graded') AS "gradedCount",
              (SELECT count(*)::int FROM exam_attempts ea WHERE ea.exam_id = we.id AND ea.status = 'submitted') AS "pendingGradingCount",
              (SELECT ROUND(AVG(ea.percent))::int FROM exam_attempts ea WHERE ea.exam_id = we.id AND ea.status = 'graded') AS "approvedAvgPercent"
       FROM weekly_exams we
       JOIN classes c ON c.id = we.class_id
       JOIN subjects s ON s.id = we.subject_id
       JOIN app_users t ON t.id = we.created_by
       WHERE we.school_id = $1
         AND ($2::uuid IS NULL OR we.class_id = $2)
         AND ($3::uuid IS NULL OR we.subject_id = $3)
         AND ($4::uuid IS NULL OR we.created_by = $4)
       ORDER BY COALESCE(we.scheduled_at, we.created_at) DESC
       LIMIT 40`,
      [input.schoolId, input.classId ?? null, input.subjectId ?? null, input.teacherId ?? null],
    ),
  ]);

  return {
    tasks: tasksRes.rows.map((t) => ({ ...t, dueAt: t.dueAt ? t.dueAt.toISOString() : null })),
    exams: examsRes.rows.map((e) => ({
      ...e,
      scheduledAt: e.scheduledAt ? e.scheduledAt.toISOString() : null,
      opensAt: e.opensAt ? e.opensAt.toISOString() : null,
      closesAt: e.closesAt ? e.closesAt.toISOString() : null,
      participationRate: e.targetStudents
        ? Math.round((e.submittedCount / e.targetStudents) * 100)
        : 0,
    })),
  };
}

/* ============================================================================
 * 5. نظام المتابعة والإجراءات الإدارية (سجل زمني موثّق)
 * ========================================================================== */

export async function listAdminFollowUpActions(user: LearningUser, input: { schoolId: string }) {
  await requireAdminCapability(user, input.schoolId, "view_command_center");
  const res = await getNotificationPool().query(
    `SELECT id, alert_type AS "alertType", severity, title, description,
            target_type AS "targetType", target_id AS "targetId", target_label AS "targetLabel",
            assigned_to_user_id AS "assignedToUserId", assigned_to_name AS "assignedToName",
            required_action AS "requiredAction", due_date::text AS "dueDate",
            teacher_response AS "teacherResponse", resolution_note AS "resolutionNote",
            status, timeline, created_at AS "createdAt", updated_at AS "updatedAt"
     FROM admin_follow_up_actions
     WHERE school_id = $1
     ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'resolved' THEN 2 ELSE 3 END, updated_at DESC
     LIMIT 60`,
    [input.schoolId],
  );
  return res.rows.map((r) => ({
    ...r,
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
  }));
}

export async function createAdminFollowUpAction(
  user: LearningUser,
  input: {
    schoolId: string;
    alertType?: string;
    severity?: "low" | "medium" | "high" | "critical";
    title: string;
    description?: string | null;
    targetType?: "school" | "teacher" | "class" | "student" | "subject" | "timetable";
    targetId?: string | null;
    targetLabel?: string | null;
    assignedToName?: string | null;
    requiredAction?: string | null;
    dueDate?: string | null;
  },
) {
  const { actorId } = await requireAdminCapability(user, input.schoolId, "manage_actions");
  const initialTimeline = [
    {
      at: new Date().toISOString(),
      actor: user.name || user.openId,
      event: "تم فتح إجراء متابعة إداري جديد",
      note: input.requiredAction?.trim() || input.title.trim(),
    },
  ];
  const res = await getNotificationPool().query<{ id: string }>(
    `INSERT INTO admin_follow_up_actions (
       school_id, alert_type, severity, title, description,
       target_type, target_id, target_label, assigned_to_name,
       required_action, due_date, status, timeline, created_by
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::date,'open',$12::jsonb,$13)
     RETURNING id`,
    [
      input.schoolId,
      input.alertType ?? "general",
      input.severity ?? "medium",
      input.title.trim(),
      input.description?.trim() || null,
      input.targetType ?? "school",
      input.targetId ?? null,
      input.targetLabel?.trim() || null,
      input.assignedToName?.trim() || null,
      input.requiredAction?.trim() || null,
      input.dueDate ?? null,
      JSON.stringify(initialTimeline),
      actorId,
    ],
  );
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "admin_action.create",
    targetType: "admin_follow_up_action",
    targetId: res.rows[0].id,
    after: { title: input.title, severity: input.severity ?? "medium" },
  });
  return { id: res.rows[0].id };
}

export async function updateAdminFollowUpAction(
  user: LearningUser,
  input: {
    schoolId: string;
    actionId: string;
    status?: "open" | "in_progress" | "resolved" | "closed";
    teacherResponse?: string | null;
    resolutionNote?: string | null;
    assignedToName?: string | null;
  },
) {
  const { actorId } = await requireAdminCapability(user, input.schoolId, "manage_actions");
  const pool = getNotificationPool();
  const existing = await pool.query<{ timeline: unknown; status: string }>(
    `SELECT timeline, status FROM admin_follow_up_actions WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [input.actionId, input.schoolId],
  );
  if (!existing.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "إجراء المتابعة غير موجود." });
  }
  const prevTimeline = Array.isArray(existing.rows[0].timeline) ? existing.rows[0].timeline : [];
  const nextTimeline = [
    ...prevTimeline,
    {
      at: new Date().toISOString(),
      actor: user.name || user.openId,
      event: input.status ? `تحديث الحالة إلى ${input.status}` : "تحديث بيانات المتابعة",
      note: input.resolutionNote?.trim() || input.teacherResponse?.trim() || "",
    },
  ];
  await pool.query(
    `UPDATE admin_follow_up_actions
     SET status = COALESCE($3, status),
         teacher_response = COALESCE($4, teacher_response),
         resolution_note = COALESCE($5, resolution_note),
         assigned_to_name = COALESCE($6, assigned_to_name),
         timeline = $7::jsonb,
         updated_at = now()
     WHERE id = $1 AND school_id = $2`,
    [
      input.actionId,
      input.schoolId,
      input.status ?? null,
      input.teacherResponse?.trim() || null,
      input.resolutionNote?.trim() || null,
      input.assignedToName?.trim() || null,
      JSON.stringify(nextTimeline),
    ],
  );
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "admin_action.update",
    targetType: "admin_follow_up_action",
    targetId: input.actionId,
    before: { status: existing.rows[0].status },
    after: { status: input.status ?? existing.rows[0].status },
  });
  return { updated: true as const };
}

/* ============================================================================
 * 6. الإعلانات والتعاميم المدرسية + تتبع الاطلاع + الصلاحيات الإدارية الفرعية
 * ========================================================================== */

export async function listSchoolAnnouncements(user: LearningUser, input: { schoolId: string }) {
  await requireAdminCapability(user, input.schoolId, "view_command_center");
  const res = await getNotificationPool().query(
    `SELECT a.id, a.title, a.body, a.audience_type AS "audienceType",
            a.target_class_id AS "targetClassId", c.name AS "targetClassName",
            a.publish_date::text AS "publishDate", a.expires_at::text AS "expiresAt",
            a.attachment_url AS "attachmentUrl",
            COALESCE(u.name, u.open_id) AS "createdByName",
            (SELECT count(*)::int FROM school_announcement_reads r WHERE r.announcement_id = a.id) AS "readCount",
            a.created_at AS "createdAt"
     FROM school_announcements a
     LEFT JOIN classes c ON c.id = a.target_class_id
     LEFT JOIN app_users u ON u.id = a.created_by
     WHERE a.school_id = $1
     ORDER BY a.publish_date DESC, a.created_at DESC
     LIMIT 40`,
    [input.schoolId],
  );
  return res.rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString() }));
}

export async function createSchoolAnnouncement(
  user: LearningUser,
  input: {
    schoolId: string;
    title: string;
    body: string;
    audienceType: "all" | "class" | "teachers" | "parents" | "students";
    targetClassId?: string | null;
    publishDate?: string | null;
    expiresAt?: string | null;
    attachmentUrl?: string | null;
  },
) {
  const { actorId } = await requireAdminCapability(user, input.schoolId, "publish_announcements");
  const safeAttachment = normalizeSafeAttachmentUrl(input.attachmentUrl);
  const pool = getNotificationPool();

  const ins = await pool.query<{ id: string }>(
    `INSERT INTO school_announcements (
       school_id, title, body, audience_type, target_class_id, publish_date, expires_at, attachment_url, created_by
     )
     VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, current_date), $7::date, $8, $9)
     RETURNING id`,
    [
      input.schoolId,
      input.title.trim(),
      input.body.trim(),
      input.audienceType,
      input.audienceType === "class" ? input.targetClassId ?? null : null,
      input.publishDate ?? null,
      input.expiresAt ?? null,
      safeAttachment,
      actorId,
    ],
  );
  const announcementId = ins.rows[0].id;

  // إرسال إشعار للفئة المستهدفة فقط
  let recipientIds: string[] = [];
  if (input.audienceType === "class" && input.targetClassId) {
    const r = await pool.query<{ id: string }>(
      `SELECT DISTINCT cm.student_id AS id FROM class_members cm WHERE cm.class_id = $1`,
      [input.targetClassId],
    );
    recipientIds = r.rows.map((x) => x.id);
  } else if (input.audienceType === "teachers" || input.audienceType === "parents" || input.audienceType === "students") {
    const roleMap = { teachers: "teacher", parents: "parent", students: "student" } as const;
    const r = await pool.query<{ id: string }>(
      `SELECT DISTINCT user_id AS id FROM school_memberships WHERE school_id = $1 AND role = $2::app_role AND active = true`,
      [input.schoolId, roleMap[input.audienceType]],
    );
    recipientIds = r.rows.map((x) => x.id);
  } else {
    const r = await pool.query<{ id: string }>(
      `SELECT DISTINCT user_id AS id FROM school_memberships WHERE school_id = $1 AND active = true`,
      [input.schoolId],
    );
    recipientIds = r.rows.map((x) => x.id);
  }

  if (recipientIds.length > 0) {
    await pool.query(
      `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
       SELECT uid, 'school-announcement', $2, $3, $4::jsonb, now(), ('ann:' || $5 || ':' || uid::text), 'queued'
       FROM UNNEST($1::uuid[]) AS uid
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        recipientIds,
        `تعميم مدرسي: ${input.title.trim()}`,
        input.body.trim().slice(0, 220),
        JSON.stringify({ announcementId, audienceType: input.audienceType }),
        announcementId,
      ],
    );
  }

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "announcement.create",
    targetType: "school_announcement",
    targetId: announcementId,
    after: { title: input.title, audienceType: input.audienceType, notifiedCount: recipientIds.length },
  });

  return { id: announcementId, notifiedCount: recipientIds.length };
}

export async function updateAdminSubRole(
  user: LearningUser,
  input: { schoolId: string; targetUserId: string; subRole: AdminSubRole },
) {
  const { actorId } = await requireAdminCapability(user, input.schoolId, "manage_sub_roles");
  const updated = await getNotificationPool().query<{ id: string }>(
    `UPDATE school_memberships
     SET admin_sub_role = $3
     WHERE school_id = $1 AND user_id = $2 AND role = 'school_admin' AND active = true
     RETURNING id`,
    [input.schoolId, input.targetUserId, input.subRole],
  );
  if (!updated.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "عضوية الإدارة المطلوبة غير موجودة." });
  }
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "admin_sub_role.update",
    targetType: "school_membership",
    targetId: updated.rows[0].id,
    after: { subRole: input.subRole },
  });
  return { updated: true as const, subRole: input.subRole };
}

/* ============================================================================
 * 7. المساعد الإداري الذكي (للقراءة والتحليل فقط — لا يعدّل بيانات رسمية أبداً)
 * ========================================================================== */

export async function askAdminSmartAssistant(
  user: LearningUser,
  input: { schoolId: string; date?: string; question?: string },
) {
  const overview = await getAdminCommandOverview(user, {
    schoolId: input.schoolId,
    date: input.date,
  });
  const tc = await getAdminTeachersAndCurriculum(user, { schoolId: input.schoolId });

  const unupdatedTeachers = Array.from(
    new Set(
      overview.periods
        .filter((p) => p.adminState === "status_not_updated")
        .map((p) => p.teacherName),
    ),
  );
  const laggingSubjects = tc.curriculum
    .filter((c) => c.paceStatus === "behind")
    .map((c) => ({
      subjectName: c.subjectName,
      className: c.className,
      completionPercent: c.completionPercent,
    }));

  const lowClasses = overview.alerts
    .filter((a) => a.alertType === "low_class_completion")
    .map((a) => ({ className: a.targetLabel, completionRate: 50 }));

  return buildAdminSmartAssistantAnswer({
    question: input.question ?? "ملخص حالة المدرسة اليوم",
    date: overview.selectedDate,
    kpis: overview.kpis,
    unupdatedTeachers,
    laggingSubjects,
    lowClasses,
  });
}
