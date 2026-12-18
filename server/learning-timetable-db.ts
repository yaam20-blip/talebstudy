import { TRPCError } from "@trpc/server";
import type { HomeworkCategory, LessonStatus } from "../shared/learning";
import { writeAuditLog } from "./audit-db";
import {
  computeSlotRuntimeStatus,
  dayOfWeekFromDateStr,
  formatDateInTimezone,
  requireAdminInSchool,
  type LearningUser,
} from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships, type SchoolRole } from "./roles-db";

/* ============================================================================
 * 1. إدارة الجداول المدرسية (Admin) مع فحص تداخل الأوقات (P2-5)
 * ========================================================================== */

export async function upsertTimetableSlot(
  user: LearningUser,
  input: {
    schoolId: string;
    classId: string;
    subjectId: string;
    teacherOpenId: string;
    dayOfWeek: number;
    periodNumber: number;
    startTime: string;
    endTime: string;
    room?: string | null;
  },
) {
  const adminId = await requireAdminInSchool(user, input.schoolId);
  if (input.endTime <= input.startTime) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "وقت نهاية الحصة يجب أن يكون بعد وقت البداية." });
  }

  const pool = getNotificationPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const validClass = await client.query(
      `SELECT 1 FROM classes WHERE id = $1 AND school_id = $2 LIMIT 1`,
      [input.classId, input.schoolId],
    );
    if (!validClass.rows[0]) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "الصف لا يتبع المدرسة المحددة." });
    }

    const validSubject = await client.query(
      `SELECT 1 FROM subjects WHERE id = $1 AND school_id = $2 AND active = true LIMIT 1`,
      [input.subjectId, input.schoolId],
    );
    if (!validSubject.rows[0]) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "المادة غير نشطة أو لا تتبع المدرسة." });
    }

    const teacherRow = await client.query<{ id: string }>(
      `SELECT au.id
       FROM app_users au
       JOIN school_memberships sm ON sm.user_id = au.id
       WHERE au.open_id = $1 AND sm.school_id = $2 AND sm.role = 'teacher' AND sm.active = true
       LIMIT 1`,
      [input.teacherOpenId.trim(), input.schoolId],
    );
    const teacherId = teacherRow.rows[0]?.id;
    if (!teacherId) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "المعلم المحدد غير مسجل بعضوية فعالة في هذه المدرسة." });
    }

    // التحقق من عدم تعارض المعلم في نفس رقم الحصة أو تداخل زمني فعلي (start_time < new_end AND end_time > new_start).
    const teacherConflict = await client.query<{
      className: string;
      periodNumber: number;
      startTime: string;
      endTime: string;
    }>(
      `SELECT c.name AS "className",
              ts.period_number AS "periodNumber",
              ts.start_time AS "startTime",
              ts.end_time AS "endTime"
       FROM timetable_slots ts
       JOIN classes c ON c.id = ts.class_id
       WHERE ts.teacher_id = $1
         AND ts.day_of_week = $2
         AND ts.active = true
         AND NOT (ts.class_id = $4 AND ts.period_number = $3)
         AND (
           ts.period_number = $3
           OR (ts.start_time < $6 AND ts.end_time > $5)
         )
       LIMIT 1`,
      [teacherId, input.dayOfWeek, input.periodNumber, input.classId, input.startTime, input.endTime],
    );
    if (teacherConflict.rows[0]) {
      const c = teacherConflict.rows[0];
      throw new TRPCError({
        code: "CONFLICT",
        message: `المعلم لديه حصة متعارضة مع الصف «${c.className}» (الحصة ${c.periodNumber}: ${c.startTime} - ${c.endTime}).`,
      });
    }

    // التحقق من عدم تداخل أوقات حصة جديدة مع حصة أخرى لنفس الصف في نفس اليوم.
    const classTimeConflict = await client.query<{
      periodNumber: number;
      startTime: string;
      endTime: string;
    }>(
      `SELECT period_number AS "periodNumber",
              start_time AS "startTime",
              end_time AS "endTime"
       FROM timetable_slots
       WHERE class_id = $1
         AND day_of_week = $2
         AND active = true
         AND period_number <> $3
         AND start_time < $5
         AND end_time > $4
       LIMIT 1`,
      [input.classId, input.dayOfWeek, input.periodNumber, input.startTime, input.endTime],
    );
    if (classTimeConflict.rows[0]) {
      const c = classTimeConflict.rows[0];
      throw new TRPCError({
        code: "CONFLICT",
        message: `توقيت الحصة يتداخل مع الحصة رقم ${c.periodNumber} لنفس الصف (${c.startTime} - ${c.endTime}).`,
      });
    }

    // استبدال الحصة السابقة لنفس الصف واليوم ورقم الحصة إن وُجدت.
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM timetable_slots
       WHERE class_id = $1 AND day_of_week = $2 AND period_number = $3 AND active = true
       LIMIT 1`,
      [input.classId, input.dayOfWeek, input.periodNumber],
    );

    let slotRow;
    if (existing.rows[0]) {
      const updated = await client.query(
        `UPDATE timetable_slots
         SET subject_id = $2, teacher_id = $3, start_time = $4, end_time = $5, room = $6
         WHERE id = $1
         RETURNING id, school_id AS "schoolId", class_id AS "classId", subject_id AS "subjectId",
                   teacher_id AS "teacherId", day_of_week AS "dayOfWeek", period_number AS "periodNumber",
                   start_time AS "startTime", end_time AS "endTime", room, active`,
        [existing.rows[0].id, input.subjectId, teacherId, input.startTime, input.endTime, input.room?.trim() || null],
      );
      slotRow = updated.rows[0];
    } else {
      const inserted = await client.query(
        `INSERT INTO timetable_slots (school_id, class_id, subject_id, teacher_id, day_of_week, period_number, start_time, end_time, room)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, school_id AS "schoolId", class_id AS "classId", subject_id AS "subjectId",
                   teacher_id AS "teacherId", day_of_week AS "dayOfWeek", period_number AS "periodNumber",
                   start_time AS "startTime", end_time AS "endTime", room, active`,
        [
          input.schoolId,
          input.classId,
          input.subjectId,
          teacherId,
          input.dayOfWeek,
          input.periodNumber,
          input.startTime,
          input.endTime,
          input.room?.trim() || null,
        ],
      );
      slotRow = inserted.rows[0];
    }

    // ضمان ربط تكليف التدريس للمعلم تلقائيًا مع الصف والمادة.
    await client.query(
      `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active)
       VALUES ($1, $2, $3, true)
       ON CONFLICT (teacher_id, class_id, subject_id) DO UPDATE SET active = true`,
      [teacherId, input.classId, input.subjectId],
    );

    await writeAuditLog(
      {
        schoolId: input.schoolId,
        actorOpenId: user.openId,
        actorUserId: adminId,
        action: "timetable.slot.upsert",
        targetType: "timetable_slot",
        targetId: slotRow.id as string,
        after: {
          classId: input.classId,
          subjectId: input.subjectId,
          teacherOpenId: input.teacherOpenId,
          dayOfWeek: input.dayOfWeek,
          periodNumber: input.periodNumber,
        },
      },
      client,
    );

    await client.query("COMMIT");
    return slotRow;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteTimetableSlot(user: LearningUser, input: { schoolId: string; slotId: string }) {
  const adminId = await requireAdminInSchool(user, input.schoolId);
  const result = await getNotificationPool().query<{ id: string }>(
    `UPDATE timetable_slots SET active = false
     WHERE id = $1 AND school_id = $2 AND active = true
     RETURNING id`,
    [input.slotId, input.schoolId],
  );
  if (!result.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "الحصة غير موجودة في الجدول." });
  }
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: adminId,
    action: "timetable.slot.delete",
    targetType: "timetable_slot",
    targetId: input.slotId,
  });
  return { deleted: true as const };
}

export async function listSchoolTimetable(
  user: LearningUser,
  input: { schoolId: string; classId?: string; dayOfWeek?: number },
) {
  await requireAdminInSchool(user, input.schoolId);
  const result = await getNotificationPool().query(
    `SELECT ts.id, ts.school_id AS "schoolId", ts.class_id AS "classId",
            c.name AS "className", c.grade, c.section, c.semester,
            ts.subject_id AS "subjectId", s.name AS "subjectName", s.color AS "subjectColor",
            ts.teacher_id AS "teacherId", t.open_id AS "teacherOpenId", COALESCE(t.name, t.open_id) AS "teacherName",
            ts.day_of_week AS "dayOfWeek", ts.period_number AS "periodNumber",
            ts.start_time AS "startTime", ts.end_time AS "endTime", ts.room
     FROM timetable_slots ts
     JOIN classes c ON c.id = ts.class_id
     JOIN subjects s ON s.id = ts.subject_id
     JOIN app_users t ON t.id = ts.teacher_id
     WHERE ts.school_id = $1
       AND ts.active = true
       AND ($2::uuid IS NULL OR ts.class_id = $2)
       AND ($3::smallint IS NULL OR ts.day_of_week = $3)
     ORDER BY ts.day_of_week, ts.period_number, c.name`,
    [input.schoolId, input.classId ?? null, input.dayOfWeek ?? null],
  );
  return result.rows;
}

/* ============================================================================
 * 2. جدول الحصص اليومي حسب الدور (الطالب / المعلم / ولي الأمر / الإدارة)
 * ========================================================================== */

export type TimetableDaySlot = {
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
  lessonDate: string;
  lessonRecordId: string | null;
  status: LessonStatus;
  executionState: "not_taught" | "partially_taught" | "fully_taught" | "needs_continuation";
  teacherNotes: string | null;
  attachmentUrl: string | null;
  isCurrentPeriod: boolean;
  isNextPeriod: boolean;
  unitNumber: string | null;
  unitName: string | null;
  lessonNumber: string | null;
  lessonTitle: string | null;
  lessonTopic: string | null;
  pagesRef: string | null;
  keyPoints: string[];
  homeworkInstructions: string | null;
  homeworkCategory: HomeworkCategory;
  homeworkPriority: string;
  homeworkEstimatedMinutes: number;
  approvedAt: string | null;
  generatedTaskId: string | null;
  studentId?: string | null;
  studentName?: string | null;
};

export async function getTodayTimetable(
  user: LearningUser,
  input?: {
    date?: string;
    dayOfWeek?: number;
    schoolId?: string;
    asRole?: SchoolRole;
    studentId?: string;
  },
): Promise<{
  lessonDate: string;
  dayOfWeek: number;
  todayDate: string;
  todayDayOfWeek: number;
  slots: TimetableDaySlot[];
}> {
  const appUserId = await ensureNotificationUser(user);
  const memberships = await getRoleMemberships(user);
  const allowedSchoolIds = new Set(memberships.map((m) => m.schoolId));
  if (input?.schoolId && !allowedSchoolIds.has(input.schoolId)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية الوصول إلى هذه المدرسة." });
  }

  const nowInfo = formatDateInTimezone();
  let lessonDate = input?.date ?? nowInfo.dateStr;
  let dayOfWeek = input?.dayOfWeek ?? dayOfWeekFromDateStr(lessonDate);

  // إذا اختار المستخدم يوماً من أيام الأسبوع دون تحديد تاريخ، نحسب تاريخ ذلك اليوم في الأسبوع الحالي.
  if (input?.dayOfWeek !== undefined && !input?.date) {
    const deltaDays = input.dayOfWeek - nowInfo.dayOfWeek;
    const [y, m, d] = nowInfo.dateStr.split("-").map(Number);
    const target = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + deltaDays));
    lessonDate = target.toISOString().slice(0, 10);
    dayOfWeek = input.dayOfWeek;
  }

  const scopedMemberships = input?.schoolId
    ? memberships.filter((m) => m.schoolId === input.schoolId)
    : memberships;
  const schoolIds = Array.from(new Set(scopedMemberships.map((m) => m.schoolId)));
  if (!schoolIds.length) {
    return {
      lessonDate,
      dayOfWeek,
      todayDate: nowInfo.dateStr,
      todayDayOfWeek: nowInfo.dayOfWeek,
      slots: [],
    };
  }

  const roles = new Set(scopedMemberships.map((m) => m.role));
  const effectiveRole: SchoolRole =
    input?.asRole && roles.has(input.asRole)
      ? input.asRole
      : roles.has("student")
        ? "student"
        : roles.has("parent")
          ? "parent"
          : roles.has("teacher")
            ? "teacher"
            : "school_admin";

  const baseSelect = `
    SELECT ts.id AS "slotId", ts.school_id AS "schoolId", ts.class_id AS "classId",
           c.name AS "className", c.grade, c.section, c.semester,
           ts.subject_id AS "subjectId", s.name AS "subjectName", s.color AS "subjectColor",
           ts.teacher_id AS "teacherId", COALESCE(t.name, t.open_id) AS "teacherName",
           ts.day_of_week AS "dayOfWeek", ts.period_number AS "periodNumber",
           ts.start_time AS "startTime", ts.end_time AS "endTime", ts.room,
           lr.id AS "lessonRecordId", lr.status AS "explicitStatus",
           COALESCE(lr.execution_state, CASE WHEN lr.approved_at IS NOT NULL THEN 'fully_taught' ELSE 'not_taught' END) AS "executionState",
           lr.teacher_notes AS "teacherNotes",
           lr.attachment_url AS "attachmentUrl",
           lr.unit_number AS "unitNumber", lr.unit_name AS "unitName",
           lr.lesson_number AS "lessonNumber", lr.lesson_title AS "lessonTitle",
           lr.lesson_topic AS "lessonTopic", lr.pages_ref AS "pagesRef",
           lr.key_points AS "keyPoints", lr.homework_instructions AS "homeworkInstructions",
           COALESCE(lr.homework_category, 'مراجعة درس') AS "homeworkCategory",
           COALESCE(lr.homework_priority, 'متوسطة') AS "homeworkPriority",
           COALESCE(lr.homework_estimated_minutes, 30) AS "homeworkEstimatedMinutes",
           lr.approved_at AS "approvedAt",
           st.id AS "generatedTaskId"`;

  let rows: any[] = [];
  const pool = getNotificationPool();

  if (effectiveRole === "student") {
    const res = await pool.query(
      `${baseSelect}
       FROM class_members cm
       JOIN classes c ON c.id = cm.class_id
       JOIN timetable_slots ts ON ts.class_id = cm.class_id AND ts.active = true
       JOIN subjects s ON s.id = ts.subject_id
       JOIN app_users t ON t.id = ts.teacher_id
       LEFT JOIN lesson_records lr ON lr.slot_id = ts.id AND lr.lesson_date = $3::date
       LEFT JOIN study_tasks st ON st.lesson_record_id = lr.id AND st.review_cycle_day IS NULL
       WHERE cm.student_id = $1
         AND ts.school_id = ANY($2::uuid[])
         AND ts.day_of_week = $4
       ORDER BY ts.period_number`,
      [appUserId, schoolIds, lessonDate, dayOfWeek],
    );
    rows = res.rows;
  } else if (effectiveRole === "teacher") {
    const res = await pool.query(
      `${baseSelect}
       FROM timetable_slots ts
       JOIN classes c ON c.id = ts.class_id
       JOIN subjects s ON s.id = ts.subject_id
       JOIN app_users t ON t.id = ts.teacher_id
       LEFT JOIN lesson_records lr ON lr.slot_id = ts.id AND lr.lesson_date = $3::date
       LEFT JOIN study_tasks st ON st.lesson_record_id = lr.id AND st.review_cycle_day IS NULL
       WHERE ts.teacher_id = $1
         AND ts.school_id = ANY($2::uuid[])
         AND ts.active = true
         AND ts.day_of_week = $4
       ORDER BY ts.period_number`,
      [appUserId, schoolIds, lessonDate, dayOfWeek],
    );
    rows = res.rows;
  } else if (effectiveRole === "parent") {
    const res = await pool.query(
      `${baseSelect}, cm.student_id AS "studentId", COALESCE(stu.name, stu.open_id) AS "studentName"
       FROM parent_student_links psl
       JOIN app_users stu ON stu.id = psl.student_id
       JOIN class_members cm ON cm.student_id = psl.student_id
       JOIN classes c ON c.id = cm.class_id
       JOIN timetable_slots ts ON ts.class_id = cm.class_id AND ts.active = true
       JOIN subjects s ON s.id = ts.subject_id
       JOIN app_users t ON t.id = ts.teacher_id
       LEFT JOIN lesson_records lr ON lr.slot_id = ts.id AND lr.lesson_date = $3::date
       LEFT JOIN study_tasks st ON st.lesson_record_id = lr.id AND st.review_cycle_day IS NULL
       WHERE psl.parent_id = $1
         AND ts.school_id = ANY($2::uuid[])
         AND ts.day_of_week = $4
         AND ($5::uuid IS NULL OR cm.student_id = $5)
       ORDER BY stu.name NULLS LAST, ts.period_number`,
      [appUserId, schoolIds, lessonDate, dayOfWeek, input?.studentId ?? null],
    );
    rows = res.rows;
  } else {
    const res = await pool.query(
      `${baseSelect}
       FROM timetable_slots ts
       JOIN classes c ON c.id = ts.class_id
       JOIN subjects s ON s.id = ts.subject_id
       JOIN app_users t ON t.id = ts.teacher_id
       LEFT JOIN lesson_records lr ON lr.slot_id = ts.id AND lr.lesson_date = $2::date
       LEFT JOIN study_tasks st ON st.lesson_record_id = lr.id AND st.review_cycle_day IS NULL
       WHERE ts.school_id = ANY($1::uuid[])
         AND ts.active = true
         AND ts.day_of_week = $3
       ORDER BY c.name, ts.period_number`,
      [schoolIds, lessonDate, dayOfWeek],
    );
    rows = res.rows;
  }

  const isToday = lessonDate === nowInfo.dateStr;
  let nextAssigned = false;

  const slots: TimetableDaySlot[] = rows.map((row) => {
    const runtime = computeSlotRuntimeStatus(
      (row.explicitStatus as LessonStatus | null) ?? null,
      row.startTime as string,
      row.endTime as string,
      isToday,
      nowInfo.hhmm,
    );
    let isNextPeriod = false;
    if (isToday && !runtime.isCurrent && runtime.status === "not_started" && !nextAssigned && row.startTime >= nowInfo.hhmm) {
      isNextPeriod = true;
      nextAssigned = true;
    }

    return {
      slotId: row.slotId,
      schoolId: row.schoolId,
      classId: row.classId,
      className: row.className,
      grade: row.grade ?? null,
      section: row.section ?? null,
      semester: row.semester ?? null,
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      subjectColor: row.subjectColor ?? null,
      teacherId: row.teacherId,
      teacherName: row.teacherName,
      dayOfWeek: Number(row.dayOfWeek),
      periodNumber: Number(row.periodNumber),
      startTime: row.startTime,
      endTime: row.endTime,
      room: row.room ?? null,
      lessonDate,
      lessonRecordId: row.lessonRecordId ?? null,
      status: runtime.status,
      executionState: (row.executionState as TimetableDaySlot["executionState"]) ?? "not_taught",
      teacherNotes: row.teacherNotes ?? null,
      attachmentUrl: row.attachmentUrl ?? null,
      isCurrentPeriod: runtime.isCurrent,
      isNextPeriod,
      unitNumber: row.unitNumber ?? null,
      unitName: row.unitName ?? null,
      lessonNumber: row.lessonNumber ?? null,
      lessonTitle: row.lessonTitle ?? null,
      lessonTopic: row.lessonTopic ?? null,
      pagesRef: row.pagesRef ?? null,
      keyPoints: Array.isArray(row.keyPoints) ? row.keyPoints : [],
      homeworkInstructions: row.homeworkInstructions ?? null,
      homeworkCategory: (row.homeworkCategory as HomeworkCategory) ?? "مراجعة درس",
      homeworkPriority: row.homeworkPriority ?? "متوسطة",
      homeworkEstimatedMinutes: Number(row.homeworkEstimatedMinutes ?? 30),
      approvedAt: row.approvedAt ? new Date(row.approvedAt).toISOString() : null,
      generatedTaskId: row.generatedTaskId ?? null,
      studentId: row.studentId ?? null,
      studentName: row.studentName ?? null,
    };
  });

  return {
    lessonDate,
    dayOfWeek,
    todayDate: nowInfo.dateStr,
    todayDayOfWeek: nowInfo.dayOfWeek,
    slots,
  };
}
