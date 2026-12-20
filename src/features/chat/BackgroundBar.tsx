import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Square, Terminal } from "@phosphor-icons/react";
import { useAi } from "@/stores/ai";

interface Task {
  id: number;
  command: string;
  running: boolean;
}

const WAKE_COOLDOWN_MS = 10 * 60_000;

/** Commands the agent left running, each with a stop button. Also a watcher: when a background
 *  command finishes with errors, the agent is woken once (10-minute cooldown per command text)
 *  to look at the failure — dev servers that die on a code error should not sit unnoticed. */
export function BackgroundBar({ ru }: { ru: boolean }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const streaming = useAi((s) => s.streaming);
  const prevRef = useRef(new Map<number, boolean>());
  const notifiedRef = useRef(new Set<number>());
  const wakeByCommandRef = useRef(new Map<string, number>());
  const pendingRef = useRef<string | null>(null);

  useEffect(() => {
    const sendWake = (text: string) => {
      const st = useAi.getState();
      if (st.streaming || st.mode !== "agent") {
        pendingRef.current = text;
        return;
      }
      void st.send(text);
    };
    const onFinished = async (task: Task) => {
      try {
        const text = await invoke<string>("background_read", { id: task.id });
        const code = /код\s+(\d+)/.exec(text)?.[1];
        const tail = text.slice(-2500);
        const bad = (code !== undefined && code !== "0") || /(error|failed|exception|panic|fatal)/i.test(tail);
        if (!bad) return;
        const now = Date.now();
        if (now - (wakeByCommandRef.current.get(task.command) ?? 0) < WAKE_COOLDOWN_MS) return;
        wakeByCommandRef.current.set(task.command, now);
        sendWake(
          `[AIDE watcher] Фоновая команда «${task.command}» завершилась${code ? ` с кодом ${code}` : ""} с ошибками в выводе. Последние строки:\n${tail.slice(-1500)}\nРазберись в причине: если это dev-сервер или тесты из твоей задачи — исправь и перезапусти; если причина в проекте — предложи исправление пользователю. Не повторяй ту же команду без изменений.`,
        );
      } catch {
        /* watcher is best-effort */
      }
    };
    const process = (list: unknown) => {
      const arr: Task[] = Array.isArray(list) ? (list as Task[]) : [];
      setTasks(arr);
      for (const t of arr) {
        const wasRunning = prevRef.current.get(t.id);
        // Короткие команды могут завершиться до первого поллинга: первый увиденный завершённый —
        // тоже кандидат (дальше решает проверка вывода в onFinished).
        if ((wasRunning === true || wasRunning === undefined) && !t.running && !notifiedRef.current.has(t.id)) {
          notifiedRef.current.add(t.id);
          void onFinished(t);
        }
        prevRef.current.set(t.id, t.running);
      }
    };

    let alive = true;
    void invoke("background_list").then(process).catch(() => {});
    const unlisten = listen<Task[]>("background-changed", (e) => alive && process(e.payload));
    const timer = window.setInterval(() => {
      void invoke("background_list").then(process).catch(() => {});
    }, 3000);
    return () => {
      alive = false;
      window.clearInterval(timer);
      void unlisten.then((fn) => fn());
    };
  }, []);

  // Flush a wake that arrived while the agent was busy.
  useEffect(() => {
    if (streaming || !pendingRef.current) return;
    const st = useAi.getState();
    if (st.mode !== "agent") return;
    const text = pendingRef.current;
    pendingRef.current = null;
    void st.send(text);
  }, [streaming]);

  if (tasks.length === 0) return null;
  const stop = ru ? "Остановить" : "Stop";
  return (
    <div className="mb-2 rounded-2xl border border-line-strong bg-raised px-3 py-1.5 text-[12.5px] text-ink-300">
      {tasks.map((task) => (
        <div key={task.id} className="flex items-center gap-2">
          <Terminal size={12} className={"shrink-0 " + (task.running ? "text-teal-200" : "text-ink-600")} />
          <span className="min-w-0 flex-1 truncate font-mono" title={task.command}>
            {task.command}
          </span>
          <button type="button" onClick={() => void invoke("background_stop", { id: task.id })} title={stop} aria-label={`${stop}: ${task.command}`} className="shrink-0 rounded p-1 text-ink-500 hover:text-ink-100">
            <Square size={11} fill="currentColor" />
          </button>
        </div>
      ))}
    </div>
  );
}
