import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Square, Terminal } from "lucide-react";

interface Task {
  id: number;
  command: string;
  running: boolean;
}

/** Commands the agent left running, each with a stop button. */
export function BackgroundBar({ ru }: { ru: boolean }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  useEffect(() => {
    let alive = true;
    const set = (list: unknown) => alive && setTasks(Array.isArray(list) ? (list as Task[]) : []);
    void invoke("background_list").then(set).catch(() => {});
    const unlisten = listen<Task[]>("background-changed", (e) => set(e.payload));
    return () => {
      alive = false;
      void unlisten.then((fn) => fn());
    };
  }, []);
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
