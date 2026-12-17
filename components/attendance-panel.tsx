import { MaterialIcons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import type { TimetableSlotView } from "@/components/smart-today-panels";
import { trpc } from "@/lib/trpc";
import {
  ATTENDANCE_STATUS_LABELS,
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
} from "@/shared/learning";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

function statusTone(status: AttendanceStatus): { fg: string; bg: string; border: string } {
  if (status === "present") return { fg: green, bg: "#E7F8F0", border: "#9CE0BE" };
  if (status === "absent") return { fg: red, bg: "#FFF1F2", border: "#FECDD3" };
  if (status === "late") return { fg: orange, bg: "#FFF4E5", border: "#FED7AA" };
  return { fg: skyText, bg: "#EAF3FF", border: "#BFDBFE" };
}

/**
 * بطاقة تسجيل الحضور والغياب اليومي للحصة المدرسية (Audit Phase D1):
 * يحدد المعلم حالة كل طالب (حاضر / غائب / متأخر / غائب بعذر) ويحفظها،
 * مع إرسال تنبيه تلقائي لولي الأمر وإنشاء مهمة تعويضية للغائبين.
 */
export function SlotAttendancePanel({
  slot,
  onSaved,
}: {
  slot: TimetableSlotView;
  onSaved?: () => Promise<void> | void;
}) {
  const sheetQuery = trpc.attendance.slotSheet.useQuery(
    { slotId: slot.slotId, lessonDate: slot.lessonDate },
    { retry: false },
  );
  const recordMutation = trpc.attendance.recordSlot.useMutation();

  const [draftStatus, setDraftStatus] = useState<Record<string, AttendanceStatus>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [createMakeup, setCreateMakeup] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  const students = useMemo(() => sheetQuery.data?.students ?? [], [sheetQuery.data?.students]);

  const resolvedRows = useMemo(
    () =>
      students.map((st) => ({
        ...st,
        effectiveStatus: draftStatus[st.studentId] ?? st.status ?? "present",
        effectiveNote: draftNotes[st.studentId] ?? st.note ?? "",
      })),
    [students, draftStatus, draftNotes],
  );

  const counts = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;
    let excused = 0;
    for (const r of resolvedRows) {
      if (r.effectiveStatus === "present") present += 1;
      else if (r.effectiveStatus === "absent") absent += 1;
      else if (r.effectiveStatus === "late") late += 1;
      else excused += 1;
    }
    return { present, absent, late, excused };
  }, [resolvedRows]);

  const markAllPresent = () => {
    const next: Record<string, AttendanceStatus> = {};
    for (const st of students) next[st.studentId] = "present";
    setDraftStatus(next);
    setMessage(null);
  };

  const handleSave = async () => {
    if (!resolvedRows.length) return;
    setMessage(null);
    try {
      const res = await recordMutation.mutateAsync({
        slotId: slot.slotId,
        lessonDate: slot.lessonDate,
        createMakeupTasks: createMakeup,
        records: resolvedRows.map((r) => ({
          studentId: r.studentId,
          status: r.effectiveStatus,
          note: r.effectiveNote.trim() || null,
        })),
      });
      await sheetQuery.refetch();
      await onSaved?.();
      setMessage(
        `تم حفظ حضور ${res.savedCount} طالب` +
          (res.parentAlertsQueued > 0 ? ` · تنبيه ${res.parentAlertsQueued} ولي أمر` : "") +
          (res.makeupTasksCreated > 0 ? ` · إنشاء ${res.makeupTasksCreated} مهمة تعويضية` : "") +
          ".",
      );
    } catch {
      setMessage("تعذر حفظ سجل الحضور؛ تأكد من صلاحيتك على الحصة وأعد المحاولة.");
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>
            الحضور والغياب — {slot.subjectName} (ح{slot.periodNumber})
          </Text>
          <Text style={styles.subtitle}>
            {slot.className} · تاريخ {slot.lessonDate}
          </Text>
        </View>
        {students.length > 0 ? (
          <Pressable
            onPress={markAllPresent}
            style={styles.quickBtn}
            accessibilityRole="button"
          >
            <Text style={styles.quickBtnText}>الكل حاضر</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.summaryRow}>
        <View style={[styles.summaryPill, { backgroundColor: "#E7F8F0" }]}>
          <Text style={[styles.summaryVal, { color: green }]}>{counts.present}</Text>
          <Text style={styles.summaryLbl}>حاضر</Text>
        </View>
        <View style={[styles.summaryPill, { backgroundColor: "#FFF1F2" }]}>
          <Text style={[styles.summaryVal, { color: red }]}>{counts.absent}</Text>
          <Text style={styles.summaryLbl}>غائب</Text>
        </View>
        <View style={[styles.summaryPill, { backgroundColor: "#FFF4E5" }]}>
          <Text style={[styles.summaryVal, { color: orange }]}>{counts.late}</Text>
          <Text style={styles.summaryLbl}>متأخر</Text>
        </View>
        <View style={[styles.summaryPill, { backgroundColor: "#EAF3FF" }]}>
          <Text style={[styles.summaryVal, { color: skyText }]}>{counts.excused}</Text>
          <Text style={styles.summaryLbl}>بعذر</Text>
        </View>
      </View>

      {sheetQuery.isLoading ? (
        <Text style={styles.emptyText}>جارٍ تحميل قائمة طلاب الصف...</Text>
      ) : !resolvedRows.length ? (
        <Text style={styles.emptyText}>لا يوجد طلاب مسجلون في هذا الصف بعد.</Text>
      ) : (
        <View style={styles.list}>
          {resolvedRows.map((row) => (
            <View key={row.studentId} style={styles.studentRow}>
              <View style={styles.studentTop}>
                <Text style={styles.studentName}>{row.studentName}</Text>
                {row.makeupTaskId ? (
                  <View style={styles.makeupBadge}>
                    <Text style={styles.makeupBadgeText}>مهمة تعويضية مفعّلة</Text>
                  </View>
                ) : null}
              </View>
              <View style={styles.statusRow}>
                {ATTENDANCE_STATUSES.map((st) => {
                  const selected = row.effectiveStatus === st;
                  const tone = statusTone(st);
                  return (
                    <Pressable
                      key={st}
                      onPress={() =>
                        setDraftStatus((prev) => ({ ...prev, [row.studentId]: st }))
                      }
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      style={[
                        styles.statusChip,
                        selected && {
                          backgroundColor: tone.bg,
                          borderColor: tone.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusChipText,
                          selected && { color: tone.fg, fontWeight: "900" },
                        ]}
                      >
                        {ATTENDANCE_STATUS_LABELS[st]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {row.effectiveStatus !== "present" ? (
                <TextInput
                  value={row.effectiveNote}
                  onChangeText={(val) =>
                    setDraftNotes((prev) => ({ ...prev, [row.studentId]: val }))
                  }
                  placeholder="ملاحظة اختيارية لولي الأمر (مثال: تأخر 10 دقائق)"
                  placeholderTextColor={muted}
                  style={styles.noteInput}
                  textAlign="right"
                />
              ) : null}
            </View>
          ))}
        </View>
      )}

      <Pressable
        onPress={() => setCreateMakeup((v) => !v)}
        style={styles.checkboxRow}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: createMakeup }}
      >
        <MaterialIcons
          name={createMakeup ? "check-box" : "check-box-outline-blank"}
          size={20}
          color={createMakeup ? skyText : muted}
        />
        <Text style={styles.checkboxText}>
          إسناد مهمة تعويضية تلقائيًا للطالب الغائب مع إشعار ولي الأمر
        </Text>
      </Pressable>

      <Pressable
        onPress={() => void handleSave()}
        disabled={!resolvedRows.length || recordMutation.isPending}
        style={[
          styles.saveBtn,
          (!resolvedRows.length || recordMutation.isPending) && styles.saveBtnDisabled,
        ]}
        accessibilityRole="button"
      >
        <MaterialIcons name="fact-check" size={18} color="#fff" />
        <Text style={styles.saveBtnText}>
          {recordMutation.isPending ? "جارٍ الحفظ..." : "حفظ الحضور وإرسال التنبيهات"}
        </Text>
      </Pressable>

      {message ? <Text style={styles.feedback}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#fff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#D7E1EC",
    padding: 14,
    marginTop: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 10,
  },
  headerCopy: { flex: 1 },
  title: { color: navy, fontSize: 14, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  quickBtn: {
    backgroundColor: "#EAF3FF",
    borderWidth: 1,
    borderColor: "#AFC9E8",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  quickBtnText: { color: skyText, fontSize: 11, fontWeight: "800" },
  summaryRow: { flexDirection: "row", gap: 6, marginBottom: 10 },
  summaryPill: {
    flex: 1,
    borderRadius: 11,
    paddingVertical: 7,
    alignItems: "center",
  },
  summaryVal: { fontSize: 14, fontWeight: "900" },
  summaryLbl: { color: muted, fontSize: 10, fontWeight: "700", marginTop: 1 },
  emptyText: { color: muted, fontSize: 12, textAlign: "center", paddingVertical: 10 },
  list: { gap: 8 },
  studentRow: {
    borderWidth: 1,
    borderColor: "#E5EDF6",
    borderRadius: 13,
    padding: 10,
    backgroundColor: "#FAFBFD",
  },
  studentTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 7,
  },
  studentName: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" },
  makeupBadge: {
    backgroundColor: "#FFF4E5",
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  makeupBadgeText: { color: orange, fontSize: 10, fontWeight: "800" },
  statusRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  statusChip: {
    flex: 1,
    minWidth: 64,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D1DBE6",
    borderRadius: 9,
    paddingVertical: 6,
    alignItems: "center",
  },
  statusChipText: { color: muted, fontSize: 11, fontWeight: "700" },
  noteInput: {
    marginTop: 7,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D7E1EC",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
    color: ink,
    fontSize: 12,
  },
  checkboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 12,
    marginBottom: 10,
  },
  checkboxText: { color: ink, fontSize: 12, fontWeight: "700", flex: 1, textAlign: "right" },
  saveBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: navy,
    borderRadius: 12,
    paddingVertical: 12,
  },
  saveBtnDisabled: { opacity: 0.5 },
  saveBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  feedback: {
    color: green,
    fontSize: 12,
    fontWeight: "800",
    textAlign: "right",
    marginTop: 9,
  },
});
