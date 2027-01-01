// Задачи агента по расписанию. Выполняются, только пока приложение открыто на том же проекте.

export interface ScheduledTask {
  id: string;
  root: string;
  prompt: string;
  everyMinutes: number;
  enabled: boolean;
  lastRun: number;
}

export const MIN_MINUTES = 15;
export const MAX_TASKS = 20;
export const MAX_PROMPT = 2000;

export const clampMinutes = (n: number): number => (Number.isFinite(n) ? Math.min(7 * 24 * 60, Math.max(MIN_MINUTES, Math.round(n))) : 60);

const folder = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** Один и тот же проект: путь сравнивается без учёта регистра и вида разделителей. */
export const sameRoot = (a: string, b: string): boolean => folder(a) === folder(b);

/** Сохранённый список: всё, что не похоже на задачу, отбрасывается. */
export function parseTasks(raw: string | null): ScheduledTask[] {
  try {
    const list = JSON.parse(raw ?? "[]") as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter((t): t is ScheduledTask => !!t && typeof t.id === "string" && typeof t.root === "string" && typeof t.prompt === "string" && t.prompt.trim() !== "")
      .slice(0, MAX_TASKS)
      .map((t) => ({ id: t.id, root: t.root, prompt: t.prompt.slice(0, MAX_PROMPT), everyMinutes: clampMinutes(t.everyMinutes), enabled: t.enabled === true, lastRun: Number.isFinite(t.lastRun) ? t.lastRun : 0 }));
  } catch {
    return [];
  }
}

/** Самая давно ждущая задача открытого проекта, которой пора выполняться. */
export function dueTask(tasks: readonly ScheduledTask[], root: string | null, now: number): ScheduledTask | null {
  return (
    tasks
      .filter((t) => t.enabled && root !== null && sameRoot(t.root, root) && now - t.lastRun >= t.everyMinutes * 60_000)
      .sort((a, b) => a.lastRun - b.lastRun)[0] ?? null
  );
}
