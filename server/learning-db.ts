import { TRPCError } from "@trpc/server";
import {
  buildLessonReviewActivities,
  mapCategoryToLegacyTaskType,
  type HomeworkCategory,
  type LessonStatus,
  type ReviewActivityType,
} from "../shared/learning";
import {
  buildSmartDailyPlan,
  DEFAULT_STUDY_ROUTINE,
  type SchedulableTask,
  type SmartDailyStudyPlan,
  type StudyRoutinePreferences,
} from "../shared/smart-scheduler";
import { writeAuditLog } from "./audit-db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships, type SchoolRole } from "./roles-db";

export type LearningUser = { openId: string; name?: string | null; email?: string | null };

const TIME_ZONE = process.env.APP_TIMEZONE || "Asia/Riyadh";

function formatDateInTimezone(date: Date = new Date()): { dateStr: string; dayOfWeek: number; hhmm: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    weekday: "short",
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const dateStr = `${get("year")}-${get("month")}-${get("day")}`;
  const hhmm = `${get("hour").padStart(2, "0")}:${get("minute").padStart(2, "0")}`;
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const dayOfWeek = weekdayMap[get("weekday")] ?? date.getDay();
  return { dateStr, dayOfWeek, hhmm };
}

function dayOfWeekFromDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).getUTCDay();
}

function computeSlotRuntimeStatus(
  explicitStatus: LessonStatus | null,
  startTime: string,
  endTime: string,
  isToday: boolean,
  nowHHMM: string,
): { status: LessonStatus; isCurrent: boolean } {
  if (explicitStatus === "cancelled") return { status: "cancelled", isCurrent: false };
  if (explicitStatus === "completed") return { status: "completed", isCurrent: false };
  if (explicitStatus === "in_progress") return { status: "in_progress", isCurrent: true };
  if (!isToday) return { status: "not_started", isCurrent: false };
  if (nowHHMM >= startTime && nowHHMM < endTime) {
    return { status: "in_progress", isCurrent: true };
  }
  return { status: "not_started", isCurrent: false };
}

async function requireAdminInSchool(user: LearningUser, schoolId: string): Promise<string> {
  const appUserId = await ensureNotificationUser(user);
  const res = await getNotificationPool().query(
    `SELECT 1 FROM school_memberships
     WHERE user_id = $1 AND school_id = $2 AND role = 'school_admin' AND active = true
     LIMIT 1`,
    [appUserId, schoolId],
  );
  if (!res.rows[0]) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إدارة جداول هذه المدرسة." });
  }
  return appUserId;
}

/* ============================================================================
 * 1. إدارة الجداول المدرسية (Admin)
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

    // التحقق من عدم تعارض المعلم مع صف آخر في نفس اليوم ورقم الحصة.
    const teacherConflict = await client.query<{ className: string }>(
      `SELECT c.name AS "className"
       FROM timetable_slots ts
       JOIN classes c ON c.id = ts.class_id
       WHERE ts.teacher_id = $1 AND ts.day_of_week = $2 AND ts.period_number = $3
         AND ts.active = true AND ts.class_id <> $4
       LIMIT 1`,
      [teacherId, input.dayOfWeek, input.periodNumber, input.classId],
    );
    if (teacherConflict.rows[0]) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `المعلم لديه حصة أخرى في نفس التوقيت مع الصف «${teacherConflict.rows[0].className}».`,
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
  isCurrentPeriod: boolean;
  isNextPeriod: boolean;
  unitName: string | null;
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
           lr.unit_name AS "unitName", lr.lesson_title AS "lessonTitle",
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
      isCurrentPeriod: runtime.isCurrent,
      isNextPeriod,
      unitName: row.unitName ?? null,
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

/* ============================================================================
 * 3. تسجيل الدرس واعتماده -> إنشاء المهمة المنزلية + الأنشطة + المراجعة التراكمية
 * ========================================================================== */

export async function recordAndApproveLesson(
  user: LearningUser,
  input: {
    slotId: string;
    lessonDate?: string;
    status?: LessonStatus;
    unitName?: string | null;
    lessonTitle: string;
    lessonTopic: string;
    pagesRef?: string | null;
    keyPoints?: string[];
    homeworkInstructions?: string | null;
    homeworkCategory?: HomeworkCategory;
    homeworkPriority?: "عالية" | "متوسطة" | "منخفضة";
    homeworkEstimatedMinutes?: number;
    homeworkDueAt?: Date | null;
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
  const nextStatus: LessonStatus = input.approve ? "completed" : input.status ?? "in_progress";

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

    const defaultDueAt =
      input.homeworkDueAt ??
      new Date(Date.now() + 24 * 60 * 60_000);
    const instructions =
      input.homeworkInstructions?.trim() ||
      `مراجعة درس «${input.lessonTitle.trim()}» (${input.lessonTopic.trim()})${input.pagesRef?.trim() ? ` — الصفحات: ${input.pagesRef.trim()}` : ""} وحفظ المصطلحات الأساسية وحل أسئلة المراجعة.`;

    const recordRes = await client.query<{
      id: string;
      approvedAt: Date | null;
    }>(
      `INSERT INTO lesson_records (
         school_id, slot_id, class_id, subject_id, teacher_id, lesson_date,
         status, unit_name, lesson_title, lesson_topic, pages_ref, key_points,
         homework_instructions, homework_category, homework_priority,
         homework_estimated_minutes, homework_due_at, approved_at, updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6::date,
         $7, $8, $9, $10, $11, $12::jsonb,
         $13, $14, $15,
         $16, $17, CASE WHEN $18::boolean THEN now() ELSE NULL END, now()
       )
       ON CONFLICT (slot_id, lesson_date) DO UPDATE SET
         status = EXCLUDED.status,
         unit_name = EXCLUDED.unit_name,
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
           WHEN $18::boolean THEN COALESCE(lesson_records.approved_at, now())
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
        input.unitName?.trim() || null,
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
               unit_name = $7,
               pages_ref = $8,
               due_at = $9,
               estimated_minutes = $10,
               priority = $11,
               updated_at = now()
           WHERE id = $1`,
          [
            primaryTaskId,
            taskTitle,
            legacyType,
            homeworkCategory,
            instructions,
            input.lessonTopic.trim(),
            input.unitName?.trim() || null,
            input.pagesRef?.trim() || null,
            defaultDueAt,
            homeworkEstimatedMinutes,
            homeworkPriority,
          ],
        );
      } else {
        const insertedTask = await client.query<{ id: string }>(
          `INSERT INTO study_tasks (
             school_id, class_id, subject_id, created_by, title, type, category,
             description, lesson_record_id, lesson_topic, unit_name, pages_ref,
             review_cycle_day, due_at, estimated_minutes, priority
           )
           VALUES ($1, $2, $3, $4, $5, $6::task_type, $7, $8, $9, $10, $11, $12, NULL, $13, $14, $15)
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
            input.unitName?.trim() || null,
            input.pagesRef?.trim() || null,
            defaultDueAt,
            homeworkEstimatedMinutes,
            homeworkPriority,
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
               SET title = $2, description = $3, lesson_topic = $4, unit_name = $5, pages_ref = $6, due_at = $7, estimated_minutes = $8, updated_at = now()
               WHERE id = $1`,
              [
                cycleTaskId,
                cycleTitle,
                cycleDesc,
                input.lessonTopic.trim(),
                input.unitName?.trim() || null,
                input.pagesRef?.trim() || null,
                cycleDue,
                step.minutes,
              ],
            );
          } else {
            const insertedCycle = await client.query<{ id: string }>(
              `INSERT INTO study_tasks (
                 school_id, class_id, subject_id, created_by, title, type, category,
                 description, lesson_record_id, lesson_topic, unit_name, pages_ref,
                 review_cycle_day, due_at, estimated_minutes, priority
               )
               VALUES ($1, $2, $3, $4, $5, 'درس'::task_type, 'مراجعة درس', $6, $7, $8, $9, $10, $11, $12, $13, 'متوسطة')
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
                input.unitName?.trim() || null,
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
    // التحقق أن المستخدم إما طالب في نفس الصف أو ولي أمر لطالب في نفس الصف.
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

export function normalizeSafeAttachmentUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.length > 1000) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "رابط المرفق طويل جدًا." });
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "رابط المرفق يجب أن يبدأ بـ https:// أو http:// فقط." });
    }
    return parsed.toString();
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    throw new TRPCError({ code: "BAD_REQUEST", message: "صيغة رابط المرفق غير صالحة." });
  }
}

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
    subjectName: string | null;
    className: string | null;
  }>(
    `SELECT st.id, st.school_id AS "schoolId", st.created_by AS "createdBy",
            st.title, st.category, st.lesson_topic AS "lessonTopic",
            st.due_at AS "dueAt", st.estimated_minutes AS "estimatedMinutes",
            s.name AS "subjectName", c.name AS "className"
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
  }>(
    `SELECT ta.student_id AS "studentId", au.open_id AS "studentOpenId",
            COALESCE(au.name, au.open_id) AS "studentName",
            COALESCE(tp.status, 'not_started') AS status,
            COALESCE(tp.minutes_spent, 0)::int AS "minutesSpent",
            tp.completed_at AS "completedAt",
            tp.attachment_url AS "attachmentUrl",
            tp.teacher_feedback AS "teacherFeedback"
     FROM task_assignments ta
     JOIN app_users au ON au.id = ta.student_id
     LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
     WHERE ta.task_id = $1
     ORDER BY COALESCE(tp.status, 'not_started'), au.name NULLS LAST`,
    [input.taskId],
  );

  const students = studentsRes.rows.map((s) => ({
    ...s,
    completedAt: s.completedAt ? s.completedAt.toISOString() : null,
  }));

  const completedCount = students.filter((s) => s.status === "completed").length;
  const inProgressCount = students.filter((s) => s.status === "in_progress").length;
  const notStartedCount = students.filter((s) => s.status === "not_started").length;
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
      completionRate: students.length ? Math.round((completedCount / students.length) * 100) : 0,
      totalStudyMinutes,
    },
    students,
  };
}

export async function addTeacherFeedback(
  user: LearningUser,
  input: { taskId: string; studentId: string; feedback: string },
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
  const updated = await pool.query(
    `INSERT INTO task_progress (task_id, student_id, status, teacher_feedback, feedback_at, updated_at)
     VALUES ($1, $2, 'not_started', $3, now(), now())
     ON CONFLICT (task_id, student_id) DO UPDATE SET
       teacher_feedback = EXCLUDED.teacher_feedback,
       feedback_at = now(),
       updated_at = now()
     RETURNING task_id AS "taskId", student_id AS "studentId", teacher_feedback AS "teacherFeedback", feedback_at AS "feedbackAt"`,
    [input.taskId, input.studentId, trimmed],
  );

  await pool.query(
    `INSERT INTO notification_events (recipient_id, type, title, body, data, status)
     VALUES ($1, 'teacher-feedback', $2, $3, $4::jsonb, 'sent')`,
    [
      input.studentId,
      `ملاحظة جديدة من المعلم على «${task.title}»`,
      trimmed,
      JSON.stringify({ taskId: input.taskId }),
    ],
  );

  return updated.rows[0];
}

/* ============================================================================
 * 7. لوحة متابعة ولي الأمر وتنبيهات المهام المتأخرة
 * ========================================================================== */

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

  const children = [];
  for (const child of childrenRes.rows) {
    const [studyRes, tasksRes, lessonsRes] = await Promise.all([
      pool.query<{ studiedMinutesToday: number }>(
        `SELECT COALESCE(SUM(duration_minutes), 0)::int AS "studiedMinutesToday"
         FROM study_sessions
         WHERE student_id = $1 AND (started_at AT TIME ZONE $2)::date = $3::date`,
        [child.studentId, TIME_ZONE, lessonDate],
      ),
      pool.query<{
        taskId: string;
        title: string;
        category: string;
        subjectName: string;
        status: "not_started" | "in_progress" | "completed";
        minutesSpent: number;
        dueAt: Date | null;
        isOverdue: boolean;
      }>(
        `SELECT st.id AS "taskId", st.title, st.category,
                COALESCE(s.name, 'عام') AS "subjectName",
                COALESCE(tp.status, 'not_started') AS status,
                COALESCE(tp.minutes_spent, 0)::int AS "minutesSpent",
                st.due_at AS "dueAt",
                (COALESCE(tp.status, 'not_started') <> 'completed' AND st.due_at IS NOT NULL AND st.due_at < now()) AS "isOverdue"
         FROM task_assignments ta
         JOIN study_tasks st ON st.id = ta.task_id
         LEFT JOIN subjects s ON s.id = st.subject_id
         LEFT JOIN task_progress tp ON tp.task_id = ta.task_id AND tp.student_id = ta.student_id
         WHERE ta.student_id = $1
         ORDER BY st.due_at NULLS LAST, st.created_at DESC
         LIMIT 50`,
        [child.studentId],
      ),
      child.classId
        ? pool.query<{
            periodNumber: number;
            subjectName: string;
            teacherName: string;
            lessonTitle: string | null;
            lessonTopic: string | null;
            status: string;
            approvedAt: Date | null;
          }>(
            `SELECT ts.period_number AS "periodNumber", s.name AS "subjectName",
                    COALESCE(t.name, t.open_id) AS "teacherName",
                    lr.lesson_title AS "lessonTitle", lr.lesson_topic AS "lessonTopic",
                    COALESCE(lr.status, 'not_started') AS status,
                    lr.approved_at AS "approvedAt"
             FROM timetable_slots ts
             JOIN subjects s ON s.id = ts.subject_id
             JOIN app_users t ON t.id = ts.teacher_id
             LEFT JOIN lesson_records lr ON lr.slot_id = ts.id AND lr.lesson_date = $2::date
             WHERE ts.class_id = $1 AND ts.active = true AND ts.day_of_week = $3
             ORDER BY ts.period_number`,
            [child.classId, lessonDate, dayOfWeek],
          )
        : Promise.resolve({ rows: [] }),
    ]);

    const taskRows = tasksRes.rows;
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

    // تنبيهات تأخر المهام لولي الأمر تُجدول استباقيًا عبر enqueueDueNotificationEvents
    // دون آثار جانبية للكتابة داخل استعلام القراءة.
    children.push({
      ...child,
      studiedMinutesToday: studyRes.rows[0]?.studiedMinutesToday ?? 0,
      totalTasks: taskRows.length,
      completedTasks: completedCount,
      pendingTasks: taskRows.length - completedCount,
      overdueTasksCount: overdueTasks.length,
      completionRate,
      needsAttentionSubjects,
      todayLessons: lessonsRes.rows.map((l) => ({
        ...l,
        approvedAt: l.approvedAt ? l.approvedAt.toISOString() : null,
      })),
      tasks: taskRows.map((t) => ({
        ...t,
        dueAt: t.dueAt ? t.dueAt.toISOString() : null,
      })),
    });
  }

  return { lessonDate, children };
}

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
