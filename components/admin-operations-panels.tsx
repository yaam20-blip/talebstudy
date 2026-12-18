import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { SelectDropdown } from "@/components/select-dropdown";
import { trpc } from "@/lib/trpc";
import { formatClassDisplayName } from "@/shared/learning";
import type { AdminAiResponse } from "@/shared/admin-dashboard";

const navy = "#0D2747";
const skyText = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const green = "#16865A";
const orange = "#B54708";
const red = "#B42318";

const ACTION_STATUS_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  open: { label: "مفتوح", color: red, bg: "#FFF1F2" },
  in_progress: { label: "قيد المتابعة", color: orange, bg: "#FFF4E5" },
  resolved: { label: "تمت المعالجة", color: green, bg: "#E7F8F0" },
  closed: { label: "مغلق", color: muted, bg: "#EEF3F9" },
};

const AUDIENCE_LABELS: Record<string, string> = {
  all: "المدرسة كاملة",
  class: "صف محدد",
  teachers: "المعلمون فقط",
  parents: "أولياء الأمور فقط",
  students: "الطلاب فقط",
};

const QUICK_ADMIN_QUESTIONS = [
  "ما حالة تنفيذ الحصص اليوم؟",
  "ما الفصول التي تأخر فيها تنفيذ المنهج؟",
  "من المعلمون الذين لم تُحدَّث حالة حصصهم بعد؟",
  "ما المشكلات والإجراءات التي تحتاج إلى متابعة إدارية؟",
];

export function AdminActionsAndAnnouncementsPanel({
  schoolId,
  classes,
  onChanged,
}: {
  schoolId: string;
  classes: { id: string; name: string; section: string | null }[];
  onChanged: () => void;
}) {
  const [subMode, setSubMode] = useState<"actions" | "announcements">("actions");

  // نموذج إجراء إداري جديد
  const [actTitle, setActTitle] = useState("");
  const [actTargetLabel, setActTargetLabel] = useState("");
  const [actAssignee, setActAssignee] = useState("");
  const [actRequired, setActRequired] = useState("");
  const [actDueDate, setActDueDate] = useState("");
  const [actSeverity, setActSeverity] = useState<"low" | "medium" | "high" | "critical">("medium");
  const [actMsg, setActMsg] = useState<string | null>(null);
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({});

  // نموذج إعلان مدرسي جديد
  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const [annAudience, setAnnAudience] = useState<"all" | "class" | "teachers" | "parents" | "students">("all");
  const [annClassId, setAnnClassId] = useState<string | null>(null);
  const [annMsg, setAnnMsg] = useState<string | null>(null);

  const actionsQuery = trpc.adminCommand.listActions.useQuery({ schoolId }, { retry: false });
  const announcementsQuery = trpc.adminCommand.listAnnouncements.useQuery({ schoolId }, { retry: false });
  const createActionMutation = trpc.adminCommand.createAction.useMutation();
  const updateActionMutation = trpc.adminCommand.updateAction.useMutation();
  const createAnnouncementMutation = trpc.adminCommand.createAnnouncement.useMutation();

  const submitAction = async () => {
    if (actTitle.trim().length < 2) {
      setActMsg("أدخل عنوان الملاحظة أو الإجراء الإداري أولاً.");
      return;
    }
    setActMsg(null);
    try {
      await createActionMutation.mutateAsync({
        schoolId,
        severity: actSeverity,
        title: actTitle.trim(),
        targetLabel: actTargetLabel.trim() || null,
        assignedToName: actAssignee.trim() || null,
        requiredAction: actRequired.trim() || null,
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(actDueDate.trim()) ? actDueDate.trim() : null,
      });
      setActTitle("");
      setActTargetLabel("");
      setActAssignee("");
      setActRequired("");
      setActDueDate("");
      setActMsg("تم تسجيل الإجراء الإداري وفتح السجل الزمني بنجاح.");
      await actionsQuery.refetch();
      onChanged();
    } catch (err) {
      setActMsg(err instanceof Error ? err.message : "تعذر إنشاء الإجراء الإداري.");
    }
  };

  const submitAnnouncement = async () => {
    if (annTitle.trim().length < 2 || annBody.trim().length < 2) {
      setAnnMsg("أدخل عنوان التعميم ونص الإعلان.");
      return;
    }
    setAnnMsg(null);
    try {
      const res = await createAnnouncementMutation.mutateAsync({
        schoolId,
        title: annTitle.trim(),
        body: annBody.trim(),
        audienceType: annAudience,
        targetClassId: annAudience === "class" ? annClassId : null,
      });
      setAnnTitle("");
      setAnnBody("");
      setAnnMsg(`تم نشر الإعلان وإرساله إلى ${res.notifiedCount} مستخدم من الفئة المستهدفة.`);
      await announcementsQuery.refetch();
    } catch (err) {
      setAnnMsg(err instanceof Error ? err.message : "تعذر نشر الإعلان.");
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.switchRow}>
        <Pressable
          onPress={() => setSubMode("actions")}
          style={[styles.switchBtn, subMode === "actions" && styles.switchBtnActive]}
        >
          <Text style={[styles.switchText, subMode === "actions" && styles.switchTextActive]}>
            الإجراءات الإدارية ({actionsQuery.data?.length ?? 0})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setSubMode("announcements")}
          style={[styles.switchBtn, subMode === "announcements" && styles.switchBtnActive]}
        >
          <Text style={[styles.switchText, subMode === "announcements" && styles.switchTextActive]}>
            الإعلانات والتعاميم ({announcementsQuery.data?.length ?? 0})
          </Text>
        </Pressable>
      </View>

      {subMode === "actions" ? (
        <View style={{ gap: 10 }}>
          <Text style={styles.title}>نظام المتابعة والإجراءات الإدارية</Text>
          <View style={styles.formBox}>
            <TextInput
              value={actTitle}
              onChangeText={setActTitle}
              placeholder="عنوان الملاحظة / الإجراء (مثال: متابعة خطة الرياضيات للصف الثالث)"
              placeholderTextColor={muted}
              style={styles.input}
              textAlign="right"
            />
            <View style={styles.twoCol}>
              <TextInput
                value={actTargetLabel}
                onChangeText={setActTargetLabel}
                placeholder="الجهة المعنية (معلم/صف)"
                placeholderTextColor={muted}
                style={[styles.input, { flex: 1 }]}
                textAlign="right"
              />
              <TextInput
                value={actAssignee}
                onChangeText={setActAssignee}
                placeholder="المسؤول عن المتابعة"
                placeholderTextColor={muted}
                style={[styles.input, { flex: 1 }]}
                textAlign="right"
              />
            </View>
            <TextInput
              value={actRequired}
              onChangeText={setActRequired}
              placeholder="الإجراء المطلوب وموعد المراجعة..."
              placeholderTextColor={muted}
              multiline
              style={[styles.input, { minHeight: 54, textAlignVertical: "top" }]}
              textAlign="right"
            />
            <View style={styles.twoCol}>
              <TextInput
                value={actDueDate}
                onChangeText={setActDueDate}
                placeholder="موعد المراجعة YYYY-MM-DD"
                placeholderTextColor={muted}
                style={[styles.input, { flex: 1 }]}
                textAlign="center"
              />
              <View style={styles.rowGap}>
                {(["low", "medium", "high", "critical"] as const).map((sev) => (
                  <Pressable
                    key={sev}
                    onPress={() => setActSeverity(sev)}
                    style={[styles.miniPill, actSeverity === sev && styles.miniPillActive]}
                  >
                    <Text style={[styles.miniPillText, actSeverity === sev && styles.miniPillTextActive]}>
                      {sev === "critical" ? "عاجل" : sev === "high" ? "عالٍ" : sev === "medium" ? "متوسط" : "منخفض"}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
            <Pressable
              onPress={() => void submitAction()}
              disabled={createActionMutation.isPending}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>
                {createActionMutation.isPending ? "جارٍ التسجيل..." : "تسجيل إجراء متابعة جديد"}
              </Text>
            </Pressable>
            {actMsg ? <Text style={styles.msgBanner}>{actMsg}</Text> : null}
          </View>

          {!actionsQuery.data?.length ? (
            <Text style={styles.emptyText}>لا توجد إجراءات إدارية مسجلة حالياً.</Text>
          ) : (
            actionsQuery.data.map((act) => {
              const st = ACTION_STATUS_LABELS[act.status] ?? ACTION_STATUS_LABELS.open;
              return (
                <View key={act.id} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>{act.title}</Text>
                    <View style={[styles.badge, { backgroundColor: st.bg }]}>
                      <Text style={[styles.badgeText, { color: st.color }]}>{st.label}</Text>
                    </View>
                  </View>
                  <Text style={styles.itemMeta}>
                    {act.targetLabel ? `المعني: ${act.targetLabel} · ` : ""}
                    {act.assignedToName ? `المسؤول: ${act.assignedToName} · ` : ""}
                    {act.dueDate ? `الموعد: ${act.dueDate}` : ""}
                  </Text>
                  {act.requiredAction ? <Text style={styles.itemBody}>المطلوب: {act.requiredAction}</Text> : null}
                  {act.resolutionNote ? (
                    <Text style={[styles.itemBody, { color: green }]}>توثيق الإجراء: {act.resolutionNote}</Text>
                  ) : null}
                  {act.status !== "closed" ? (
                    <View style={{ gap: 6, marginTop: 4 }}>
                      <TextInput
                        value={resolutionDrafts[act.id] ?? ""}
                        onChangeText={(txt) => setResolutionDrafts((c) => ({ ...c, [act.id]: txt }))}
                        placeholder="أضف رد المعلم أو توثيق الإجراء المتخذ..."
                        placeholderTextColor={muted}
                        style={styles.input}
                        textAlign="right"
                      />
                      <View style={styles.rowGap}>
                        <Pressable
                          onPress={async () => {
                            await updateActionMutation.mutateAsync({
                              schoolId,
                              actionId: act.id,
                              status: "in_progress",
                              teacherResponse: resolutionDrafts[act.id]?.trim() || null,
                            });
                            await actionsQuery.refetch();
                            onChanged();
                          }}
                          style={styles.outlineMiniBtn}
                        >
                          <Text style={styles.outlineMiniText}>قيد المتابعة</Text>
                        </Pressable>
                        <Pressable
                          onPress={async () => {
                            await updateActionMutation.mutateAsync({
                              schoolId,
                              actionId: act.id,
                              status: "resolved",
                              resolutionNote: resolutionDrafts[act.id]?.trim() || "تمت المعالجة والمتابعة.",
                            });
                            await actionsQuery.refetch();
                            onChanged();
                          }}
                          style={[styles.outlineMiniBtn, { borderColor: "#BBF7D0", backgroundColor: "#E7F8F0" }]}
                        >
                          <Text style={[styles.outlineMiniText, { color: green }]}>تمت المعالجة</Text>
                        </Pressable>
                        <Pressable
                          onPress={async () => {
                            await updateActionMutation.mutateAsync({
                              schoolId,
                              actionId: act.id,
                              status: "closed",
                              resolutionNote: resolutionDrafts[act.id]?.trim() || "تم إغلاق الملاحظة.",
                            });
                            await actionsQuery.refetch();
                            onChanged();
                          }}
                          style={styles.outlineMiniBtn}
                        >
                          <Text style={styles.outlineMiniText}>إغلاق</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <Text style={styles.title}>إدارة الإعلانات والتعاميم المدرسية</Text>
          <View style={styles.formBox}>
            <TextInput
              value={annTitle}
              onChangeText={setAnnTitle}
              placeholder="عنوان التعميم أو الإعلان المدرسي"
              placeholderTextColor={muted}
              style={styles.input}
              textAlign="right"
            />
            <TextInput
              value={annBody}
              onChangeText={setAnnBody}
              placeholder="نص الإعلان والتعليمات..."
              placeholderTextColor={muted}
              multiline
              style={[styles.input, { minHeight: 72, textAlignVertical: "top" }]}
              textAlign="right"
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
              {(["all", "teachers", "parents", "students", "class"] as const).map((aud) => (
                <Pressable
                  key={aud}
                  onPress={() => setAnnAudience(aud)}
                  style={[styles.miniPill, annAudience === aud && styles.miniPillActive]}
                >
                  <Text style={[styles.miniPillText, annAudience === aud && styles.miniPillTextActive]}>
                    {AUDIENCE_LABELS[aud]}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {annAudience === "class" ? (
              <SelectDropdown
                label="اختر الصف المستهدف"
                placeholder="اختر الصف..."
                value={annClassId}
                onChange={setAnnClassId}
                options={classes.map((c) => ({
                  value: c.id,
                  label: formatClassDisplayName(c.name, c.section),
                }))}
              />
            ) : null}
            <Pressable
              onPress={() => void submitAnnouncement()}
              disabled={createAnnouncementMutation.isPending}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>
                {createAnnouncementMutation.isPending ? "جارٍ النشر..." : "نشر التعميم وإشعار المستهدفين"}
              </Text>
            </Pressable>
            {annMsg ? <Text style={styles.msgBanner}>{annMsg}</Text> : null}
          </View>

          {!announcementsQuery.data?.length ? (
            <Text style={styles.emptyText}>لا توجد تعاميم منشورة بعد.</Text>
          ) : (
            announcementsQuery.data.map((a) => (
              <View key={a.id} style={styles.itemCard}>
                <View style={styles.itemTop}>
                  <Text style={styles.itemTitle}>{a.title}</Text>
                  <View style={[styles.badge, { backgroundColor: "#EAF3FF" }]}>
                    <Text style={[styles.badgeText, { color: skyText }]}>
                      {AUDIENCE_LABELS[a.audienceType] ?? a.audienceType}
                    </Text>
                  </View>
                </View>
                <Text style={styles.itemMeta}>
                  نُشر في {a.publishDate} بواسطة {a.createdByName} · اطلع عليه {a.readCount}
                </Text>
                <Text style={styles.itemBody}>{a.body}</Text>
              </View>
            ))
          )}
        </View>
      )}
    </View>
  );
}

export function AdminSmartAiAssistantPanel({
  schoolId,
  selectedDate,
}: {
  schoolId: string;
  selectedDate: string;
}) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AdminAiResponse | null>(null);
  const aiMutation = trpc.adminCommand.aiAssistant.useMutation();

  const ask = async (customQ?: string) => {
    const q = (customQ ?? question).trim() || "ملخص حالة المدرسة اليوم";
    try {
      const res = await aiMutation.mutateAsync({ schoolId, date: selectedDate, question: q });
      setResult(res);
    } catch {
      // handled gracefully
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.aiHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>المساعد الإداري الذكي</Text>
          <Text style={styles.sub}>
            يحلل بيانات المدرسة الفعلية ويميّز بين الحقائق المسجلة والاستنتاجات والتوصيات — للقراءة فقط ولا يعدّل أي سجل رسمي.
          </Text>
        </View>
        <View style={styles.aiIconBox}>
          <MaterialIcons name="auto-awesome" size={22} color="#fff" />
        </View>
      </View>

      <View style={styles.rowGap}>
        {QUICK_ADMIN_QUESTIONS.map((q) => (
          <Pressable key={q} onPress={() => void ask(q)} style={styles.quickChip}>
            <Text style={styles.quickChipText}>{q}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.twoCol}>
        <TextInput
          value={question}
          onChangeText={setQuestion}
          placeholder="اسأل المساعد الإداري عن حالة المدرسة..."
          placeholderTextColor={muted}
          style={[styles.input, { flex: 1 }]}
          textAlign="right"
        />
        <Pressable
          onPress={() => void ask()}
          disabled={aiMutation.isPending}
          style={styles.primaryMiniBtn}
        >
          <Text style={styles.primaryBtnText}>{aiMutation.isPending ? "تحليل..." : "تحليل"}</Text>
        </Pressable>
      </View>

      {result ? (
        <View style={styles.resultBox}>
          <View style={styles.itemTop}>
            <Text style={styles.resultTitle}>{result.question}</Text>
            <View style={[styles.badge, { backgroundColor: "#EEF3F9" }]}>
              <Text style={[styles.badgeText, { color: muted }]}>للقراءة فقط</Text>
            </View>
          </View>

          <Text style={styles.sectionLbl}>1. الحقائق المسجلة فعلياً:</Text>
          {result.facts.map((f, i) => (
            <Text key={`f-${i}`} style={styles.bullet}>
              • {f}
            </Text>
          ))}

          <Text style={[styles.sectionLbl, { color: orange }]}>2. الاستنتاجات الإشرافية:</Text>
          {result.inferences.map((inf, i) => (
            <Text key={`i-${i}`} style={styles.bullet}>
              • {inf}
            </Text>
          ))}

          <Text style={[styles.sectionLbl, { color: green }]}>3. التوصيات المقترحة (تتطلب موافقة الإدارة):</Text>
          {result.recommendations.map((rec, i) => (
            <Text key={`r-${i}`} style={styles.bullet}>
              • {rec}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 10,
  },
  switchRow: {
    flexDirection: "row-reverse",
    backgroundColor: "#EEF4FB",
    borderRadius: 11,
    padding: 3,
    gap: 4,
  },
  switchBtn: { flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: "center" },
  switchBtnActive: { backgroundColor: navy },
  switchText: { fontSize: 12, fontWeight: "800", color: navy },
  switchTextActive: { color: "#fff" },
  title: { fontSize: 15, fontWeight: "800", color: navy, textAlign: "right" },
  sub: { fontSize: 12, color: muted, textAlign: "right", lineHeight: 18 },
  formBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#D8E5F4",
    gap: 8,
  },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13,
    color: ink,
  },
  twoCol: { flexDirection: "row-reverse", gap: 8, alignItems: "center" },
  rowGap: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6 },
  miniPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D6E3F3",
  },
  miniPillActive: { backgroundColor: navy, borderColor: navy },
  miniPillText: { fontSize: 11, fontWeight: "700", color: ink },
  miniPillTextActive: { color: "#fff" },
  primaryBtn: {
    backgroundColor: navy,
    borderRadius: 11,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryMiniBtn: {
    backgroundColor: navy,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { fontSize: 12, fontWeight: "800", color: "#fff" },
  msgBanner: {
    backgroundColor: "#E7F8F0",
    color: green,
    fontSize: 12,
    fontWeight: "700",
    padding: 9,
    borderRadius: 9,
    textAlign: "right",
  },
  emptyText: { fontSize: 12, color: muted, textAlign: "center", paddingVertical: 12 },
  itemCard: {
    backgroundColor: "#F8FBFF",
    borderRadius: 13,
    padding: 11,
    borderWidth: 1,
    borderColor: "#E1EAF4",
    gap: 5,
  },
  itemTop: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", gap: 8 },
  itemTitle: { fontSize: 13, fontWeight: "800", color: navy, flex: 1, textAlign: "right" },
  itemMeta: { fontSize: 11, color: muted, textAlign: "right" },
  itemBody: { fontSize: 12, color: ink, textAlign: "right", lineHeight: 18 },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  outlineMiniBtn: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#CBD8EA",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  outlineMiniText: { fontSize: 11, fontWeight: "700", color: navy },
  aiHeader: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  aiIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: navy,
    alignItems: "center",
    justifyContent: "center",
  },
  quickChip: {
    backgroundColor: "#F4F8FD",
    borderWidth: 1,
    borderColor: "#D6E4F5",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  quickChipText: { fontSize: 11, fontWeight: "700", color: navy },
  resultBox: {
    backgroundColor: "#F8FBFF",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#BFDBFE",
    gap: 6,
  },
  resultTitle: { fontSize: 14, fontWeight: "800", color: navy, flex: 1, textAlign: "right" },
  sectionLbl: { fontSize: 12, fontWeight: "800", color: skyText, textAlign: "right", marginTop: 4 },
  bullet: { fontSize: 12, color: ink, textAlign: "right", lineHeight: 19 },
});
