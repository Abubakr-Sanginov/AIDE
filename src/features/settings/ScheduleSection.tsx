import { useState } from "react";
import { Section, Row } from "@/features/settings/SettingsPanel";
import { useSchedule } from "@/features/schedule/store";
import { MAX_PROMPT, MIN_MINUTES, sameRoot } from "@/lib/schedule";
import { useWorkspace } from "@/stores/workspace";
import { Select } from "@/ui/Select";

const INTERVALS = [15, 30, 60, 180, 720, 1440];

/** Задачи агента по расписанию для открытого проекта. */
export function ScheduleSection({ ru }: { ru: boolean }) {
  const root = useWorkspace((s) => s.root);
  const { tasks, add, toggle, remove } = useSchedule();
  const [prompt, setPrompt] = useState("");
  const [every, setEvery] = useState("60");
  const label = (m: number) => (m < 60 ? (ru ? `каждые ${m} мин` : `every ${m} min`) : ru ? `каждые ${m / 60} ч` : `every ${m / 60} h`);
  const mine = tasks.filter((t) => root !== null && sameRoot(t.root, root));

  return (
    <Section title={ru ? "Задачи по расписанию" : "Scheduled tasks"}>
      <Row
        title={ru ? "Как это работает" : "How it works"}
        hint={
          ru
            ? `Задача уходит агенту, пока AIDE открыт на этом проекте, не чаще раза в ${MIN_MINUTES} минут. Действует текущий уровень разрешений: в режиме «Авто» агент будет править файлы без вашего участия.`
            : `The task is sent to the agent while AIDE is open on this project, at most once per ${MIN_MINUTES} minutes. The current permission level applies: in Auto the agent edits files without you.`
        }
      />
      {mine.map((t) => (
        <Row key={t.id} title={t.prompt} hint={label(t.everyMinutes)}>
          <div className="flex shrink-0 items-baseline gap-4 text-[12px]">
            <button onClick={() => toggle(t.id)} aria-pressed={t.enabled} className="aide-underline text-ink-100">
              {t.enabled ? (ru ? "Включена" : "On") : ru ? "Выключена" : "Off"}
            </button>
            <button onClick={() => remove(t.id)} className="text-ink-500 hover:text-ink-100">
              {ru ? "Удалить" : "Delete"}
            </button>
          </div>
        </Row>
      ))}
      <div className="space-y-3 px-5 py-4 text-[13px]">
        <textarea
          value={prompt}
          rows={2}
          maxLength={MAX_PROMPT}
          onChange={(e) => setPrompt(e.target.value)}
          aria-label={ru ? "Текст задачи" : "Task text"}
          placeholder={ru ? "Например: прогони тесты и напиши, что упало" : "For example: run the tests and report failures"}
          className="w-full resize-y rounded-lg border border-line-strong bg-transparent px-3 py-2 text-ink-100 outline-none placeholder:text-ink-600"
        />
        <div className="flex items-center gap-5">
          <Select variant="field" className="w-44" value={every} onChange={setEvery} options={INTERVALS.map((m) => ({ value: String(m), label: label(m) }))} />
          <button
            disabled={!root || !prompt.trim()}
            onClick={() => {
              if (root) add(root, prompt, Number(every));
              setPrompt("");
            }}
            className="aide-underline text-ink-100 disabled:opacity-40"
          >
            {ru ? "Добавить" : "Add"}
          </button>
        </div>
      </div>
    </Section>
  );
}
