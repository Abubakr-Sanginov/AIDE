import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Copy, ListTodo, Loader2, RefreshCw, Search, Square, TriangleAlert, Wand2 } from "lucide-react";
import { fmt } from "@/i18n/features";
import { basename } from "@/lib/fsUtils";
import { countByTag, filterTodos, formatInsightReport, TODO_TAGS, type TodoItem, type TodoTag } from "@/lib/projectInsight";
import { useWorkspace } from "@/stores/workspace";
import { useTabs } from "@/stores/tabs";
import { copyText } from "@/features/security/clipboard";
import { handOffToAgent } from "@/features/insight/agent";
import { todoFixPrompt } from "@/lib/fixPrompt";
import { appLang, isRuLike } from "@/i18n/ruLike";
import { BookmarksView } from "@/features/insight/BookmarksView";
import { NotepadView } from "@/features/insight/NotepadView";
import { TimelineView } from "@/features/insight/TimelineView";
import { QualityView, formatQualityReport } from "@/features/insight/QualityView";
import { OutlineView } from "@/features/insight/OutlineView";
import { INSIGHT_FILE_LIMIT, useInsight } from "@/features/insight/store";
import { useInsightText } from "@/features/insight/strings";

const TAG_COLOR: Record<TodoTag, string> = {
  TODO: "text-sky-300",
  FIXME: "text-red-300",
  BUG: "text-red-300",
  HACK: "text-amber-300",
  XXX: "text-amber-300",
  OPTIMIZE: "text-violet-300",
  NOTE: "text-ink-400",
};

function absolutePath(root: string, rel: string): string {
  const base = root.replace(/[\\/]+$/, "");
  const sep = root.includes("\\") ? "\\" : "/";
  return `${base}${sep}${rel.split("/").join(sep)}`;
}

export function InsightPanel() {
  const text = useInsightText();
  const root = useWorkspace((s) => s.root);
  const { status, insight, audit, scanned, total, truncated, error, tab, tag, query, scannedAt, history, hotspots, hotspotStatus, authors, authorsStatus } = useInsight();
  const standalone = tab === "outline" || tab === "bookmarks" || tab === "notepad" || tab === "timeline";
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!root) return;
    const state = useInsight.getState();
    if (state.root !== root) {
      state.reset(root);
      void useInsight.getState().scan();
    } else if (state.status === "idle") void state.scan();
  }, [root]);
  useEffect(() => setCollapsed({}), [scannedAt]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const todos = insight?.todos ?? [];
  const counts = useMemo(() => countByTag(todos), [todos]);
  const visible = useMemo(() => filterTodos(todos, { tag: tag === "all" ? undefined : tag, query }), [todos, tag, query]);
  const groups = useMemo(() => {
    const map = new Map<string, TodoItem[]>();
    for (const t of visible) map.set(t.file, [...(map.get(t.file) ?? []), t]);
    return [...map.entries()];
  }, [visible]);

  const flash = (m: string) => {
    setNotice(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(null), 2400);
  };

  const toAgent = (prompt: string) => {
    const r = handOffToAgent(prompt);
    flash(r === "sent" ? text.agentSent : r === "busy" ? text.agentBusy : text.agentNoKey);
  };

  const copyReport = async () => {
    if (!insight) return;
    if (tab === "quality" && audit) {
      flash((await copyText(formatQualityReport(audit, text))) ? text.copied : text.copyFailed);
      return;
    }
    const md = formatInsightReport(insight, {
      title: text.reportTitle,
      todos: text.tabTodos,
      stats: text.tabStats,
      none: text.reportNone,
      language: text.language,
      files: text.files,
      code: text.code,
      comments: text.comments,
      blank: text.blank,
    });
    flash((await copyText(md)) ? text.copied : text.copyFailed);
  };

  const btn = "flex size-7 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-100";
  const header = (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-white/[0.055] px-3">
      <ListTodo size={14} className="shrink-0 text-brand-300" />
      <span className="truncate text-[12px] font-medium text-ink-100">{text.title}</span>
      <div className="ml-auto flex items-center gap-0.5">
        {status === "done" && (
          <button title={text.report} aria-label={text.report} onClick={() => void copyReport()} className={btn}>
            <Copy size={13} />
          </button>
        )}
        <button
          title={status === "scanning" ? text.stop : text.rescan}
          aria-label={status === "scanning" ? text.stop : text.rescan}
          onClick={() => (status === "scanning" ? useInsight.getState().stop() : void useInsight.getState().scan())}
          className={btn}
        >
          {status === "scanning" ? <Square size={12} /> : <RefreshCw size={13} />}
        </button>
      </div>
    </div>
  );

  if (!root) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <div className="px-5 py-12 text-center text-[12px] leading-5 text-ink-600">
          {text.openFolderHint}
          <br />
          {text.openFolderHint2}
        </div>
      </div>
    );
  }

  const chip = (on: boolean) =>
    "rounded-full border px-2 py-0.5 text-[11px] transition-colors " +
    (on ? "border-brand-400/40 bg-brand-400/15 text-brand-200" : "border-white/[0.07] text-ink-500 hover:border-white/15 hover:text-ink-200");

  const tabsRow = (
    <div role="tablist" className="flex flex-wrap gap-1.5 px-3 pt-3">
      <button role="tab" aria-selected={tab === "todos"} onClick={() => useInsight.getState().setTab("todos")} className={chip(tab === "todos")}>
        {text.tabTodos}
        {status === "done" ? ` ${todos.length}` : ""}
      </button>
      <button role="tab" aria-selected={tab === "stats"} onClick={() => useInsight.getState().setTab("stats")} className={chip(tab === "stats")}>
        {text.tabStats}
      </button>
      <button role="tab" aria-selected={tab === "quality"} onClick={() => useInsight.getState().setTab("quality")} className={chip(tab === "quality")}>
        {text.tabQuality}
        {status === "done" && audit ? ` ${audit.score}` : ""}
      </button>
      <button role="tab" aria-selected={tab === "bookmarks"} onClick={() => useInsight.getState().setTab("bookmarks")} className={chip(tab === "bookmarks")}>
        {text.tabBookmarks}
      </button>
      <button role="tab" aria-selected={tab === "notepad"} onClick={() => useInsight.getState().setTab("notepad")} className={chip(tab === "notepad")}>
        {text.tabNotepad}
      </button>
      <button role="tab" aria-selected={tab === "timeline"} onClick={() => useInsight.getState().setTab("timeline")} className={chip(tab === "timeline")}>
        {text.tabTimeline}
      </button>
      <button role="tab" aria-selected={tab === "outline"} onClick={() => useInsight.getState().setTab("outline")} className={chip(tab === "outline")}>
        {text.tabOutline}
      </button>
    </div>
  );

  return (
    <div className="relative flex h-full flex-col">
      {header}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tabsRow}

        {tab === "outline" && <OutlineView />}
        {tab === "bookmarks" && <BookmarksView root={root} text={text} />}
        {tab === "notepad" && <NotepadView root={root} text={text} />}
        {tab === "timeline" && <TimelineView />}

        {!standalone && status === "scanning" && (
          <div className="px-4 py-5">
            <div className="flex items-center gap-2 text-[12px] text-ink-200">
              <Loader2 size={14} className="shrink-0 animate-spin text-brand-300" />
              <span className="min-w-0 truncate">{total > 0 ? fmt(text.scanning, { done: scanned, total }) : text.preparing}</span>
            </div>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/[0.07]">
              <div
                className={"h-full rounded-full bg-brand-400 transition-[width] duration-300 " + (total > 0 ? "" : "w-1/3 animate-pulse")}
                style={total > 0 ? { width: `${Math.max(3, Math.min(100, Math.round((scanned / total) * 100)))}%` } : undefined}
              />
            </div>
          </div>
        )}

        {!standalone && status === "error" && (
          <div className="px-4 py-5">
            <div className="flex items-start gap-2 text-[12px] leading-5 text-red-300">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{fmt(text.failed, { error: error ?? "" })}</span>
            </div>
            <button onClick={() => void useInsight.getState().scan()} className="mt-3 rounded-md border border-white/[0.09] px-2.5 py-1 text-[11px] text-ink-200 hover:text-ink-50">
              {text.retry}
            </button>
          </div>
        )}

        {!standalone && status === "idle" && (
          <div className="px-5 py-10 text-center">
            <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-brand-400/20 bg-brand-400/[0.07]">
              <ListTodo size={26} className="text-brand-300" />
            </div>
            <div className="mt-3 text-[13px] font-medium text-ink-100">{text.idleTitle}</div>
            <p className="mt-1.5 text-[11.5px] leading-[1.6] text-ink-500">{text.idleHint}</p>
            <button onClick={() => void useInsight.getState().scan()} className="mt-4 rounded-lg bg-brand-400 px-3.5 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-brand-300">
              {text.scan}
            </button>
          </div>
        )}

        {!standalone && status === "done" && insight && (
          <>
            {tab === "todos" ? (
              <>
                <div className="flex flex-wrap gap-1.5 px-3 pt-2">
                  <button onClick={() => useInsight.getState().setTag("all")} className={chip(tag === "all")}>
                    {text.all} {todos.length}
                  </button>
                  {todos.length > 0 && authorsStatus !== "done" && (
                    <button
                      onClick={() => void useInsight.getState().loadAuthors()}
                      disabled={authorsStatus === "loading"}
                      className={chip(false) + " ml-auto"}
                    >
                      {authorsStatus === "loading" ? text.authorsLoading : authorsStatus === "error" ? text.authorsError : text.showAuthors}
                    </button>
                  )}
                  {TODO_TAGS.filter((t) => counts[t] > 0).map((t) => (
                    <button key={t} onClick={() => useInsight.getState().setTag(t)} className={chip(tag === t)}>
                      <span className={TAG_COLOR[t]}>{t}</span> {counts[t]}
                    </button>
                  ))}
                </div>
                <div className="px-3 pt-2">
                  <div className="flex items-center gap-2 rounded-lg border border-white/[0.09] bg-black/20 px-2 py-1.5 focus-within:border-brand-400/50">
                    <Search size={12} className="shrink-0 text-ink-500" />
                    <input
                      value={query}
                      onChange={(e) => useInsight.getState().setQuery(e.target.value)}
                      placeholder={text.search}
                      aria-label={text.search}
                      className="w-full min-w-0 bg-transparent text-[12px] text-ink-100 outline-none placeholder:text-ink-600"
                    />
                  </div>
                </div>
                {visible.length === 0 ? (
                  <div className="px-5 py-10 text-center">
                    <div className="text-[13px] font-medium text-ink-100">{todos.length === 0 ? text.noTodosTitle : text.noMatches}</div>
                    <p className="mt-1.5 text-[11.5px] leading-[1.6] text-ink-500">
                      {todos.length === 0 ? fmt(text.noTodosHint, { files: insight.totals.files }) : text.noMatchesHint}
                    </p>
                  </div>
                ) : (
                  <div role="list" className="px-2 pt-2">
                    {groups.map(([file, list]) => {
                      const open = !collapsed[file];
                      return (
                        <div key={file} className="mb-1">
                          <button
                            onClick={() => setCollapsed((p) => ({ ...p, [file]: open }))}
                            aria-expanded={open}
                            className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left hover:bg-white/[0.035]"
                          >
                            <ChevronRight size={12} className={"shrink-0 text-ink-600 transition-transform duration-200 " + (open ? "rotate-90" : "")} />
                            <span className="truncate text-[11.5px] font-medium text-ink-200">{basename(file)}</span>
                            <span className="ml-auto shrink-0 text-[10px] tabular-nums text-ink-500">{list.length}</span>
                          </button>
                          {open &&
                            list.map((t, i) => (
                              <div key={`${t.line}:${i}`} role="listitem" className="group relative rounded-md hover:bg-white/[0.05]">
                                <button
                                  title={`${text.open} — ${t.file}:${t.line}`}
                                  onClick={() => void useTabs.getState().goto(absolutePath(root, t.file), t.line, t.column)}
                                  className="flex w-full items-baseline gap-1.5 px-2 py-1 pr-8 text-left"
                                >
                                  <span className={"shrink-0 text-[10px] font-semibold " + TAG_COLOR[t.tag]}>{t.tag}</span>
                                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-200">{t.text || "—"}</span>
                                  {authors[`${t.file}:${t.line}`] && (
                                    <span className="max-w-[40%] shrink-0 truncate text-[10px] text-ink-500" title={new Date(authors[`${t.file}:${t.line}`].time * 1000).toLocaleDateString()}>
                                      {authors[`${t.file}:${t.line}`].author}
                                    </span>
                                  )}
                                  <span className="shrink-0 text-[10px] tabular-nums text-ink-600">{t.line}</span>
                                </button>
                                <button
                                  title={text.fixWithAgent}
                                  aria-label={text.fixWithAgent}
                                  onClick={() => toAgent(todoFixPrompt({ lang: isRuLike(appLang()) ? "ru" : "en", tag: t.tag, text: t.text, file: t.file, line: t.line }))}
                                  className="absolute right-1 top-1 flex size-5 items-center justify-center rounded text-ink-600 opacity-0 transition-opacity hover:bg-white/[0.08] hover:text-brand-300 focus:opacity-100 group-hover:opacity-100"
                                >
                                  <Wand2 size={11} />
                                </button>
                              </div>
                            ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : tab === "quality" ? (
              audit && <QualityView audit={audit} root={root} text={text} onAgent={toAgent} history={history} hotspots={hotspots} hotspotStatus={hotspotStatus} />
            ) : (
              <div className="px-3 pt-3">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="text-left text-ink-500">
                      <th className="pb-1 font-normal">{text.language}</th>
                      <th className="pb-1 text-right font-normal">{text.files}</th>
                      <th className="pb-1 text-right font-normal">{text.code}</th>
                      <th className="pb-1 text-right font-normal">{text.comments}</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums text-ink-200">
                    {insight.languages.map((l) => (
                      <tr key={l.name} className="border-t border-white/[0.04]">
                        <td className="py-1">
                          <div className="truncate">{l.name}</div>
                          <div className="mt-0.5 h-0.5 rounded-full bg-white/[0.06]">
                            <div className="h-full rounded-full bg-brand-400/70" style={{ width: `${Math.max(2, Math.round((l.code / Math.max(1, insight.totals.code)) * 100))}%` }} />
                          </div>
                        </td>
                        <td className="py-1 text-right">{l.files}</td>
                        <td className="py-1 text-right">{l.code}</td>
                        <td className="py-1 text-right text-ink-500">{l.comments}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-white/[0.09] font-medium text-ink-100">
                      <td className="py-1">{text.total}</td>
                      <td className="py-1 text-right">{insight.totals.files}</td>
                      <td className="py-1 text-right">{insight.totals.code}</td>
                      <td className="py-1 text-right text-ink-400">{insight.totals.comments}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="mt-4 text-[11px] font-medium text-ink-300">{text.largest}</div>
                <div className="mt-1 space-y-0.5">
                  {insight.largest.map((f) => (
                    <button
                      key={f.file}
                      title={f.file}
                      onClick={() => void useTabs.getState().goto(absolutePath(root, f.file), 1, 1)}
                      className="flex w-full items-baseline gap-2 rounded-md px-1.5 py-1 text-left hover:bg-white/[0.05]"
                    >
                      <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-200">{f.file}</span>
                      <span className="shrink-0 text-[10px] tabular-nums text-ink-500">
                        {f.lines} {text.lines}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-3 border-t border-white/[0.055] px-3 py-2 text-[10.5px] text-ink-600">
              <div>{fmt(text.checked, { files: insight.totals.files })}</div>
              {truncated && <div className="mt-0.5 text-amber-300/80">{fmt(text.truncated, { limit: INSIGHT_FILE_LIMIT })}</div>}
            </div>
          </>
        )}
      </div>
      {notice && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-lg border border-white/[0.1] bg-ink-900/95 px-2.5 py-1.5 text-[11px] text-ink-100 shadow-lg">
          {notice === text.copied || notice === text.agentSent ? <Check size={12} className="shrink-0 text-emerald-300" /> : <TriangleAlert size={12} className="shrink-0 text-red-300" />}
          <span className="truncate">{notice}</span>
        </div>
      )}
    </div>
  );
}
