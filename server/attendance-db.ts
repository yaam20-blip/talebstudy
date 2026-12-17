import { TRPCError } from "@trpc/server";
import { ATTENDANCE_STATUS_LABELS, type AttendanceStatus } from "../shared/learning";
import { writeAuditLog } from "./audit-db";
import { formatDateInTimezone, type LearningUser } from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships } from "./roles-db";

export type SlotAttendanceStudent = {
  studentId: string;
  studentOpenId: string;
  studentName: string;
  status: AttendanceStatus | null;
  note: string | null;
  makeupTaskId: string | null;
  updatedAt: string | null;
};

type SlotAccessInfo = {
  slotId: string;
  schoolId: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  periodNumber: number;
};

async function requireSlotAttendanceAccess(
  user: LearningUser,
  slotId: string,
): Promise<{ actorId: string; slot: SlotAccessInfo }> {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const slotRes = await pool.query<SlotAccessInfo>(
    `SELECT ts.id AS "slotId", ts.school_id AS "schoolId", ts.class_id AS "classId",
            c.name AS "className", ts.subject_id AS "subjectId", s.name AS "subjectName",
            ts.teacher_id AS "teacherId", ts.period_number AS "periodNumber"
     FROM timetable_slots ts
     JOIN classes c ON c.id = ts.class_id
     JOIN subjects s ON s.id = ts.subject_id
     WHERE ts.id = $1 AND ts.active = true
     LIMIT 1`,
    [slotId],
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
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "يمكن للمعلم المكلف بهذه الحصة أو مدير المدرسة فقط إدارة حضورها.",
    });
  }

  return { actorId, slot };
}

/**
 * جلب قائمة طلاب الحصة مع حالة الحضور المسجّلة لهم في تاريخ محدد.
 */
export async function getSlotAttendance(
  user: LearningUser,
  input: { slotId: string; lessonDate?: string },
): Promise<{
  slotId: string;
  classId: string;
  className: string;
  subjectName: string;
  periodNumber: number;
  lessonDate: string;
  summary: { total: number; present: number; absent: number; late: number; excused: number; unmarked: number };
  students: SlotAttendanceStudent[];
}> {
  const { slot } = await requireSlotAttendanceAccess(user, input.slotId);
  const lessonDate = input.lessonDate ?? formatDateInTimezone().dateStr;
  const pool = getNotificationPool();

  const res = await pool.query<{
    studentId: string;
    studentOpenId: string;
    studentName: string;
    status: AttendanceStatus | null;
    note: string | null;
    makeupTaskId: string | null;
    updatedAt: Date | null;
  }>(
    `SELECT cm.student_id AS "studentId",
            au.open_id AS "studentOpenId",
            COALESCE(au.name, au.open_id) AS "studentName",
            ar.status,
            ar.note,
            ar.makeup_task_id AS "makeupTaskId",
            ar.updated_at AS "updatedAt"
     FROM class_members cm
     JOIN school_memberships sm ON sm.user_id = cm.student_id
     JOIN app_users au ON au.id = cm.student_id
     LEFT JOIN attendance_records ar
       ON ar.slot_id = $1 AND ar.lesson_date = $2::date AND ar.student_id = cm.student_id
     WHERE cm.class_id = $3
       AND sm.school_id = $4
       AND sm.role = 'student'
       AND sm.active = true
     ORDER BY COALESCE(au.name, au.open_id)`,
    [slot.slotId, lessonDate, slot.classId, slot.schoolId],
  );

  let present = 0;
  let absent = 0;
  let late = 0;
  let excused = 0;
  let unmarked = 0;

  const students: SlotAttendanceStudent[] = res.rows.map((r) => {
    if (r.status === "present") present += 1;
    else if (r.status === "absent") absent += 1;
    else if (r.status === "late") late += 1;
    else if (r.status === "excused") excused += 1;
    else unmarked += 1;
    return {
      ...r,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    };
  });

  return {
    slotId: slot.slotId,
    classId: slot.classId,
    className: slot.className,
    subjectName: slot.subjectName,
    periodNumber: slot.periodNumber,
    lessonDate,
    summary: { total: students.length, present, absent, late, excused, unmarked },
    students,
  };
}

/**
 * حفظ سجل الحضور والغياب للحصة:
 * - يسجّل حالة كل طالب (حاضر/غائب/متأخر/غائب بعذر) دون تكرار.
 * - يجدول إشعاراً فورياً (status = 'queued') لولي الأمر عند الغياب أو التأخر.
 * - ينشئ تلقائياً مهمة تعويضية للدرس الفائت (بدون تكرار) للطلاب الغائبين عند تفعيل createMakeupTasks.
 */
export async function recordSlotAttendance(
  user: LearningUser,
  input: {
    slotId: string;
    lessonDate?: string;
    createMakeupTasks?: boolean;
    records: Array<{
      studentId: string;
      status: AttendanceStatus;
      note?: string | null;
    }>;
  },
) {
  const { actorId, slot } = await requireSlotAttendanceAccess(user, input.slotId);
  const lessonDate = input.lessonDate ?? formatDateInTimezone().dateStr;
  const createMakeup = input.createMakeupTasks !== false;
  const pool = getNotificationPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // التحقق أن جميع الطلاب المرسلين أعضاء نشطون في هذا الصف والمدرسة.
    const requestedIds = Array.from(new Set(input.records.map((r) => r.studentId)));
    const validStudentsRes = await client.query<{ id: string; name: string }>(
      `SELECT cm.student_id AS id, COALESCE(au.name, au.open_id) AS name
       FROM class_members cm
       JOIN school_memberships sm ON sm.user_id = cm.student_id
       JOIN app_users au ON au.id = cm.student_id
       WHERE cm.class_id = $1
         AND sm.school_id = $2
         AND sm.role = 'student'
         AND sm.active = true
         AND cm.student_id = ANY($3::uuid[])`,
      [slot.classId, slot.schoolId, requestedIds],
    );
    const validNameById = new Map(validStudentsRes.rows.map((r) => [r.id, r.name]));
    const invalidId = requestedIds.find((id) => !validNameById.has(id));
    if (invalidId) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "أحد الطلاب المحددين لا ينتمي إلى هذا الصف.",
      });
    }

    // قراءة تفاصيل الدرس المسجّل لهذا اليوم (إن وُجد) لربطه بالمهمة التعويضية.
    const lessonRes = await client.query<{
      lessonTitle: string | null;
      lessonTopic: string | null;
      unitName: string | null;
      pagesRef: string | null;
    }>(
      `SELECT lesson_title AS "lessonTitle", lesson_topic AS "lessonTopic",
              unit_name AS "unitName", pages_ref AS "pagesRef"
       FROM lesson_records
       WHERE slot_id = $1 AND lesson_date = $2::date
       LIMIT 1`,
      [slot.slotId, lessonDate],
    );
    const lesson = lessonRes.rows[0] ?? null;

    let makeupTasksCreated = 0;
    let parentAlertsQueued = 0;

    // توحيد السجلات لكل طالب (آخر قيمة لنفس الطالب لو تكرر في المدخل).
    const deduped = new Map<string, { status: AttendanceStatus; note: string | null }>();
    for (const r of input.records) {
      deduped.set(r.studentId, { status: r.status, note: r.note?.trim() || null });
    }

    const alertTargets: Array<{ studentId: string; status: AttendanceStatus; note: string | null }> = [];
    const savedStudentIds: string[] = [];

    for (const [studentId, entry] of deduped.entries()) {
      const existingRes = await client.query<{ id: string; makeupTaskId: string | null }>(
        `SELECT id, makeup_task_id AS "makeupTaskId"
         FROM attendance_records
         WHERE slot_id = $1 AND lesson_date = $2::date AND student_id = $3
         LIMIT 1`,
        [slot.slotId, lessonDate, studentId],
      );
      let makeupTaskId = existingRes.rows[0]?.makeupTaskId ?? null;

      // إنشاء مهمة تعويضية واحدة فقط عند الغياب (absent/excused) وعدم وجود مهمة سابقة لنفس السجل.
      if (createMakeup && (entry.status === "absent" || entry.status === "excused") && !makeupTaskId) {
        const title = lesson?.lessonTitle
          ? `مهمة تعويضية: ${lesson.lessonTitle} — ${slot.subjectName}`
          : `مهمة تعويضية لحصة ${slot.subjectName} (${lessonDate})`;
        const desc = lesson?.lessonTitle
          ? `بسبب غيابك عن الحصة ${slot.periodNumber} بتاريخ ${lessonDate}، راجع درس «${lesson.lessonTitle}»${lesson.lessonTopic ? ` (${lesson.lessonTopic})` : ""}${lesson.pagesRef ? ` — الصفحات: ${lesson.pagesRef}` : ""} وأنجز تدريباته.`
          : `بسبب غيابك عن حصة ${slot.subjectName} (الحصة ${slot.periodNumber} بتاريخ ${lessonDate})، راجع ما تم شرحه في الصف واستكمل ملخص الدرس.`;
        const dueAt = new Date(Date.now() + 48 * 60 * 60_000);

        const taskRes = await client.query<{ id: string }>(
          `INSERT INTO study_tasks (
             school_id, class_id, subject_id, created_by, title, type, category,
             description, lesson_topic, unit_name, pages_ref, due_at, estimated_minutes, priority
           )
           VALUES ($1, $2, $3, $4, $5, 'درس'::task_type, 'مهمة علاجية', $6, $7, $8, $9, $10, 30, 'عالية')
           RETURNING id`,
          [
            slot.schoolId,
            slot.classId,
            slot.subjectId,
            actorId,
            title,
            desc,
            lesson?.lessonTopic ?? null,
            lesson?.unitName ?? null,
            lesson?.pagesRef ?? null,
            dueAt,
          ],
        );
        makeupTaskId = taskRes.rows[0].id;

        await client.query(
          `INSERT INTO task_assignments (task_id, student_id)
           VALUES ($1, $2)
           ON CONFLICT (task_id, student_id) DO NOTHING`,
          [makeupTaskId, studentId],
        );

        // إشعار الطالب بالمهمة التعويضية في طابور Push.
        await client.query(
          `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
           VALUES ($1, 'attendance-makeup', $2, $3, $4::jsonb, now(), $5, 'queued')
           ON CONFLICT (dedupe_key) DO NOTHING`,
          [
            studentId,
            `مهمة تعويضية في ${slot.subjectName}`,
            `أضيفت مهمة تعويضية لدرس حصة ${slot.subjectName} بتاريخ ${lessonDate} إلى خطتك.`,
            JSON.stringify({ taskId: makeupTaskId, slotId: slot.slotId, lessonDate }),
            `att-makeup:${slot.slotId}:${lessonDate}:${studentId}`,
          ],
        );

        makeupTasksCreated += 1;
      }

      await client.query(
        `INSERT INTO attendance_records (
           school_id, slot_id, class_id, student_id, lesson_date,
           status, note, recorded_by, makeup_task_id, updated_at
         )
         VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, now())
         ON CONFLICT (slot_id, lesson_date, student_id) DO UPDATE SET
           status = EXCLUDED.status,
           note = EXCLUDED.note,
           recorded_by = EXCLUDED.recorded_by,
           makeup_task_id = COALESCE(attendance_records.makeup_task_id, EXCLUDED.makeup_task_id),
           updated_at = now()`,
        [slot.schoolId, slot.slotId, slot.classId, studentId, lessonDate, entry.status, entry.note, actorId, makeupTaskId],
      );

      savedStudentIds.push(studentId);
      if (entry.status === "absent" || entry.status === "late" || entry.status === "excused") {
        alertTargets.push({ studentId, status: entry.status, note: entry.note });
      }
    }

    // جدولة إشعارات أولياء الأمور في استعلام مجمّع (بدون تكرار عبر dedupe_key).
    if (alertTargets.length > 0) {
      const targetIds = alertTargets.map((t) => t.studentId);
      const parentsRes = await client.query<{ parentId: string; studentId: string }>(
        `SELECT parent_id AS "parentId", student_id AS "studentId"
         FROM parent_student_links
         WHERE student_id = ANY($1::uuid[])`,
        [targetIds],
      );

      const targetByStudent = new Map(alertTargets.map((t) => [t.studentId, t]));
      for (const link of parentsRes.rows) {
        const target = targetByStudent.get(link.studentId);
        if (!target) continue;
        const studentName = validNameById.get(link.studentId) ?? "الطالب";
        const statusLabel = ATTENDANCE_STATUS_LABELS[target.status];
        const title = `إشعار حضور (${statusLabel}): ${studentName}`;
        const body =
          `سُجِّل ${studentName} «${statusLabel}» في حصة ${slot.subjectName} (الحصة ${slot.periodNumber} — ${lessonDate})` +
          (target.note ? `. ملاحظة: ${target.note}` : "") +
          (target.status !== "late" && createMakeup ? " وأُسندت له مهمة تعويضية للمراجعة." : ".");
        const dedupeKey = `att-parent:${slot.slotId}:${lessonDate}:${link.studentId}:${link.parentId}:${target.status}`;

        const ins = await client.query<{ id: string }>(
          `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
           VALUES ($1, 'attendance-alert', $2, $3, $4::jsonb, now(), $5, 'queued')
           ON CONFLICT (dedupe_key) DO NOTHING
           RETURNING id`,
          [
            link.parentId,
            title,
            body,
            JSON.stringify({
              studentId: link.studentId,
              slotId: slot.slotId,
              lessonDate,
              status: target.status,
            }),
            dedupeKey,
          ],
        );
        if (ins.rows[0]) parentAlertsQueued += 1;
      }
    }

    await writeAuditLog(
      {
        schoolId: slot.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: "attendance.slot.record",
        targetType: "timetable_slot",
        targetId: slot.slotId,
        after: {
          lessonDate,
          count: savedStudentIds.length,
          makeupTasksCreated,
          parentAlertsQueued,
        },
      },
      client,
    );

    await client.query("COMMIT");
    return {
      savedCount: savedStudentIds.length,
      lessonDate,
      makeupTasksCreated,
      parentAlertsQueued,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * ملخص حضور الطالب لفترة زمنية (للطالب نفسه أو ولي أمره المرتبط فقط).
 */
export async function getStudentAttendanceSummary(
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
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض سجل حضور هذا الطالب." });
    }
    targetStudentId = input.studentId;
  }

  const rowsRes = await pool.query<{
    id: string;
    lessonDate: string;
    status: AttendanceStatus;
    note: string | null;
    subjectName: string;
    periodNumber: number;
    makeupTaskId: string | null;
  }>(
    `SELECT ar.id,
            to_char(ar.lesson_date, 'YYYY-MM-DD') AS "lessonDate",
            ar.status,
            ar.note,
            s.name AS "subjectName",
            ts.period_number AS "periodNumber",
            ar.makeup_task_id AS "makeupTaskId"
     FROM attendance_records ar
     JOIN timetable_slots ts ON ts.id = ar.slot_id
     JOIN subjects s ON s.id = ts.subject_id
     WHERE ar.student_id = $1
       AND ar.lesson_date >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date
     ORDER BY ar.lesson_date DESC, ts.period_number ASC
     LIMIT 120`,
    [targetStudentId, days],
  );

  let present = 0;
  let absent = 0;
  let late = 0;
  let excused = 0;
  for (const r of rowsRes.rows) {
    if (r.status === "present") present += 1;
    else if (r.status === "absent") absent += 1;
    else if (r.status === "late") late += 1;
    else if (r.status === "excused") excused += 1;
  }
  const total = rowsRes.rows.length;
  const attendanceRate = total ? Math.round(((present + late) / total) * 100) : 100;

  return {
    studentId: targetStudentId,
    days,
    total,
    present,
    absent,
    late,
    excused,
    attendanceRate,
    records: rowsRes.rows,
  };
}
