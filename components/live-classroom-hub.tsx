import { MaterialIcons } from "@expo/vector-icons";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import {
  AdminLiveSupervisionPanel,
  LiveSessionReportAndAiModal,
} from "@/components/live-classroom-enterprise-panels";
import { LiveClassroomRoom } from "@/components/live-classroom-room";
import { trpc } from "@/lib/trpc";
import { formatCountdownToStart, LIVE_STATUS_META } from "@/shared/live-classroom";
import { formatClassDisplayName } from "@/shared/learning";
import { dayOfWeekFromDateKey, toLocalDateKey } from "@/shared/student-calendar";

const navy = "#064E3B";
const sky = "#0F766E";
const gold = "#EAB308";
const ink = "#0E241E";
const muted = "#4A635B";
const okGreen = "#15803D";
const danger = "#B42318";

type FilterTab = "live" | "scheduled" | "ended" | "recordings" | "attendance" | "admin_supervision";

export function LiveClassroomHub() {
  const roleProfile = trpc.roles.profile.useQuery(undefined, { retry: false });
  const roles = roleProfile.data?.roles ?? [];
  const isAdmin = roles.includes("admin");
  const isTeacherOrAdmin = roles.includes("teacher") || isAdmin;

  const teacherSessionsQuery = trpc.liveClassroom.listForTeacher.useQuery(undefined, {
    enabled: isTeacherOrAdmin,
    retry: false,
  });
  const studentSessionsQuery = trpc.liveClassroom.listForStudent.useQuery(undefined, {
    enabled: !isTeacherOrAdmin && Boolean(roleProfile.data?.authenticated),
    retry: false,
  });
  const teacherWorkspaceQuery = trpc.teacher.dashboard.useQuery(
    undefined,
    { enabled: isTeacherOrAdmin, retry: false },
  );

  const createSessionMut = trpc.liveClassroom.createSession.useMutation();
  const startSessionMut = trpc.liveClassroom.startSession.useMutation();
  const cancelSessionMut = trpc.liveClassroom.cancelSession.useMutation();

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [reportSessionId, setReportSessionId] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterTab>("live");
  const [showComposer, setShowComposer] = useState(false);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const todayDow = useMemo(() => dayOfWeekFromDateKey(toLocalDateKey(new Date())), []);
  const todayTimetableSlots = useMemo(
    () => (teacherWorkspaceQuery.data?.weeklySlots ?? []).filter((s) => s.dayOfWeek === todayDow),
    [teacherWorkspaceQuery.data?.weeklySlots, todayDow],
  );

  // حقول إنشاء حصة مباشرة جديدة
  const [selectedAssignmentKey, setSelectedAssignmentKey] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [unitNumber, setUnitNumber] = useState("");
  const [lessonNumber, setLessonNumber] = useState("");
  const [lessonTitle, setLessonTitle] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("45");
  const [scheduledDate, setScheduledDate] = useState(() => new Date().toISOString().slice(0, 16));
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const assignments = useMemo(() => {
    const slots = teacherWorkspaceQuery.data?.weeklySlots ?? [];
    const seen = new Map<
      string,
      { schoolId: string; classId: string; className: string; section: string | null; subjectId: string; subjectName: string }
    >();
    for (const s of slots) {
      const k = `${s.classId}:${s.subjectId}`;
      if (!seen.has(k)) {
        seen.set(k, {
          schoolId: s.schoolId,
          classId: s.classId,
          className: s.className,
          section: s.section,
          subjectId: s.subjectId,
          subjectName: s.subjectName,
        });
      }
    }
    return Array.from(seen.values());
  }, [teacherWorkspaceQuery.data?.weeklySlots]);
  const activeAssignment = useMemo(
    () =>
      assignments.find((a) => `${a.classId}:${a.subjectId}` === selectedAssignmentKey) ??
      assignments[0] ??
      null,
    [assignments, selectedAssignmentKey],
  );

  const allSessions = useMemo(
    () => (isTeacherOrAdmin ? teacherSessionsQuery.data ?? [] : studentSessionsQuery.data ?? []),
    [isTeacherOrAdmin, teacherSessionsQuery.data, studentSessionsQuery.data],
  );

  const filteredSessions = useMemo(() => {
    if (filter === "live") {
      return allSessions.filter((s) => s.status === "live" || s.status === "starting_soon");
    }
    if (filter === "scheduled") {
      return allSessions.filter((s) => s.status === "scheduled" || s.status === "starting_soon");
    }
    if (filter === "recordings") {
      return allSessions.filter((s) => s.recordingStatus === "available" || s.status === "ended");
    }
    return allSessions.filter((s) => s.status === "ended" || s.status === "cancelled");
  }, [allSessions, filter]);

  const liveCount = allSessions.filter((s) => s.status === "live").length;
  const scheduledCount = allSessions.filter((s) => s.status === "scheduled" || s.status === "starting_soon").length;
  const endedCount = allSessions.filter((s) => s.status === "ended").length;
  const totalAttendance = allSessions.reduce((acc, s) => acc + s.attendeesCount, 0);

  if (activeSessionId) {
    return (
      <LiveClassroomRoom
        sessionId={activeSessionId}
        onLeave={() => {
          setActiveSessionId(null);
          if (isTeacherOrAdmin) void teacherSessionsQuery.refetch();
          else void studentSessionsQuery.refetch();
        }}
      />
    );
  }

  const handleCreateSession = async (startNow: boolean) => {
    if (!activeAssignment) {
      setFeedback({ type: "err", text: "لا توجد صفوف أو مواد مسندة لهذا الحساب بعد." });
      return;
    }
    if (title.trim().length < 2) {
      setFeedback({ type: "err", text: "أدخل عنوان الحصة المباشرة." });
      return;
    }
    setFeedback(null);
    try {
      const res = await createSessionMut.mutateAsync({
        schoolId: activeAssignment.schoolId,
        classId: activeAssignment.classId,
        subjectId: activeAssignment.subjectId,
        unitNumber: unitNumber.trim() || undefined,
        lessonNumber: lessonNumber.trim() || undefined,
        lessonTitle: lessonTitle.trim() || undefined,
        title: title.trim(),
        description: description.trim() || undefined,
        durationMinutes: Math.max(15, Number.parseInt(durationMinutes, 10) || 45),
        scheduledStart: startNow ? new Date().toISOString() : new Date(scheduledDate).toISOString(),
        startNow,
      });
      setTitle("");
      setDescription("");
      setUnitNumber("");
      setLessonNumber("");
      setLessonTitle("");
      setShowComposer(false);
      await teacherSessionsQuery.refetch();
      if (startNow) {
        setActiveSessionId(res.sessionId);
      } else {
        setFeedback({
          type: "ok",
          text: `تمت جدولة الحصة المباشرة (${res.roomCode}) وإرسال تنبيه إلى ${res.notifiedStudents} طالب.`,
        });
      }
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر إنشاء الحصة المباشرة." });
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      {/* الهيدر */}
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          {isTeacherOrAdmin ? (
            <Pressable
              onPress={() => setShowComposer((v) => !v)}
              style={styles.goldBtn}
            >
              <MaterialIcons name={showComposer ? "close" : "video-call"} size={17} color={navy} />
              <Text style={styles.goldBtnText}>
                {showComposer ? "إغلاق" : "إنشاء حصة مباشرة"}
              </Text>
            </Pressable>
          ) : null}
          <View style={{ flex: 1 }}>
            <Text style={styles.heroTitle}>
              {isTeacherOrAdmin ? "الفصول المباشرة والسبورة الذكية" : "الفصول المباشرة"}
            </Text>
            <Text style={styles.heroSub}>
              {isTeacherOrAdmin
                ? "اشرح دروسك على سبورة تفاعلية متزامنة مع بث صوتي ومرئي ومشاركة ملفات وحضور تلقائي"
                : "انضم إلى حصص معلميك المباشرة وتابع السبورة الذكية والتفاعل والأسئلة في الوقت الفعلي"}
            </Text>
          </View>
        </View>

        <View style={styles.kpiRow}>
          <View style={styles.kpiCard}>
            <Text style={[styles.kpiVal, { color: liveCount > 0 ? "#FCA5A5" : "#fff" }]}>{liveCount}</Text>
            <Text style={styles.kpiLbl}>مباشرة الآن</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiVal}>{scheduledCount}</Text>
            <Text style={styles.kpiLbl}>مجدولة قادمة</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiVal}>{endedCount}</Text>
            <Text style={styles.kpiLbl}>سابقة / محفوظة</Text>
          </View>
          {isTeacherOrAdmin ? (
            <View style={styles.kpiCard}>
              <Text style={[styles.kpiVal, { color: gold }]}>{totalAttendance}</Text>
              <Text style={styles.kpiLbl}>إجمالي الحضور</Text>
            </View>
          ) : null}
        </View>
      </View>

      {feedback ? (
        <View style={[styles.feedback, feedback.type === "ok" ? styles.feedbackOk : styles.feedbackErr]}>
          <Text style={[styles.feedbackText, { color: feedback.type === "ok" ? okGreen : danger }]}>
            {feedback.text}
          </Text>
        </View>
      ) : null}

      {/* نموذج إنشاء حصة مباشرة للمعلم */}
      {isTeacherOrAdmin && showComposer ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>إعداد حصة مباشرة جديدة وسبورة ذكية</Text>
          <Text style={styles.label}>اختر الصف والشعبة والمادة:</Text>
          <View style={styles.chipWrap}>
            {assignments.map((a) => {
              const key = `${a.classId}:${a.subjectId}`;
              const active = activeAssignment && `${activeAssignment.classId}:${activeAssignment.subjectId}` === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setSelectedAssignmentKey(key)}
                  style={[styles.selectChip, active && styles.selectChipActive]}
                >
                  <Text style={[styles.selectChipText, active && { color: "#fff" }]}>
                    {a.subjectName} — {formatClassDisplayName(a.className, a.section)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="عنوان الحصة المباشرة (مثال: شرح قانون نيوتن الثاني مع تطبيقات)"
            style={styles.input}
            textAlign="right"
          />
          <View style={styles.twoCol}>
            <TextInput value={unitNumber} onChangeText={setUnitNumber} placeholder="رقم الوحدة" style={[styles.input, { flex: 1 }]} textAlign="right" />
            <TextInput value={lessonNumber} onChangeText={setLessonNumber} placeholder="رقم الدرس" style={[styles.input, { flex: 1 }]} textAlign="right" />
          </View>
          <TextInput value={lessonTitle} onChangeText={setLessonTitle} placeholder="اسم الدرس المقرر (اختياري)" style={styles.input} textAlign="right" />
          <TextInput value={description} onChangeText={setDescription} placeholder="وصف مختصر لأهداف الحصة (اختياري)" style={styles.input} textAlign="right" />
          <View style={styles.twoCol}>
            <TextInput
              value={durationMinutes}
              onChangeText={setDurationMinutes}
              keyboardType="number-pad"
              placeholder="المدة بالدقائق (45)"
              style={[styles.input, { flex: 1 }]}
              textAlign="right"
            />
            <TextInput
              value={scheduledDate}
              onChangeText={setScheduledDate}
              placeholder="YYYY-MM-DDTHH:MM"
              style={[styles.input, { flex: 2 }]}
              textAlign="right"
            />
          </View>

          <View style={styles.twoCol}>
            <Pressable
              onPress={() => void handleCreateSession(false)}
              disabled={createSessionMut.isPending}
              style={[styles.outlineBtn, { flex: 1 }]}
            >
              <Text style={styles.outlineBtnText}>جدولة لوقت لاحق</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleCreateSession(true)}
              disabled={createSessionMut.isPending}
              style={[styles.navyBtn, { flex: 1 }]}
            >
              <Text style={styles.navyBtnText}>بدء الحصة المباشرة فوراً</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* حصص جدول اليوم للمعلم: بدء فصل مباشر بضغطة واحدة مرتبط بالجدول الدراسي */}
      {isTeacherOrAdmin && todayTimetableSlots.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>حصص جدولك اليوم — ابدأ البث المباشر بضغطة واحدة</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabBar}>
            {todayTimetableSlots.map((slot) => (
              <Pressable
                key={slot.slotId}
                onPress={async () => {
                  setFeedback(null);
                  try {
                    const res = await createSessionMut.mutateAsync({
                      schoolId: slot.schoolId,
                      classId: slot.classId,
                      subjectId: slot.subjectId,
                      timetableSlotId: slot.slotId,
                      lessonTitle: slot.lessonTitle || undefined,
                      unitNumber: slot.unitNumber || undefined,
                      lessonNumber: slot.lessonNumber || undefined,
                      title: slot.lessonTitle
                        ? `${slot.subjectName}: ${slot.lessonTitle}`
                        : `حصة ${slot.subjectName} — ح${slot.periodNumber}`,
                      durationMinutes: 45,
                      scheduledStart: new Date().toISOString(),
                      startNow: true,
                    });
                    await teacherSessionsQuery.refetch();
                    setActiveSessionId(res.sessionId);
                  } catch (err) {
                    setFeedback({ type: "err", text: err instanceof Error ? err.message : "تعذر بدء الحصة." });
                  }
                }}
                style={styles.slotQuickCard}
              >
                <Text style={styles.slotQuickTitle}>
                  ح{slot.periodNumber} · {slot.subjectName}
                </Text>
                <Text style={styles.slotQuickMeta}>
                  {formatClassDisplayName(slot.className, slot.section)} · {slot.startTime}–{slot.endTime}
                </Text>
                <Text style={styles.slotQuickCta}>▶ بدء البث والسبورة الآن</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {/* فلاتر الحصص */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabBar}>
        {(
          [
            { id: "live", label: `مباشرة الآن (${liveCount})` },
            { id: "scheduled", label: `المجدولة (${scheduledCount})` },
            { id: "ended", label: `السابقة (${endedCount})` },
            { id: "recordings", label: "التسجيلات والمحتوى" },
            ...(!isTeacherOrAdmin ? [{ id: "attendance" as const, label: "سجل حضوري" }] : []),
            ...(isAdmin ? [{ id: "admin_supervision" as const, label: "مركز إشراف الإدارة" }] : []),
          ] as { id: FilterTab; label: string }[]
        ).map((t) => (
          <Pressable
            key={t.id}
            onPress={() => setFilter(t.id)}
            style={[styles.tabPill, filter === t.id && styles.tabPillActive]}
          >
            <Text style={[styles.tabText, filter === t.id && { color: navy }]}>{t.label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {/* مركز إشراف إدارة المدرسة */}
      {filter === "admin_supervision" && isAdmin ? (
        <AdminLiveSupervisionPanel
          onEnterSession={(sid) => setActiveSessionId(sid)}
          onOpenReport={(sid) => setReportSessionId(sid)}
        />
      ) : filter === "attendance" && !isTeacherOrAdmin ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>سجل حضوري في الفصول المباشرة ({allSessions.length})</Text>
          {allSessions.length === 0 ? (
            <Text style={styles.emptyText}>لا توجد حصص مباشرة مسجلة لصفك بعد.</Text>
          ) : (
            allSessions.map((s) => {
              const stMeta = LIVE_STATUS_META[s.status] ?? LIVE_STATUS_META.scheduled;
              return (
                <View key={s.id} style={styles.attLine}>
                  <View style={[styles.badge, { backgroundColor: stMeta.bg }]}>
                    <Text style={[styles.badgeText, { color: stMeta.color }]}>{stMeta.label}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sessionTitle}>{s.title}</Text>
                    <Text style={styles.meta}>
                      {s.subjectName} · المعلم: {s.teacherName} · {s.scheduledStart.slice(0, 16).replace("T", " ")} · الصفحات المحفوظة: {s.pageCount}
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </View>
      ) : /* قائمة بطاقات الحصص */
      filteredSessions.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.emptyText}>
            لا توجد حصص ضمن هذا التصنيف حالياً.
            {isTeacherOrAdmin ? " يمكنك إنشاء حصة مباشرة جديدة من الزر الذهبي بالأعلى." : ""}
          </Text>
        </View>
      ) : (
        filteredSessions.map((s) => {
          const stMeta = LIVE_STATUS_META[s.status] ?? LIVE_STATUS_META.scheduled;
          const countdown =
            s.status === "scheduled" || s.status === "starting_soon"
              ? formatCountdownToStart(s.scheduledStart, nowTickMs)
              : null;
          return (
            <View key={s.id} style={styles.card}>
              <View style={styles.rowBetween}>
                <View style={[styles.badge, { backgroundColor: stMeta.bg }]}>
                  <Text style={[styles.badgeText, { color: stMeta.color }]}>{stMeta.label}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sessionTitle}>{s.title}</Text>
                  <Text style={styles.meta}>
                    {s.subjectName} • {formatClassDisplayName(s.className, s.section)} • المعلم: {s.teacherName}
                  </Text>
                  <Text style={styles.meta}>
                    الموعد: {s.scheduledStart.slice(0, 16).replace("T", " ")} • المدة: {s.durationMinutes} دقيقة • الصفحات: {s.pageCount} • الحضور: {s.attendeesCount}
                  </Text>
                  {countdown ? <Text style={styles.countdownText}>⏱ {countdown}</Text> : null}
                </View>
              </View>

              <View style={styles.actionsRow}>
                {isTeacherOrAdmin && s.status !== "live" && s.status !== "ended" && s.status !== "cancelled" ? (
                  <>
                    <Pressable
                      onPress={async () => {
                        await startSessionMut.mutateAsync({ sessionId: s.id });
                        setActiveSessionId(s.id);
                      }}
                      style={styles.goldBtn}
                    >
                      <MaterialIcons name="play-arrow" size={16} color={navy} />
                      <Text style={styles.goldBtnText}>بدء البث والدخول</Text>
                    </Pressable>
                    <Pressable
                      onPress={async () => {
                        await cancelSessionMut.mutateAsync({ sessionId: s.id });
                        await teacherSessionsQuery.refetch();
                      }}
                      style={styles.cancelMiniBtn}
                    >
                      <Text style={styles.cancelMiniText}>إلغاء</Text>
                    </Pressable>
                  </>
                ) : null}
                {isTeacherOrAdmin ? (
                  <Pressable
                    onPress={() => setReportSessionId(s.id)}
                    style={styles.reportMiniBtn}
                  >
                    <MaterialIcons name="auto-awesome" size={14} color={navy} />
                    <Text style={styles.reportMiniText}>التقرير + AI + واجب</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => setActiveSessionId(s.id)}
                  style={[styles.navyBtn, { paddingHorizontal: 16 }]}
                >
                  <Text style={styles.navyBtnText}>
                    {s.status === "ended"
                      ? "استعراض السبورة والمحتوى"
                      : isTeacherOrAdmin
                        ? "فتح غرفة الحصة"
                        : "الانضمام إلى الحصة"}
                  </Text>
                </Pressable>
              </View>
            </View>
          );
        })
      )}

      {isTeacherOrAdmin ? (
        <LiveSessionReportAndAiModal
          sessionId={reportSessionId}
          visible={Boolean(reportSessionId)}
          onClose={() => setReportSessionId(null)}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 40, gap: 12 },
  hero: { backgroundColor: navy, borderRadius: 20, padding: 16, gap: 12 },
  heroTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  heroTitle: { color: "#fff", fontSize: 18, fontWeight: "900", textAlign: "right" },
  heroSub: { color: "#B8D3F4", fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 3 },
  goldBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: gold,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  goldBtnText: { color: navy, fontSize: 11, fontWeight: "900" },
  kpiRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kpiCard: {
    flexGrow: 1,
    minWidth: 100,
    backgroundColor: "rgba(255,255,255,0.09)",
    borderRadius: 12,
    padding: 10,
    alignItems: "flex-end",
  },
  kpiVal: { color: "#fff", fontSize: 20, fontWeight: "900" },
  kpiLbl: { color: "#DCEBFF", fontSize: 11, fontWeight: "700" },
  feedback: { borderRadius: 12, padding: 10, borderWidth: 1 },
  feedbackOk: { backgroundColor: "#E7F8F0", borderColor: "#B7E4CE" },
  feedbackErr: { backgroundColor: "#FFF1F2", borderColor: "#F2C6C2" },
  feedbackText: { fontSize: 12, fontWeight: "800", textAlign: "right" },
  card: {
    backgroundColor: "#fff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    padding: 14,
    gap: 9,
  },
  sectionTitle: { color: navy, fontSize: 14, fontWeight: "900", textAlign: "right" },
  label: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" },
  selectChip: {
    backgroundColor: "#F1F5FA",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  selectChipActive: { backgroundColor: sky, borderColor: sky },
  selectChipText: { color: ink, fontSize: 11, fontWeight: "800" },
  input: {
    backgroundColor: "#F6F9FD",
    borderWidth: 1,
    borderColor: "#CBD8E8",
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: ink,
    fontSize: 13,
  },
  twoCol: { flexDirection: "row", gap: 8 },
  navyBtn: { backgroundColor: navy, borderRadius: 11, paddingVertical: 10, alignItems: "center" },
  navyBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  outlineBtn: {
    borderWidth: 1,
    borderColor: sky,
    borderRadius: 11,
    paddingVertical: 10,
    alignItems: "center",
  },
  outlineBtnText: { color: sky, fontSize: 12, fontWeight: "800" },
  tabBar: { gap: 8 },
  tabPill: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  tabPillActive: { backgroundColor: gold, borderColor: gold },
  tabText: { color: muted, fontSize: 12, fontWeight: "800" },
  rowBetween: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { fontSize: 11, fontWeight: "900" },
  sessionTitle: { color: ink, fontSize: 15, fontWeight: "900", textAlign: "right" },
  meta: { color: muted, fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 2 },
  actionsRow: { flexDirection: "row", gap: 8, justifyContent: "flex-start", flexWrap: "wrap", marginTop: 4 },
  emptyText: { color: muted, fontSize: 12, textAlign: "center", paddingVertical: 16, fontWeight: "700" },
  slotQuickCard: {
    width: 215,
    backgroundColor: "#F3F8F5",
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: "#A7D7C5",
    padding: 11,
    gap: 3,
  },
  slotQuickTitle: { color: navy, fontSize: 13, fontWeight: "900", textAlign: "right" },
  slotQuickMeta: { color: muted, fontSize: 11, textAlign: "right" },
  slotQuickCta: { color: okGreen, fontSize: 11, fontWeight: "900", textAlign: "right", marginTop: 4 },
  attLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#F8FCFA",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#DCEAE4",
    padding: 10,
  },
  countdownText: { color: "#B45309", fontSize: 11, fontWeight: "900", textAlign: "right", marginTop: 3 },
  cancelMiniBtn: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    justifyContent: "center",
  },
  cancelMiniText: { color: danger, fontSize: 11, fontWeight: "900" },
  reportMiniBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#FEF9C3",
    borderWidth: 1,
    borderColor: gold,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  reportMiniText: { color: navy, fontSize: 11, fontWeight: "900" },
});
