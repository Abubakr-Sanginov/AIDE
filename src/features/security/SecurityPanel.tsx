import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CaretRight as ChevronRight, CopySimple as Copy, DownloadSimple as Download, EyeSlash as EyeOff, CircleNotch as Loader2, ArrowsClockwise as RefreshCw, MagnifyingGlass as Search, ShieldWarning as ShieldAlert, ShieldCheck, ShieldChevron as ShieldHalf, Square, ArrowCounterClockwise as RotateCcw } from "@phosphor-icons/react";
import { fmt } from "@/i18n/features";
import { basename } from "@/lib/fsUtils";
import {
  filterFindings,
  findingKey,
  formatReport,
  SEVERITIES,
  summarize,
  type AuditFinding,
  type Severity,
} from "@/lib/securityAudit";
import { useWorkspace } from "@/stores/workspace";
import { useTabs } from "@/stores/tabs";
import { useSecurity } from "@/features/security/store";
import { useSecurityText } from "@/features/security/strings";
import { copyText } from "@/features/security/clipboard";
import { sarifText } from "@/lib/sarif";
import { downloadBlob } from "@/features/design/extras";
import type { DepSeverity } from "@/lib/depAudit";

const DOT: Record<Severity, string> = {
  high: "bg-red-400",
  medium: "bg-amber-300",
  low: "bg-sky-300",
};

const DEP_DOT: Record<DepSeverity, string> = {
  critical: "bg-red-500",
  high: "bg-red-400",
  moderate: "bg-amber-300",
  low: "bg-sky-300",
  info: "bg-ink-500",
};

const CHIP_ON: Record<Severity, string> = {
  high: "border-red-400/40 bg-red-400/15 text-red-200",
  medium: "border-amber-300/40 bg-amber-300/15 text-amber-200",
  low: "border-sky-300/40 bg-sky-300/15 text-sky-200",
};

function dirOfFile(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
}

/** Абсолютный путь в том же стиле разделителей, что и корень проекта. */
function absolutePath(root: string, rel: string): string {
  const base = root.replace(/[\\/]+$/, "");
  const sep = root.includes("\\") ? "\\" : "/";
  return `${base}${sep}${rel.split("/").join(sep)}`;
}

export function SecurityPanel() {
  const text = useSecurityText();
  const root = useWorkspace((s) => s.root);
  const status = useSecurity((s) => s.status);
  const findings = useSecurity((s) => s.findings);
  const summary = useSecurity((s) => s.summary);
  const scanned = useSecurity((s) => s.scanned);
  const total = useSecurity((s) => s.total);
  const analysed = useSecurity((s) => s.analysed);
  const scannedAt = useSecurity((s) => s.scannedAt);
  const error = useSecurity((s) => s.error);
  const ignored = useSecurity((s) => s.ignored);
  const severity = useSecurity((s) => s.severity);
  const query = useSecurity((s) => s.query);
  const depsStatus = useSecurity((s) => s.depsStatus);
  const deps = useSecurity((s) => s.deps);
  const depsNotes = useSecurity((s) => s.depsNotes);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);

  // Первое открытие панели (и смена проекта) запускает аудит сама: ждать кнопки незачем.
  useEffect(() => {
    if (!root) return;
    const state = useSecurity.getState();
    if (state.root !== root) {
      state.reset(root);
      void useSecurity.getState().scan();
      return;
    }
    if (state.status === "idle") void state.scan();
  }, [root]);

  useEffect(() => setCollapsed({}), [scannedAt]);

  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  const visible = useMemo(
    () => filterFindings(findings, { severities: severity === "all" ? undefined : [severity], query, ignored }),
    [findings, severity, query, ignored],
  );

  const groups = useMemo(() => {
    const map = new Map<string, AuditFinding[]>();
    for (const finding of visible) {
      const list = map.get(finding.file) ?? [];
      list.push(finding);
      map.set(finding.file, list);
    }
    return [...map.entries()];
  }, [visible]);

  const activeTotal = summary.high + summary.medium + summary.low;

  const showNotice = (message: string) => {
    setNotice(message);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2600);
  };

  const openFinding = (finding: AuditFinding) => {
    if (!root) return;
    void useTabs.getState().goto(absolutePath(root, finding.file), finding.line, finding.column);
  };

  const copyReport = async () => {
    const state = useSecurity.getState();
    const list = state.findings.filter((f) => !state.ignored.includes(findingKey(f)));
    const counts = summarize(list);
    const markdown = formatReport(list, {
      title: text.reportTitle,
      project: text.reportProject,
      generated: `${root ?? ""} · ${new Date().toLocaleString()}`,
      empty: text.reportEmpty,
      summary: fmt(text.reportSummary, { high: counts.high, medium: counts.medium, low: counts.low }),
      severity: text.severity,
      rule: (id) => text.rules[id],
    });
    showNotice((await copyText(markdown)) ? text.copied : text.copyFailed);
  };

  // SARIF: находки по коду и уязвимости зависимостей одним файлом для Code Scanning.
  const exportSarif = () => {
    const state = useSecurity.getState();
    const list = state.findings.filter((f) => !state.ignored.includes(findingKey(f)));
    const json = sarifText({ findings: list, deps: state.deps, root });
    downloadBlob(new Blob([json], { type: "application/sarif+json" }), "aide-security-audit.sarif");
  };

  const header = (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-white/[0.055] px-3">
      <ShieldHalf size={14} className="shrink-0 text-brand-300" />
      <span className="truncate text-[12px] font-medium text-ink-100">{text.title}</span>
      <div className="ml-auto flex items-center gap-0.5">
        {status === "done" && (
          <button
            title={text.report}
            aria-label={text.report}
            onClick={() => void copyReport()}
            className="flex size-7 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-100"
          >
            <Copy size={13} />
          </button>
        )}
        <button
          title={status === "done" ? text.rescan : text.scan}
          aria-label={status === "done" ? text.rescan : text.scan}
          onClick={() => (status === "scanning" ? useSecurity.getState().stop() : void useSecurity.getState().scan())}
          className="flex size-7 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-100"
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

  const progress = total > 0 ? Math.min(100, Math.round((scanned / total) * 100)) : 0;

  return (
    <div className="relative flex h-full flex-col">
      {header}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {status === "scanning" && (
          <div className="px-4 py-5">
            <div className="flex items-center gap-2 text-[12px] text-ink-200">
              <Loader2 size={14} className="shrink-0 animate-spin text-brand-300" />
              <span className="min-w-0 truncate">
                {total > 0 ? fmt(text.scanning, { done: scanned, total }) : text.preparing}
              </span>
            </div>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/[0.07]">
              <div
                className={"h-full rounded-full bg-brand-400 transition-[width] duration-300 " + (total > 0 ? "" : "w-1/3 animate-pulse")}
                style={total > 0 ? { width: `${Math.max(3, progress)}%` } : undefined}
              />
            </div>
            <button
              onClick={() => useSecurity.getState().stop()}
              className="mt-3 flex items-center gap-1.5 rounded-md border border-white/[0.09] px-2.5 py-1 text-[11px] text-ink-300 transition-colors hover:border-white/20 hover:text-ink-100"
            >
              <Square size={10} />
              {text.stop}
            </button>
          </div>
        )}

        {status === "error" && (
          <div className="px-4 py-5">
            <div className="flex items-start gap-2 text-[12px] leading-5 text-red-300">
              <ShieldAlert size={14} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{fmt(text.failed, { error: error ?? "" })}</span>
            </div>
            <button
              onClick={() => void useSecurity.getState().scan()}
              className="mt-3 rounded-md border border-white/[0.09] px-2.5 py-1 text-[11px] text-ink-200 transition-colors hover:border-white/20 hover:text-ink-50"
            >
              {text.retry}
            </button>
          </div>
        )}

        {status === "idle" && (
          <div className="px-5 py-10 text-center">
            <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-brand-400/20 bg-brand-400/[0.07]">
              <ShieldHalf size={26} className="text-brand-300" />
            </div>
            <div className="mt-3 text-[13px] font-medium text-ink-100">{text.idleTitle}</div>
            <p className="mt-1.5 text-[11.5px] leading-[1.6] text-ink-500">{text.idleHint}</p>
            <button
              onClick={() => void useSecurity.getState().scan()}
              className="mt-4 rounded-lg bg-brand-400 px-3.5 py-1.5 text-[12px] font-medium text-ink-950 transition-colors hover:bg-brand-300"
            >
              {text.scan}
            </button>
          </div>
        )}

        {status === "done" && (
          <>
            <div className="flex flex-wrap gap-1.5 px-3 pt-3">
              <button
                onClick={() => useSecurity.getState().setSeverity("all")}
                className={
                  "rounded-full border px-2 py-0.5 text-[11px] transition-colors " +
                  (severity === "all"
                    ? "border-brand-400/40 bg-brand-400/15 text-brand-200"
                    : "border-white/[0.07] text-ink-500 hover:border-white/15 hover:text-ink-200")
                }
              >
                {text.all} {activeTotal}
              </button>
              {SEVERITIES.map((level) => (
                <button
                  key={level}
                  onClick={() => useSecurity.getState().setSeverity(level)}
                  className={
                    "flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] transition-colors " +
                    (severity === level
                      ? CHIP_ON[level]
                      : "border-white/[0.07] text-ink-500 hover:border-white/15 hover:text-ink-200")
                  }
                >
                  <span className={"size-1.5 rounded-full " + DOT[level]} />
                  {text.severity[level]} {summary[level]}
                </button>
              ))}
            </div>

            <div className="px-3 pt-2">
              <div className="flex items-center gap-2 rounded-lg border border-white/[0.09] bg-black/20 px-2 py-1.5 transition-colors focus-within:border-brand-400/50">
                <Search size={12} className="shrink-0 text-ink-500" />
                <input
                  value={query}
                  onChange={(e) => useSecurity.getState().setQuery(e.target.value)}
                  placeholder={text.search}
                  aria-label={text.search}
                  className="w-full min-w-0 bg-transparent text-[12px] text-ink-100 outline-none placeholder:text-ink-600"
                />
              </div>
            </div>

            {visible.length === 0 ? (
              activeTotal === 0 ? (
                <div className="px-5 py-10 text-center">
                  <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.07]">
                    <ShieldCheck size={26} className="text-emerald-300" />
                  </div>
                  <div className="mt-3 text-[13px] font-medium text-ink-100">{text.cleanTitle}</div>
                  <p className="mt-1.5 text-[11.5px] leading-[1.6] text-ink-500">
                    {fmt(text.cleanHint, { files: analysed })}
                  </p>
                </div>
              ) : (
                <div className="px-5 py-10 text-center">
                  <div className="text-[12px] font-medium text-ink-200">{text.noMatches}</div>
                  <p className="mt-1 text-[11.5px] leading-[1.6] text-ink-600">{text.noMatchesHint}</p>
                </div>
              )
            ) : (
              <div role="list" className="px-2 pt-2">
                {groups.map(([file, list]) => {
                  const open = !collapsed[file];
                  return (
                    <div key={file} className="mb-1">
                      <button
                        onClick={() => setCollapsed((prev) => ({ ...prev, [file]: open }))}
                        aria-expanded={open}
                        className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-white/[0.035]"
                      >
                        <ChevronRight
                          size={12}
                          className={"shrink-0 text-ink-600 transition-transform duration-200 " + (open ? "rotate-90" : "")}
                        />
                        <span className="truncate text-[11.5px] font-medium text-ink-200">{basename(file)}</span>
                        <span className="truncate text-[10px] text-ink-600">{dirOfFile(file)}</span>
                        <span className={"ml-auto shrink-0 text-[10px] tabular-nums " + (list[0].severity === "high" ? "text-red-300" : "text-ink-500")}>
                          {list.length}
                        </span>
                      </button>

                      {open && (
                        <div className="mt-0.5 space-y-0.5">
                          {list.map((finding, index) => (
                            <div
                              key={`${finding.ruleId}:${finding.line}:${index}`}
                              role="listitem"
                              className="group relative rounded-md px-1.5 py-1 transition-colors hover:bg-white/[0.05]"
                            >
                              <button
                                onClick={() => openFinding(finding)}
                                title={`${text.open} — ${finding.file}:${finding.line}`}
                                className="flex w-full items-start gap-2 text-left"
                              >
                                <span className={"mt-[5px] size-1.5 shrink-0 rounded-full " + DOT[finding.severity]} />
                                <span className="min-w-0 flex-1 pr-5">
                                  <span className="flex items-baseline gap-1.5">
                                    <span className="truncate text-[11.5px] text-ink-200">{text.rules[finding.ruleId]}</span>
                                    <span className="shrink-0 text-[10px] tabular-nums text-ink-600">{finding.line}</span>
                                  </span>
                                  <span
                                    title={text.hints[finding.ruleId]}
                                    className="mt-0.5 line-clamp-2 break-all font-mono text-[10px] leading-[1.45] text-ink-500"
                                  >
                                    {finding.snippet}
                                  </span>
                                </span>
                              </button>
                              <button
                                onClick={() => useSecurity.getState().ignore(finding)}
                                title={text.ignore}
                                aria-label={text.ignore}
                                className="absolute right-1 top-1 flex size-5 items-center justify-center rounded text-ink-600 opacity-0 transition-opacity hover:bg-white/[0.08] hover:text-ink-200 group-hover:opacity-100 focus:opacity-100"
                              >
                                <EyeOff size={11} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {ignored.length > 0 && (
              <div className="mt-2 flex items-center gap-2 px-3 text-[10.5px] text-ink-600">
                <span>{fmt(text.hidden, { n: ignored.length })}</span>
                <button
                  onClick={() => useSecurity.getState().restoreHidden()}
                  className="flex items-center gap-1 text-ink-400 transition-colors hover:text-ink-100"
                >
                  <RotateCcw size={10} />
                  {text.restoreHidden}
                </button>
              </div>
            )}

            {/* Уязвимости зависимостей: по кнопке, потому что npm/cargo audit ходят в сеть. */}
            <div className="mt-3 border-t border-white/[0.055] px-3 pt-2.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 break-words text-[11.5px] font-medium text-ink-200">
                  {text.depsTitle}
                </span>
                {depsStatus === "done" && deps.length > 0 && (
                  <span className="text-[10.5px] text-ink-500">{fmt(text.depsFound, { n: deps.length })}</span>
                )}
                <button
                  onClick={() => void useSecurity.getState().checkDeps()}
                  disabled={depsStatus === "running"}
                  className="ml-auto flex shrink-0 items-center gap-1 rounded-md border border-white/[0.09] px-2 py-0.5 text-[10.5px] text-ink-300 transition-colors hover:border-white/20 hover:text-ink-100 disabled:opacity-50"
                >
                  {depsStatus === "running" ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
                  {depsStatus === "running"
                    ? text.depsChecking
                    : depsStatus === "done" || depsStatus === "error"
                      ? text.depsAgain
                      : text.depsCheck}
                </button>
              </div>
              {depsStatus === "idle" && (
                <p className="mt-1.5 text-[10.5px] leading-[1.55] text-ink-600">{text.depsHint}</p>
              )}
              {depsStatus === "done" && deps.length === 0 && depsNotes.length === 0 && (
                <p className="mt-1.5 text-[10.5px] text-emerald-300/80">{text.depsNone}</p>
              )}
              {deps.length > 0 && (
                <div role="list" className="mt-1.5 space-y-0.5">
                  {deps.map((d) => (
                    <div
                      key={`${d.ecosystem}:${d.package}:${d.title}`}
                      role="listitem"
                      className="flex items-start gap-2 rounded-md px-1 py-1 hover:bg-white/[0.04]"
                    >
                      <span className={"mt-[5px] size-1.5 shrink-0 rounded-full " + DEP_DOT[d.severity]} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-1.5">
                          <span className="truncate text-[11.5px] text-ink-200" title={d.url ?? d.package}>
                            {d.package}
                          </span>
                          <span className="shrink-0 text-[10px] text-ink-600">
                            {d.ecosystem} · {text.depSeverity[d.severity]}
                          </span>
                        </div>
                        <div className="mt-0.5 break-words text-[10.5px] leading-[1.45] text-ink-500">
                          {d.range ? `${d.range}: ` : ""}
                          {d.title}
                        </div>
                        {d.fix && <div className="text-[10px] text-ink-600">{d.fix}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {depsNotes.map((n, i) => (
                <p key={i} className="mt-1 break-words text-[10.5px] leading-[1.5] text-amber-200/80">
                  {n}
                </p>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-white/[0.055] px-3 py-2 text-[10.5px] text-ink-600">
              <span className="min-w-0 truncate">{fmt(text.checked, { files: analysed })}</span>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  onClick={exportSarif}
                  title={text.exportSarif}
                  aria-label={text.exportSarif}
                  className="flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
                >
                  <Download size={10} />
                  SARIF
                </button>
                <button
                  onClick={() => void copyReport()}
                  className="flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
                >
                  <Copy size={10} />
                  {text.report}
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {notice && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-lg border border-white/[0.1] bg-ink-900/95 px-2.5 py-1.5 text-[11px] text-ink-100 shadow-lg">
          {notice === text.copied ? <Check size={12} className="shrink-0 text-emerald-300" /> : <ShieldAlert size={12} className="shrink-0 text-red-300" />}
          <span className="truncate">{notice}</span>
        </div>
      )}
    </div>
  );
}
