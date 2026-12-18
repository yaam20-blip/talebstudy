import { TRPCError } from "@trpc/server";
import {
  findConflictFreeSlot,
  validatePersonalScheduleWindow,
  type BusyTimeInterval,
} from "../shared/smart-assistant";
import { writeAuditLog } from "./audit-db";
import { getSchedulePreferences } from "./learning-planner-db";
import { formatDateInTimezone, type LearningUser } from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

/**
 * اقتراح موعد شخصي خالٍ من التعارض لمهمة مسندة للطالب دون المساس بالموعد الرسمي للمعلم.
 */
export async function suggestStudentReschedule(
  user: LearningUser,
  input: { taskId: string },
) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const taskRes = await pool.query<{
    id: string;
    schoolId: string;
    title: string;
    estimatedMinutes: number;
    dueAt: Date | null;
    status: string;
  }>(
    `SELECT st.id, st.school_id AS "schoolId", st.title,
            COALESCE(st.estimated_minutes, 30)::int AS "estimatedMinutes",
            st.due_at AS "dueAt",
            COALESCE(tp.status, 'not_started') AS status
     FROM task_assignments ta
     JOIN study_tasks st ON st.id = ta.task_id
     LEFT JOIN task_progress tp ON tp.task_id = st.id AND tp.student_id = ta.student_id
     WHERE ta.student_id = $1 AND st.id = $2
     LIMIT 1`,
    [studentId, input.taskId],
  );
  const task = taskRes.rows[0];
  if (!task) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا يمكنك إعادة جدولة مهمة غير مسندة إليك.",
    });
  }
  if (task.status === "completed") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "هذه المهمة مكتملة بالفعل ولا تحتاج إعادة جدولة.",
    });
  }

  const nowInfo = formatDateInTimezone();
  const [prefs, existingSchedules] = await Promise.all([
    getSchedulePreferences(user),
    pool.query<{
      taskId: string;
      plannedDate: string;
      plannedStartTime: string;
      plannedEndTime: string;
    }>(
      `SELECT task_id AS "taskId",
              planned_date::text AS "plannedDate",
              planned_start_time AS "plannedStartTime",
              planned_end_time AS "plannedEndTime"
       FROM student_task_schedules
       WHERE student_id = $1
         AND task_id <> $2
         AND planned_date >= $3::date
         AND planned_date <= ($3::date + INTERVAL '6 days')::date`,
      [studentId, task.id, nowInfo.dateStr],
    ),
  ]);

  const busyIntervals: BusyTimeInterval[] = existingSchedules.rows.map((r) => ({
    date: r.plannedDate,
    startTime: r.plannedStartTime,
    endTime: r.plannedEndTime,
  }));

  const [nowH, nowM] = nowInfo.hhmm.split(":").map(Number);
  const nowMinutes = (nowH || 0) * 60 + (nowM || 0);

  const suggestion = findConflictFreeSlot({
    taskId: task.id,
    durationMinutes: task.estimatedMinutes,
    todayKey: nowInfo.dateStr,
    preferences: prefs,
    busyIntervals,
    minStartMinuteToday: nowMinutes + 10,
    searchDays: 5,
  });

  return {
    taskId: task.id,
    taskTitle: task.title,
    officialDueAt: task.dueAt ? task.dueAt.toISOString() : null,
    suggestion,
  };
}

/**
 * حفظ موعد إعادة الجدولة الشخصي للطالب في student_task_schedules.
 * لا يعدّل أبداً study_tasks.due_at (الموعد الرسمي المعتمد من المعلم).
 */
export async function applyStudentReschedule(
  user: LearningUser,
  input: {
    taskId: string;
    plannedDate: string;
    plannedStartTime: string;
    plannedEndTime: string;
    status?: "rescheduled" | "deferred";
    reason?: string | null;
  },
) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const taskRes = await pool.query<{
    id: string;
    schoolId: string;
    dueAt: Date | null;
    status: string;
  }>(
    `SELECT st.id, st.school_id AS "schoolId", st.due_at AS "dueAt",
            COALESCE(tp.status, 'not_started') AS status
     FROM task_assignments ta
     JOIN study_tasks st ON st.id = ta.task_id
     LEFT JOIN task_progress tp ON tp.task_id = st.id AND tp.student_id = ta.student_id
     WHERE ta.student_id = $1 AND st.id = $2
     LIMIT 1`,
    [studentId, input.taskId],
  );
  const task = taskRes.rows[0];
  if (!task) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك صلاحية إعادة جدولة هذه المهمة.",
    });
  }
  if (task.status === "completed") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "لا يمكن إعادة جدولة مهمة مكتملة.",
    });
  }

  const [prefs, othersRes] = await Promise.all([
    getSchedulePreferences(user),
    pool.query<{ taskId: string; startTime: string; endTime: string }>(
      `SELECT task_id AS "taskId",
              planned_start_time AS "startTime",
              planned_end_time AS "endTime"
       FROM student_task_schedules
       WHERE student_id = $1 AND planned_date = $2::date`,
      [studentId, input.plannedDate],
    ),
  ]);

  const check = validatePersonalScheduleWindow({
    plannedDate: input.plannedDate,
    plannedStartTime: input.plannedStartTime,
    plannedEndTime: input.plannedEndTime,
    preferences: prefs,
    otherSchedulesOnDate: othersRes.rows,
    currentTaskId: task.id,
  });
  if (!check.ok) {
    throw new TRPCError({ code: "CONFLICT", message: check.message });
  }

  const nextStatus = input.status ?? "rescheduled";
  const saved = await pool.query<{
    id: string;
    taskId: string;
    plannedDate: string;
    plannedStartTime: string;
    plannedEndTime: string;
    status: "rescheduled" | "deferred";
    reason: string | null;
  }>(
    `INSERT INTO student_task_schedules (
       student_id, task_id, planned_date, planned_start_time, planned_end_time, status, reason, updated_at
     )
     VALUES ($1, $2, $3::date, $4, $5, $6, $7, now())
     ON CONFLICT (student_id, task_id) DO UPDATE SET
       planned_date = EXCLUDED.planned_date,
       planned_start_time = EXCLUDED.planned_start_time,
       planned_end_time = EXCLUDED.planned_end_time,
       status = EXCLUDED.status,
       reason = EXCLUDED.reason,
       updated_at = now()
     RETURNING id, task_id AS "taskId", planned_date::text AS "plannedDate",
               planned_start_time AS "plannedStartTime", planned_end_time AS "plannedEndTime",
               status, reason`,
    [
      studentId,
      task.id,
      input.plannedDate,
      input.plannedStartTime,
      input.plannedEndTime,
      nextStatus,
      input.reason?.trim() || null,
    ],
  );

  await writeAuditLog({
    schoolId: task.schoolId,
    actorOpenId: user.openId,
    actorUserId: studentId,
    action: "student.task_reschedule",
    targetType: "study_task",
    targetId: task.id,
    after: {
      plannedDate: input.plannedDate,
      plannedStartTime: input.plannedStartTime,
      plannedEndTime: input.plannedEndTime,
      status: nextStatus,
      officialDueAtPreserved: task.dueAt ? task.dueAt.toISOString() : null,
    },
  });

  return {
    ...saved.rows[0],
    officialDueAt: task.dueAt ? task.dueAt.toISOString() : null,
  };
}

/**
 * إلغاء إعادة الجدولة الشخصية للطالب والعودة للموعد الأصلي المعروض.
 */
export async function clearStudentReschedule(user: LearningUser, input: { taskId: string }) {
  const studentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  await pool.query(
    `DELETE FROM student_task_schedules WHERE student_id = $1 AND task_id = $2`,
    [studentId, input.taskId],
  );
  return { taskId: input.taskId, cleared: true as const };
}
