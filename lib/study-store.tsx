import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { DEMO_MODE } from "@/constants/app-mode";
import { getStudyStorageItem, setStudyStorageItem } from "@/lib/study-storage";
import { syncScheduledStudyNotifications } from "@/lib/local-notifications";
import { trpc } from "@/lib/trpc";
import { DEFAULT_SCHOOL_SUBJECTS } from "@/shared/learning";

export type TaskStatus = "not_started" | "in_progress" | "completed";
export type TaskType = "درس" | "واجب" | "امتحان";
export type UserRole = "student" | "teacher" | "parent" | "admin";

export const roleLabels: Record<UserRole, string> = { student: "الطالب", teacher: "المعلم", parent: "ولي الأمر", admin: "إدارة المدرسة" };
export type Subject = { id: string; name: string; teacher: string; color: string; icon: string };
export type StudyTask = {
  id: string;
  subjectId: string;
  title: string;
  type: TaskType;
  category?: string;
  description?: string | null;
  lessonRecordId?: string | null;
  lessonTitle?: string | null;
  lessonTopic?: string | null;
  unitNumber?: string | null;
  lessonNumber?: string | null;
  unitName?: string | null;
  classLabel?: string | null;
  pagesRef?: string | null;
  reviewCycleDay?: number | null;
  teacherName?: string | null;
  attachmentUrl?: string | null;
  taskAttachmentUrl?: string | null;
  teacherFeedback?: string | null;
  score?: number | null;
  returnedForRevision?: boolean;
  publishStatus?: "draft" | "published" | "unpublished";
  taskKind?: string | null;
  assignedDate?: string | null;
  executionDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  maxScore?: number | null;
  submissionMethod?: string | null;
  className?: string | null;
  classSection?: string | null;
  assignedCount?: number;
  completedCount?: number;
  inProgressCount?: number;
  needsReviewCount?: number;
  createdAt?: string | null;
  isOverdue?: boolean;
  day: string;
  dueDate?: string | null;
  time: string;
  duration: number;
  minutesSpent?: number;
  priority: "عالية" | "متوسطة" | "منخفضة";
  status: TaskStatus;
  plannedDate?: string | null;
  plannedStartTime?: string | null;
  plannedEndTime?: string | null;
  rescheduleStatus?: "rescheduled" | "deferred" | null;
};

const STORAGE_KEY = "talebstudy-plan-v2";
const ROLE_KEY = "talebstudy-role-v1";
const baseSubjects: Subject[] = DEFAULT_SCHOOL_SUBJECTS.map((item) => ({
  id: item.id,
  name: item.name,
  teacher: "",
  color: item.color,
  icon: item.icon,
}));
const initialTasks: StudyTask[] = [
  { id: "t1", subjectId: "math", title: "حل مسائل المعادلات", type: "واجب", unitNumber: "1", lessonNumber: "2", lessonTitle: "المعادلات الخطية", day: "اليوم", time: "4:30 م", duration: 45, priority: "عالية", status: "in_progress" },
  { id: "t2", subjectId: "science", title: "مراجعة درس الجهاز الهضمي", type: "درس", unitNumber: "2", lessonNumber: "1", lessonTitle: "الجهاز الهضمي", day: "اليوم", time: "5:30 م", duration: 30, priority: "متوسطة", status: "not_started" },
  { id: "t3", subjectId: "arabic", title: "قراءة النص وتلخيصه", type: "واجب", unitNumber: "1", lessonNumber: "3", lessonTitle: "الفهم والاستيعاب", day: "اليوم", time: "6:15 م", duration: 35, priority: "متوسطة", status: "completed" },
  { id: "t4", subjectId: "english", title: "حفظ كلمات الوحدة الثالثة", type: "درس", unitNumber: "3", lessonNumber: "1", lessonTitle: "Vocabulary & Reading", day: "اليوم", time: "7:00 م", duration: 25, priority: "منخفضة", status: "not_started" },
];

/** حالة مصدر البيانات المعروض، لتظهر الواجهة حالة خطأ صريحة بدل بيانات وهمية. */
export type StudyDataState = "demo" | "loading" | "ready" | "signed-out" | "error";

type StudyContextValue = {
  tasks: StudyTask[];
  subjects: Subject[];
  role: UserRole;
  hydrated: boolean;
  dataState: StudyDataState;
  setRole: (role: UserRole) => void;
  toggleTask: (id: string) => void;
  logTaskMinutes: (id: string, addedMinutes: number, status?: TaskStatus) => void;
  addTask: (input: {
    title: string;
    type: TaskType;
    subjectId: string;
    unitNumber?: string | null;
    unitName?: string | null;
    lessonNumber?: string | null;
    lessonTitle?: string | null;
    classLabel?: string | null;
  }) => void;
  rescheduleDemoTask: (input: {
    taskId: string;
    plannedDate: string;
    plannedStartTime: string;
    plannedEndTime: string;
    status?: "rescheduled" | "deferred";
  }) => void;
  resetPlan: () => void;
  getSubject: (id: string) => Subject;
};
const StudyContext = createContext<StudyContextValue | null>(null);

type CloudTask = {
  id: string;
  subjectId?: string | null;
  subjectName?: string | null;
  subjectColor?: string | null;
  title: string;
  type: TaskType;
  category?: string | null;
  description?: string | null;
  lessonRecordId?: string | null;
  lessonTitle?: string | null;
  lessonTopic?: string | null;
  unitNumber?: string | null;
  lessonNumber?: string | null;
  unitName?: string | null;
  classLabel?: string | null;
  pagesRef?: string | null;
  reviewCycleDay?: number | null;
  teacherName?: string | null;
  attachmentUrl?: string | null;
  taskAttachmentUrl?: string | null;
  teacherFeedback?: string | null;
  score?: number | null;
  returnedForRevision?: boolean | null;
  publishStatus?: "draft" | "published" | "unpublished" | null;
  taskKind?: string | null;
  assignedDate?: string | null;
  executionDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  maxScore?: number | null;
  submissionMethod?: string | null;
  className?: string | null;
  classSection?: string | null;
  assignedCount?: number | null;
  completedCount?: number | null;
  inProgressCount?: number | null;
  needsReviewCount?: number | null;
  createdAt?: Date | string | null;
  dueAt?: Date | string | null;
  estimatedMinutes?: number | null;
  minutesSpent?: number | null;
  priority?: string | null;
  status?: TaskStatus | null;
  plannedDate?: string | null;
  plannedStartTime?: string | null;
  plannedEndTime?: string | null;
  rescheduleStatus?: "rescheduled" | "deferred" | null;
};

const startOfLocalDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const toDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** تنسيق 12 ساعة بأرقام لاتينية حتى يعمل التحليل في الإشعارات المحلية. */
export function formatClockTime(date: Date): string {
  const hours24 = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const period = hours24 >= 12 ? "م" : "ص";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${minutes} ${period}`;
}

function cloudTaskToStudyTask(task: CloudTask): StudyTask {
  const due = task.dueAt ? new Date(task.dueAt) : null;
  const nowMs = Date.now();
  const today = startOfLocalDay(new Date());
  const diffDays = due ? Math.round((startOfLocalDay(due) - today) / 86_400_000) : 0;
  const day = !due || diffDays <= 0 ? "اليوم" : diffDays === 1 ? "غدًا" : due.toLocaleDateString("ar-SA", { weekday: "long" });
  const priority = task.priority === "عالية" || task.priority === "منخفضة" ? task.priority : "متوسطة";
  const status: TaskStatus = task.status ?? "not_started";
  return {
    id: task.id,
    subjectId: task.subjectId ?? "general",
    title: task.title,
    type: task.type,
    category: task.category ?? (task.type === "واجب" ? "واجب مدرسي" : task.type === "امتحان" ? "استعداد لاختبار" : "مراجعة درس"),
    description: task.description ?? null,
    lessonRecordId: task.lessonRecordId ?? null,
    lessonTitle: task.lessonTitle ?? null,
    lessonTopic: task.lessonTopic ?? null,
    unitNumber: task.unitNumber ?? null,
    lessonNumber: task.lessonNumber ?? null,
    unitName: task.unitName ?? null,
    pagesRef: task.pagesRef ?? null,
    reviewCycleDay: task.reviewCycleDay ?? null,
    teacherName: task.teacherName ?? null,
    attachmentUrl: task.attachmentUrl ?? null,
    taskAttachmentUrl: task.taskAttachmentUrl ?? null,
    teacherFeedback: task.teacherFeedback ?? null,
    score: task.score ?? null,
    returnedForRevision: Boolean(task.returnedForRevision),
    publishStatus: task.publishStatus ?? "published",
    taskKind: task.taskKind ?? null,
    assignedDate: task.assignedDate ?? null,
    executionDate: task.executionDate ?? null,
    startTime: task.startTime ?? null,
    endTime: task.endTime ?? null,
    maxScore: task.maxScore ?? null,
    submissionMethod: task.submissionMethod ?? null,
    className: task.className ?? null,
    classSection: task.classSection ?? null,
    assignedCount: task.assignedCount ?? undefined,
    completedCount: task.completedCount ?? undefined,
    inProgressCount: task.inProgressCount ?? undefined,
    needsReviewCount: task.needsReviewCount ?? undefined,
    createdAt: task.createdAt ? new Date(task.createdAt).toISOString() : null,
    isOverdue: Boolean(due && due.getTime() < nowMs && status !== "completed"),
    day,
    dueDate: task.executionDate ?? (due ? toDateKey(due) : null),
    time: task.startTime
      ? `${task.startTime}${task.endTime ? `–${task.endTime}` : ""}`
      : due
        ? formatClockTime(due)
        : "بدون موعد",
    duration: Math.max(5, task.estimatedMinutes ?? task.minutesSpent ?? 30),
    minutesSpent: task.minutesSpent ?? 0,
    priority,
    status,
    plannedDate: task.plannedDate ?? null,
    plannedStartTime: task.plannedStartTime ?? null,
    plannedEndTime: task.plannedEndTime ?? null,
    rescheduleStatus: task.rescheduleStatus ?? null,
  };
}

const fallbackSubject: Subject = {
  id: "general",
  name: "مادة دراسية",
  teacher: "",
  color: "#1D5FAF",
  icon: "menu-book",
};

export function StudyProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<StudyTask[]>(DEMO_MODE ? initialTasks : []);
  const [role, setRoleState] = useState<UserRole>("student");
  const [hydrated, setHydrated] = useState(false);
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false });
  const serverRole = role === "admin" ? "school_admin" : role;
  const cloudTasks = trpc.tasks.myTasks.useQuery(
    { asRole: serverRole },
    { enabled: Boolean(meQuery.data) && !DEMO_MODE, retry: false },
  );
  const updateProgress = trpc.tasks.updateProgress.useMutation();
  const utils = trpc.useUtils();

  // التخزين المحلي مخصص لوضع المعاينة فقط؛ لا نخلط خطة محلية قديمة ببيانات حساب حقيقي.
  useEffect(() => {
    if (!DEMO_MODE) {
      setHydrated(true);
      return;
    }
    Promise.all([getStudyStorageItem(STORAGE_KEY), getStudyStorageItem(ROLE_KEY)])
      .then(([savedTasks, savedRole]) => {
        if (savedTasks) {
          try {
            setTasks(JSON.parse(savedTasks) as StudyTask[]);
          } catch {
            setTasks(initialTasks);
          }
        }
        if (savedRole && savedRole in roleLabels) setRoleState(savedRole as UserRole);
      })
      .finally(() => setHydrated(true));
  }, []);

  useEffect(() => {
    if (DEMO_MODE) return;
    if (cloudTasks.isSuccess) {
      setTasks(cloudTasks.data.map(cloudTaskToStudyTask));
    } else if (!meQuery.data) {
      setTasks([]);
    }
  }, [cloudTasks.data, cloudTasks.isSuccess, meQuery.data]);

  useEffect(() => {
    if (!DEMO_MODE || !hydrated) return;
    void setStudyStorageItem(STORAGE_KEY, JSON.stringify(tasks));
    void setStudyStorageItem(ROLE_KEY, role);
  }, [hydrated, role, tasks]);

  useEffect(() => {
    if (hydrated) void syncScheduledStudyNotifications(tasks);
  }, [hydrated, tasks]);

  const subjects = useMemo<Subject[]>(() => {
    const map = new Map<string, Subject>(
      DEMO_MODE ? baseSubjects.map((subject) => [subject.id, subject]) : [],
    );
    for (const task of cloudTasks.data ?? []) {
      if (task.subjectId && task.subjectName && !map.has(task.subjectId)) {
        map.set(task.subjectId, {
          id: task.subjectId,
          name: task.subjectName,
          teacher: "",
          color: task.subjectColor ?? "#1D5FAF",
          icon: "menu-book",
        });
      }
    }
    return Array.from(map.values());
  }, [cloudTasks.data]);

  const dataState = useMemo<StudyDataState>(() => {
    if (DEMO_MODE) return "demo";
    if (meQuery.isLoading) return "loading";
    if (meQuery.isError) return "error";
    if (!meQuery.data) return "signed-out";
    if (cloudTasks.isError) return "error";
    if (cloudTasks.isLoading) return "loading";
    return "ready";
  }, [cloudTasks.isError, cloudTasks.isLoading, meQuery.data, meQuery.isError, meQuery.isLoading]);

  const value = useMemo<StudyContextValue>(() => ({
    tasks, subjects, role, hydrated, dataState, setRole: setRoleState,
    toggleTask: (id) => {
      const current = tasks.find((task) => task.id === id);
      if (!current) return;
      const next: Record<TaskStatus, TaskStatus> = { not_started: "in_progress", in_progress: "completed", completed: "not_started" };
      const status = next[current.status];
      setTasks((items) => items.map((task) => task.id === id ? { ...task, status } : task));
      if (meQuery.data && !DEMO_MODE) {
        void updateProgress.mutateAsync({ taskId: id, status }).catch(() => {
          void utils.tasks.myTasks.invalidate();
        });
      }
    },
    logTaskMinutes: (id, addedMinutes, explicitStatus) => {
      const current = tasks.find((task) => task.id === id);
      if (!current) return;
      const totalMinutes = Math.min(24 * 60, (current.minutesSpent ?? 0) + Math.max(0, Math.round(addedMinutes)));
      const nextStatus: TaskStatus = explicitStatus ?? (current.status === "not_started" ? "in_progress" : current.status);
      setTasks((items) =>
        items.map((task) => (task.id === id ? { ...task, minutesSpent: totalMinutes, status: nextStatus } : task)),
      );
      if (meQuery.data && !DEMO_MODE) {
        void updateProgress.mutateAsync({ taskId: id, status: nextStatus, minutesSpent: totalMinutes }).catch(() => {
          void utils.tasks.myTasks.invalidate();
        });
      }
    },
    addTask: ({ title, type, subjectId, unitNumber, unitName, lessonNumber, lessonTitle, classLabel }) => {
      if (!DEMO_MODE) return;
      setTasks((current) => [
        ...current,
        {
          id: `task-${Date.now()}`,
          subjectId,
          title,
          type,
          unitNumber: unitNumber?.trim() || null,
          unitName: unitName?.trim() || null,
          lessonNumber: lessonNumber?.trim() || null,
          lessonTitle: lessonTitle?.trim() || null,
          classLabel: classLabel?.trim() || null,
          day: "اليوم",
          dueDate: toDateKey(new Date()),
          time: "8:00 م",
          duration: type === "امتحان" ? 60 : 30,
          priority: type === "امتحان" ? "عالية" : "متوسطة",
          status: "not_started",
        },
      ]);
    },
    rescheduleDemoTask: ({ taskId, plannedDate, plannedStartTime, plannedEndTime, status = "rescheduled" }) => {
      if (!DEMO_MODE) return;
      setTasks((current) =>
        current.map((t) =>
          t.id === taskId
            ? {
                ...t,
                plannedDate,
                plannedStartTime,
                plannedEndTime,
                rescheduleStatus: status,
              }
            : t,
        ),
      );
    },
    resetPlan: () => setTasks(DEMO_MODE ? initialTasks : []),
    getSubject: (id) => subjects.find((subject) => subject.id === id) ?? subjects[0] ?? fallbackSubject,
  }), [dataState, hydrated, meQuery.data, role, subjects, tasks, updateProgress, utils]);

  return <StudyContext.Provider value={value}>{children}</StudyContext.Provider>;
}
export function useStudy() { const value = useContext(StudyContext); if (!value) throw new Error("useStudy must be used inside StudyProvider"); return value; }
export function statusLabel(status: TaskStatus) { return status === "completed" ? "مكتمل" : status === "in_progress" ? "قيد الإنجاز" : "لم يبدأ"; }
export function statusColor(status: TaskStatus) { return status === "completed" ? "#16865A" : status === "in_progress" ? "#1D5FAF" : "#52657A"; }
