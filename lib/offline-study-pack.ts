import { getStudyStorageItem, removeStudyStorageItem, setStudyStorageItem } from "@/lib/study-storage";
import type { StudyTask, Subject } from "@/lib/study-store";

export const OFFLINE_PACK_KEY = "masari_offline_study_pack_v1";

export type OfflineStudyPackTask = {
  id: string;
  title: string;
  subjectName: string;
  lessonTitle?: string | null;
  type: string;
  day: string;
  time: string;
  duration: number;
  status: StudyTask["status"];
};

export type OfflineStudyPack = {
  savedAtIso: string;
  dateKey: string;
  taskCount: number;
  subjectCount: number;
  tasks: OfflineStudyPackTask[];
};

export async function saveOfflineStudyPack(input: {
  dateKey: string;
  tasks: StudyTask[];
  subjects: Subject[];
  getSubjectName: (subjectId: string) => string;
}): Promise<OfflineStudyPack> {
  const pack: OfflineStudyPack = {
    savedAtIso: new Date().toISOString(),
    dateKey: input.dateKey,
    taskCount: input.tasks.length,
    subjectCount: input.subjects.length,
    tasks: input.tasks.slice(0, 40).map((t) => ({
      id: t.id,
      title: t.title,
      subjectName: input.getSubjectName(t.subjectId),
      lessonTitle: t.lessonTitle ?? null,
      type: t.type,
      day: t.day,
      time: t.time,
      duration: t.duration,
      status: t.status,
    })),
  };
  await setStudyStorageItem(OFFLINE_PACK_KEY, JSON.stringify(pack));
  return pack;
}

export async function loadOfflineStudyPack(): Promise<OfflineStudyPack | null> {
  try {
    const raw = await getStudyStorageItem(OFFLINE_PACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineStudyPack>;
    if (!parsed || typeof parsed.savedAtIso !== "string" || !Array.isArray(parsed.tasks)) {
      return null;
    }
    return {
      savedAtIso: parsed.savedAtIso,
      dateKey: typeof parsed.dateKey === "string" ? parsed.dateKey : "",
      taskCount: typeof parsed.taskCount === "number" ? parsed.taskCount : parsed.tasks.length,
      subjectCount: typeof parsed.subjectCount === "number" ? parsed.subjectCount : 0,
      tasks: parsed.tasks,
    };
  } catch {
    return null;
  }
}

export async function clearOfflineStudyPack(): Promise<void> {
  await removeStudyStorageItem(OFFLINE_PACK_KEY);
}
