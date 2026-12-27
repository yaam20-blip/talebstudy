import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import {
  computeEffectiveSessionStatus,
  type BoardBackgroundType,
  type LiveParticipantSummary,
  type LiveSessionStatus,
  type WhiteboardOpPayload,
  type WhiteboardOpRecord,
  type WhiteboardOpType,
} from "../shared/live-classroom";
import { getLiveKitPublicUrl, isLiveKitConfigured } from "./_core/livekit-token";
import { writeAuditLog } from "./audit-db";
import type { LearningUser } from "./learning-shared";
import { broadcastToLiveRoom, getConnectedUserIds, getLiveRoom, syncLiveRoomMemoryState } from "./live-classroom-broker";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

export type SessionAccessResult = {
  userId: string;
  userName: string;
  role: "teacher" | "student" | "admin";
  session: {
    id: string;
    schoolId: string;
    classId: string;
    subjectId: string;
    teacherId: string;
    lessonRecordId: string | null;
    unitNumber: string | null;
    lessonNumber: string | null;
    lessonTitle: string | null;
    title: string;
    description: string | null;
    roomCode: string;
    scheduledStart: Date;
    durationMinutes: number;
    status: string;
    startedAt: Date | null;
    endedAt: Date | null;
    chatEnabled: boolean;
    studentDrawUserId: string | null;
    studentDrawExpiresAt: Date | null;
    studentMicUserId: string | null;
    recordingConsent: boolean;
    recordingStatus: "none" | "recording" | "available";
    recordingUrl: string | null;
    recordingDurationSec: number;
    activePageIndex: number;
    pageCount: number;
    allowedStudentIds: string[] | null;
  };
};

export function getWebRtcIceServers(): { urls: string | string[]; username?: string; credential?: string }[] {
  const raw = process.env.WEBRTC_ICE_SERVERS_JSON?.trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // fallback to TURN/STUN env or default STUN
    }
  }
  const servers: { urls: string | string[]; username?: string; credential?: string }[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ];
  const turnUrl = process.env.WEBRTC_TURN_URL?.trim();
  if (turnUrl) {
    const turnEntry: { urls: string | string[]; username?: string; credential?: string } = {
      urls: turnUrl.includes(",") ? turnUrl.split(",").map((u) => u.trim()).filter(Boolean) : turnUrl,
    };
    if (process.env.WEBRTC_TURN_USERNAME?.trim()) turnEntry.username = process.env.WEBRTC_TURN_USERNAME.trim();
    if (process.env.WEBRTC_TURN_CREDENTIAL?.trim()) turnEntry.credential = process.env.WEBRTC_TURN_CREDENTIAL.trim();
    servers.push(turnEntry);
  }
  return servers;
}

function generateRoomCode(): string {
  return `CLS-${randomBytes(3).toString("hex").toUpperCase()}`;
}

export async function verifySessionAccessByUserId(
  userId: string,
  sessionId: string,
): Promise<SessionAccessResult> {
  const pool = getNotificationPool();
  const [userRes, sessRes] = await Promise.all([
    pool.query<{ id: string; name: string | null; email: string | null; accountStatus: string }>(
      `SELECT id, name, email, COALESCE(account_status, 'active') AS "accountStatus"
       FROM app_users WHERE id = $1 LIMIT 1`,
      [userId],
    ),
    pool.query<{
      id: string;
      schoolId: string;
      classId: string;
      subjectId: string;
      teacherId: string;
      lessonRecordId: string | null;
      unitNumber: string | null;
      lessonNumber: string | null;
      lessonTitle: string | null;
      title: string;
      description: string | null;
      roomCode: string;
      scheduledStart: Date;
      durationMinutes: number;
      status: string;
      startedAt: Date | null;
      endedAt: Date | null;
      chatEnabled: boolean;
      studentDrawUserId: string | null;
      studentDrawExpiresAt: Date | null;
      studentMicUserId: string | null;
      recordingConsent: boolean;
      recordingStatus: "none" | "recording" | "available";
      recordingUrl: string | null;
      recordingDurationSec: number;
      activePageIndex: number;
      pageCount: number;
      allowedStudentIds: string[] | null;
    }>(
      `SELECT id,
              school_id AS "schoolId",
              class_id AS "classId",
              subject_id AS "subjectId",
              teacher_id AS "teacherId",
              lesson_record_id AS "lessonRecordId",
              unit_number AS "unitNumber",
              lesson_number AS "lessonNumber",
              lesson_title AS "lessonTitle",
              title,
              description,
              room_code AS "roomCode",
              scheduled_start AS "scheduledStart",
              duration_minutes AS "durationMinutes",
              status,
              started_at AS "startedAt",
              ended_at AS "endedAt",
              chat_enabled AS "chatEnabled",
              student_draw_user_id AS "studentDrawUserId",
              student_draw_expires_at AS "studentDrawExpiresAt",
              student_mic_user_id AS "studentMicUserId",
              recording_consent AS "recordingConsent",
              recording_status AS "recordingStatus",
              recording_url AS "recordingUrl",
              recording_duration_sec AS "recordingDurationSec",
              active_page_index AS "activePageIndex",
              page_count AS "pageCount",
              allowed_student_ids AS "allowedStudentIds"
       FROM live_sessions
       WHERE id = $1
       LIMIT 1`,
      [sessionId],
    ),
  ]);

  const u = userRes.rows[0];
  if (!u || u.accountStatus === "suspended") {
    throw new TRPCError({ code: "FORBIDDEN", message: "الحساب غير نشط أو غير مصرح له." });
  }
  const session = sessRes.rows[0];
  if (!session) {
    throw new TRPCError({ code: "NOT_FOUND", message: "الحصة المباشرة المطلوبة غير موجودة." });
  }

  const userName = u.name || u.email || "مشارك";

  if (session.teacherId === userId) {
    return { userId, userName, role: "teacher", session };
  }

  // التحقق من كون المستخدم مدير مدرسة لنفس المدرسة
  const adminRes = await pool.query<{ id: string }>(
    `SELECT id FROM school_memberships
     WHERE school_id = $1 AND user_id = $2 AND role = 'school_admin' AND active = true
     LIMIT 1`,
    [session.schoolId, userId],
  );
  if (adminRes.rows[0]) {
    return { userId, userName, role: "admin", session };
  }

  // التحقق الصارم من أن الطالب ينتمي لنفس المدرسة ونفس الصف والشعبة (وقائمة المصرح لهم إن وجدت)
  const stuRes = await pool.query<{ id: string }>(
    `SELECT cm.class_id AS id
     FROM class_members cm
     JOIN school_memberships sm
       ON sm.user_id = cm.student_id
      AND sm.school_id = $1
      AND sm.role = 'student'
      AND sm.active = true
     WHERE cm.class_id = $2 AND cm.student_id = $3
     LIMIT 1`,
    [session.schoolId, session.classId, userId],
  );
  if (!stuRes.rows[0]) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا يمكنك الدخول إلى هذه الحصة المباشرة لأنها مخصصة لصف وشعبة أخرى.",
    });
  }

  if (
    Array.isArray(session.allowedStudentIds) &&
    session.allowedStudentIds.length > 0 &&
    !session.allowedStudentIds.includes(userId)
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "هذه الحصة مخصصة لمجموعة محددة من الطلاب غير مدرج ضمنها حسابك.",
    });
  }

  return { userId, userName, role: "student", session };
}

export async function verifySessionAccess(user: LearningUser, sessionId: string) {
  const userId = await ensureNotificationUser(user);
  return verifySessionAccessByUserId(userId, sessionId);
}

export function canUserDrawOnWhiteboard(access: SessionAccessResult): boolean {
  if (access.role === "teacher" || access.role === "admin") return true;
  if (access.session.studentDrawUserId !== access.userId) return false;
  if (
    access.session.studentDrawExpiresAt &&
    access.session.studentDrawExpiresAt.getTime() < Date.now()
  ) {
    return false;
  }
  return true;
}

/* ============================================================================
 * 1. إنشاء حصة مباشرة + إرسال تنبيهات للطلاب المصرح لهم
 * ========================================================================== */

export async function createLiveSession(
  user: LearningUser,
  input: {
    schoolId: string;
    classId: string;
    subjectId: string;
    timetableSlotId?: string | null;
    lessonRecordId?: string | null;
    unitNumber?: string;
    lessonNumber?: string;
    lessonTitle?: string;
    title: string;
    description?: string;
    scheduledStart?: string;
    durationMinutes?: number;
    startNow?: boolean;
    allowedStudentIds?: string[] | null;
  },
) {
  const teacherId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  // التحقق من أن المستخدم معلم أو مدير مدرسة في نفس المدرسة وأن الصف يتبع نفس المدرسة
  const authCheck = await pool.query<{ role: string }>(
    `SELECT sm.role
     FROM school_memberships sm
     JOIN classes c ON c.school_id = sm.school_id AND c.id = $3
     JOIN subjects sub ON sub.school_id = sm.school_id AND sub.id = $4
     WHERE sm.school_id = $1 AND sm.user_id = $2 AND sm.role IN ('teacher', 'school_admin') AND sm.active = true
     LIMIT 1`,
    [input.schoolId, teacherId, input.classId, input.subjectId],
  );
  if (!authCheck.rows[0]) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك صلاحية إنشاء حصة مباشرة لهذا الصف أو المادة.",
    });
  }

  const startNow = Boolean(input.startNow);
  const scheduledStart = input.scheduledStart ? new Date(input.scheduledStart) : new Date();
  const status: LiveSessionStatus = startNow ? "live" : "scheduled";
  const roomCode = generateRoomCode();
  const joinSecret = randomBytes(16).toString("hex");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const inserted = await client.query<{ id: string; roomCode: string; status: string }>(
      `INSERT INTO live_sessions (
         school_id, class_id, subject_id, teacher_id, lesson_record_id,
         unit_number, lesson_number, lesson_title, title, description,
         room_code, join_secret, scheduled_start, duration_minutes,
         status, started_at, allowed_student_ids, timetable_slot_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb, $18)
       RETURNING id, room_code AS "roomCode", status`,
      [
        input.schoolId,
        input.classId,
        input.subjectId,
        teacherId,
        input.lessonRecordId ?? null,
        input.unitNumber?.trim() || null,
        input.lessonNumber?.trim() || null,
        input.lessonTitle?.trim() || null,
        input.title.trim(),
        input.description?.trim() || null,
        roomCode,
        joinSecret,
        scheduledStart,
        input.durationMinutes ?? 45,
        status,
        startNow ? new Date() : null,
        input.allowedStudentIds && input.allowedStudentIds.length > 0
          ? JSON.stringify(input.allowedStudentIds)
          : null,
        input.timetableSlotId ?? null,
      ],
    );
    const session = inserted.rows[0];

    await client.query(
      `INSERT INTO live_whiteboard_pages (session_id, page_index, title, background_type)
       VALUES ($1, 0, 'الصفحة 1', 'blank')`,
      [session.id],
    );

    // إشعار فوري لجميع طلاب الشعبة المصرح لهم داخل صندوق الإشعارات
    const studentsRes = await client.query<{ studentId: string }>(
      `SELECT student_id AS "studentId" FROM class_members WHERE class_id = $1`,
      [input.classId],
    );
    const targetStudents = studentsRes.rows
      .map((r) => r.studentId)
      .filter((sid) => !input.allowedStudentIds?.length || input.allowedStudentIds.includes(sid));

    for (const sid of targetStudents) {
      await client.query(
        `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
         VALUES ($1, 'live-classroom', $2, $3, $4::jsonb, now(), $5, 'queued'::notification_status)
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          sid,
          startNow ? `حصة مباشرة الآن: ${input.title.trim()}` : `تمت جدولة حصة مباشرة: ${input.title.trim()}`,
          startNow
            ? "بدأ المعلم البث المباشر والسبورة الذكية الآن. اضغط للانضمام إلى الفصل المباشر."
            : `موعد الحصة المباشرة: ${scheduledStart.toISOString().slice(0, 16).replace("T", " ")}`,
          JSON.stringify({ sessionId: session.id, roomCode: session.roomCode, route: "/live" }),
          `live-created:${session.id}:${sid}`,
        ],
      );
    }

    await client.query("COMMIT");

    await writeAuditLog({
      schoolId: input.schoolId,
      actorOpenId: user.openId,
      actorUserId: teacherId,
      action: "live_classroom.session_created",
      targetType: "live_session",
      targetId: session.id,
      after: { title: input.title.trim(), classId: input.classId, status, roomCode },
    });

    return {
      sessionId: session.id,
      roomCode: session.roomCode,
      status: session.status as LiveSessionStatus,
      notifiedStudents: targetStudents.length,
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function startLiveSession(user: LearningUser, input: { sessionId: string }) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يمكنه بدء الحصة المباشرة." });
  }
  const pool = getNotificationPool();
  await pool.query(
    `UPDATE live_sessions
     SET status = 'live',
         started_at = COALESCE(started_at, now()),
         updated_at = now()
     WHERE id = $1`,
    [access.session.id],
  );

  // تنبيه طلاب الشعبة ببدء البث
  const studentsRes = await pool.query<{ studentId: string }>(
    `SELECT student_id AS "studentId" FROM class_members WHERE class_id = $1`,
    [access.session.classId],
  );
  const allowed = access.session.allowedStudentIds;
  for (const r of studentsRes.rows) {
    if (allowed?.length && !allowed.includes(r.studentId)) continue;
    await pool.query(
      `INSERT INTO notification_events (recipient_id, type, title, body, data, scheduled_for, dedupe_key, status)
       VALUES ($1, 'live-classroom-started', $2, $3, $4::jsonb, now(), $5, 'queued'::notification_status)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        r.studentId,
        `بدأت الحصة المباشرة الآن: ${access.session.title}`,
        "انضم الآن لمتابعة شرح المعلم على السبورة الذكية.",
        JSON.stringify({ sessionId: access.session.id, roomCode: access.session.roomCode, route: "/live" }),
        `live-started:${access.session.id}:${r.studentId}`,
      ],
    );
  }

  broadcastToLiveRoom(access.session.id, { type: "session.status", status: "live" });
  return { ok: true as const, status: "live" as const };
}

export async function endLiveSession(
  user: LearningUser,
  input: { sessionId: string; recordingUrl?: string | null; recordingDurationSec?: number },
) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يمكنه إنهاء الحصة المباشرة." });
  }
  const pool = getNotificationPool();
  const hasRecording = Boolean(
    input.recordingUrl &&
    !input.recordingUrl.trim().startsWith("blob:") &&
    access.session.recordingConsent,
  );

  await pool.query(
    `UPDATE live_sessions
     SET status = 'ended',
         ended_at = now(),
         student_draw_user_id = NULL,
         student_mic_user_id = NULL,
         recording_status = CASE WHEN $2::boolean THEN 'available' ELSE CASE WHEN recording_status = 'recording' THEN 'none' ELSE recording_status END END,
         recording_url = COALESCE($3, recording_url),
         recording_duration_sec = GREATEST(recording_duration_sec, COALESCE($4, 0)),
         updated_at = now()
     WHERE id = $1`,
    [
      access.session.id,
      hasRecording,
      hasRecording ? input.recordingUrl : null,
      input.recordingDurationSec ?? 0,
    ],
  );

  // إغلاق سجلات الحضور النشطة تلقائياً
  await pool.query(
    `UPDATE live_session_attendance
     SET connection_state = 'disconnected',
         left_at = COALESCE(left_at, now()),
         hand_raised = false
     WHERE session_id = $1 AND connection_state <> 'disconnected'`,
    [access.session.id],
  );

  broadcastToLiveRoom(access.session.id, { type: "session.status", status: "ended" });

  await writeAuditLog({
    schoolId: access.session.schoolId,
    actorOpenId: user.openId,
    actorUserId: access.userId,
    action: "live_classroom.session_ended",
    targetType: "live_session",
    targetId: access.session.id,
    after: { hasRecording },
  });

  return { ok: true as const, status: "ended" as const };
}

/* ============================================================================
 * 2. قوائم الحصص المباشرة للمعلم وللطالب (بصلاحيات معزولة 100%)
 * ========================================================================== */

type SessionListRow = {
  id: string;
  schoolId: string;
  classId: string;
  className: string;
  section: string | null;
  subjectId: string;
  subjectName: string;
  subjectColor: string | null;
  teacherId: string;
  teacherName: string | null;
  unitNumber: string | null;
  lessonNumber: string | null;
  lessonTitle: string | null;
  title: string;
  description: string | null;
  roomCode: string;
  scheduledStart: Date;
  durationMinutes: number;
  status: string;
  startedAt: Date | null;
  endedAt: Date | null;
  recordingStatus: "none" | "recording" | "available";
  recordingUrl: string | null;
  recordingDurationSec: number;
  pageCount: number;
  attendeesCount: number;
  connectedNowCount: number;
  allowedStudentIds: string[] | null;
};

function formatSessionListRow(r: SessionListRow) {
  const scheduledStartIso = r.scheduledStart.toISOString();
  const effectiveStatus = computeEffectiveSessionStatus(r.status, scheduledStartIso);
  const liveConnected = getConnectedUserIds(r.id).size;
  return {
    id: r.id,
    schoolId: r.schoolId,
    classId: r.classId,
    className: r.className,
    section: r.section,
    subjectId: r.subjectId,
    subjectName: r.subjectName,
    subjectColor: r.subjectColor ?? "#1D5FAF",
    teacherId: r.teacherId,
    teacherName: r.teacherName ?? "المعلم",
    unitNumber: r.unitNumber,
    lessonNumber: r.lessonNumber,
    lessonTitle: r.lessonTitle,
    title: r.title,
    description: r.description,
    roomCode: r.roomCode,
    scheduledStart: scheduledStartIso,
    durationMinutes: r.durationMinutes,
    status: effectiveStatus,
    rawStatus: r.status,
    startedAt: r.startedAt ? r.startedAt.toISOString() : null,
    endedAt: r.endedAt ? r.endedAt.toISOString() : null,
    recordingStatus: r.recordingStatus,
    recordingUrl: r.recordingUrl,
    recordingDurationSec: r.recordingDurationSec,
    pageCount: r.pageCount,
    attendeesCount: r.attendeesCount,
    connectedNowCount: Math.max(liveConnected, r.connectedNowCount),
  };
}

export async function listLiveSessionsForTeacher(user: LearningUser) {
  const userId = await ensureNotificationUser(user);
  const res = await getNotificationPool().query<SessionListRow>(
    `SELECT ls.id,
            ls.school_id AS "schoolId",
            ls.class_id AS "classId",
            c.name AS "className",
            c.section,
            ls.subject_id AS "subjectId",
            sub.name AS "subjectName",
            sub.color AS "subjectColor",
            ls.teacher_id AS "teacherId",
            tu.name AS "teacherName",
            ls.unit_number AS "unitNumber",
            ls.lesson_number AS "lessonNumber",
            ls.lesson_title AS "lessonTitle",
            ls.title,
            ls.description,
            ls.room_code AS "roomCode",
            ls.scheduled_start AS "scheduledStart",
            ls.duration_minutes AS "durationMinutes",
            ls.status,
            ls.started_at AS "startedAt",
            ls.ended_at AS "endedAt",
            ls.recording_status AS "recordingStatus",
            ls.recording_url AS "recordingUrl",
            ls.recording_duration_sec AS "recordingDurationSec",
            ls.page_count AS "pageCount",
            ls.allowed_student_ids AS "allowedStudentIds",
            (SELECT count(*)::int FROM live_session_attendance a WHERE a.session_id = ls.id AND a.role = 'student') AS "attendeesCount",
            (SELECT count(*)::int FROM live_session_attendance a WHERE a.session_id = ls.id AND a.connection_state = 'connected') AS "connectedNowCount"
     FROM live_sessions ls
     JOIN classes c ON c.id = ls.class_id
     JOIN subjects sub ON sub.id = ls.subject_id
     JOIN app_users tu ON tu.id = ls.teacher_id
     WHERE ls.teacher_id = $1
        OR EXISTS (
          SELECT 1 FROM school_memberships sm
          WHERE sm.school_id = ls.school_id AND sm.user_id = $1 AND sm.role = 'school_admin' AND sm.active = true
        )
     ORDER BY
       CASE WHEN ls.status = 'live' THEN 0 ELSE 1 END,
       ls.scheduled_start DESC
     LIMIT 80`,
    [userId],
  );
  return res.rows.map(formatSessionListRow);
}

export async function listLiveSessionsForStudent(user: LearningUser) {
  const userId = await ensureNotificationUser(user);
  const res = await getNotificationPool().query<SessionListRow>(
    `SELECT ls.id,
            ls.school_id AS "schoolId",
            ls.class_id AS "classId",
            c.name AS "className",
            c.section,
            ls.subject_id AS "subjectId",
            sub.name AS "subjectName",
            sub.color AS "subjectColor",
            ls.teacher_id AS "teacherId",
            tu.name AS "teacherName",
            ls.unit_number AS "unitNumber",
            ls.lesson_number AS "lessonNumber",
            ls.lesson_title AS "lessonTitle",
            ls.title,
            ls.description,
            ls.room_code AS "roomCode",
            ls.scheduled_start AS "scheduledStart",
            ls.duration_minutes AS "durationMinutes",
            ls.status,
            ls.started_at AS "startedAt",
            ls.ended_at AS "endedAt",
            ls.recording_status AS "recordingStatus",
            ls.recording_url AS "recordingUrl",
            ls.recording_duration_sec AS "recordingDurationSec",
            ls.page_count AS "pageCount",
            ls.allowed_student_ids AS "allowedStudentIds",
            (SELECT count(*)::int FROM live_session_attendance a WHERE a.session_id = ls.id AND a.role = 'student') AS "attendeesCount",
            (SELECT count(*)::int FROM live_session_attendance a WHERE a.session_id = ls.id AND a.connection_state = 'connected') AS "connectedNowCount"
     FROM live_sessions ls
     JOIN classes c ON c.id = ls.class_id
     JOIN subjects sub ON sub.id = ls.subject_id
     JOIN app_users tu ON tu.id = ls.teacher_id
     JOIN class_members cm ON cm.class_id = ls.class_id AND cm.student_id = $1
     JOIN school_memberships sm
       ON sm.school_id = ls.school_id
      AND sm.user_id = $1
      AND sm.role = 'student'
      AND sm.active = true
     WHERE ls.status <> 'cancelled'
     ORDER BY
       CASE WHEN ls.status = 'live' THEN 0 ELSE 1 END,
       ls.scheduled_start DESC
     LIMIT 80`,
    [userId],
  );
  return res.rows
    .filter((r) => !Array.isArray(r.allowedStudentIds) || r.allowedStudentIds.length === 0 || r.allowedStudentIds.includes(userId))
    .map(formatSessionListRow);
}

/* ============================================================================
 * 3. حالة غرفة الحصة الكاملة (للدخول وإعادة المزامنة التلقائية بعد انقطاع الشبكة)
 * ========================================================================== */

export async function getLiveRoomState(user: LearningUser, input: { sessionId: string }) {
  const access = await verifySessionAccess(user, input.sessionId);
  const pool = getNotificationPool();
  const s = access.session;

  // تسجيل/تحديث الحضور الفعلي عند الدخول
  await pool.query(
    `INSERT INTO live_session_attendance (session_id, user_id, role, joined_at, last_heartbeat_at, connection_state)
     VALUES ($1, $2, $3, now(), now(), 'connected')
     ON CONFLICT (session_id, user_id) DO UPDATE SET
       last_heartbeat_at = now(),
       connection_state = 'connected',
       left_at = NULL`,
    [s.id, access.userId, access.role],
  );

  const [metaRes, pagesRes, opsRes, attRes, msgRes, pollsRes, votesRes, filesRes] = await Promise.all([
    pool.query<{ className: string; section: string | null; subjectName: string; teacherName: string | null }>(
      `SELECT c.name AS "className", c.section, sub.name AS "subjectName", tu.name AS "teacherName"
       FROM classes c
       JOIN subjects sub ON sub.id = $2
       JOIN app_users tu ON tu.id = $3
       WHERE c.id = $1 LIMIT 1`,
      [s.classId, s.subjectId, s.teacherId],
    ),
    pool.query<{
      pageIndex: number;
      title: string;
      backgroundType: BoardBackgroundType;
      backgroundUrl: string | null;
    }>(
      `SELECT page_index AS "pageIndex",
              title,
              background_type AS "backgroundType",
              background_url AS "backgroundUrl"
       FROM live_whiteboard_pages
       WHERE session_id = $1
       ORDER BY page_index ASC`,
      [s.id],
    ),
    pool.query<{
      seq: string;
      opId: string;
      pageIndex: number;
      actorUserId: string;
      opType: WhiteboardOpType;
      payload: WhiteboardOpPayload;
      createdAt: Date;
    }>(
      `SELECT seq::text AS seq,
              op_id AS "opId",
              page_index AS "pageIndex",
              actor_user_id AS "actorUserId",
              op_type AS "opType",
              payload,
              created_at AS "createdAt"
       FROM live_whiteboard_ops
       WHERE session_id = $1
       ORDER BY seq ASC
       LIMIT 3000`,
      [s.id],
    ),
    pool.query<{
      userId: string;
      name: string | null;
      role: "teacher" | "student" | "admin";
      connectionState: string;
      handRaised: boolean;
      connectedSeconds: number;
      engagedSeconds: number;
      interactionCount: number;
    }>(
      `SELECT a.user_id AS "userId",
              au.name,
              a.role,
              a.connection_state AS "connectionState",
              a.hand_raised AS "handRaised",
              a.connected_seconds AS "connectedSeconds",
              a.engaged_seconds AS "engagedSeconds",
              a.interaction_count AS "interactionCount"
       FROM live_session_attendance a
       JOIN app_users au ON au.id = a.user_id
       WHERE a.session_id = $1
       ORDER BY CASE WHEN a.role = 'teacher' THEN 0 ELSE 1 END, a.hand_raised DESC, au.name ASC`,
      [s.id],
    ),
    pool.query<{
      id: string;
      senderUserId: string;
      senderName: string;
      senderRole: string;
      kind: "chat" | "question" | "system";
      body: string;
      answered: boolean;
      createdAt: Date;
    }>(
      `SELECT id,
              sender_user_id AS "senderUserId",
              sender_name AS "senderName",
              sender_role AS "senderRole",
              kind,
              body,
              answered,
              created_at AS "createdAt"
       FROM live_session_messages
       WHERE session_id = $1
       ORDER BY created_at ASC
       LIMIT 200`,
      [s.id],
    ),
    pool.query<{
      id: string;
      question: string;
      options: string[];
      correctOptionIndex: number | null;
      status: "open" | "closed";
      createdAt: Date;
    }>(
      `SELECT id, question, options, correct_option_index AS "correctOptionIndex", status, created_at AS "createdAt"
       FROM live_session_polls
       WHERE session_id = $1
       ORDER BY created_at DESC
       LIMIT 20`,
      [s.id],
    ),
    pool.query<{ pollId: string; userId: string; optionIndex: number }>(
      `SELECT v.poll_id AS "pollId", v.user_id AS "userId", v.option_index AS "optionIndex"
       FROM live_session_poll_votes v
       JOIN live_session_polls p ON p.id = v.poll_id
       WHERE p.session_id = $1`,
      [s.id],
    ),
    pool.query<{
      id: string;
      title: string;
      fileType: "pdf" | "image" | "presentation";
      fileUrl: string;
      pageCount: number;
      currentPage: number;
      createdAt: Date;
    }>(
      `SELECT id, title, file_type AS "fileType", file_url AS "fileUrl",
              page_count AS "pageCount", current_page AS "currentPage", created_at AS "createdAt"
       FROM live_session_files
       WHERE session_id = $1
       ORDER BY created_at DESC`,
      [s.id],
    ),
  ]);

  const liveWsUsers = getConnectedUserIds(s.id);
  const participants: LiveParticipantSummary[] = attRes.rows.map((r) => ({
    userId: r.userId,
    name: r.name ?? "مشارك",
    role: r.role,
    connected: liveWsUsers.has(r.userId) || r.connectionState === "connected",
    handRaised: r.handRaised,
    canDraw: r.role !== "student" || r.userId === s.studentDrawUserId,
    canSpeak: r.role !== "student" || r.userId === s.studentMicUserId,
    connectedSeconds: r.connectedSeconds,
    engagedSeconds: r.engagedSeconds,
    interactionCount: r.interactionCount,
  }));

  const votesByPoll = new Map<string, { counts: number[]; myVote: number | null; total: number }>();
  for (const p of pollsRes.rows) {
    votesByPoll.set(p.id, { counts: new Array(p.options.length).fill(0), myVote: null, total: 0 });
  }
  for (const v of votesRes.rows) {
    const entry = votesByPoll.get(v.pollId);
    if (!entry) continue;
    if (v.optionIndex >= 0 && v.optionIndex < entry.counts.length) {
      entry.counts[v.optionIndex] += 1;
      entry.total += 1;
    }
    if (v.userId === access.userId) entry.myVote = v.optionIndex;
  }

  const meta = metaRes.rows[0];
  const liveRoom = getLiveRoom(s.id);

  return {
    selfUserId: access.userId,
    selfName: access.userName,
    selfRole: access.role,
    canDraw: canUserDrawOnWhiteboard(access),
    canSpeak: access.role !== "student" || s.studentMicUserId === access.userId,
    mediaTransport: (isLiveKitConfigured() ? "livekit_sfu" : "webrtc_p2p") as "livekit_sfu" | "webrtc_p2p",
    livekitUrl: getLiveKitPublicUrl(),
    iceServers: getWebRtcIceServers(),
    session: {
      id: s.id,
      schoolId: s.schoolId,
      classId: s.classId,
      className: meta?.className ?? "",
      section: meta?.section ?? null,
      subjectId: s.subjectId,
      subjectName: meta?.subjectName ?? "",
      teacherId: s.teacherId,
      teacherName: meta?.teacherName ?? "المعلم",
      unitNumber: s.unitNumber,
      lessonNumber: s.lessonNumber,
      lessonTitle: s.lessonTitle,
      title: s.title,
      description: s.description,
      roomCode: s.roomCode,
      scheduledStart: s.scheduledStart.toISOString(),
      durationMinutes: s.durationMinutes,
      status: computeEffectiveSessionStatus(s.status, s.scheduledStart.toISOString()),
      startedAt: s.startedAt ? s.startedAt.toISOString() : null,
      endedAt: s.endedAt ? s.endedAt.toISOString() : null,
      chatEnabled: s.chatEnabled,
      studentDrawUserId: s.studentDrawUserId,
      studentDrawExpiresAt: s.studentDrawExpiresAt ? s.studentDrawExpiresAt.toISOString() : null,
      studentMicUserId: s.studentMicUserId,
      recordingConsent: s.recordingConsent,
      recordingStatus: s.recordingStatus,
      recordingUrl: s.recordingUrl,
      recordingDurationSec: s.recordingDurationSec,
      activePageIndex: s.activePageIndex,
      pageCount: s.pageCount,
    },
    mediaState: liveRoom?.mediaState ?? {
      cameraOn: false,
      micOn: false,
      screenSharing: false,
      audioOnly: false,
    },
    pages: pagesRes.rows,
    ops: opsRes.rows.map((o) => ({
      seq: Number(o.seq),
      opId: o.opId,
      pageIndex: o.pageIndex,
      actorUserId: o.actorUserId,
      opType: o.opType,
      payload: o.payload,
      createdAt: o.createdAt.toISOString(),
    })),
    participants,
    messages: msgRes.rows.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
    polls: pollsRes.rows.map((p) => {
      const tally = votesByPoll.get(p.id) ?? { counts: [], myVote: null, total: 0 };
      return {
        id: p.id,
        question: p.question,
        options: p.options,
        correctOptionIndex: p.status === "closed" || access.role !== "student" ? p.correctOptionIndex : null,
        status: p.status,
        counts: tally.counts,
        totalVotes: tally.total,
        myVote: tally.myVote,
        createdAt: p.createdAt.toISOString(),
      };
    }),
    files: filesRes.rows.map((f) => ({ ...f, createdAt: f.createdAt.toISOString() })),
  };
}

/* ============================================================================
 * 4. عمليات السبورة المتجهة (حفظ متسلسل + بث فوري + صلاحيات صارمة)
 * ========================================================================== */

export async function persistWhiteboardOpFast(input: {
  sessionId: string;
  pageIndex: number;
  actorUserId: string;
  actorRole: "teacher" | "student" | "admin";
  opId: string;
  opType: WhiteboardOpType;
  payload: WhiteboardOpPayload;
}) {
  const pool = getNotificationPool();
  await pool.query(
    `INSERT INTO live_whiteboard_ops (session_id, page_index, actor_user_id, op_id, op_type, payload)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (session_id, op_id) DO UPDATE SET payload = EXCLUDED.payload`,
    [
      input.sessionId,
      input.pageIndex,
      input.actorUserId,
      input.opId,
      input.opType,
      JSON.stringify(input.payload ?? {}),
    ],
  );
  if (input.actorRole === "student") {
    await pool.query(
      `INSERT INTO live_session_attendance (session_id, user_id, role, interaction_count, connection_state)
       VALUES ($1, $2, 'student', 1, 'connected')
       ON CONFLICT (session_id, user_id) DO UPDATE SET
         interaction_count = live_session_attendance.interaction_count + 1`,
      [input.sessionId, input.actorUserId],
    );
  }
}

export async function appendWhiteboardOpByUserId(
  userId: string,
  input: {
    sessionId: string;
    pageIndex: number;
    opId: string;
    opType: WhiteboardOpType;
    payload: WhiteboardOpPayload;
  },
): Promise<WhiteboardOpRecord> {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  if (!canUserDrawOnWhiteboard(access)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "السبورة للعرض فقط — لا يمكنك الكتابة عليها إلا بإذن المعلم.",
    });
  }
  const pool = getNotificationPool();
  const ins = await pool.query<{ seq: string; createdAt: Date }>(
    `INSERT INTO live_whiteboard_ops (session_id, page_index, actor_user_id, op_id, op_type, payload)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (session_id, op_id) DO UPDATE SET payload = EXCLUDED.payload
     RETURNING seq::text AS seq, created_at AS "createdAt"`,
    [
      access.session.id,
      input.pageIndex,
      access.userId,
      input.opId,
      input.opType,
      JSON.stringify(input.payload ?? {}),
    ],
  );

  // تحديث مؤشر التفاعل للطالب إن كان هو الكاتب (مع ضمان وجود السجل)
  if (access.role === "student") {
    await pool.query(
      `INSERT INTO live_session_attendance (session_id, user_id, role, interaction_count, last_heartbeat_at, connection_state)
       VALUES ($1, $2, 'student', 1, now(), 'connected')
       ON CONFLICT (session_id, user_id) DO UPDATE SET
         interaction_count = live_session_attendance.interaction_count + 1,
         last_heartbeat_at = now()`,
      [access.session.id, access.userId],
    );
  }

  const record: WhiteboardOpRecord = {
    seq: Number(ins.rows[0].seq),
    opId: input.opId,
    pageIndex: input.pageIndex,
    actorUserId: access.userId,
    opType: input.opType,
    payload: input.payload ?? {},
    createdAt: ins.rows[0].createdAt.toISOString(),
  };

  broadcastToLiveRoom(access.session.id, { type: "wb.op", op: record });
  return record;
}

export async function switchOrAddWhiteboardPageByUserId(
  userId: string,
  input: {
    sessionId: string;
    action: "switch" | "add";
    pageIndex?: number;
    title?: string;
    backgroundType?: BoardBackgroundType;
    backgroundUrl?: string;
  },
) {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يتحكم في صفحات السبورة." });
  }
  const pool = getNotificationPool();
  const client = await pool.connect();
  let activePageIndex = access.session.activePageIndex;
  let pageCount = access.session.pageCount;

  try {
    await client.query("BEGIN");
    const locked = await client.query<{ activePageIndex: number; pageCount: number }>(
      `SELECT active_page_index AS "activePageIndex", page_count AS "pageCount"
       FROM live_sessions
       WHERE id = $1
       FOR UPDATE`,
      [access.session.id],
    );
    activePageIndex = locked.rows[0]?.activePageIndex ?? activePageIndex;
    pageCount = locked.rows[0]?.pageCount ?? pageCount;

    if (input.action === "add") {
      const nextIdx = pageCount;
      pageCount += 1;
      activePageIndex = nextIdx;
      await client.query(
        `INSERT INTO live_whiteboard_pages (session_id, page_index, title, background_type, background_url)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (session_id, page_index) DO UPDATE SET
           title = EXCLUDED.title,
           background_type = EXCLUDED.background_type,
           background_url = EXCLUDED.background_url`,
        [
          access.session.id,
          nextIdx,
          input.title?.trim() || `الصفحة ${nextIdx + 1}`,
          input.backgroundType ?? "blank",
          input.backgroundUrl ?? null,
        ],
      );
    } else {
      activePageIndex = Math.max(0, Math.min(input.pageIndex ?? 0, Math.max(0, pageCount - 1)));
    }

    await client.query(
      `UPDATE live_sessions SET active_page_index = $2, page_count = $3, updated_at = now() WHERE id = $1`,
      [access.session.id, activePageIndex, pageCount],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  broadcastToLiveRoom(access.session.id, {
    type: "wb.page_change",
    activePageIndex,
    pageCount,
  });

  return { activePageIndex, pageCount };
}

export async function setStudentWhiteboardPermissionByUserId(
  userId: string,
  input: { sessionId: string; studentUserId: string | null; durationMinutes?: number },
) {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يمكنه منح أو سحب إذن الكتابة على السبورة." });
  }
  const expiresAt =
    input.studentUserId && input.durationMinutes && input.durationMinutes > 0
      ? new Date(Date.now() + input.durationMinutes * 60_000)
      : null;

  await getNotificationPool().query(
    `UPDATE live_sessions
     SET student_draw_user_id = $2,
         student_draw_expires_at = $3,
         updated_at = now()
     WHERE id = $1`,
    [access.session.id, input.studentUserId, expiresAt],
  );

  broadcastToLiveRoom(access.session.id, {
    type: "wb.permissions",
    studentDrawUserId: input.studentUserId,
    studentDrawExpiresAt: expiresAt ? expiresAt.toISOString() : null,
  });
  syncLiveRoomMemoryState(access.session.id, {
    studentDrawUserId: input.studentUserId,
    studentDrawExpiresAtMs: expiresAt ? expiresAt.getTime() : null,
  });

  return {
    studentDrawUserId: input.studentUserId,
    studentDrawExpiresAt: expiresAt ? expiresAt.toISOString() : null,
  };
}

/* ============================================================================
 * 5. التفاعل: المحادثة، رفع اليد، إذن الميكروفون، الاستطلاعات، الملفات، التسجيل
 * ========================================================================== */

export async function sendLiveChatMessageByUserId(
  userId: string,
  input: { sessionId: string; kind: "chat" | "question"; body: string },
) {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  if (access.role === "student" && !access.session.chatEnabled) {
    throw new TRPCError({ code: "FORBIDDEN", message: "أغلق المعلم المحادثة حالياً." });
  }
  const text = input.body.trim();
  if (!text) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "نص الرسالة فارغ." });
  }
  const pool = getNotificationPool();
  const ins = await pool.query<{ id: string; createdAt: Date }>(
    `INSERT INTO live_session_messages (session_id, sender_user_id, sender_name, sender_role, kind, body)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, created_at AS "createdAt"`,
    [access.session.id, access.userId, access.userName, access.role, input.kind, text],
  );

  await pool.query(
    `INSERT INTO live_session_attendance (session_id, user_id, role, interaction_count, last_heartbeat_at, connection_state)
     VALUES ($1, $2, $3, 1, now(), 'connected')
     ON CONFLICT (session_id, user_id) DO UPDATE SET
       interaction_count = live_session_attendance.interaction_count + 1,
       last_heartbeat_at = now()`,
    [access.session.id, access.userId, access.role],
  );

  const msg = {
    id: ins.rows[0].id,
    senderUserId: access.userId,
    senderName: access.userName,
    senderRole: access.role,
    kind: input.kind,
    body: text,
    createdAt: ins.rows[0].createdAt.toISOString(),
  };

  broadcastToLiveRoom(access.session.id, { type: "chat.message", message: msg });
  return msg;
}

export async function toggleLiveChatByUserId(
  userId: string,
  input: { sessionId: string; enabled: boolean },
) {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يتحكم في فتح وإغلاق المحادثة." });
  }
  await getNotificationPool().query(
    `UPDATE live_sessions SET chat_enabled = $2, updated_at = now() WHERE id = $1`,
    [access.session.id, input.enabled],
  );
  broadcastToLiveRoom(access.session.id, { type: "chat.toggle", enabled: input.enabled });
  syncLiveRoomMemoryState(access.session.id, { chatEnabled: input.enabled });
  return { chatEnabled: input.enabled };
}

export async function setHandRaisedByUserId(
  userId: string,
  input: { sessionId: string; raised: boolean },
) {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  const pool = getNotificationPool();
  await pool.query(
    `INSERT INTO live_session_attendance (session_id, user_id, role, hand_raised, hand_raised_at, interaction_count, connection_state)
     VALUES ($1, $2, $3, $4, CASE WHEN $4 THEN now() ELSE NULL END, 1, 'connected')
     ON CONFLICT (session_id, user_id) DO UPDATE SET
       hand_raised = EXCLUDED.hand_raised,
       hand_raised_at = CASE WHEN EXCLUDED.hand_raised THEN now() ELSE NULL END,
       interaction_count = live_session_attendance.interaction_count + CASE WHEN EXCLUDED.hand_raised THEN 1 ELSE 0 END,
       last_heartbeat_at = now()`,
    [access.session.id, access.userId, access.role, input.raised],
  );
  await broadcastPresenceSnapshot(access.session.id);
  return { handRaised: input.raised };
}

export async function grantStudentMicByUserId(
  userId: string,
  input: { sessionId: string; studentUserId: string | null },
) {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يمكنه فتح الميكروفون للطلاب." });
  }
  await getNotificationPool().query(
    `UPDATE live_sessions SET student_mic_user_id = $2, updated_at = now() WHERE id = $1`,
    [access.session.id, input.studentUserId],
  );
  broadcastToLiveRoom(access.session.id, {
    type: "rtc.mic_permission",
    studentMicUserId: input.studentUserId,
  });
  syncLiveRoomMemoryState(access.session.id, { studentMicUserId: input.studentUserId });
  await broadcastPresenceSnapshot(access.session.id);
  return { studentMicUserId: input.studentUserId };
}

export async function recordAttendanceHeartbeatByUserId(
  userId: string,
  input: { sessionId: string; engaged: boolean; deltaSeconds?: number },
) {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  // حماية ضد تضخيم الحضور (AUD-05): تقييد الزيادة بزمن الخادم الحقيقي المنقضي منذ آخر نبضة (بحد أقصى 60ث، ولأول نبضة فقط حتى 30ث)
  const requestedStep = Math.min(Math.max(input.deltaSeconds ?? 15, 1), 30);
  const isEngaged = Boolean(input.engaged);

  await getNotificationPool().query(
    `INSERT INTO live_session_attendance (session_id, user_id, role, connected_seconds, engaged_seconds, last_heartbeat_at, connection_state)
     VALUES ($1, $2, $3, $4, CASE WHEN $5::boolean THEN $4 ELSE 0 END, now(), 'connected')
     ON CONFLICT (session_id, user_id) DO UPDATE SET
       connected_seconds = live_session_attendance.connected_seconds + (
         CASE
           WHEN live_session_attendance.connected_seconds = 0 THEN $4
           ELSE LEAST(60, GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - live_session_attendance.last_heartbeat_at)))::int))
         END
       ),
       engaged_seconds = live_session_attendance.engaged_seconds + (
         CASE
           WHEN NOT $5::boolean THEN 0
           WHEN live_session_attendance.connected_seconds = 0 THEN $4
           ELSE LEAST(60, GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - live_session_attendance.last_heartbeat_at)))::int))
         END
       ),
       last_heartbeat_at = now(),
       connection_state = 'connected',
       left_at = NULL`,
    [access.session.id, access.userId, access.role, requestedStep, isEngaged],
  );
  return { ok: true as const };
}

export async function markParticipantDisconnected(sessionId: string, userId: string) {
  await getNotificationPool().query(
    `UPDATE live_session_attendance
     SET connection_state = 'disconnected',
         left_at = now(),
         hand_raised = false
     WHERE session_id = $1 AND user_id = $2`,
    [sessionId, userId],
  );
  await broadcastPresenceSnapshot(sessionId);
}

export async function broadcastPresenceSnapshot(sessionId: string) {
  const pool = getNotificationPool();
  const [sessRes, attRes] = await Promise.all([
    pool.query<{ studentDrawUserId: string | null; studentMicUserId: string | null }>(
      `SELECT student_draw_user_id AS "studentDrawUserId", student_mic_user_id AS "studentMicUserId"
       FROM live_sessions WHERE id = $1 LIMIT 1`,
      [sessionId],
    ),
    pool.query<{
      userId: string;
      name: string | null;
      role: "teacher" | "student" | "admin";
      connectionState: string;
      handRaised: boolean;
      connectedSeconds: number;
      engagedSeconds: number;
      interactionCount: number;
    }>(
      `SELECT a.user_id AS "userId",
              au.name,
              a.role,
              a.connection_state AS "connectionState",
              a.hand_raised AS "handRaised",
              a.connected_seconds AS "connectedSeconds",
              a.engaged_seconds AS "engagedSeconds",
              a.interaction_count AS "interactionCount"
       FROM live_session_attendance a
       JOIN app_users au ON au.id = a.user_id
       WHERE a.session_id = $1
       ORDER BY CASE WHEN a.role = 'teacher' THEN 0 ELSE 1 END, a.hand_raised DESC, au.name ASC`,
      [sessionId],
    ),
  ]);
  const s = sessRes.rows[0];
  const wsConnected = getConnectedUserIds(sessionId);
  const participants: LiveParticipantSummary[] = attRes.rows.map((r) => ({
    userId: r.userId,
    name: r.name ?? "مشارك",
    role: r.role,
    connected: wsConnected.has(r.userId) || r.connectionState === "connected",
    handRaised: r.handRaised,
    canDraw: r.role !== "student" || r.userId === s?.studentDrawUserId,
    canSpeak: r.role !== "student" || r.userId === s?.studentMicUserId,
    connectedSeconds: r.connectedSeconds,
    engagedSeconds: r.engagedSeconds,
    interactionCount: r.interactionCount,
  }));
  broadcastToLiveRoom(sessionId, { type: "presence.update", participants });
}

export async function createLivePoll(
  user: LearningUser,
  input: { sessionId: string; question: string; options: string[]; correctOptionIndex?: number | null },
) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يمكنه إنشاء استطلاع أو سؤال سريع." });
  }
  const cleanOptions = input.options.map((o) => o.trim()).filter(Boolean);
  if (cleanOptions.length < 2) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "يجب إدخال خيارين على الأقل." });
  }
  const ins = await getNotificationPool().query<{ id: string }>(
    `INSERT INTO live_session_polls (session_id, created_by, question, options, correct_option_index)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     RETURNING id`,
    [
      access.session.id,
      access.userId,
      input.question.trim(),
      JSON.stringify(cleanOptions),
      input.correctOptionIndex ?? null,
    ],
  );
  broadcastToLiveRoom(access.session.id, { type: "poll.updated", sessionId: access.session.id });
  return { pollId: ins.rows[0].id };
}

export async function voteLivePoll(
  user: LearningUser,
  input: { sessionId: string; pollId: string; optionIndex: number },
) {
  const access = await verifySessionAccess(user, input.sessionId);
  const pool = getNotificationPool();
  const pollRes = await pool.query<{ status: string; options: string[] }>(
    `SELECT status, options FROM live_session_polls WHERE id = $1 AND session_id = $2 LIMIT 1`,
    [input.pollId, access.session.id],
  );
  const poll = pollRes.rows[0];
  if (!poll || poll.status !== "open") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الاستطلاع مغلق أو غير متاح." });
  }
  if (input.optionIndex < 0 || input.optionIndex >= poll.options.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "خيار غير صالح." });
  }
  await pool.query(
    `INSERT INTO live_session_poll_votes (poll_id, user_id, option_index)
     VALUES ($1, $2, $3)
     ON CONFLICT (poll_id, user_id) DO UPDATE SET option_index = EXCLUDED.option_index`,
    [input.pollId, access.userId, input.optionIndex],
  );
  await pool.query(
    `UPDATE live_session_attendance SET interaction_count = interaction_count + 1, last_heartbeat_at = now()
     WHERE session_id = $1 AND user_id = $2`,
    [access.session.id, access.userId],
  );
  broadcastToLiveRoom(access.session.id, { type: "poll.updated", sessionId: access.session.id });
  return { ok: true as const };
}

export async function closeLivePoll(user: LearningUser, input: { sessionId: string; pollId: string }) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يمكنه إغلاق الاستطلاع." });
  }
  await getNotificationPool().query(
    `UPDATE live_session_polls SET status = 'closed', closed_at = now() WHERE id = $1 AND session_id = $2`,
    [input.pollId, access.session.id],
  );
  broadcastToLiveRoom(access.session.id, { type: "poll.updated", sessionId: access.session.id });
  return { ok: true as const };
}

export async function shareSessionFile(
  user: LearningUser,
  input: {
    sessionId: string;
    title: string;
    fileType: "pdf" | "image" | "presentation";
    fileUrl: string;
    pageCount?: number;
    setAsBoardPage?: boolean;
  },
) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يمكنه مشاركة الملفات في الحصة." });
  }
  const pool = getNotificationPool();
  const ins = await pool.query<{ id: string }>(
    `INSERT INTO live_session_files (session_id, uploaded_by, title, file_type, file_url, page_count, current_page)
     VALUES ($1, $2, $3, $4, $5, $6, 1)
     RETURNING id`,
    [
      access.session.id,
      access.userId,
      input.title.trim(),
      input.fileType,
      input.fileUrl.trim(),
      Math.max(1, input.pageCount ?? 1),
    ],
  );

  if (input.setAsBoardPage) {
    await switchOrAddWhiteboardPageByUserId(access.userId, {
      sessionId: access.session.id,
      action: "add",
      title: input.title.trim(),
      backgroundType: input.fileType === "pdf" ? "pdf_page" : "image",
      backgroundUrl: input.fileUrl.trim(),
    });
  }

  broadcastToLiveRoom(access.session.id, {
    type: "file.updated",
    sessionId: access.session.id,
    fileId: ins.rows[0].id,
    currentPage: 1,
  });

  return { fileId: ins.rows[0].id };
}

export async function syncSessionFilePageByUserId(
  userId: string,
  input: { sessionId: string; fileId: string; currentPage: number },
) {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يتحكم في تقليب صفحات الملف." });
  }
  const safePage = Math.max(1, input.currentPage);
  await getNotificationPool().query(
    `UPDATE live_session_files SET current_page = $3 WHERE id = $1 AND session_id = $2`,
    [input.fileId, access.session.id, safePage],
  );
  broadcastToLiveRoom(access.session.id, {
    type: "file.updated",
    sessionId: access.session.id,
    fileId: input.fileId,
    currentPage: safePage,
  });
  return { currentPage: safePage };
}

export async function updateRecordingStateByUserId(
  userId: string,
  input: {
    sessionId: string;
    consent: boolean;
    status: "none" | "recording" | "available";
    recordingUrl?: string | null;
    durationSec?: number;
  },
) {
  const access = await verifySessionAccessByUserId(userId, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "المعلم فقط يتحكم في تسجيل الحصة." });
  }
  if (input.status === "recording" && !input.consent) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "لا يمكن بدء التسجيل قبل تأكيد موافقة المعلم وإشعار الطلاب بحالة التسجيل.",
    });
  }
  if (input.recordingUrl && input.recordingUrl.trim().startsWith("blob:")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "لا يُسمح بحفظ رابط blob محلي؛ يجب رفع التسجيل إلى الخادم المحمي.",
    });
  }
  await getNotificationPool().query(
    `UPDATE live_sessions
     SET recording_consent = $2,
         recording_status = $3,
         recording_url = COALESCE($4, recording_url),
         recording_duration_sec = GREATEST(recording_duration_sec, COALESCE($5, 0)),
         updated_at = now()
     WHERE id = $1`,
    [
      access.session.id,
      input.consent,
      input.status,
      input.recordingUrl ?? null,
      input.durationSec ?? 0,
    ],
  );

  broadcastToLiveRoom(access.session.id, {
    type: "recording.state",
    status: input.status,
    consent: input.consent,
  });
  return { ok: true as const };
}
