import { TRPCError } from "@trpc/server";
import { requireAdminInSchool, type LearningUser } from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

export type AchievementLevel = "ممتاز" | "جيد جدًا" | "جيد" | "يحتاج إلى تحسين";

export function classifyAchievementLevel(score: number): AchievementLevel {
  if (score >= 90) return "ممتاز";
  if (score >= 80) return "جيد جدًا";
  if (score >= 70) return "جيد";
  return "يحتاج إلى تحسين";
}

/**
 * التقرير التنفيذي الشامل لإدارة المدرسة (Audit Phase D2):
 * - ملخص عام، التزام المعلمين، أداء الفصول، المواد التي تحتاج دعمًا، والطلاب المتعثرين.
 * - جميع الاستعلامات مجمّعة على مستوى المدرسة دون أي حلقات N+1.
 */
export async function getSchoolExecutiveReport(
  user: LearningUser,
  input: { schoolId: string; days?: number },
) {
  await requireAdminInSchool(user, input.schoolId);
  const days = Math.min(90, Math.max(7, input.days ?? 30));
  const pool = getNotificationPool();

  const [schoolRes, overviewRes, teachersRes, classesRes, subjectsRes, atRiskRes] = await Promise.all([
    pool.query<{ name: string }>(`SELECT name FROM schools WHERE id = $1 LIMIT 1`, [input.schoolId]),
    pool.query<{
      studentsCount: number;
      teachersCount: number;
      classesCount: number;
      lessonsRecordedCount: number;
      approvedLessonsCount: number;
      totalAssignedTasks: number;
      completedAssignedTasks: number;
      overdueAssignedTasks: number;
      examAttemptsCount: number;
      avgExamPercent: number | null;
      attendanceTotal: number;
      attendancePresentOrLate: number;
      attendanceAbsences: number;
    }>(
      `SELECT
        (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE school_id = $1 AND role = 'student' AND active = true) AS "studentsCount",
        (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE school_id = $1 AND role = 'teacher' AND active = true) AS "teachersCount",
        (SELECT count(*)::int FROM classes WHERE school_id = $1) AS "classesCount",
        (SELECT count(*)::int FROM lesson_records WHERE school_id = $1 AND lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date) AS "lessonsRecordedCount",
        (SELECT count(*)::int FROM lesson_records WHERE school_id = $1 AND approved_at IS NOT NULL AND lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date) AS "approvedLessonsCount",
        (SELECT count(*)::int
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         WHERE st.school_id = $1 AND st.created_at >= now() - ($2::int * INTERVAL '1 day')) AS "totalAssignedTasks",
        (SELECT count(*)::int
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE st.school_id = $1 AND st.created_at >= now() - ($2::int * INTERVAL '1 day') AND tp.status = 'completed') AS "completedAssignedTasks",
        (SELECT count(*)::int
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE st.school_id = $1 AND COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now()) AS "overdueAssignedTasks",
        (SELECT count(*)::int
         FROM exam_attempts ea
         JOIN weekly_exams we ON we.id = ea.exam_id
         WHERE we.school_id = $1 AND ea.status IN ('submitted', 'graded') AND ea.submitted_at >= now() - ($2::int * INTERVAL '1 day')) AS "examAttemptsCount",
        (SELECT ROUND(AVG(ea.percent))::int
         FROM exam_attempts ea
         JOIN weekly_exams we ON we.id = ea.exam_id
         WHERE we.school_id = $1 AND ea.status IN ('submitted', 'graded') AND ea.submitted_at >= now() - ($2::int * INTERVAL '1 day')) AS "avgExamPercent",
        (SELECT count(*)::int FROM attendance_records WHERE school_id = $1 AND lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date) AS "attendanceTotal",
        (SELECT count(*)::int FROM attendance_records WHERE school_id = $1 AND status IN ('present', 'late') AND lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date) AS "attendancePresentOrLate",
        (SELECT count(*)::int FROM attendance_records WHERE school_id = $1 AND status IN ('absent', 'excused') AND lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date) AS "attendanceAbsences"`,
      [input.schoolId, days],
    ),
    pool.query<{
      teacherId: string;
      teacherName: string;
      scheduledSlots: number;
      lessonsRecorded: number;
      lessonsApproved: number;
      examsPublished: number;
    }>(
      `SELECT au.id AS "teacherId",
              COALESCE(au.name, au.open_id) AS "teacherName",
              COALESCE(ts_cnt.cnt, 0)::int AS "scheduledSlots",
              COALESCE(lr_cnt.recorded, 0)::int AS "lessonsRecorded",
              COALESCE(lr_cnt.approved, 0)::int AS "lessonsApproved",
              COALESCE(we_cnt.cnt, 0)::int AS "examsPublished"
       FROM school_memberships sm
       JOIN app_users au ON au.id = sm.user_id
       LEFT JOIN (
         SELECT teacher_id, count(*)::int AS cnt
         FROM timetable_slots
         WHERE school_id = $1 AND active = true
         GROUP BY teacher_id
       ) ts_cnt ON ts_cnt.teacher_id = sm.user_id
       LEFT JOIN (
         SELECT teacher_id,
                count(*)::int AS recorded,
                count(*) FILTER (WHERE approved_at IS NOT NULL)::int AS approved
         FROM lesson_records
         WHERE school_id = $1 AND lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date
         GROUP BY teacher_id
       ) lr_cnt ON lr_cnt.teacher_id = sm.user_id
       LEFT JOIN (
         SELECT created_by, count(*)::int AS cnt
         FROM weekly_exams
         WHERE school_id = $1 AND published = true AND created_at >= now() - ($2::int * INTERVAL '1 day')
         GROUP BY created_by
       ) we_cnt ON we_cnt.created_by = sm.user_id
       WHERE sm.school_id = $1 AND sm.role = 'teacher' AND sm.active = true
       ORDER BY COALESCE(lr_cnt.approved, 0) DESC, COALESCE(au.name, au.open_id)`,
      [input.schoolId, days],
    ),
    pool.query<{
      classId: string;
      className: string;
      grade: string | null;
      section: string | null;
      studentsCount: number;
      totalTasks: number;
      completedTasks: number;
      overdueTasks: number;
      avgExamPercent: number | null;
      attendanceTotal: number;
      attendancePresent: number;
    }>(
      `SELECT c.id AS "classId",
              c.name AS "className",
              c.grade,
              c.section,
              COALESCE(cm_cnt.cnt, 0)::int AS "studentsCount",
              COALESCE(tk.total_tasks, 0)::int AS "totalTasks",
              COALESCE(tk.completed_tasks, 0)::int AS "completedTasks",
              COALESCE(tk.overdue_tasks, 0)::int AS "overdueTasks",
              ex.avg_pct AS "avgExamPercent",
              COALESCE(att.total_att, 0)::int AS "attendanceTotal",
              COALESCE(att.present_att, 0)::int AS "attendancePresent"
       FROM classes c
       LEFT JOIN (
         SELECT class_id, count(DISTINCT student_id)::int AS cnt
         FROM class_members
         GROUP BY class_id
       ) cm_cnt ON cm_cnt.class_id = c.id
       LEFT JOIN (
         SELECT st.class_id,
                count(*)::int AS total_tasks,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS completed_tasks,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now())::int AS overdue_tasks
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE st.school_id = $1 AND st.created_at >= now() - ($2::int * INTERVAL '1 day')
         GROUP BY st.class_id
       ) tk ON tk.class_id = c.id
       LEFT JOIN (
         SELECT we.class_id, ROUND(AVG(ea.percent))::int AS avg_pct
         FROM exam_attempts ea
         JOIN weekly_exams we ON we.id = ea.exam_id
         WHERE we.school_id = $1 AND ea.status IN ('submitted', 'graded') AND ea.submitted_at >= now() - ($2::int * INTERVAL '1 day')
         GROUP BY we.class_id
       ) ex ON ex.class_id = c.id
       LEFT JOIN (
         SELECT class_id,
                count(*)::int AS total_att,
                count(*) FILTER (WHERE status IN ('present', 'late'))::int AS present_att
         FROM attendance_records
         WHERE school_id = $1 AND lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date
         GROUP BY class_id
       ) att ON att.class_id = c.id
       WHERE c.school_id = $1
       ORDER BY c.name`,
      [input.schoolId, days],
    ),
    pool.query<{
      subjectId: string;
      subjectName: string;
      subjectColor: string | null;
      totalTasks: number;
      completedTasks: number;
      examAttempts: number;
      avgExamPercent: number | null;
    }>(
      `SELECT s.id AS "subjectId",
              s.name AS "subjectName",
              s.color AS "subjectColor",
              COALESCE(tk.total_tasks, 0)::int AS "totalTasks",
              COALESCE(tk.completed_tasks, 0)::int AS "completedTasks",
              COALESCE(ex.attempts, 0)::int AS "examAttempts",
              ex.avg_pct AS "avgExamPercent"
       FROM subjects s
       LEFT JOIN (
         SELECT st.subject_id,
                count(*)::int AS total_tasks,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS completed_tasks
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE st.school_id = $1 AND st.created_at >= now() - ($2::int * INTERVAL '1 day')
         GROUP BY st.subject_id
       ) tk ON tk.subject_id = s.id
       LEFT JOIN (
         SELECT we.subject_id,
                count(*)::int AS attempts,
                ROUND(AVG(ea.percent))::int AS avg_pct
         FROM exam_attempts ea
         JOIN weekly_exams we ON we.id = ea.exam_id
         WHERE we.school_id = $1 AND ea.status IN ('submitted', 'graded') AND ea.submitted_at >= now() - ($2::int * INTERVAL '1 day')
         GROUP BY we.subject_id
       ) ex ON ex.subject_id = s.id
       WHERE s.school_id = $1 AND s.active = true
       ORDER BY ex.avg_pct ASC NULLS LAST, s.name`,
      [input.schoolId, days],
    ),
    pool.query<{
      studentId: string;
      studentName: string;
      className: string | null;
      totalTasks: number;
      completedTasks: number;
      overdueTasks: number;
      absences: number;
      avgExamPercent: number | null;
    }>(
      `SELECT au.id AS "studentId",
              COALESCE(au.name, au.open_id) AS "studentName",
              c.name AS "className",
              COALESCE(tk.total_tasks, 0)::int AS "totalTasks",
              COALESCE(tk.completed_tasks, 0)::int AS "completedTasks",
              COALESCE(tk.overdue_tasks, 0)::int AS "overdueTasks",
              COALESCE(att.absences, 0)::int AS "absences",
              ex.avg_pct AS "avgExamPercent"
       FROM school_memberships sm
       JOIN app_users au ON au.id = sm.user_id
       LEFT JOIN class_members cm ON cm.student_id = au.id
       LEFT JOIN classes c ON c.id = cm.class_id AND c.school_id = $1
       LEFT JOIN (
         SELECT ta.student_id,
                count(*)::int AS total_tasks,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS completed_tasks,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now())::int AS overdue_tasks
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE st.school_id = $1
         GROUP BY ta.student_id
       ) tk ON tk.student_id = au.id
       LEFT JOIN (
         SELECT student_id,
                count(*) FILTER (WHERE status IN ('absent', 'excused'))::int AS absences
         FROM attendance_records
         WHERE school_id = $1 AND lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date
         GROUP BY student_id
       ) att ON att.student_id = au.id
       LEFT JOIN (
         SELECT ea.student_id, ROUND(AVG(ea.percent))::int AS avg_pct
         FROM exam_attempts ea
         JOIN weekly_exams we ON we.id = ea.exam_id
         WHERE we.school_id = $1 AND ea.status IN ('submitted', 'graded') AND ea.submitted_at >= now() - ($2::int * INTERVAL '1 day')
         GROUP BY ea.student_id
       ) ex ON ex.student_id = au.id
       WHERE sm.school_id = $1 AND sm.role = 'student' AND sm.active = true
         AND (
           COALESCE(tk.overdue_tasks, 0) > 0
           OR COALESCE(att.absences, 0) > 0
           OR (ex.avg_pct IS NOT NULL AND ex.avg_pct < 70)
         )
       ORDER BY COALESCE(tk.overdue_tasks, 0) DESC, COALESCE(att.absences, 0) DESC, ex.avg_pct ASC NULLS LAST
       LIMIT 15`,
      [input.schoolId, days],
    ),
  ]);

  const ov = overviewRes.rows[0];
  const taskCompletionRate = ov?.totalAssignedTasks
    ? Math.round((ov.completedAssignedTasks / ov.totalAssignedTasks) * 100)
    : 0;
  const attendanceRate = ov?.attendanceTotal
    ? Math.round((ov.attendancePresentOrLate / ov.attendanceTotal) * 100)
    : 100;

  return {
    schoolId: input.schoolId,
    schoolName: schoolRes.rows[0]?.name ?? "المدرسة",
    days,
    generatedAt: new Date().toISOString(),
    overview: {
      studentsCount: ov?.studentsCount ?? 0,
      teachersCount: ov?.teachersCount ?? 0,
      classesCount: ov?.classesCount ?? 0,
      lessonsRecordedCount: ov?.lessonsRecordedCount ?? 0,
      approvedLessonsCount: ov?.approvedLessonsCount ?? 0,
      totalAssignedTasks: ov?.totalAssignedTasks ?? 0,
      completedAssignedTasks: ov?.completedAssignedTasks ?? 0,
      overdueAssignedTasks: ov?.overdueAssignedTasks ?? 0,
      taskCompletionRate,
      examAttemptsCount: ov?.examAttemptsCount ?? 0,
      avgExamPercent: ov?.avgExamPercent ?? null,
      attendanceRate,
      attendanceAbsences: ov?.attendanceAbsences ?? 0,
    },
    teachers: teachersRes.rows,
    classes: classesRes.rows.map((c) => ({
      ...c,
      completionRate: c.totalTasks ? Math.round((c.completedTasks / c.totalTasks) * 100) : 0,
      attendanceRate: c.attendanceTotal ? Math.round((c.attendancePresent / c.attendanceTotal) * 100) : 100,
    })),
    subjects: subjectsRes.rows.map((s) => ({
      ...s,
      completionRate: s.totalTasks ? Math.round((s.completedTasks / s.totalTasks) * 100) : 0,
    })),
    atRiskStudents: atRiskRes.rows.map((st) => ({
      ...st,
      completionRate: st.totalTasks ? Math.round((st.completedTasks / st.totalTasks) * 100) : 0,
    })),
  };
}

/**
 * تقرير التحصيل الشامل للطالب (للطالب نفسه أو لولي أمره المرتبط فقط):
 * يجمع الوقت الفعلي للمذاكرة + متوسط الاختبارات الأسبوعية + الحضور + أقوى/أضعف المواد + التحسن الأسبوعي.
 */
export async function getStudentAnalyticsReport(
  user: LearningUser,
  input?: { studentId?: string; days?: number },
) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const days = Math.min(90, Math.max(7, input?.days ?? 30));

  let targetStudentId = actorId;
  if (input?.studentId && input.studentId !== actorId) {
    const linked = await pool.query(
      `SELECT 1 FROM parent_student_links WHERE parent_id = $1 AND student_id = $2 LIMIT 1`,
      [actorId, input.studentId],
    );
    if (!linked.rows[0]) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض تقرير هذا الطالب." });
    }
    targetStudentId = input.studentId;
  }

  const [studyRes, examRes, attRes, subjectsRes, weeklyTrendRes] = await Promise.all([
    pool.query<{ totalStudyMinutes: number; sessionsCount: number }>(
      `SELECT COALESCE(SUM(duration_minutes), 0)::int AS "totalStudyMinutes",
              count(*)::int AS "sessionsCount"
       FROM study_sessions
       WHERE student_id = $1 AND started_at >= now() - ($2::int * INTERVAL '1 day')`,
      [targetStudentId, days],
    ),
    pool.query<{ examCount: number; avgExamPercent: number | null }>(
      `SELECT count(*)::int AS "examCount",
              ROUND(AVG(percent))::int AS "avgExamPercent"
       FROM exam_attempts
       WHERE student_id = $1
         AND status IN ('submitted', 'graded')
         AND submitted_at >= now() - ($2::int * INTERVAL '1 day')`,
      [targetStudentId, days],
    ),
    pool.query<{ total: number; present: number; absent: number; late: number; excused: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'present')::int AS present,
              count(*) FILTER (WHERE status = 'absent')::int AS absent,
              count(*) FILTER (WHERE status = 'late')::int AS late,
              count(*) FILTER (WHERE status = 'excused')::int AS excused
       FROM attendance_records
       WHERE student_id = $1 AND lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date`,
      [targetStudentId, days],
    ),
    pool.query<{
      subjectId: string;
      subjectName: string;
      subjectColor: string | null;
      totalTasks: number;
      completedTasks: number;
      studyMinutes: number;
      examCount: number;
      avgExamPercent: number | null;
    }>(
      `WITH student_subjects AS (
         SELECT DISTINCT st.subject_id
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         WHERE ta.student_id = $1 AND st.subject_id IS NOT NULL
         UNION
         SELECT DISTINCT we.subject_id
         FROM exam_attempts ea
         JOIN weekly_exams we ON we.id = ea.exam_id
         WHERE ea.student_id = $1 AND ea.status IN ('submitted', 'graded')
       )
       SELECT s.id AS "subjectId",
              s.name AS "subjectName",
              s.color AS "subjectColor",
              COALESCE(tk.total_tasks, 0)::int AS "totalTasks",
              COALESCE(tk.completed_tasks, 0)::int AS "completedTasks",
              COALESCE(tk.study_minutes, 0)::int AS "studyMinutes",
              COALESCE(ex.exam_count, 0)::int AS "examCount",
              ex.avg_pct AS "avgExamPercent"
       FROM student_subjects ss
       JOIN subjects s ON s.id = ss.subject_id
       LEFT JOIN (
         SELECT st.subject_id,
                count(*)::int AS total_tasks,
                count(*) FILTER (WHERE COALESCE(tp.status, 'not_started') = 'completed')::int AS completed_tasks,
                COALESCE(SUM(COALESCE(tp.minutes_spent, 0)), 0)::int AS study_minutes
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE ta.student_id = $1
         GROUP BY st.subject_id
       ) tk ON tk.subject_id = s.id
       LEFT JOIN (
         SELECT we.subject_id,
                count(*)::int AS exam_count,
                ROUND(AVG(ea.percent))::int AS avg_pct
         FROM exam_attempts ea
         JOIN weekly_exams we ON we.id = ea.exam_id
         WHERE ea.student_id = $1 AND ea.status IN ('submitted', 'graded') AND ea.submitted_at >= now() - ($2::int * INTERVAL '1 day')
         GROUP BY we.subject_id
       ) ex ON ex.subject_id = s.id
       ORDER BY COALESCE(ex.avg_pct, -1) DESC, s.name`,
      [targetStudentId, days],
    ),
    pool.query<{ thisWeekMinutes: number; prevWeekMinutes: number }>(
      `SELECT
        COALESCE(SUM(duration_minutes) FILTER (WHERE started_at >= now() - INTERVAL '7 days'), 0)::int AS "thisWeekMinutes",
        COALESCE(SUM(duration_minutes) FILTER (WHERE started_at >= now() - INTERVAL '14 days' AND started_at < now() - INTERVAL '7 days'), 0)::int AS "prevWeekMinutes"
       FROM study_sessions
       WHERE student_id = $1`,
      [targetStudentId],
    ),
  ]);

  const att = attRes.rows[0] ?? { total: 0, present: 0, absent: 0, late: 0, excused: 0 };
  const attendanceRate = att.total ? Math.round(((att.present + att.late) / att.total) * 100) : 100;

  const subjectBreakdown = subjectsRes.rows.map((s) => {
    const taskCompletionRate = s.totalTasks ? Math.round((s.completedTasks / s.totalTasks) * 100) : 0;
    const compositeScore = s.avgExamPercent !== null ? s.avgExamPercent : taskCompletionRate;
    return {
      ...s,
      taskCompletionRate,
      compositeScore,
      level: classifyAchievementLevel(compositeScore),
    };
  });

  const sortedByScore = [...subjectBreakdown].sort((a, b) => b.compositeScore - a.compositeScore);
  const strongestSubjects = sortedByScore.filter((s) => s.compositeScore >= 80).slice(0, 3);
  const weakestSubjects = [...sortedByScore]
    .reverse()
    .filter((s) => s.compositeScore < 75)
    .slice(0, 3);

  const trend = weeklyTrendRes.rows[0] ?? { thisWeekMinutes: 0, prevWeekMinutes: 0 };
  const weeklyMinutesDelta = trend.thisWeekMinutes - trend.prevWeekMinutes;

  return {
    studentId: targetStudentId,
    days,
    totalStudyMinutes: studyRes.rows[0]?.totalStudyMinutes ?? 0,
    sessionsCount: studyRes.rows[0]?.sessionsCount ?? 0,
    examCount: examRes.rows[0]?.examCount ?? 0,
    avgExamPercent: examRes.rows[0]?.avgExamPercent ?? null,
    attendanceRate,
    attendanceTotal: att.total,
    presentCount: att.present,
    absentCount: att.absent + att.excused,
    lateCount: att.late,
    thisWeekMinutes: trend.thisWeekMinutes,
    prevWeekMinutes: trend.prevWeekMinutes,
    weeklyMinutesDelta,
    subjectBreakdown,
    strongestSubjects,
    weakestSubjects,
  };
}
