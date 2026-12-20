import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { CheckCircle as CheckCircle2, CaretRight as ChevronRight, ProhibitInset as CircleSlash, FileCode as FileCode2, CircleNotch as Loader2, Play, ArrowsClockwise as RefreshCw, ArrowCounterClockwise as RotateCcw, X, XCircle } from "@phosphor-icons/react";
import { fmt } from "@/i18n/features";
import { useWorkspace } from "@/stores/workspace";
import { useTabs } from "@/stores/tabs";
import { groupCases, type TestCase, type TestStatus } from "@/lib/testOutput";
import { useTests } from "@/features/tests/store";
import { useTestsText } from "@/features/tests/strings";

/** Абсолютный путь в том же стиле разделителей, что и корень проекта. */
function absolutePath(root: string, rel: string): string {
  const base = root.replace(/[\\/]+$/, "");
  const sep = root.includes("\\") ? "\\" : "/";
  return `${base}${sep}${rel.split("/").join(sep)}`;
}

const ICON: Record<TestStatus, { icon: typeof CheckCircle2; tone: string }> = {
  passed: { icon: CheckCircle2, tone: "text-emerald-300" },
  failed: { icon: XCircle, tone: "text-red-300" },
  skipped: { icon: CircleSlash, tone: "text-ink-500" },
};

function IconButton({
  title,
  onClick,
  disabled,
  children,
  tone = "",
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
  tone?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={
        "flex size-7 items-center justify-center rounded-md transition-colors duration-150 disabled:opacity-40 " +
        (tone || "text-ink-400 hover:bg-white/[0.06] hover:text-ink-100")
      }
    >
      {children}
    </button>
  );
}

function seconds(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function TestPanel() {
  const text = useTestsText();
  const root = useWorkspace((s) => s.root);
  const runners = useTests((s) => s.runners);
  const runnerId = useTests((s) => s.runnerId);
  const status = useTests((s) => s.status);
  const cases = useTests((s) => s.cases);
  const summary = useTests((s) => s.summary);
  const ok = useTests((s) => s.ok);
  const output = useTests((s) => s.output);
  const duration = useTests((s) => s.durationMs);
  const ranAt = useTests((s) => s.ranAt);
  const ranFilter = useTests((s) => s.ranFilter);
  const error = useTests((s) => s.error);
  const filter = useTests((s) => s.filter);
  const history = useTests((s) => s.history);
  const ranFile = useTests((s) => s.ranFile);
  const watch = useTests((s) => s.watch);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [failedOnly, setFailedOnly] = useState(false);
  const [showOutput, setShowOutput] = useState(false);
  const [now, setNow] = useState(Date.now());

  // Первое открытие панели и смена проекта: ищем раннеры, ждать кнопки незачем.
  useEffect(() => {
    if (!root) {
      useTests.getState().reset(null);
      return;
    }
    if (useTests.getState().root !== root) {
      useTests.getState().reset(root);
      void useTests.getState().detect();
    }
  }, [root]);

  // Пока идёт прогон, показываем, сколько уже идёт: процесс может думать долго.
  useEffect(() => {
    if (status !== "running") return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [status]);

  useEffect(() => setCollapsed({}), [ranAt]);

  const runner = runners.find((r) => r.id === runnerId) ?? null;
  const totals = useMemo(() => {
    const counts = { passed: 0, failed: 0, skipped: 0 };
    for (const c of cases) counts[c.status] += 1;
    return counts;
  }, [cases]);
  // Имён для «прогнать упавшие»: по одному прогону на имя, поэтому считаем уникальные.
  const failedNames = useMemo(
    () => [...new Set(cases.filter((c) => c.status === "failed").map((c) => c.name.trim()).filter(Boolean))],
    [cases],
  );

  const visible = useMemo(
    () => (failedOnly ? cases.filter((c) => c.status === "failed") : cases),
    [cases, failedOnly],
  );
  const groups = useMemo(() => groupCases(visible), [visible]);

  const open = (c: TestCase) => {
    if (!root) return;
    if (!c.position) return;
    void useTabs.getState().goto(absolutePath(root, c.position.file), c.position.line, 1);
  };

  const running = status === "running";
  const canRun = !!runner && !running;
  const elapsed = ranAt ? now - ranAt : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-3">
        <span className="min-w-0 truncate text-[13px] font-semibold text-ink-50">{text.title}</span>
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          <IconButton
            title={text.refresh}
            onClick={() => void useTests.getState().detect()}
            disabled={!root || running || status === "detecting"}
          >
            <RefreshCw size={13} />
          </IconButton>
          <button
            type="button"
            disabled={!canRun}
            title={running ? text.running : (runner?.command ?? text.run)}
            onClick={() => void useTests.getState().run({ filter })}
            className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-brand-300/90 px-2.5 text-[11px] font-medium whitespace-nowrap text-ink-950 transition-colors duration-150 hover:bg-brand-300 disabled:opacity-50"
          >
            {running ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
            {running ? text.running : ranAt ? text.runAgain : text.run}
          </button>
        </span>
      </div>

      {!root ? (
        <div className="px-4 py-6 text-[12px] leading-relaxed text-ink-500">
          <p className="font-medium text-ink-200">{text.openFolderHint}</p>
          <p className="mt-1">{text.openFolderHint2}</p>
        </div>
      ) : (
        <div className="aide-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {runners.length > 1 && (
            <label className="mb-2 block">
              <span className="mb-1 block text-[10px] uppercase tracking-wide text-ink-600">{text.runners}</span>
              <select
                value={runnerId ?? ""}
                disabled={running}
                onChange={(e) => useTests.getState().setRunner(e.target.value)}
                className="h-8 w-full rounded-md border border-white/10 bg-white/[0.04] px-2 text-[12px] text-ink-100 outline-none focus:border-brand-300/50"
              >
                {runners.map((r) => (
                  <option key={r.id} value={r.id} className="bg-ink-900">
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {!runners.length && status !== "detecting" && status !== "error" && (
            <div className="py-6">
              <p className="text-[12px] font-medium text-ink-200">{text.noRunners}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-500">{text.noRunnersHint}</p>
            </div>
          )}

          {!!runners.length && (
            <div className="mb-2 flex items-center gap-1.5">
              <input
                value={filter}
                onChange={(e) => useTests.getState().setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canRun) void useTests.getState().run({ filter });
                }}
                placeholder={text.filterPlaceholder}
                aria-label={text.filter}
                title={runner?.filter ? text.filter : text.noFilter}
                disabled={running || !runner?.filter}
                className="h-7 min-w-0 flex-1 rounded-md border border-white/10 bg-white/[0.04] px-2 text-[11px] text-ink-100 placeholder:text-ink-600 outline-none focus:border-brand-300/50"
              />
              <button
                type="button"
                title={text.watchHint}
                aria-pressed={watch}
                onClick={() => useTests.getState().setWatch(!watch)}
                className={
                  "flex h-7 shrink-0 items-center rounded-md border px-1.5 text-[10px] whitespace-nowrap transition-colors duration-150 " +
                  (watch
                    ? "border-brand-300/40 bg-brand-300/10 text-brand-100 hover:bg-brand-300/20"
                    : "border-white/10 text-ink-400 hover:bg-white/[0.06] hover:text-ink-100")
                }
              >
                {text.watch}
              </button>
              {!!filter && (
                <IconButton title={text.clearFilter} onClick={() => useTests.getState().setFilter("")}>
                  <X size={12} />
                </IconButton>
              )}
              {!!failedNames.length && !!runner?.filter && (
                <button
                  type="button"
                  disabled={running}
                  title={text.runFailedHint}
                  onClick={() => {
                    const names = failedNames.slice(0, 12);
                    if (names.length === 1) void useTests.getState().run({ filter: names[0] });
                    else void useTests.getState().runFailed();
                  }}
                  className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-red-400/30 bg-red-400/10 px-1.5 text-[10px] whitespace-nowrap text-red-200 transition-colors duration-150 hover:bg-red-400/20 disabled:opacity-50"
                >
                  <RotateCcw size={10} />
                  {fmt(text.runFailed, { n: failedNames.length })}
                </button>
              )}
            </div>
          )}

          {!!history.length && (
            <div className="mb-2">
              <button
                type="button"
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((v) => !v)}
                className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-ink-500 hover:text-ink-200"
              >
                <ChevronRight
                  size={11}
                  className={historyOpen ? "rotate-90 transition-transform" : "transition-transform"}
                />
                {text.history}
                <span className="rounded-full bg-white/[0.07] px-1.5 text-center font-normal text-ink-300">
                  {history.length}
                </span>
              </button>
              {historyOpen && (
                <div className="mt-1 space-y-0.5">
                  {history.map((h, i) => (
                    <button
                      key={`${h.at}-${i}`}
                      type="button"
                      title={text.historyHint}
                      disabled={running || !h.runnerId}
                      onClick={() => {
                        useTests.getState().setRunner(h.runnerId);
                        void useTests.getState().rerun(h);
                      }}
                      className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-[10px] text-ink-400 hover:bg-white/[0.05] disabled:opacity-50"
                    >
                      {h.ok === null ? (
                        <CircleSlash size={10} className="shrink-0 text-amber-300" />
                      ) : h.ok ? (
                        <CheckCircle2 size={10} className="shrink-0 text-emerald-300" />
                      ) : (
                        <XCircle size={10} className="shrink-0 text-red-300" />
                      )}
                      <span className="shrink-0">
                        {new Date(h.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                      <span className="shrink-0">
                        {h.passed}/{h.failed}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-ink-600">
                        {h.file ?? (h.filters?.length ? h.filters.join(", ") : (h.filter ?? ""))}
                      </span>
                      <span className="shrink-0">{seconds(h.durationMs)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {status === "error" && (
            <p className="mb-2 rounded-md border border-red-400/30 bg-red-400/10 px-2 py-1.5 text-[11px] leading-relaxed text-red-200">
              {fmt(text.failedRun, { error: (error ?? "").slice(0, 400) })}
            </p>
          )}

          {status === "running" && (
            <p className="mb-2 flex items-center gap-1.5 text-[11px] text-ink-400">
              <Loader2 size={12} className="animate-spin" />
              {fmt(text.elapsed, { sec: Math.max(0, Math.round(elapsed / 1000)) })}
            </p>
          )}

          {ranAt !== null && status === "done" && (
            <>
              <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-ink-500">
                <span className="text-emerald-300">{totals.passed} {text.passed}</span>
                <span className={totals.failed ? "text-red-300" : "text-ink-600"}>
                  {totals.failed} {text.failed}
                </span>
                {!!totals.skipped && (
                  <span>
                    {totals.skipped} {text.skipped}
                  </span>
                )}
                <span className="ml-auto">{seconds(duration)}</span>
              </div>

              {ok === null && <p className="mb-2 text-[11px] text-amber-200">{text.timeout}</p>}

              {!!cases.length && (
                <div className="mb-2 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setFailedOnly(false)}
                    className={
                      "rounded-md px-1.5 py-0.5 text-[10px] transition-colors " +
                      (failedOnly ? "text-ink-500 hover:text-ink-200" : "bg-white/[0.07] text-ink-100")
                    }
                  >
                    {text.all}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFailedOnly(true)}
                    disabled={!totals.failed}
                    className={
                      "rounded-md px-1.5 py-0.5 text-[10px] transition-colors disabled:opacity-40 " +
                      (failedOnly ? "bg-red-400/20 text-red-200" : "text-ink-500 hover:text-ink-200")
                    }
                  >
                    {text.failedOnly}
                  </button>
                  {!!ranFilter && (
                    <span className="ml-auto max-w-[45%] truncate text-[10px] text-ink-600" title={ranFilter}>
                      {ranFilter}
                    </span>
                  )}
                  {!ranFilter && !!ranFile && (
                    <span className="ml-auto max-w-[45%] truncate text-[10px] text-ink-600" title={ranFile}>
                      {ranFile}
                    </span>
                  )}
                </div>
              )}
            </>
          )}

          {status === "idle" && !ranAt && (
            <div className="py-6">
              <p className="text-[12px] font-medium text-ink-200">{text.neverRan}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-500">{text.idleHint}</p>
            </div>
          )}

          {status === "done" && !cases.length && (
            <div className="py-4">
              <p className="text-[12px] font-medium text-ink-200">
                {!output.trim() ? text.emptyOutput : ok === false ? text.someFailed : text.allPassed}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-500">
                {summary
                  ? fmt(text.counts, { passed: summary.passed, failed: summary.failed })
                  : text.noCasesHint}
              </p>
            </div>
          )}

          <div className="space-y-0.5">
            {groups.map((group) => {
              const key = group.file || "*";
              const closed = !!collapsed[key];
              return (
                <div key={key}>
                  {!!group.file && (
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setCollapsed((c) => ({ ...c, [key]: !c[key] }))}
                        className="flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-1 text-left text-[11px] text-ink-400 hover:bg-white/[0.04] hover:text-ink-100"
                      >
                        <ChevronRight
                          size={12}
                          className={"transition-transform duration-150 " + (closed ? "" : "rotate-90")}
                        />
                        <FileCode2 size={12} className="shrink-0" />
                        <span className="truncate" title={group.file}>
                          {group.file}
                        </span>
                      </button>
                      {!!runner?.file && canRun && (
                        <button
                          type="button"
                          title={`${text.runFileHint}: ${group.file}`}
                          aria-label={text.runFileHint}
                          onClick={() => void useTests.getState().run({ file: group.file })}
                          className="shrink-0 rounded p-1 text-ink-600 transition-colors duration-150 hover:bg-white/[0.06] hover:text-brand-300"
                        >
                          <Play size={11} />
                        </button>
                      )}
                    </div>
                  )}
                  {!closed &&
                    group.cases.map((c, i) => {
                      const { icon: Icon, tone } = ICON[c.status];
                      return (
                        <div
                          key={`${c.file}-${c.name}-${i}`}
                          className="group flex items-start gap-1.5 rounded-md py-0.5 pr-1 pl-2 hover:bg-white/[0.04]"
                        >
                          <Icon size={12} className={"mt-1 shrink-0 " + tone} />
                          <button
                            type="button"
                            onClick={() => open(c)}
                            disabled={!c.position}
                            title={c.position ? fmt(text.openCase, { file: c.position.file, line: c.position.line }) : c.name}
                            className="min-w-0 flex-1 truncate py-0.5 text-left text-[11px] text-ink-200 disabled:cursor-default hover:text-ink-50 disabled:hover:text-ink-200"
                          >
                            {c.name}
                          </button>
                          {c.ms !== undefined && <span className="mt-0.5 shrink-0 text-[10px] text-ink-600">{Math.round(c.ms)} ms</span>}
                          {c.status === "failed" && runner?.filter && canRun && (
                            <button
                              type="button"
                              title={text.rerunOne}
                              aria-label={text.rerunOne}
                              onClick={() => void useTests.getState().run({ filter: c.name })}
                              className="mt-0.5 shrink-0 text-ink-600 opacity-0 transition-opacity group-hover:opacity-100 hover:text-brand-300"
                            >
                              <RotateCcw size={12} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                </div>
              );
            })}
          </div>

          {!!output.trim() && (
            <div className="mt-3 border-t border-white/[0.06] pt-2">
              <button
                type="button"
                onClick={() => setShowOutput((v) => !v)}
                className="flex items-center gap-1 text-[10px] text-ink-500 hover:text-ink-200"
              >
                <ChevronRight size={11} className={"transition-transform duration-150 " + (showOutput ? "rotate-90" : "")} />
                {showOutput ? text.hideOutput : text.showOutput}
              </button>
              {showOutput && (
                <pre className="aide-scroll mt-1 max-h-[260px] overflow-auto rounded-md bg-black/30 p-2 font-mono text-[10px] leading-relaxed whitespace-pre-wrap break-words text-ink-400">
                  {output}
                </pre>
              )}
            </div>
          )}

          {!runners.length && status === "detecting" && (
            <p className="flex items-center gap-1.5 py-4 text-[11px] text-ink-500">
              <Loader2 size={12} className="animate-spin" />
              {text.finding}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
