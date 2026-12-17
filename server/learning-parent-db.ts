import type { AttendanceStatus } from "../shared/learning";
import {
  dayOfWeekFromDateStr,
  formatDateInTimezone,
  TIME_ZONE,
  type LearningUser,
} from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

/* ============================================================================
 * 7. لوحة متابعة ولي الأمر (استعلامات مجمّعة O(1) بدون N+1 — P2-6)
 * ========================================================================== */

type ChildTaskRow = {
  studentId: string;
  taskId: string;
  title: string;
  category: string;
  subjectName: string;
  status: "not_started" | "in_progress" | "completed";
  minutesSpent: number;
  dueAt: Date | null;
  isOverdue: boolean;
};

type ClassLessonRow = {
  classId: string;
  periodNumber: number;
  subjectName: string;
  teacherName: string;
  lessonTitle: string | null;
  lessonTopic: string | null;
  status: string;
  approvedAt: Date | null;
};

type ChildAttendanceRow = {
  studentId: string;
  status: AttendanceStatus;
  subjectName: string;
  periodNumber: number;
  note: string | null;
  lessonDate: string;
  isToday: boolean;
};

export async function getParentDashboard(user: LearningUser, input?: { date?: string }) {
  const parentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const nowInfo = formatDateInTimezone();
  const lessonDate = input?.date ?? nowInfo.dateStr;
  const dayOfWeek = dayOfWeekFromDateStr(lessonDate);

  const childrenRes = await pool.query<{
    studentId: string;
    studentName: string;
    relationship: string | null;
    dailyStudyGoalMinutes: number;
    classId: string | null;
    className: string | null;
    grade: string | null;
    section: string | null;
  }>(
    `SELECT psl.student_id AS "studentId",
            COALESCE(u.name, u.open_id) AS "studentName",
            psl.relationship,
            COALESCE(u.daily_study_goal_minutes, 90) AS "dailyStudyGoalMinutes",
            cm.class_id AS "classId",
            c.name AS "className", c.grade, c.section
     FROM parent_student_links psl
     JOIN app_users u ON u.id = psl.student_id
     LEFT JOIN class_members cm ON cm.student_id = psl.student_id
     LEFT JOIN classes c ON c.id = cm.class_id
     WHERE psl.parent_id = $1
     ORDER BY psl.is_primary DESC, u.name NULLS LAST`,
    [parentId],
  );

  if (!childrenRes.rows.length) {
    return { lessonDate, children: [] };
  }

  const studentIds = Array.from(new Set(childrenRes.rows.map((c) => c.studentId)));
  const classIds = Array.from(
    new Set(childrenRes.rows.map((c) => c.classId).filter((id): id is string => Boolean(id))),
  );

  const [studyRes, tasksRes, lessonsRes, attendanceRes] = await Promise.all([
    pool.query<{ studentId: string; studiedMinutesToday: number }>(
      `SELECT student_id AS "studentId",
              COALESCE(SUM(duration_minutes), 0)::int AS "studiedMinutesToday"
       FROM study_sessions
       WHERE student_id = ANY($1::uuid[])
         AND (started_at AT TIME ZONE $2)::date = $3::date
       GROUP BY student_id`,
      [studentIds, TIME_ZONE, lessonDate],
    ),
    pool.query<ChildTaskRow>(
      `SELECT "studentId", "taskId", title, category, "subjectName", status, "minutesSpent", "dueAt", "isOverdue"
       FROM (
         SELECT ta.student_id AS "studentId",
                st.id AS "taskId", st.title, st.category,
                COALESCE(s.name, 'عام') AS "subjectName",
                COALESCE(tp.status, 'not_started') AS status,
                COALESCE(tp.minutes_spent, 0)::int AS "minutesSpent",
                st.due_at AS "dueAt",
                (COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now()) AS "isOverdue",
                ROW_NUMBER() OVER (PARTITION BY ta.student_id ORDER BY st.due_at NULLS LAST, st.created_at DESC) AS rn
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         LEFT JOIN subjects s ON s.id = st.subject_id
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE ta.student_id = ANY($1::uuid[])
       ) ranked
       WHERE rn <= 50
       ORDER BY "studentId", rn`,
      [studentIds],
    ),
    classIds.length > 0
      ? pool.query<ClassLessonRow>(
          `SELECT ts.class_id AS "classId",
                  ts.period_number AS "periodNumber", s.name AS "subjectName",
                  COALESCE(t.name, t.open_id) AS "teacherName",
                  lr.lesson_title AS "lessonTitle", lr.lesson_topic AS "lessonTopic",
                  COALESCE(lr.status, 'not_started') AS status,
                  lr.approved_at AS "approvedAt"
           FROM timetable_slots ts
           JOIN subjects s ON s.id = ts.subject_id
           JOIN app_users t ON t.id = ts.teacher_id
           LEFT JOIN lesson_records lr ON lr.slot_id = ts.id AND lr.lesson_date = $2::date
           WHERE ts.class_id = ANY($1::uuid[]) AND ts.active = true AND ts.day_of_week = $3
           ORDER BY ts.class_id, ts.period_number`,
          [classIds, lessonDate, dayOfWeek],
        )
      : Promise.resolve({ rows: [] as ClassLessonRow[] }),
    pool.query<ChildAttendanceRow>(
      `SELECT ar.student_id AS "studentId",
              ar.status,
              s.name AS "subjectName",
              ts.period_number AS "periodNumber",
              ar.note,
              to_char(ar.lesson_date, 'YYYY-MM-DD') AS "lessonDate",
              (ar.lesson_date = $2::date) AS "isToday"
       FROM attendance_records ar
       JOIN timetable_slots ts ON ts.id = ar.slot_id
       JOIN subjects s ON s.id = ts.subject_id
       WHERE ar.student_id = ANY($1::uuid[])
         AND ar.lesson_date >= ($2::date - INTERVAL '14 days')::date
         AND ar.lesson_date <= $2::date
       ORDER BY ar.lesson_date DESC, ts.period_number ASC`,
      [studentIds, lessonDate],
    ),
  ]);

  const studyByStudent = new Map<string, number>();
  for (const row of studyRes.rows) {
    studyByStudent.set(row.studentId, row.studiedMinutesToday);
  }

  const tasksByStudent = new Map<string, ChildTaskRow[]>();
  for (const row of tasksRes.rows) {
    const list = tasksByStudent.get(row.studentId);
    if (list) list.push(row);
    else tasksByStudent.set(row.studentId, [row]);
  }

  const lessonsByClass = new Map<string, ClassLessonRow[]>();
  for (const row of lessonsRes.rows) {
    const list = lessonsByClass.get(row.classId);
    if (list) list.push(row);
    else lessonsByClass.set(row.classId, [row]);
  }

  const attendanceByStudent = new Map<string, ChildAttendanceRow[]>();
  for (const row of attendanceRes.rows) {
    const list = attendanceByStudent.get(row.studentId);
    if (list) list.push(row);
    else attendanceByStudent.set(row.studentId, [row]);
  }

  const children = childrenRes.rows.map((child) => {
    const taskRows = tasksByStudent.get(child.studentId) ?? [];
    const lessonRows = child.classId ? lessonsByClass.get(child.classId) ?? [] : [];
    const completedCount = taskRows.filter((t) => t.status === "completed").length;
    const overdueTasks = taskRows.filter((t) => t.isOverdue);
    const completionRate = taskRows.length ? Math.round((completedCount / taskRows.length) * 100) : 0;

    // تحليل المواد التي تحتاج اهتماماً إضافياً (الأكثر تأخراً أو الأقل إنجازاً).
    const bySubject = new Map<string, { total: number; completed: number; overdue: number }>();
    for (const t of taskRows) {
      const cur = bySubject.get(t.subjectName) ?? { total: 0, completed: 0, overdue: 0 };
      cur.total += 1;
      if (t.status === "completed") cur.completed += 1;
      if (t.isOverdue) cur.overdue += 1;
      bySubject.set(t.subjectName, cur);
    }
    const needsAttentionSubjects = Array.from(bySubject.entries())
      .map(([subjectName, s]) => ({
        subjectName,
        total: s.total,
        completed: s.completed,
        overdue: s.overdue,
        rate: Math.round((s.completed / Math.max(1, s.total)) * 100),
      }))
      .filter((s) => s.overdue > 0 || s.rate < 60)
      .sort((a, b) => b.overdue - a.overdue || a.rate - b.rate);

    const attRows = attendanceByStudent.get(child.studentId) ?? [];
    const todayAttendance = attRows
      .filter((a) => a.isToday)
      .map(({ studentId: _s, isToday: _t, ...rest }) => rest);
    const recentAbsences = attRows.filter((a) => a.status === "absent" || a.status === "excused").length;
    const recentLates = attRows.filter((a) => a.status === "late").length;

    return {
      ...child,
      studiedMinutesToday: studyByStudent.get(child.studentId) ?? 0,
      totalTasks: taskRows.length,
      completedTasks: completedCount,
      pendingTasks: taskRows.length - completedCount,
      overdueTasksCount: overdueTasks.length,
      completionRate,
      needsAttentionSubjects,
      attendanceSummary: {
        recentTotal: attRows.length,
        recentAbsences,
        recentLates,
        todayRecords: todayAttendance,
      },
      todayLessons: lessonRows.map(({ classId: _classId, ...l }) => ({
        ...l,
        approvedAt: l.approvedAt ? l.approvedAt.toISOString() : null,
      })),
      tasks: taskRows.map(({ studentId: _studentId, ...t }) => ({
        ...t,
        dueAt: t.dueAt ? t.dueAt.toISOString() : null,
      })),
    };
  });

  return { lessonDate, children };
}
