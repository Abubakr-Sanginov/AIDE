import { useEffect, useRef } from "react";
import { Bug, CaretDown as ChevronDown, CaretRight as ChevronRight, ArrowElbowDownRight as CornerDownRight, ArrowElbowRightDown as CornerRightDown, ArrowElbowLeftUp as CornerLeftUp, Pause, Play, Square, SkipForward as StepForward, Eraser } from "@phosphor-icons/react";
import { isRuLike } from "@/i18n/ruLike";
import { useI18n } from "@/i18n";
import { useTabs } from "@/stores/tabs";
import { canDebug } from "@/lib/breakpoints";
import { useDebug, type Variable } from "@/features/debug/store";

const TEXT = {
  ru: {
    debug: "Отладка",
    start: "Отладить файл",
    cont: "Продолжить (F5)",
    pause: "Пауза",
    over: "Шаг с обходом",
    into: "Шаг с заходом",
    out: "Шаг с выходом",
    stop: "Остановить",
    clear: "Очистить вывод",
    stack: "Стек вызовов",
    vars: "Переменные",
    output: "Вывод программы",
    idle: "Не запущено. Поставьте точку останова (клик слева от номера строки) и нажмите «Отладить файл» — поддерживаются файлы .js, .mjs, .cjs (Node.js 22+).",
    needFile: "Откройте файл JavaScript, чтобы начать отладку.",
    starting: "Запуск…",
    running: "Программа выполняется",
    paused: "Остановлено",
    noFrames: "Нет данных",
  },
  en: {
    debug: "Debug",
    start: "Debug file",
    cont: "Continue (F5)",
    pause: "Pause",
    over: "Step over",
    into: "Step into",
    out: "Step out",
    stop: "Stop",
    clear: "Clear output",
    stack: "Call stack",
    vars: "Variables",
    output: "Program output",
    idle: "Not running. Set a breakpoint (click left of a line number) and press “Debug file” — .js, .mjs and .cjs files run on Node.js 22+.",
    needFile: "Open a JavaScript file to start debugging.",
    starting: "Starting…",
    running: "Running",
    paused: "Paused",
    noFrames: "No data",
  },
  tg: {
    debug: "Ислоҳи хато",
    start: "Ислоҳи хатои файл",
    cont: "Идома додан (F5)",
    pause: "Таваққуф",
    over: "Қадам бо убур",
    into: "Қадам бо даромадан",
    out: "Қадам бо баромадан",
    stop: "Бозмондан",
    clear: "Тоза кардани баромад",
    stack: "Стеки даъватҳо",
    vars: "Тағйирёбандаҳо",
    output: "Баромади барнома",
    idle: "Оғоз нашудааст. Нуқтаи таваққуф гузоред (клик дар тарафи чапи рақами сатр) ва «Ислоҳи хатои файл»-ро пахш кунед — файлҳои .js, .mjs, .cjs (Node.js 22+).",
    needFile: "Барои оғоз файли JavaScript-ро кушоед.",
    starting: "Оғоз…",
    running: "Барнома иҷро мешавад",
    paused: "Таваққуф шуд",
    noFrames: "Маълумот нест",
  },
};

function VarRow({ v, depth }: { v: Variable; depth: number }) {
  const open = useDebug((s) => !!s.open[v.ref]);
  const kids = useDebug((s) => s.children[v.ref]);
  const toggle = useDebug((s) => s.toggleNode);
  return (
    <>
      <div
        className="flex min-w-0 items-center gap-1 py-0.5 font-mono text-[12px] leading-5"
        style={{ paddingLeft: depth * 14 }}
      >
        {v.ref ? (
          <button aria-label={v.name} onClick={() => void toggle(v.ref)} className="text-ink-400 hover:text-ink-50">
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className="w-3" />
        )}
        <span className="shrink-0 text-sky-300">{v.name}</span>
        <span className="text-ink-400">:</span>
        <span className="min-w-0 truncate text-ink-100" title={v.value}>{v.value}</span>
      </div>
      {open && kids?.map((c) => <VarRow key={c.name + c.ref} v={c} depth={depth + 1} />)}
    </>
  );
}

export function DebugActions() {
  const { lang } = useI18n();
  const L = lang === "tg" ? TEXT.tg : isRuLike(lang) ? TEXT.ru : TEXT.en;
  const status = useDebug((s) => s.status);
  const d = useDebug.getState;
  const activeTab = useTabs((s) => s.tabs.find((t) => t.id === s.activeId));
  const paused = status === "paused";
  const live = status === "running" || paused;
  const btn = "aide-icon-button size-7 disabled:opacity-40";
  return (
    <>
      <button
        title={L.start}
        aria-label={L.start}
        disabled={status !== "idle" || !activeTab || !canDebug(activeTab.name)}
        onClick={() => activeTab && void d().start(activeTab.id)}
        className={btn}
      >
        <Bug size={14} />
      </button>
      <button title={L.cont} aria-label={L.cont} disabled={!paused} onClick={() => void d().control("continue")} className={btn}>
        <Play size={14} />
      </button>
      <button title={L.pause} aria-label={L.pause} disabled={status !== "running"} onClick={() => void d().control("pause")} className={btn}>
        <Pause size={14} />
      </button>
      <button title={L.over} aria-label={L.over} disabled={!paused} onClick={() => void d().control("next")} className={btn}>
        <StepForward size={14} />
      </button>
      <button title={L.into} aria-label={L.into} disabled={!paused} onClick={() => void d().control("stepIn")} className={btn}>
        <CornerRightDown size={14} />
      </button>
      <button title={L.out} aria-label={L.out} disabled={!paused} onClick={() => void d().control("stepOut")} className={btn}>
        <CornerLeftUp size={14} />
      </button>
      <button title={L.stop} aria-label={L.stop} disabled={!live} onClick={() => void d().stop()} className={btn}>
        <Square size={13} />
      </button>
    </>
  );
}

/** Bottom dock tab: call stack, variables and the program output. */
export function DebugPanel() {
  const { lang } = useI18n();
  const L = lang === "tg" ? TEXT.tg : isRuLike(lang) ? TEXT.ru : TEXT.en;
  const status = useDebug((s) => s.status);
  const frames = useDebug((s) => s.frames);
  const frameId = useDebug((s) => s.frameId);
  const scopes = useDebug((s) => s.scopes);
  const children = useDebug((s) => s.children);
  const open = useDebug((s) => s.open);
  const output = useDebug((s) => s.output);
  const error = useDebug((s) => s.error);
  const selectFrame = useDebug((s) => s.selectFrame);
  const toggle = useDebug((s) => s.toggleNode);
  const outRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    outRef.current?.scrollTo({ top: outRef.current.scrollHeight });
  }, [output.length]);

  const state = status === "starting" ? L.starting : status === "running" ? L.running : status === "paused" ? L.paused : "";
  const col = "aide-scroll flex min-h-0 min-w-0 flex-1 flex-col overflow-auto px-3 pb-2";
  const head = "pb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-400";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error && <div className="mx-4 mb-1 rounded-md bg-red-500/10 px-3 py-1.5 text-[12px] text-red-300">{error}</div>}
      {status === "idle" && output.length === 0 ? (
        <div className="px-4 py-2 text-[13px] text-ink-400">{L.idle}</div>
      ) : (
        <div className="flex min-h-0 flex-1 divide-x divide-white/[0.06]">
          <div className={col}>
            <div className={head}>{L.stack} {state && <span className="ml-1 normal-case text-ink-300">· {state}</span>}</div>
            {frames.length === 0 && <div className="text-[12px] text-ink-500">{L.noFrames}</div>}
            {frames.map((f) => (
              <button
                key={f.id}
                onClick={() => void selectFrame(f.id)}
                aria-current={f.id === frameId}
                className="flex min-w-0 items-center gap-2 rounded px-1.5 py-0.5 text-left text-[12px] text-ink-200 hover:bg-white/[0.06] aria-[current=true]:bg-white/[0.1]"
              >
                <CornerDownRight size={11} className="shrink-0 text-ink-400" />
                <span className="truncate font-mono">{f.name}</span>
                <span className="ml-auto shrink-0 text-ink-400">{f.file}:{f.line}</span>
              </button>
            ))}
          </div>
          <div className={col}>
            <div className={head}>{L.vars}</div>
            {scopes.map((sc) => (
              <div key={sc.ref}>
                <button onClick={() => void toggle(sc.ref)} className="flex items-center gap-1 py-0.5 text-[12px] font-medium text-ink-200 hover:text-ink-50">
                  {open[sc.ref] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  {sc.name}
                </button>
                {open[sc.ref] && children[sc.ref]?.map((v) => <VarRow key={v.name + v.ref} v={v} depth={1} />)}
              </div>
            ))}
          </div>
          <div className={col}>
            <div className={head + " flex items-center"}>
              {L.output}
              <button title={L.clear} aria-label={L.clear} onClick={() => useDebug.getState().clearOutput()} className="ml-auto text-ink-400 hover:text-ink-50">
                <Eraser size={12} />
              </button>
            </div>
            <div ref={outRef} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-5">
              {output.map((o, i) => (
                <span key={i} className={o.err ? "text-red-300" : "text-ink-100"}>{o.text}</span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export { TEXT as DEBUG_TEXT };
