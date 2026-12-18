import type { AttendanceStatus } from "../shared/learning";
import {
  buildParentGuidanceInsights,
  buildParentSubjectReport,
  summarizeParentWeeklyTrend,
  type ParentWeeklyTrendPoint,
} from "../shared/parent-dashboard";
import {
  dayOfWeekFromDateStr,
  formatDateInTimezone,
  TIME_ZONE,
  type LearningUser,
} from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

/* ============================================================================
 * 7. لوحة متابعة ولي الأمر الذكية (استعلامات مجمّعة O(1) بدون N+1 + عزل صارم للأبناء)
 * ========================================================================== */

type ChildTaskRow = {
  studentId: string;
  taskId: string;
  title: string;
  category: string;
  subjectName: string;
  teacherName: string | null;
  unitNumber: string | null;
  lessonNumber: string | null;
  lessonTitle: string | null;
  executionDate: string | null;
  effectiveDate: string | null;
  status: "not_started" | "in_progress" | "completed";
  minutesSpent: number;
  dueAt: Date | null;
  score: number | null;
  maxScore: number | null;
  teacherFeedback: string | null;
  feedbackAt: Date | null;
  returnedForRevision: boolean;
  isOverdue: boolean;
};

type ClassLessonRow = {
  classId: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  teacherName: string;
  unitNumber: string | null;
  lessonNumber: string | null;
  lessonTitle: string | null;
  lessonTopic: string | null;
  pagesRef: string | null;
  status: string;
  executionState: string;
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

type ChildExamRow = {
  studentId: string;
  examId: string;
  title: string;
  examKind: string;
  subjectName: string;
  durationMinutes: number;
  passPercent: number;
  scheduledAt: Date | null;
  opensAt: Date | null;
  closesAt: Date | null;
  attemptId: string | null;
  attemptStatus: string | null;
  totalScore: number | null;
  maxScore: number | null;
  percent: number | null;
  submittedAt: Date | null;
  weakTopics: unknown;
  teacherNote: string | null;
};

type WeeklyTaskAggRow = {
  studentId: string;
  weekIndex: number;
  totalTasks: number;
  completedTasks: number;
};

type WeeklyStudyAggRow = {
  studentId: string;
  weekIndex: number;
  studiedMinutes: number;
};

const WEEK_LABELS = ["الأسبوع الحالي", "الأسبوع الماضي", "قبل أسبوعين", "قبل 3 أسابيع"];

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
    liveSessionsAttended: number;
    liveEngagedMinutes: number;
    liveInteractionCount: number;
  }>(
    `SELECT psl.student_id AS "studentId",
            COALESCE(u.name, u.open_id) AS "studentName",
            psl.relationship,
            COALESCE(u.daily_study_goal_minutes, 90) AS "dailyStudyGoalMinutes",
            cm.class_id AS "classId",
            c.name AS "className", c.grade, c.section,
            (SELECT count(*)::int FROM live_session_attendance lsa WHERE lsa.user_id = psl.student_id AND lsa.role = 'student') AS "liveSessionsAttended",
            (SELECT COALESCE(ROUND(SUM(lsa.engaged_seconds) / 60.0), 0)::int FROM live_session_attendance lsa WHERE lsa.user_id = psl.student_id AND lsa.role = 'student') AS "liveEngagedMinutes",
            (SELECT COALESCE(SUM(lsa.interaction_count), 0)::int FROM live_session_attendance lsa WHERE lsa.user_id = psl.student_id AND lsa.role = 'student') AS "liveInteractionCount"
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

  const [studyAndWeeklyRes, tasksRes, lessonsRes, attendanceRes, examsRes] =
    await Promise.all([
      pool.query<WeeklyStudyAggRow & { studiedMinutesToday: number }>(
        `SELECT student_id AS "studentId",
                FLOOR(EXTRACT(EPOCH FROM ($2::date::timestamptz - (started_at AT TIME ZONE $3)::date::timestamptz)) / (7 * 86400))::int AS "weekIndex",
                COALESCE(SUM(duration_minutes), 0)::int AS "studiedMinutes",
                COALESCE(SUM(duration_minutes) FILTER (WHERE (started_at AT TIME ZONE $3)::date = $2::date), 0)::int AS "studiedMinutesToday"
         FROM study_sessions
         WHERE student_id = ANY($1::uuid[])
           AND (started_at AT TIME ZONE $3)::date BETWEEN ($2::date - INTERVAL '27 days')::date AND $2::date
         GROUP BY 1, 2`,
        [studentIds, lessonDate, TIME_ZONE],
      ),
      pool.query<ChildTaskRow>(
        `SELECT "studentId", "taskId", title, category, "subjectName", "teacherName",
                "unitNumber", "lessonNumber", "lessonTitle", "executionDate", "effectiveDate",
                status, "minutesSpent", "dueAt", score, "maxScore",
                "teacherFeedback", "feedbackAt", "returnedForRevision", "isOverdue"
         FROM (
           SELECT ta.student_id AS "studentId",
                  st.id AS "taskId", st.title, st.category,
                  COALESCE(s.name, 'عام') AS "subjectName",
                  COALESCE(creator.name, creator.open_id) AS "teacherName",
                  st.unit_number AS "unitNumber",
                  st.lesson_number AS "lessonNumber",
                  st.lesson_title AS "lessonTitle",
                  COALESCE(st.execution_date, st.due_at::date)::text AS "executionDate",
                  COALESCE(st.execution_date, st.due_at::date, st.created_at::date)::text AS "effectiveDate",
                  COALESCE(tp.status, 'not_started') AS status,
                  COALESCE(tp.minutes_spent, 0)::int AS "minutesSpent",
                  st.due_at AS "dueAt",
                  tp.score::float AS score,
                  st.max_score::float AS "maxScore",
                  tp.teacher_feedback AS "teacherFeedback",
                  tp.feedback_at AS "feedbackAt",
                  COALESCE(tp.returned_for_revision, false) AS "returnedForRevision",
                  (COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now()) AS "isOverdue",
                  ROW_NUMBER() OVER (PARTITION BY ta.student_id ORDER BY st.due_at NULLS LAST, st.created_at DESC) AS rn
           FROM task_assignments ta
           JOIN study_tasks st ON st.id = ta.task_id
           LEFT JOIN subjects s ON s.id = st.subject_id
           LEFT JOIN app_users creator ON creator.id = st.created_by
           LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
           WHERE ta.student_id = ANY($1::uuid[])
             AND COALESCE(st.publish_status, 'published') = 'published'
         ) ranked
         WHERE rn <= 60
         ORDER BY "studentId", rn`,
        [studentIds],
      ),
      classIds.length > 0
        ? pool.query<ClassLessonRow>(
            `SELECT ts.class_id AS "classId",
                    ts.period_number AS "periodNumber",
                    ts.start_time AS "startTime",
                    ts.end_time AS "endTime",
                    s.name AS "subjectName",
                    COALESCE(t.name, t.open_id) AS "teacherName",
                    lr.unit_number AS "unitNumber",
                    lr.lesson_number AS "lessonNumber",
                    lr.lesson_title AS "lessonTitle", lr.lesson_topic AS "lessonTopic",
                    lr.pages_ref AS "pagesRef",
                    COALESCE(lr.status, 'not_started') AS status,
                    COALESCE(lr.execution_state, CASE WHEN lr.approved_at IS NOT NULL THEN 'fully_taught' ELSE 'not_taught' END) AS "executionState",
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
      pool.query<ChildExamRow>(
        `SELECT cm.student_id AS "studentId",
                we.id AS "examId", we.title, we.exam_kind AS "examKind",
                s.name AS "subjectName",
                we.duration_minutes AS "durationMinutes",
                we.pass_percent AS "passPercent",
                we.scheduled_at AS "scheduledAt",
                we.opens_at AS "opensAt",
                we.closes_at AS "closesAt",
                ea.id AS "attemptId",
                ea.status AS "attemptStatus",
                CASE WHEN ea.status = 'in_progress' THEN NULL ELSE ea.total_score END AS "totalScore",
                CASE WHEN ea.status = 'in_progress' THEN NULL ELSE ea.max_score END AS "maxScore",
                CASE WHEN ea.status = 'in_progress' THEN NULL ELSE ea.percent END AS percent,
                ea.submitted_at AS "submittedAt",
                ea.weak_topics AS "weakTopics",
                ea.teacher_note AS "teacherNote"
         FROM class_members cm
         JOIN weekly_exams we ON we.class_id = cm.class_id AND we.published = true
         JOIN subjects s ON s.id = we.subject_id
         LEFT JOIN exam_attempts ea ON ea.exam_id = we.id AND ea.student_id = cm.student_id
         WHERE cm.student_id = ANY($1::uuid[])
         ORDER BY COALESCE(ea.submitted_at, we.scheduled_at, we.created_at) DESC
         LIMIT 60`,
        [studentIds],
      ),
    ]);

  const studyByStudent = new Map<string, number>();
  const weeklyStudyByStudent = new Map<string, WeeklyStudyAggRow[]>();
  for (const row of studyAndWeeklyRes.rows) {
    studyByStudent.set(row.studentId, (studyByStudent.get(row.studentId) ?? 0) + row.studiedMinutesToday);
    const list = weeklyStudyByStudent.get(row.studentId);
    if (list) list.push(row);
    else weeklyStudyByStudent.set(row.studentId, [row]);
  }

  const tasksByStudent = new Map<string, ChildTaskRow[]>();
  const weeklyTaskAggMap = new Map<string, WeeklyTaskAggRow>();
  const lessonDateMs = Date.parse(`${lessonDate}T00:00:00Z`);
  for (const row of tasksRes.rows) {
    const list = tasksByStudent.get(row.studentId);
    if (list) list.push(row);
    else tasksByStudent.set(row.studentId, [row]);

    if (row.effectiveDate) {
      const effMs = Date.parse(`${row.effectiveDate}T00:00:00Z`);
      if (Number.isFinite(effMs) && Number.isFinite(lessonDateMs)) {
        const diffDays = Math.floor((lessonDateMs - effMs) / 86_400_000);
        if (diffDays >= 0 && diffDays <= 27) {
          const weekIndex = Math.floor(diffDays / 7);
          const key = `${row.studentId}:${weekIndex}`;
          const agg = weeklyTaskAggMap.get(key) ?? {
            studentId: row.studentId,
            weekIndex,
            totalTasks: 0,
            completedTasks: 0,
          };
          agg.totalTasks += 1;
          if (row.status === "completed") agg.completedTasks += 1;
          weeklyTaskAggMap.set(key, agg);
        }
      }
    }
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

  const examsByStudent = new Map<string, ChildExamRow[]>();
  for (const row of examsRes.rows) {
    const list = examsByStudent.get(row.studentId);
    if (list) list.push(row);
    else examsByStudent.set(row.studentId, [row]);
  }

  const weeklyTasksByStudent = new Map<string, WeeklyTaskAggRow[]>();
  for (const row of weeklyTaskAggMap.values()) {
    const list = weeklyTasksByStudent.get(row.studentId);
    if (list) list.push(row);
    else weeklyTasksByStudent.set(row.studentId, [row]);
  }

  const children = childrenRes.rows.map((child) => {
    const taskRows = tasksByStudent.get(child.studentId) ?? [];
    const lessonRows = child.classId ? lessonsByClass.get(child.classId) ?? [] : [];
    const examRows = examsByStudent.get(child.studentId) ?? [];
    const completedCount = taskRows.filter((t) => t.status === "completed").length;
    const overdueTasks = taskRows.filter((t) => t.isOverdue);
    const returnedForRevisionCount = taskRows.filter((t) => t.returnedForRevision).length;
    const completionRate = taskRows.length ? Math.round((completedCount / taskRows.length) * 100) : 0;

    // تحليل المواد التي تحتاج اهتماماً إضافياً (محفوظ للتوافق مع الواجهات والاختبارات السابقة).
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

    const examResults = examRows.map((e) => ({
      examId: e.examId,
      title: e.title,
      examKind: e.examKind,
      subjectName: e.subjectName,
      durationMinutes: e.durationMinutes,
      passPercent: e.passPercent,
      scheduledAt: e.scheduledAt ? e.scheduledAt.toISOString() : null,
      opensAt: e.opensAt ? e.opensAt.toISOString() : null,
      closesAt: e.closesAt ? e.closesAt.toISOString() : null,
      attemptStatus: e.attemptStatus ?? "not_started",
      totalScore: e.totalScore,
      maxScore: e.maxScore,
      percent: e.percent,
      submittedAt: e.submittedAt ? e.submittedAt.toISOString() : null,
      weakTopics: Array.isArray(e.weakTopics) ? (e.weakTopics as { topicLabel: string; missedCount: number }[]) : [],
      teacherNote: e.teacherNote ?? null,
    }));

    const gradedExams = examResults.filter((e) => e.percent !== null);
    const examAvgPercent = gradedExams.length
      ? Math.round(gradedExams.reduce((acc, e) => acc + (e.percent ?? 0), 0) / gradedExams.length)
      : null;

    const subjectReport = buildParentSubjectReport(
      taskRows.map((t) => ({ subjectName: t.subjectName, status: t.status, isOverdue: t.isOverdue })),
      examResults.map((e) => ({ subjectName: e.subjectName, percent: e.percent, status: e.attemptStatus })),
    );

    // تطور الأداء خلال آخر 4 أسابيع
    const wTasks = weeklyTasksByStudent.get(child.studentId) ?? [];
    const wStudy = weeklyStudyByStudent.get(child.studentId) ?? [];
    const trendPoints: ParentWeeklyTrendPoint[] = [0, 1, 2, 3].map((idx) => {
      const tAgg = wTasks.find((r) => r.weekIndex === idx);
      const sAgg = wStudy.find((r) => r.weekIndex === idx);
      const total = tAgg?.totalTasks ?? 0;
      const completed = tAgg?.completedTasks ?? 0;
      return {
        weekIndex: idx,
        label: WEEK_LABELS[idx] ?? `قبل ${idx} أسابيع`,
        completedTasks: completed,
        totalTasks: total,
        completionRate: total ? Math.round((completed / total) * 100) : 0,
        studiedMinutes: sAgg?.studiedMinutes ?? 0,
      };
    });
    const weeklyTrend = summarizeParentWeeklyTrend(trendPoints);

    // ملاحظات المعلمين (من الواجبات + الاختبارات)
    const teacherNotes = [
      ...taskRows
        .filter((t) => Boolean(t.teacherFeedback))
        .map((t) => ({
          id: `task-${t.taskId}`,
          source: "task" as const,
          title: t.title,
          subjectName: t.subjectName,
          teacherName: t.teacherName ?? "المعلم",
          feedback: t.teacherFeedback!,
          score: t.score,
          maxScore: t.maxScore,
          returnedForRevision: t.returnedForRevision,
          createdAt: t.feedbackAt ? t.feedbackAt.toISOString() : null,
        })),
      ...examResults
        .filter((e) => Boolean(e.teacherNote))
        .map((e) => ({
          id: `exam-${e.examId}`,
          source: "exam" as const,
          title: e.title,
          subjectName: e.subjectName,
          teacherName: "المعلم",
          feedback: e.teacherNote!,
          score: e.totalScore,
          maxScore: e.maxScore,
          returnedForRevision: false,
          createdAt: e.submittedAt,
        })),
    ].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

    const attRows = attendanceByStudent.get(child.studentId) ?? [];
    const todayAttendance = attRows
      .filter((a) => a.isToday)
      .map(({ studentId: _s, isToday: _t, ...rest }) => rest);
    const recentRecords = attRows.map(({ studentId: _s, isToday: _t, ...rest }) => rest);
    const recentAbsences = attRows.filter((a) => a.status === "absent" || a.status === "excused").length;
    const recentLates = attRows.filter((a) => a.status === "late").length;
    const recentPresents = attRows.filter((a) => a.status === "present").length;
    const studiedMinutesToday = studyByStudent.get(child.studentId) ?? 0;

    const insights = buildParentGuidanceInsights({
      studentName: child.studentName,
      subjectReport,
      overdueTasksCount: overdueTasks.length,
      returnedForRevisionCount,
      recentAbsences,
      recentLates,
      studiedMinutesToday,
      dailyStudyGoalMinutes: child.dailyStudyGoalMinutes,
      trendDirection: weeklyTrend.direction,
      trendDelta: weeklyTrend.deltaRate,
    });

    return {
      ...child,
      studiedMinutesToday,
      totalTasks: taskRows.length,
      completedTasks: completedCount,
      pendingTasks: taskRows.length - completedCount,
      overdueTasksCount: overdueTasks.length,
      returnedForRevisionCount,
      completionRate,
      examAvgPercent,
      needsAttentionSubjects,
      subjectReport,
      weeklyTrend,
      teacherNotes,
      examResults,
      insights,
      attendanceSummary: {
        recentTotal: attRows.length,
        recentPresents,
        recentAbsences,
        recentLates,
        todayRecords: todayAttendance,
        recentRecords,
      },
      todayLessons: lessonRows.map(({ classId: _classId, ...l }) => ({
        ...l,
        approvedAt: l.approvedAt ? l.approvedAt.toISOString() : null,
      })),
      tasks: taskRows.map(({ studentId: _studentId, ...t }) => ({
        ...t,
        dueAt: t.dueAt ? t.dueAt.toISOString() : null,
        feedbackAt: t.feedbackAt ? t.feedbackAt.toISOString() : null,
      })),
    };
  });

  return { lessonDate, children };
}
