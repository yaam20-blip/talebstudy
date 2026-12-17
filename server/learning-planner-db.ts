import { TRPCError } from "@trpc/server";
import {
  buildSmartDailyPlan,
  DEFAULT_STUDY_ROUTINE,
  type SchedulableTask,
  type SmartDailyStudyPlan,
  type StudyRoutinePreferences,
} from "../shared/smart-scheduler";
import { formatDateInTimezone, TIME_ZONE, type LearningUser } from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

/* ============================================================================
 * 8. محرك الجدولة اليومية الذكية وتفضيلات روتين الطالب (Phase 11)
 * ========================================================================== */

async function readUserRoutinePreferences(userId: string): Promise<StudyRoutinePreferences> {
  const res = await getNotificationPool().query<StudyRoutinePreferences>(
    `SELECT COALESCE(school_end_time, '13:30') AS "schoolEndTime",
            COALESCE(lunch_rest_minutes, 60)::int AS "lunchRestMinutes",
            COALESCE(sleep_time, '21:30') AS "sleepTime",
            COALESCE(evening_break_start, '18:00') AS "eveningBreakStart",
            COALESCE(evening_break_minutes, 60)::int AS "eveningBreakMinutes",
            COALESCE(max_session_minutes, 50)::int AS "maxSessionMinutes",
            COALESCE(short_break_minutes, 15)::int AS "shortBreakMinutes",
            COALESCE(max_daily_study_minutes, 225)::int AS "maxDailyStudyMinutes"
     FROM app_users
     WHERE id = $1
     LIMIT 1`,
    [userId],
  );
  return res.rows[0] ?? DEFAULT_STUDY_ROUTINE;
}

export async function getSchedulePreferences(user: LearningUser): Promise<StudyRoutinePreferences> {
  const userId = await ensureNotificationUser(user);
  return readUserRoutinePreferences(userId);
}

export async function updateSchedulePreferences(
  user: LearningUser,
  input: Partial<StudyRoutinePreferences>,
): Promise<StudyRoutinePreferences> {
  const userId = await ensureNotificationUser(user);
  const current = await readUserRoutinePreferences(userId);
  const next: StudyRoutinePreferences = {
    schoolEndTime: input.schoolEndTime ?? current.schoolEndTime,
    lunchRestMinutes: input.lunchRestMinutes ?? current.lunchRestMinutes,
    sleepTime: input.sleepTime ?? current.sleepTime,
    eveningBreakStart: input.eveningBreakStart ?? current.eveningBreakStart,
    eveningBreakMinutes: input.eveningBreakMinutes ?? current.eveningBreakMinutes,
    maxSessionMinutes: Math.min(60, Math.max(20, input.maxSessionMinutes ?? current.maxSessionMinutes)),
    shortBreakMinutes: Math.min(30, Math.max(5, input.shortBreakMinutes ?? current.shortBreakMinutes)),
    maxDailyStudyMinutes: Math.min(360, Math.max(30, input.maxDailyStudyMinutes ?? current.maxDailyStudyMinutes)),
  };

  const res = await getNotificationPool().query<StudyRoutinePreferences>(
    `UPDATE app_users
     SET school_end_time = $2,
         lunch_rest_minutes = $3,
         sleep_time = $4,
         evening_break_start = $5,
         evening_break_minutes = $6,
         max_session_minutes = $7,
         short_break_minutes = $8,
         max_daily_study_minutes = $9,
         updated_at = now()
     WHERE id = $1
     RETURNING school_end_time AS "schoolEndTime",
               lunch_rest_minutes::int AS "lunchRestMinutes",
               sleep_time AS "sleepTime",
               evening_break_start AS "eveningBreakStart",
               evening_break_minutes::int AS "eveningBreakMinutes",
               max_session_minutes::int AS "maxSessionMinutes",
               short_break_minutes::int AS "shortBreakMinutes",
               max_daily_study_minutes::int AS "maxDailyStudyMinutes"`,
    [
      userId,
      next.schoolEndTime,
      next.lunchRestMinutes,
      next.sleepTime,
      next.eveningBreakStart,
      next.eveningBreakMinutes,
      next.maxSessionMinutes,
      next.shortBreakMinutes,
      next.maxDailyStudyMinutes,
    ],
  );
  return res.rows[0] ?? next;
}

export async function getSmartDailyStudyPlan(
  user: LearningUser,
  input?: { date?: string; studentId?: string },
): Promise<SmartDailyStudyPlan> {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const targetDate = input?.date ?? formatDateInTimezone().dateStr;

  let targetStudentId = actorId;
  if (input?.studentId && input.studentId !== actorId) {
    const linked = await pool.query(
      `SELECT 1 FROM parent_student_links WHERE parent_id = $1 AND student_id = $2 LIMIT 1`,
      [actorId, input.studentId],
    );
    if (!linked.rows[0]) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض خطة هذا الطالب." });
    }
    targetStudentId = input.studentId;
  }

  const [prefs, tasksRes] = await Promise.all([
    readUserRoutinePreferences(targetStudentId),
    pool.query<{
      id: string;
      title: string;
      subjectName: string;
      subjectColor: string | null;
      category: string;
      lessonTopic: string | null;
      priority: string;
      estimatedMinutes: number;
      minutesSpent: number;
      dueAt: Date | null;
      isOverdue: boolean;
      isTodayLesson: boolean;
      reviewCycleDay: number | null;
      status: "not_started" | "in_progress" | "completed";
    }>(
      `SELECT st.id, st.title,
              COALESCE(s.name, 'عام') AS "subjectName",
              s.color AS "subjectColor",
              COALESCE(st.category, 'واجب مدرسي') AS category,
              st.lesson_topic AS "lessonTopic",
              COALESCE(st.priority, 'متوسطة') AS priority,
              COALESCE(st.estimated_minutes, 30)::int AS "estimatedMinutes",
              COALESCE(tp.minutes_spent, 0)::int AS "minutesSpent",
              st.due_at AS "dueAt",
              (COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now()) AS "isOverdue",
              (lr.lesson_date = $2::date AND st.review_cycle_day IS NULL) AS "isTodayLesson",
              st.review_cycle_day AS "reviewCycleDay",
              COALESCE(tp.status, 'not_started') AS status
       FROM task_assignments ta
       JOIN study_tasks st ON st.id = ta.task_id
       LEFT JOIN subjects s ON s.id = st.subject_id
       LEFT JOIN lesson_records lr ON lr.id = st.lesson_record_id
       LEFT JOIN task_progress tp ON tp.task_id = st.id AND tp.student_id = ta.student_id
       WHERE ta.student_id = $1
         AND COALESCE(tp.status, 'not_started') <> 'completed'
         AND (st.due_at IS NULL OR (st.due_at AT TIME ZONE $3)::date <= ($2::date + INTERVAL '3 days')::date OR lr.lesson_date = $2::date)
       ORDER BY st.due_at NULLS LAST, st.created_at DESC
       LIMIT 60`,
      [targetStudentId, targetDate, TIME_ZONE],
    ),
  ]);

  const schedulable: SchedulableTask[] = tasksRes.rows.map((r) => ({
    ...r,
    dueAt: r.dueAt ? r.dueAt.toISOString() : null,
    isTodayLesson: Boolean(r.isTodayLesson),
  }));

  return buildSmartDailyPlan(schedulable, prefs, targetDate);
}
