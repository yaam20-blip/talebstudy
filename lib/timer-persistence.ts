import { getStudyStorageItem, removeStudyStorageItem, setStudyStorageItem } from "./study-storage";
import { computeRestoredElapsedSeconds, type PersistedTimerState } from "../shared/student-calendar";

const ACTIVE_TIMER_KEY = "talebstudy-active-timer-v1";

export { computeRestoredElapsedSeconds, type PersistedTimerState };

export async function loadPersistedTimerState(): Promise<PersistedTimerState | null> {
  const raw = await getStudyStorageItem(ACTIVE_TIMER_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedTimerState>;
    if (!parsed || typeof parsed.taskId !== "string" || !parsed.taskId.trim()) return null;
    return {
      taskId: parsed.taskId,
      running: Boolean(parsed.running),
      accumulatedSeconds: Math.max(0, Number(parsed.accumulatedSeconds) || 0),
      resumedAtMs: typeof parsed.resumedAtMs === "number" ? parsed.resumedAtMs : null,
      sessionStartedAtIso: typeof parsed.sessionStartedAtIso === "string" ? parsed.sessionStartedAtIso : null,
    };
  } catch {
    return null;
  }
}

export async function savePersistedTimerState(state: PersistedTimerState): Promise<void> {
  await setStudyStorageItem(ACTIVE_TIMER_KEY, JSON.stringify(state));
}

export async function clearPersistedTimerState(): Promise<void> {
  await removeStudyStorageItem(ACTIVE_TIMER_KEY);
}
