import { TRPCError } from "@trpc/server";
import { computeEffectiveSessionStatus, type LiveSessionStatus } from "../shared/live-classroom";
import { generateAiTutorReply } from "./ai-tutor-provider";
import { writeAuditLog } from "./audit-db";
import type { LearningUser } from "./learning-shared";
import { broadcastToLiveRoom } from "./live-classroom-broker";
import { verifySessionAccess } from "./live-classroom-db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { createTask } from "./tasks-db";

export async function logLiveSessionEvent(
  sessionId: string,
  actorUserId: string | null,
  eventType: string,
  payload: Record<string, unknown> = {},
) {
  try {
    await getNotificationPool().query(
      `INSERT INTO live_session_events (session_id, actor_user_id, event_type, payload)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [sessionId, actorUserId, eventType, JSON.stringify(payload)],
    );
  } catch {
    // لا نُفشل العملية الأساسية إذا تعذر تسجيل الحدث التكميلي
  }
}

/* ============================================================================
 * 1. إلغاء حصة مجدولة مع تنبيه الطلاب وتسجيل الحدث
 * ========================================================================== */

export async function cancelLiveSession(
  user: LearningUser,
  input: { sessionId: string; reason?: string },
) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "إلغاء الحصة مقصور على المعلم أو إدارة المدرسة." });
  }
  const pool = getNotificationPool();
  await pool.query(
    `UPDATE live_sessions
     SET status = 'cancelled',
         ended_at = COALESCE(ended_at, now()),
         updated_at = now()
     WHERE id = $1`,
    [access.session.id],
  );
  await logLiveSessionEvent(access.session.id, access.userId, "session_cancelled", {
    reason: input.reason?.trim() || null,
  });
  await writeAuditLog({
    schoolId: access.session.schoolId,
    actorOpenId: user.openId,
    actorUserId: access.userId,
    action: "live_classroom.session_cancelled",
    targetType: "live_session",
    targetId: access.session.id,
    metadata: { reason: input.reason?.trim() || null },
  });
  broadcastToLiveRoom(access.session.id, { type: "session.status", status: "cancelled" });
  return { ok: true as const, status: "cancelled" as const };
}

/* ============================================================================
 * 2. مركز الإشراف الإداري على الفصول المباشرة + إدارة صلاحيات التسجيل والتفاعل
 * ========================================================================== */

export async function getAdminLiveOverview(user: LearningUser, input?: { schoolId?: string }) {
  const userId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const schoolsRes = await pool.query<{ schoolId: string; schoolName: string }>(
    `SELECT sm.school_id AS "schoolId", s.name AS "schoolName"
     FROM school_memberships sm
     JOIN schools s ON s.id = sm.school_id
     WHERE sm.user_id = $1 AND sm.role = 'school_admin' AND sm.active = true
     ORDER BY s.name`,
    [userId],
  );
  const schoolIds = schoolsRes.rows.map((r) => r.schoolId);
  if (!schoolIds.length) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لوحة إشراف الفصول المباشرة مخصصة لإدارة المدرسة." });
  }
  const targetSchoolIds =
    input?.schoolId && schoolIds.includes(input.schoolId) ? [input.schoolId] : schoolIds;

  const [sessionsRes, eventsRes] = await Promise.all([
    pool.query<{
      id: string;
      schoolId: string;
      schoolName: string;
      classId: string;
      className: string;
      section: string | null;
      subjectId: string;
      subjectName: string;
      teacherId: string;
      teacherName: string;
      title: string;
      lessonTitle: string | null;
      roomCode: string;
      scheduledStart: Date;
      durationMinutes: number;
      status: string;
      startedAt: Date | null;
      endedAt: Date | null;
      recordingAllowed: boolean;
      studentInteractionAllowed: boolean;
      recordingStatus: "none" | "recording" | "available";
      recordingUrl: string | null;
      attendeesCount: number;
      enrolledCount: number;
      avgConnectedMinutes: number;
    }>(
      `SELECT ls.id,
              ls.school_id AS "schoolId",
              sc.name AS "schoolName",
              ls.class_id AS "classId",
              c.name AS "className",
              c.section,
              ls.subject_id AS "subjectId",
              s.name AS "subjectName",
              ls.teacher_id AS "teacherId",
              COALESCE(t.name, t.open_id) AS "teacherName",
              ls.title,
              ls.lesson_title AS "lessonTitle",
              ls.room_code AS "roomCode",
              ls.scheduled_start AS "scheduledStart",
              ls.duration_minutes AS "durationMinutes",
              ls.status,
              ls.started_at AS "startedAt",
              ls.ended_at AS "endedAt",
              COALESCE(ls.recording_allowed, true) AS "recordingAllowed",
              COALESCE(ls.student_interaction_allowed, true) AS "studentInteractionAllowed",
              ls.recording_status AS "recordingStatus",
              ls.recording_url AS "recordingUrl",
              (SELECT count(*)::int FROM live_session_attendance a WHERE a.session_id = ls.id AND a.role = 'student') AS "attendeesCount",
              (SELECT count(*)::int FROM class_members cm WHERE cm.class_id = ls.class_id) AS "enrolledCount",
              COALESCE((SELECT round(avg(a.connected_seconds) / 60.0)::int FROM live_session_attendance a WHERE a.session_id = ls.id AND a.role = 'student'), 0) AS "avgConnectedMinutes"
       FROM live_sessions ls
       JOIN schools sc ON sc.id = ls.school_id
       JOIN classes c ON c.id = ls.class_id
       JOIN subjects s ON s.id = ls.subject_id
       JOIN app_users t ON t.id = ls.teacher_id
       WHERE ls.school_id = ANY($1::uuid[])
       ORDER BY (ls.status = 'live') DESC, ls.scheduled_start DESC
       LIMIT 60`,
      [targetSchoolIds],
    ),
    pool.query<{
      id: string;
      sessionId: string;
      sessionTitle: string;
      actorName: string | null;
      eventType: string;
      payload: Record<string, unknown>;
      createdAt: Date;
    }>(
      `SELECT e.id,
              e.session_id AS "sessionId",
              ls.title AS "sessionTitle",
              COALESCE(u.name, u.open_id) AS "actorName",
              e.event_type AS "eventType",
              e.payload,
              e.created_at AS "createdAt"
       FROM live_session_events e
       JOIN live_sessions ls ON ls.id = e.session_id
       LEFT JOIN app_users u ON u.id = e.actor_user_id
       WHERE ls.school_id = ANY($1::uuid[])
       ORDER BY e.created_at DESC
       LIMIT 35`,
      [targetSchoolIds],
    ),
  ]);

  const sessions = sessionsRes.rows.map((r) => {
    const status = computeEffectiveSessionStatus(r.status, r.scheduledStart.toISOString());
    const attendanceRate =
      r.enrolledCount > 0 ? Math.min(100, Math.round((r.attendeesCount / r.enrolledCount) * 100)) : 0;
    return {
      ...r,
      status,
      attendanceRate,
      scheduledStart: r.scheduledStart.toISOString(),
      startedAt: r.startedAt ? r.startedAt.toISOString() : null,
      endedAt: r.endedAt ? r.endedAt.toISOString() : null,
    };
  });

  const activeLiveCount = sessions.filter((s) => s.status === "live").length;
  const scheduledCount = sessions.filter((s) => s.status === "scheduled" || s.status === "starting_soon").length;
  const endedCount = sessions.filter((s) => s.status === "ended").length;
  const cancelledCount = sessions.filter((s) => s.status === "cancelled").length;
  const activeTeachersCount = new Set(sessions.filter((s) => s.status === "live" || s.status === "ended").map((s) => s.teacherId)).size;
  const totalPresentStudents = sessions.reduce((acc, s) => acc + s.attendeesCount, 0);
  const recordingsCount = sessions.filter((s) => s.recordingStatus === "available" && Boolean(s.recordingUrl)).length;
  const totalDurationMinutes = sessions.reduce((acc, s) => acc + s.durationMinutes, 0);
  const measured = sessions.filter((s) => s.enrolledCount > 0 && (s.status === "live" || s.status === "ended"));
  const avgAttendanceRate = measured.length
    ? Math.round(measured.reduce((acc, s) => acc + s.attendanceRate, 0) / measured.length)
    : 0;

  return {
    schools: schoolsRes.rows,
    kpis: {
      activeLiveCount,
      scheduledCount,
      endedCount,
      cancelledCount,
      activeTeachersCount,
      totalPresentStudents,
      avgAttendanceRate,
      totalDurationMinutes,
      recordingsCount,
    },
    sessions,
    recentEvents: eventsRes.rows.map((e) => ({
      ...e,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

export async function updateLiveSessionPolicy(
  user: LearningUser,
  input: {
    sessionId: string;
    recordingAllowed?: boolean;
    studentInteractionAllowed?: boolean;
  },
) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "إدارة صلاحيات التسجيل والتفاعل مقصورة على إدارة المدرسة." });
  }
  const pool = getNotificationPool();
  const updated = await pool.query<{ recordingAllowed: boolean; studentInteractionAllowed: boolean }>(
    `UPDATE live_sessions
     SET recording_allowed = COALESCE($2, recording_allowed),
         student_interaction_allowed = COALESCE($3, student_interaction_allowed),
         chat_enabled = CASE WHEN $3 = false THEN false ELSE chat_enabled END,
         updated_at = now()
     WHERE id = $1
     RETURNING recording_allowed AS "recordingAllowed",
               student_interaction_allowed AS "studentInteractionAllowed"`,
    [access.session.id, input.recordingAllowed ?? null, input.studentInteractionAllowed ?? null],
  );
  const row = updated.rows[0];
  await logLiveSessionEvent(access.session.id, access.userId, "admin_policy_updated", {
    recordingAllowed: row.recordingAllowed,
    studentInteractionAllowed: row.studentInteractionAllowed,
  });
  await writeAuditLog({
    schoolId: access.session.schoolId,
    actorOpenId: user.openId,
    actorUserId: access.userId,
    action: "live_classroom.policy_updated",
    targetType: "live_session",
    targetId: access.session.id,
    after: row,
  });
  if (input.studentInteractionAllowed === false) {
    broadcastToLiveRoom(access.session.id, { type: "chat.toggle", enabled: false });
  }
  return { ok: true as const, ...row };
}

/* ============================================================================
 * 3. تقرير الحضور التفصيلي (حاضر / متأخر / جزئي / غائب + مرات إعادة الاتصال + سجل الأحداث)
 * ========================================================================== */

export async function getLiveSessionReport(user: LearningUser, input: { sessionId: string }) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "التقرير الشامل للحصة متاح للمعلم وإدارة المدرسة." });
  }
  const pool = getNotificationPool();
  const [metaRes, rosterRes, filesRes, eventsRes] = await Promise.all([
    pool.query<{
      postClassSummary: string | null;
      postClassTaskId: string | null;
      recordingAllowed: boolean;
      studentInteractionAllowed: boolean;
      className: string;
      section: string | null;
      subjectName: string;
      teacherName: string;
    }>(
      `SELECT ls.post_class_summary AS "postClassSummary",
              ls.post_class_task_id AS "postClassTaskId",
              COALESCE(ls.recording_allowed, true) AS "recordingAllowed",
              COALESCE(ls.student_interaction_allowed, true) AS "studentInteractionAllowed",
              c.name AS "className",
              c.section,
              s.name AS "subjectName",
              COALESCE(t.name, t.open_id) AS "teacherName"
       FROM live_sessions ls
       JOIN classes c ON c.id = ls.class_id
       JOIN subjects s ON s.id = ls.subject_id
       JOIN app_users t ON t.id = ls.teacher_id
       WHERE ls.id = $1 LIMIT 1`,
      [access.session.id],
    ),
    pool.query<{
      studentId: string;
      studentName: string;
      joinedAt: Date | null;
      leftAt: Date | null;
      connectedSeconds: number;
      engagedSeconds: number;
      interactionCount: number;
      reconnectCount: number;
      connectionState: string | null;
    }>(
      `SELECT cm.student_id AS "studentId",
              COALESCE(u.name, u.open_id) AS "studentName",
              a.joined_at AS "joinedAt",
              a.left_at AS "leftAt",
              COALESCE(a.connected_seconds, 0)::int AS "connectedSeconds",
              COALESCE(a.engaged_seconds, 0)::int AS "engagedSeconds",
              COALESCE(a.interaction_count, 0)::int AS "interactionCount",
              COALESCE(a.reconnect_count, 0)::int AS "reconnectCount",
              a.connection_state AS "connectionState"
       FROM class_members cm
       JOIN app_users u ON u.id = cm.student_id
       LEFT JOIN live_session_attendance a ON a.session_id = $1 AND a.user_id = cm.student_id
       WHERE cm.class_id = $2
       ORDER BY (a.joined_at IS NULL) ASC, COALESCE(u.name, u.open_id) ASC`,
      [access.session.id, access.session.classId],
    ),
    pool.query<{ id: string; title: string; fileType: string; fileUrl: string }>(
      `SELECT id, title, file_type AS "fileType", file_url AS "fileUrl"
       FROM live_session_files WHERE session_id = $1 ORDER BY created_at DESC`,
      [access.session.id],
    ),
    pool.query<{ id: string; actorName: string | null; eventType: string; payload: Record<string, unknown>; createdAt: Date }>(
      `SELECT e.id, COALESCE(u.name, u.open_id) AS "actorName", e.event_type AS "eventType", e.payload, e.created_at AS "createdAt"
       FROM live_session_events e
       LEFT JOIN app_users u ON u.id = e.actor_user_id
       WHERE e.session_id = $1
       ORDER BY e.created_at DESC
       LIMIT 40`,
      [access.session.id],
    ),
  ]);

  const startBaseMs = (access.session.startedAt ?? access.session.scheduledStart).getTime();
  const minPresentSec = Math.max(60, Math.round(access.session.durationMinutes * 60 * 0.25));

  const attendance = rosterRes.rows.map((r) => {
    let status: "present" | "late" | "partial" | "absent" = "absent";
    if (r.joinedAt) {
      const lateMin = (r.joinedAt.getTime() - startBaseMs) / 60_000;
      if (lateMin > 10) status = "late";
      else if (r.connectedSeconds > 0 && r.connectedSeconds < minPresentSec && access.session.status === "ended") status = "partial";
      else status = "present";
    }
    return {
      studentId: r.studentId,
      studentName: r.studentName,
      status,
      joinedAt: r.joinedAt ? r.joinedAt.toISOString() : null,
      leftAt: r.leftAt ? r.leftAt.toISOString() : null,
      connectedSeconds: r.connectedSeconds,
      engagedSeconds: r.engagedSeconds,
      interactionCount: r.interactionCount,
      reconnectCount: r.reconnectCount,
    };
  });

  const presentCount = attendance.filter((a) => a.status !== "absent").length;
  const absentCount = attendance.length - presentCount;
  const attendanceRate = attendance.length ? Math.round((presentCount / attendance.length) * 100) : 0;
  const meta = metaRes.rows[0];

  return {
    session: {
      id: access.session.id,
      title: access.session.title,
      lessonTitle: access.session.lessonTitle,
      unitNumber: access.session.unitNumber,
      lessonNumber: access.session.lessonNumber,
      roomCode: access.session.roomCode,
      className: meta?.className ?? "",
      section: meta?.section ?? null,
      subjectName: meta?.subjectName ?? "",
      teacherName: meta?.teacherName ?? "",
      status: computeEffectiveSessionStatus(access.session.status, access.session.scheduledStart.toISOString()),
      scheduledStart: access.session.scheduledStart.toISOString(),
      durationMinutes: access.session.durationMinutes,
      recordingStatus: access.session.recordingStatus,
      recordingUrl: access.session.recordingUrl,
      recordingAllowed: meta?.recordingAllowed ?? true,
      studentInteractionAllowed: meta?.studentInteractionAllowed ?? true,
      postClassSummary: meta?.postClassSummary ?? null,
      postClassTaskId: meta?.postClassTaskId ?? null,
    },
    summary: {
      totalStudents: attendance.length,
      presentCount,
      absentCount,
      attendanceRate,
    },
    attendance,
    files: filesRes.rows,
    events: eventsRes.rows.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
  };
}

/* ============================================================================
 * 4. متابعة ولي الأمر لحصص الأبناء المباشرة والحضور والملفات والتسجيلات
 * ========================================================================== */

export async function listLiveSessionsForParent(user: LearningUser, input?: { studentId?: string }) {
  const parentId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const childrenRes = await pool.query<{ studentId: string; studentName: string }>(
    `SELECT psl.student_id AS "studentId", COALESCE(u.name, u.open_id) AS "studentName"
     FROM parent_student_links psl
     JOIN app_users u ON u.id = psl.student_id
     WHERE psl.parent_id = $1`,
    [parentId],
  );
  const childIds = childrenRes.rows
    .map((c) => c.studentId)
    .filter((id) => !input?.studentId || id === input.studentId);

  if (!childIds.length) return [];

  const res = await pool.query<{
    sessionId: string;
    studentId: string;
    studentName: string;
    title: string;
    lessonTitle: string | null;
    subjectName: string;
    teacherName: string;
    className: string;
    section: string | null;
    status: string;
    scheduledStart: Date;
    durationMinutes: number;
    recordingAllowed: boolean;
    recordingStatus: "none" | "recording" | "available";
    recordingUrl: string | null;
    joinedAt: Date | null;
    connectedSeconds: number;
    engagedSeconds: number;
    interactionCount: number;
    reconnectCount: number;
    filesCount: number;
  }>(
    `SELECT ls.id AS "sessionId",
            cm.student_id AS "studentId",
            COALESCE(stu.name, stu.open_id) AS "studentName",
            ls.title,
            ls.lesson_title AS "lessonTitle",
            s.name AS "subjectName",
            COALESCE(t.name, t.open_id) AS "teacherName",
            c.name AS "className",
            c.section,
            ls.status,
            ls.scheduled_start AS "scheduledStart",
            ls.duration_minutes AS "durationMinutes",
            COALESCE(ls.recording_allowed, true) AS "recordingAllowed",
            ls.recording_status AS "recordingStatus",
            ls.recording_url AS "recordingUrl",
            a.joined_at AS "joinedAt",
            COALESCE(a.connected_seconds, 0)::int AS "connectedSeconds",
            COALESCE(a.engaged_seconds, 0)::int AS "engagedSeconds",
            COALESCE(a.interaction_count, 0)::int AS "interactionCount",
            COALESCE(a.reconnect_count, 0)::int AS "reconnectCount",
            (SELECT count(*)::int FROM live_session_files f WHERE f.session_id = ls.id) AS "filesCount"
     FROM class_members cm
     JOIN app_users stu ON stu.id = cm.student_id
     JOIN live_sessions ls ON ls.class_id = cm.class_id
     JOIN classes c ON c.id = ls.class_id
     JOIN subjects s ON s.id = ls.subject_id
     JOIN app_users t ON t.id = ls.teacher_id
     LEFT JOIN live_session_attendance a ON a.session_id = ls.id AND a.user_id = cm.student_id
     WHERE cm.student_id = ANY($1::uuid[])
       AND (ls.allowed_student_ids IS NULL OR ls.allowed_student_ids @> to_jsonb(cm.student_id::text))
     ORDER BY ls.scheduled_start DESC
     LIMIT 30`,
    [childIds],
  );

  return res.rows.map((r) => {
    const effectiveStatus = computeEffectiveSessionStatus(r.status, r.scheduledStart.toISOString());
    const attendanceLabel = r.joinedAt
      ? "حاضر"
      : effectiveStatus === "ended"
        ? "غائب"
        : effectiveStatus === "live"
          ? "لم ينضم بعد"
          : "مجدولة";
    return {
      ...r,
      status: effectiveStatus,
      attendanceLabel,
      recordingUrl: r.recordingAllowed && r.recordingStatus === "available" ? r.recordingUrl : null,
      scheduledStart: r.scheduledStart.toISOString(),
      joinedAt: r.joinedAt ? r.joinedAt.toISOString() : null,
    };
  });
}

/* ============================================================================
 * 5. التكامل الذكي ما بعد الحصة: تلخيص بالمعلم الذكي AI + إنشاء واجب بمراجعة المعلم
 * ========================================================================== */

export async function generatePostClassAiSummary(user: LearningUser, input: { sessionId: string }) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "تلخيص الحصة للمعلم وإدارة المدرسة فقط." });
  }
  const pool = getNotificationPool();
  const [metaRes, wbTextRes, questionsRes] = await Promise.all([
    pool.query<{ subjectName: string; className: string }>(
      `SELECT s.name AS "subjectName", c.name AS "className"
       FROM live_sessions ls
       JOIN subjects s ON s.id = ls.subject_id
       JOIN classes c ON c.id = ls.class_id
       WHERE ls.id = $1 LIMIT 1`,
      [access.session.id],
    ),
    pool.query<{ opType: string; payload: { text?: string } }>(
      `SELECT op_type AS "opType", payload
       FROM live_whiteboard_ops
       WHERE session_id = $1 AND reverted = false AND op_type IN ('text', 'equation')
       ORDER BY seq ASC LIMIT 30`,
      [access.session.id],
    ),
    pool.query<{ body: string }>(
      `SELECT body FROM live_session_messages
       WHERE session_id = $1 AND kind = 'question'
       ORDER BY created_at ASC LIMIT 15`,
      [access.session.id],
    ),
  ]);

  const subjectName = metaRes.rows[0]?.subjectName ?? "المادة الدراسية";
  const gradeLabel = metaRes.rows[0]?.className ?? null;
  const boardNotes = wbTextRes.rows
    .map((r) => (typeof r.payload?.text === "string" ? r.payload.text.trim() : ""))
    .filter(Boolean);
  const studentQuestions = questionsRes.rows.map((q) => q.body.trim()).filter(Boolean);

  const aiReply = await generateAiTutorReply({
    studentId: access.userId,
    service: "summarize",
    level: "medium",
    userPrompt: [
      `أعدّ تقريراً موجزاً منظماً بعد انتهاء الحصة المباشرة «${access.session.title}» يتضمن:`,
      `1) ملخصاً مركزاً لما تم شرحه.`,
      `2) 3 أسئلة مراجعة قصيرة للطلاب.`,
      `3) مقترح تمرين منزلي تطبيقي.`,
      boardNotes.length ? `مقتطفات ونصوص من السبورة الذكية:\n- ${boardNotes.join("\n- ")}` : "",
      studentQuestions.length ? `أبرز أسئلة الطلاب أثناء الحصة:\n- ${studentQuestions.join("\n- ")}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
    history: [],
    ctx: {
      gradeLabel,
      subjectName,
      unitNumber: access.session.unitNumber,
      unitName: null,
      lessonNumber: access.session.lessonNumber,
      lessonTitle: access.session.lessonTitle || access.session.title,
      lessonTopic: access.session.description,
      pagesRef: null,
      keyPoints: boardNotes.slice(0, 8),
      homeworkInstructions: null,
      reviewActivities: [],
      libraryResources: [],
      upcomingExams: [],
      weakTopics: [],
      pendingTasksSummary: [],
    },
    skipMemoryRateLimit: true,
  });

  await pool.query(
    `UPDATE live_sessions SET post_class_summary = $2, updated_at = now() WHERE id = $1`,
    [access.session.id, aiReply.content],
  );
  await logLiveSessionEvent(access.session.id, access.userId, "ai_summary_generated", {
    provider: aiReply.provider,
    boardNotesCount: boardNotes.length,
    studentQuestionsCount: studentQuestions.length,
  });

  const lessonLabel = access.session.lessonTitle || access.session.title;
  return {
    summary: aiReply.content,
    provider: aiReply.provider,
    suggestedHomeworkTitle: `واجب مراجعة: ${lessonLabel}`,
    suggestedHomeworkDescription: `مراجعة ملخص الحصة المباشرة «${access.session.title}» وحل التمارين التطبيقية على الدرس.`,
    boardNotesCount: boardNotes.length,
  };
}

export async function createHomeworkFromLiveSession(
  user: LearningUser,
  input: {
    sessionId: string;
    title: string;
    description?: string;
    executionDate?: string;
    durationMinutes?: number;
    priority?: "عالية" | "متوسطة" | "منخفضة";
    publishStatus?: "draft" | "published";
  },
) {
  const access = await verifySessionAccess(user, input.sessionId);
  if (access.role === "student") {
    throw new TRPCError({ code: "FORBIDDEN", message: "إنشاء الواجب من الحصة مقصور على المعلم أو إدارة المدرسة." });
  }
  const pool = getNotificationPool();
  const studentsRes = await pool.query<{ studentId: string }>(
    `SELECT student_id AS "studentId" FROM class_members WHERE class_id = $1`,
    [access.session.classId],
  );
  const allowed = access.session.allowedStudentIds;
  const studentIds = studentsRes.rows
    .map((r) => r.studentId)
    .filter((sid) => !allowed?.length || allowed.includes(sid));

  if (!studentIds.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يوجد طلاب مسجلون في هذه الشعبة لإسناد الواجب لهم." });
  }

  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const created = await createTask(user, {
    schoolId: access.session.schoolId,
    classId: access.session.classId,
    subjectId: access.session.subjectId,
    title: input.title.trim(),
    type: "واجب",
    taskKind: "homework",
    category: "واجب مدرسي",
    publishStatus: input.publishStatus ?? "published",
    description: input.description?.trim() || access.session.description || undefined,
    lessonRecordId: access.session.lessonRecordId,
    unitNumber: access.session.unitNumber,
    lessonNumber: access.session.lessonNumber,
    lessonTitle: access.session.lessonTitle || access.session.title,
    executionDate: input.executionDate?.trim() || tomorrow,
    estimatedMinutes: input.durationMinutes ?? 30,
    priority: input.priority ?? "متوسطة",
    studentIds,
  });

  await pool.query(
    `UPDATE live_sessions SET post_class_task_id = $2, updated_at = now() WHERE id = $1`,
    [access.session.id, created.id],
  );
  await logLiveSessionEvent(access.session.id, access.userId, "homework_created", {
    taskId: created.id,
    title: input.title.trim(),
    studentsCount: studentIds.length,
    publishStatus: input.publishStatus ?? "published",
  });

  return {
    taskId: created.id,
    assignedStudents: studentIds.length,
    publishStatus: input.publishStatus ?? "published",
  };
}
