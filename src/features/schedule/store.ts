import { create } from "zustand";
import { clampMinutes, dueTask, MAX_PROMPT, MAX_TASKS, parseTasks, type ScheduledTask } from "@/lib/schedule";
import { handOffToAgent } from "@/features/insight/agent";
import { useWorkspace } from "@/stores/workspace";

const KEY = "aide.schedule";
const TICK_MS = 60_000;

const load = (): ScheduledTask[] => {
  try {
    return parseTasks(localStorage.getItem(KEY));
  } catch {
    return [];
  }
};

function save(tasks: ScheduledTask[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(tasks));
  } catch {
    // Хранилище недоступно: список живёт до перезапуска.
  }
}

interface ScheduleState {
  tasks: ScheduledTask[];
  add: (root: string, prompt: string, everyMinutes: number) => void;
  toggle: (id: string) => void;
  remove: (id: string) => void;
}

export const useSchedule = create<ScheduleState>((set, get) => {
  const put = (tasks: ScheduledTask[]) => {
    save(tasks);
    set({ tasks });
  };
  return {
    tasks: load(),
    // Новая задача выключена: запуск агента без участия человека включается отдельным действием.
    add: (root, prompt, everyMinutes) => {
      const text = prompt.trim().slice(0, MAX_PROMPT);
      if (!text || get().tasks.length >= MAX_TASKS) return;
      put([...get().tasks, { id: crypto.randomUUID(), root, prompt: text, everyMinutes: clampMinutes(everyMinutes), enabled: false, lastRun: 0 }]);
    },
    // Включение отсчитывает интервал с этого момента, а не запускает задачу сразу.
    toggle: (id) => put(get().tasks.map((t) => (t.id === id ? { ...t, enabled: !t.enabled, lastRun: Date.now() } : t))),
    remove: (id) => put(get().tasks.filter((t) => t.id !== id)),
  };
});

/** Раз в минуту отдаёт агенту задачу, которой пора. Занят или не настроен — попробуем в следующий раз. */
export function startScheduler(): () => void {
  // Список мог восстановиться из файла уже после создания хранилища.
  useSchedule.setState({ tasks: load() });
  const timer = setInterval(() => {
    const { tasks } = useSchedule.getState();
    const task = dueTask(tasks, useWorkspace.getState().root, Date.now());
    if (!task || handOffToAgent(task.prompt) !== "sent") return;
    const next = tasks.map((t) => (t.id === task.id ? { ...t, lastRun: Date.now() } : t));
    save(next);
    useSchedule.setState({ tasks: next });
  }, TICK_MS);
  return () => clearInterval(timer);
}
