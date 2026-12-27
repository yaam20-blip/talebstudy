import { MaterialIcons } from "@expo/vector-icons";
import { Pressable, Text, View } from "react-native";
import { AdminCommandCenter } from "@/components/admin-command-center";
import { ParentSmartWorkspace } from "@/components/parent-smart-dashboard";
import { DEMO_MODE } from "@/constants/app-mode";
import { statusColor, statusLabel, type useStudy } from "@/lib/study-store";
import { formatLessonMetaLabel } from "@/shared/learning";
import type { StudentTaskStatusFilter } from "@/shared/student-calendar";
import { ink, muted, navy, sky, skyText, styles } from "./home-styles";

export type TaskViewProps = {
  allTasks: ReturnType<typeof useStudy>["tasks"];
  subjects: ReturnType<typeof useStudy>["subjects"];
  getSubject: ReturnType<typeof useStudy>["getSubject"];
  toggleTask: ReturnType<typeof useStudy>["toggleTask"];
  logTaskMinutes: ReturnType<typeof useStudy>["logTaskMinutes"];
  rescheduleDemoTask: ReturnType<typeof useStudy>["rescheduleDemoTask"];
};

export const STATUS_FILTER_OPTIONS: { value: StudentTaskStatusFilter; label: string }[] = [
  { value: "all", label: "الكل" },
  { value: "upcoming", label: "قادمة" },
  { value: "in_progress", label: "قيد التنفيذ" },
  { value: "completed", label: "مكتملة" },
  { value: "overdue", label: "متأخرة" },
  { value: "deferred", label: "مؤجلة" },
];

export function formatTimer(seconds: number) {
  const hrs = Math.floor(seconds / 3600);
  const mins = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
  const secs = String(seconds % 60).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mins}:${secs}` : `${mins}:${secs}`;
}

export function fallbackSessionStart(elapsedSeconds: number) {
  return new Date(Date.now() - elapsedSeconds * 1000);
}


export function ParentPanel({ tasks, todayTasks, progress }: { tasks: ReturnType<typeof useStudy>["tasks"]; todayTasks: ReturnType<typeof useStudy>["tasks"]; progress: number }) {
  const completed = tasks.filter((task) => task.status === "completed").length;
  const remaining = tasks.length - completed;
  return <>
    {!DEMO_MODE ? (
      <ParentSmartWorkspace />
    ) : (
      <>
        <View style={styles.roleHero}>
          <View style={styles.roleHeroIcon} accessible={false}><MaterialIcons accessible={false} name="family-restroom" size={27} color="#9CC7FF" /></View>
          <View style={styles.roleHeroCopy}><Text style={styles.roleHeroTitle}>متابعة المنزل</Text><Text style={styles.roleHeroText}>تابع جدول الحصص والدروس المشروحة والواجبات المتأخرة لأبنائك.</Text></View>
        </View>
        <View style={styles.parentStats}>
          <StatBox icon="task-alt" label="إنجاز اليوم" value={`${progress}%`} color={skyText} />
          <StatBox icon="check-circle" label="مكتمل هذا الأسبوع" value={`${completed}`} color="#16865A" />
          <StatBox icon="pending-actions" label="متبقٍ" value={`${remaining}`} color="#946200" />
        </View>
        <View style={styles.formCard}>
          <View style={styles.cardHeader}><Text style={styles.cardTitle}>خطة اليوم</Text><Text style={styles.monitorBadge}>متابعة ولي الأمر</Text></View>
          {todayTasks.map((task) => <View key={task.id} style={styles.monitorRow}>
            <View style={[styles.monitorDot, { backgroundColor: statusColor(task.status) }]} accessible={false} />
            <Text style={styles.monitorTitle}>{task.title}</Text>
            <Text style={[styles.monitorStatus, { color: statusColor(task.status) }]}>{statusLabel(task.status)}</Text>
            <Text style={styles.monitorTime}>{task.time}</Text>
          </View>)}
        </View>
      </>
    )}
    <View style={styles.tipCard}>
      <View style={styles.tipIcon} accessible={false}><MaterialIcons accessible={false} name="volunteer-activism" size={22} color="#946200" /></View>
      <View style={styles.tipCopy}><Text style={styles.tipTitle}>اقتراح للمتابعة</Text><Text style={styles.tipText}>اسأل الطالب عن المهمة التالية بدلًا من الانتظار حتى نهاية اليوم.</Text></View>
    </View>
  </>;
}

export function AdminPanel({ tasks, todayTasks }: { tasks: ReturnType<typeof useStudy>["tasks"]; todayTasks: ReturnType<typeof useStudy>["tasks"] }) {
  const completed = tasks.filter((task) => task.status === "completed").length;
  const exams = tasks.filter((task) => task.type === "امتحان").length;
  if (!DEMO_MODE) {
    return <AdminCommandCenter />;
  }
  return <>
    <View style={styles.roleHero}>
      <View style={styles.roleHeroIcon} accessible={false}><MaterialIcons accessible={false} name="admin-panel-settings" size={27} color="#9CC7FF" /></View>
      <View style={styles.roleHeroCopy}><Text style={styles.roleHeroTitle}>لوحة إدارة المدرسة</Text><Text style={styles.roleHeroText}>إشراف عام على خطط المعلمين ومتابعة تفاعل الطلاب وأولياء الأمور.</Text></View>
    </View>
    <View style={styles.adminGrid}>
      <StatBox icon="task-alt" label="المهام المنشورة" value={`${tasks.length}`} color="#16865A" />
      <StatBox icon="quiz" label="الامتحانات" value={`${exams}`} color="#946200" />
    </View>
    <View style={styles.formCard}>
      <View style={styles.cardHeader}><Text style={styles.cardTitle}>حالة النظام اليوم</Text><View style={styles.liveBadge}><View style={styles.liveDot} accessible={false} /><Text style={styles.liveText}>مباشر</Text></View></View>
      <View style={styles.adminRow}><Text style={styles.adminValue}>{todayTasks.length}</Text><Text style={styles.adminLabel}>مهام مجدولة اليوم</Text></View>
      <View style={styles.adminRow}><Text style={styles.adminValue}>{completed}</Text><Text style={styles.adminLabel}>إنجازات مسجلة</Text></View>
    </View>
  </>;
}

export function DataStateCard({ title, text, actionLabel, onAction, actionDisabled, actionError }: { title: string; text: string; actionLabel?: string; onAction?: () => void; actionDisabled?: boolean; actionError?: string }) {
  return <View style={styles.formCard}>
    <Text style={styles.cardTitle}>{title}</Text>
    <Text style={styles.formHint}>{text}</Text>
    {actionLabel && onAction ? <Pressable disabled={actionDisabled} onPress={onAction} style={[styles.primaryButton, actionDisabled && styles.primaryButtonDisabled]} accessibilityRole="button"><Text style={styles.primaryButtonText}>{actionLabel}</Text></Pressable> : null}
    {actionError ? <Text style={styles.formHint}>{actionError}</Text> : null}
  </View>;
}

export function StatBox({ icon, label, value, color }: { icon: keyof typeof MaterialIcons.glyphMap; label: string; value: string; color: string }) {
  return <View style={styles.statBox}>
    <View style={[styles.statIcon, { backgroundColor: `${color}18` }]} accessible={false}><MaterialIcons accessible={false} name={icon} size={19} color={color} /></View>
    <Text style={styles.statValue}>{value}</Text>
    <Text style={styles.statLabel}>{label}</Text>
  </View>;
}

export function TaskCard({ task, subject, onPress }: { task: ReturnType<typeof useStudy>["tasks"][number]; subject: ReturnType<typeof useStudy>["subjects"][number]; onPress?: () => void }) {
  const done = task.status === "completed";
  const taskContent = <>
    <View style={[styles.subjectStrip, { backgroundColor: subject.color }]} accessible={false} />
    <View style={styles.taskBody}>
      <View style={styles.taskTopLine}>
        <Text style={[styles.taskTitle, done && styles.doneText]}>{task.title}</Text>
        <View style={[styles.checkCircle, { borderColor: statusColor(task.status), backgroundColor: done ? statusColor(task.status) : "#fff" }]} accessible={false}>
          {done ? <MaterialIcons accessible={false} name="check" size={16} color="#fff" /> : task.status === "in_progress" ? <View style={styles.dot} accessible={false} /> : null}
        </View>
      </View>
      <View style={styles.taskDetails}>
        <Text style={[styles.subjectName, { color: subject.color }]}>{subject.name}</Text>
        <Text style={styles.dotSeparator} accessible={false}>•</Text>
        <Text style={styles.taskInfo}>{task.category ?? task.type} · {task.time}</Text>
        {task.reviewCycleDay ? (
          <Text style={[styles.taskInfo, { color: skyText, fontWeight: "800" }]}> · تراكمية +{task.reviewCycleDay}ي</Text>
        ) : null}
      </View>
      {formatLessonMetaLabel(task) ? (
        <Text style={[styles.taskInfo, { textAlign: "right", marginTop: 3, color: navy, fontWeight: "700" }]} numberOfLines={1}>
          {formatLessonMetaLabel(task)}
          {task.classLabel ? ` · ${task.classLabel}` : ""}
        </Text>
      ) : null}
      {task.lessonTopic ? (
        <Text style={[styles.taskInfo, { textAlign: "right", marginTop: 2 }]} numberOfLines={1}>
          الموضوع: {task.lessonTopic}
        </Text>
      ) : null}
      {task.plannedDate && task.plannedStartTime ? (
        <Text style={[styles.taskInfo, { textAlign: "right", marginTop: 2, color: skyText, fontWeight: "700" }]} numberOfLines={1}>
          موعدك الشخصي: {task.plannedDate} ({task.plannedStartTime}–{task.plannedEndTime}) · {task.rescheduleStatus === "deferred" ? "مؤجلة" : "مُعاد جدولتها"}
        </Text>
      ) : null}
      <View style={styles.taskFooter}>
        <View style={styles.duration} accessible={false}><MaterialIcons accessible={false} name="schedule" size={14} color={muted} /><Text style={styles.durationText}>{task.duration} دقيقة{task.minutesSpent ? ` (مُنجز ${task.minutesSpent} د)` : ""}</Text></View>
        <Text style={[styles.statusText, { color: task.isOverdue ? "#B42318" : statusColor(task.status) }]}>{task.isOverdue ? "متأخرة" : statusLabel(task.status)}</Text>
      </View>
    </View>
  </>;

  if (!onPress) return <View style={styles.taskCard}>{taskContent}</View>;
  return <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={`${task.title}، ${subject.name}، ${task.type}، ${task.time}، الحالة: ${statusLabel(task.status)}`}
    accessibilityHint="اضغط للتبديل بين لم يبدأ وقيد الإنجاز ومكتمل"
    style={({ pressed }) => [styles.taskCard, pressed && styles.pressed]}
  >{taskContent}</Pressable>;
}

