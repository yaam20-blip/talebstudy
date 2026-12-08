import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { getStudyStorageItem, setStudyStorageItem } from "@/lib/study-storage";
import { syncScheduledStudyNotifications } from "@/lib/local-notifications";
import { trpc } from "@/lib/trpc";

export type TaskStatus = "not_started" | "in_progress" | "completed";
export type TaskType = "درس" | "واجب" | "امتحان";
export type UserRole = "student" | "teacher" | "parent" | "admin";

export const roleLabels: Record<UserRole, string> = { student: "الطالب", teacher: "المعلم", parent: "ولي الأمر", admin: "إدارة المدرسة" };
export type Subject = { id: string; name: string; teacher: string; color: string; icon: string };
export type StudyTask = { id: string; subjectId: string; title: string; type: TaskType; day: string; time: string; duration: number; priority: "عالية" | "متوسطة" | "منخفضة"; status: TaskStatus };

const STORAGE_KEY = "talebstudy-plan-v2";
const ROLE_KEY = "talebstudy-role-v1";
export const subjects: Subject[] = [
  { id: "math", name: "الرياضيات", teacher: "أ. خالد", color: "#1D5FAF", icon: "calculate" },
  { id: "science", name: "العلوم", teacher: "أ. نورة", color: "#16865A", icon: "science" },
  { id: "arabic", name: "اللغة العربية", teacher: "أ. مريم", color: "#946200", icon: "menu-book" },
  { id: "english", name: "اللغة الإنجليزية", teacher: "أ. سامي", color: "#6E43B8", icon: "translate" },
];
const initialTasks: StudyTask[] = [
  { id: "t1", subjectId: "math", title: "حل مسائل المعادلات", type: "واجب", day: "اليوم", time: "4:30 م", duration: 45, priority: "عالية", status: "in_progress" },
  { id: "t2", subjectId: "science", title: "مراجعة درس الجهاز الهضمي", type: "درس", day: "اليوم", time: "5:30 م", duration: 30, priority: "متوسطة", status: "not_started" },
  { id: "t3", subjectId: "arabic", title: "قراءة النص وتلخيصه", type: "واجب", day: "اليوم", time: "6:15 م", duration: 35, priority: "متوسطة", status: "completed" },
  { id: "t4", subjectId: "english", title: "حفظ كلمات الوحدة الثالثة", type: "درس", day: "اليوم", time: "7:00 م", duration: 25, priority: "منخفضة", status: "not_started" },
];

type StudyContextValue = { tasks: StudyTask[]; subjects: Subject[]; role: UserRole; hydrated: boolean; setRole: (role: UserRole) => void; toggleTask: (id: string) => void; addTask: (input: { title: string; type: TaskType; subjectId: string }) => void; resetPlan: () => void; getSubject: (id: string) => Subject };
const StudyContext = createContext<StudyContextValue | null>(null);

function cloudTaskToStudyTask(task: { id: string; subjectId?: string | null; title: string; type: TaskType; dueAt?: Date | string | null; priority?: string | null; status?: TaskStatus | null; minutesSpent?: number | null }): StudyTask {
  const due = task.dueAt ? new Date(task.dueAt) : null;
  const day = due ? due.toDateString() === new Date().toDateString() ? "اليوم" : due.toLocaleDateString("ar-SA", { weekday: "long" }) : "اليوم";
  const time = due ? due.toLocaleTimeString("ar-SA", { hour: "numeric", minute: "2-digit" }) : "بدون موعد";
  const priority = task.priority === "عالية" || task.priority === "منخفضة" ? task.priority : "متوسطة";
  return { id: task.id, subjectId: task.subjectId ?? "math", title: task.title, type: task.type, day, time, duration: Math.max(15, task.minutesSpent ?? 30), priority, status: task.status ?? "not_started" };
}

export function StudyProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<StudyTask[]>(initialTasks);
  const [role, setRoleState] = useState<UserRole>("student");
  const [hydrated, setHydrated] = useState(false);
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false });
  const cloudTasks = trpc.tasks.myTasks.useQuery(undefined, { enabled: Boolean(meQuery.data), retry: false });
  const updateProgress = trpc.tasks.updateProgress.useMutation();
  const utils = trpc.useUtils();

  useEffect(() => {
    Promise.all([getStudyStorageItem(STORAGE_KEY), getStudyStorageItem(ROLE_KEY)]).then(([savedTasks, savedRole]) => {
      if (savedTasks) { try { setTasks(JSON.parse(savedTasks) as StudyTask[]); } catch { setTasks(initialTasks); } }
      if (savedRole && savedRole in roleLabels) setRoleState(savedRole as UserRole);
    }).finally(() => setHydrated(true));
  }, []);

  useEffect(() => {
    if (cloudTasks.isSuccess) setTasks(cloudTasks.data.map(cloudTaskToStudyTask));
  }, [cloudTasks.data, cloudTasks.isSuccess]);

  useEffect(() => {
    if (hydrated && !cloudTasks.isSuccess) void setStudyStorageItem(STORAGE_KEY, JSON.stringify(tasks));
    if (hydrated) void setStudyStorageItem(ROLE_KEY, role);
  }, [cloudTasks.isSuccess, hydrated, role, tasks]);
  useEffect(() => { if (hydrated) void syncScheduledStudyNotifications(tasks); }, [hydrated, tasks]);

  const value = useMemo<StudyContextValue>(() => ({
    tasks, subjects, role, hydrated, setRole: setRoleState,
    toggleTask: (id) => {
      const current = tasks.find((task) => task.id === id);
      if (!current) return;
      const next: Record<TaskStatus, TaskStatus> = { not_started: "in_progress", in_progress: "completed", completed: "not_started" };
      const status = next[current.status];
      setTasks((items) => items.map((task) => task.id === id ? { ...task, status } : task));
      if (meQuery.data && !id.startsWith("t")) void updateProgress.mutateAsync({ taskId: id, status }).catch(() => { void utils.tasks.myTasks.invalidate(); });
    },
    addTask: ({ title, type, subjectId }) => setTasks((current) => [...current, { id: `task-${Date.now()}`, subjectId, title, type, day: "اليوم", time: "8:00 م", duration: type === "امتحان" ? 60 : 30, priority: type === "امتحان" ? "عالية" : "متوسطة", status: "not_started" }]),
    resetPlan: () => setTasks(initialTasks),
    getSubject: (id) => subjects.find((subject) => subject.id === id) ?? subjects[0],
  }), [meQuery.data, role, tasks, hydrated, updateProgress, utils]);
  return <StudyContext.Provider value={value}>{children}</StudyContext.Provider>;
}
export function useStudy() { const value = useContext(StudyContext); if (!value) throw new Error("useStudy must be used inside StudyProvider"); return value; }
export function statusLabel(status: TaskStatus) { return status === "completed" ? "مكتمل" : status === "in_progress" ? "قيد الإنجاز" : "لم يبدأ"; }
export function statusColor(status: TaskStatus) { return status === "completed" ? "#16865A" : status === "in_progress" ? "#1D5FAF" : "#52657A"; }
