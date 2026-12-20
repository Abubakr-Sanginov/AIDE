import { useEffect, useRef, useState, type ReactNode } from "react";
import { FileText, CircleNotch as Loader2, ArrowsLeftRight as Replace, MagnifyingGlass as Search } from "@phosphor-icons/react";
import { useI18n } from "@/i18n";
import { fs, type SearchMatch } from "@/api/fs";
import { useWorkspace } from "@/stores/workspace";
import { useTabs } from "@/stores/tabs";
import { joinPath } from "@/lib/fsUtils";
import { fmt, useSearchText } from "./strings";

function highlight(text: string, query: string, caseSensitive: boolean): ReactNode {
  const needle = caseSensitive ? query : query.toLowerCase();
  const hay = caseSensitive ? text : text.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  let i = 0;
  while (true) {
    const pos = hay.indexOf(needle, from);
    if (pos === -1) break;
    if (pos > from) parts.push(text.slice(from, pos));
    parts.push(
      <mark key={i++} className="rounded-sm bg-amber-500/25 px-0.5 text-amber-200">
        {text.slice(pos, pos + needle.length)}
      </mark>,
    );
    from = pos + needle.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

type ReplacePhase = "idle" | "counting" | "confirm" | "applying";
interface ReplaceNote {
  tone: "ok" | "warn";
  text: string;
}
interface ReplacePreview {
  files: number;
  matches: number;
}

export function SearchPanel() {
  const { t } = useI18n();
  const st = useSearchText();
  const root = useWorkspace((s) => s.root);
  const goto = useTabs((s) => s.goto);
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [results, setResults] = useState<SearchMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [ran, setRan] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [phase, setPhase] = useState<ReplacePhase>("idle");
  const [preview, setPreview] = useState<ReplacePreview | null>(null);
  const [note, setNote] = useState<ReplaceNote | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    const q = query.trim();
    if (!q || !root) {
      setSearching(false);
      setResults([]);
      setRan(false);
      return;
    }
    setSearching(true);
    timerRef.current = setTimeout(async () => {
      try {
        const res = await fs.searchProject(q, caseSensitive, wholeWord);
        setResults(res);
        setRan(true);
      } catch {
        setResults([]);
        setRan(true);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [query, caseSensitive, wholeWord, root, nonce]);

  // Любое изменение запроса/замены сбрасывает подтверждение и прошлый отчёт.
  useEffect(() => {
    setPhase("idle");
    setPreview(null);
    setNote(null);
  }, [query, replacement, caseSensitive, wholeWord]);

  const countMatches = async () => {
    const q = query.trim();
    if (!q || phase !== "idle") return;
    setPhase("counting");
    setNote(null);
    try {
      const rep = await fs.replaceProject(q, replacement, caseSensitive, wholeWord, false);
      if (rep.matches === 0 || rep.files === 0) {
        setNote({ tone: "warn", text: st.nothingToReplace });
        setPhase("idle");
        return;
      }
      setPreview({ files: rep.files, matches: rep.matches });
      setPhase("confirm");
    } catch (e) {
      setNote({ tone: "warn", text: e instanceof Error ? e.message : String(e) });
      setPhase("idle");
    }
  };

  const applyReplace = async () => {
    const q = query.trim();
    if (!q || phase !== "confirm") return;
    setPhase("applying");
    try {
      const rep = await fs.replaceProject(q, replacement, caseSensitive, wholeWord, true);
      if (rep.failed.length > 0) {
        setNote({ tone: "warn", text: fmt(st.failed, { list: rep.failed.slice(0, 3).join("; ") }) });
      } else {
        setNote({ tone: "ok", text: st.done(rep.matches, rep.files) });
      }
      setNonce((n) => n + 1);
    } catch (e) {
      setNote({ tone: "warn", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setPhase("idle");
      setPreview(null);
    }
  };

  const toggle = (
    active: boolean,
    label: string,
    set: () => void,
  ) => (
    <button
      type="button"
      onClick={set}
      className={
        "rounded-md px-2 py-0.5 text-[11px] transition-colors " +
        (active
          ? "bg-brand-400/10 text-brand-300"
          : "text-ink-500 hover:bg-white/[0.04] hover:text-ink-300")
      }
    >
      {label}
    </button>
  );

  const busy = phase === "counting" || phase === "applying";
  const canReplace = !!root && query.trim() !== "" && phase === "idle";

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b border-white/[0.055] px-3 pb-3 pt-3">
        <div className="flex items-center gap-2 rounded-lg border border-white/[0.09] bg-black/20 px-2.5 py-2 shadow-inner transition-colors focus-within:border-brand-400/50">
          <Search size={13} className="shrink-0 text-ink-500" />
          <input
            value={query}
            placeholder={t("search.placeholder")}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink-200 placeholder-ink-600 outline-none"
          />
          {searching && <Loader2 size={12} className="shrink-0 animate-spin text-ink-500" />}
          <button
            type="button"
            title={st.replaceToggle}
            aria-label={st.replaceToggle}
            aria-pressed={replaceOpen}
            onClick={() => setReplaceOpen((v) => !v)}
            className={
              "shrink-0 rounded-md p-1 transition-colors " +
              (replaceOpen
                ? "bg-brand-400/10 text-brand-300"
                : "text-ink-500 hover:bg-white/[0.06] hover:text-ink-200")
            }
          >
            <Replace size={13} />
          </button>
        </div>
        {replaceOpen && (
          <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-white/[0.09] bg-black/20 px-2.5 py-2 shadow-inner transition-colors focus-within:border-brand-400/50">
            <Replace size={13} className="shrink-0 text-ink-600" />
            <input
              value={replacement}
              placeholder={st.replacePlaceholder}
              spellCheck={false}
              onChange={(e) => setReplacement(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink-200 placeholder-ink-600 outline-none"
            />
          </div>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {toggle(caseSensitive, t("search.caseSensitive"), () => setCaseSensitive(!caseSensitive))}
          {toggle(wholeWord, t("search.wholeWord"), () => setWholeWord(!wholeWord))}
          {replaceOpen && phase === "idle" && (
            <button
              type="button"
              disabled={!canReplace}
              onClick={() => void countMatches()}
              className="rounded-md border border-white/[0.09] px-2 py-0.5 text-[11px] text-ink-300 transition-colors hover:border-brand-400/40 hover:text-brand-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {st.replaceAll}
            </button>
          )}
          {busy && (
            <span className="flex items-center gap-1 text-[11px] text-ink-500">
              <Loader2 size={11} className="animate-spin" />
              {st.counting}
            </span>
          )}
          {ran && results.length > 0 && phase === "idle" && (
            <span className="ml-auto text-[10px] text-ink-600">
              {t("search.results", { count: String(results.length) })}
            </span>
          )}
        </div>
        {phase === "confirm" && preview && (
          <div className="mt-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-2.5 py-2 text-[11px] leading-4 text-amber-200/90">
            <div>{st.confirmCount(preview.matches, preview.files)}</div>
            <div className="mt-1.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void applyReplace()}
                className="rounded-md bg-amber-400/20 px-2.5 py-1 text-[11px] font-medium text-amber-100 transition-colors hover:bg-amber-400/30"
              >
                {st.confirmApply}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPhase("idle");
                  setPreview(null);
                }}
                className="rounded-md px-2.5 py-1 text-[11px] text-ink-400 transition-colors hover:bg-white/[0.05] hover:text-ink-200"
              >
                {st.cancel}
              </button>
            </div>
          </div>
        )}
        {note && phase === "idle" && (
          <div
            role="status"
            className={
              "mt-2 rounded-lg px-2.5 py-1.5 text-[11px] leading-4 " +
              (note.tone === "ok"
                ? "border border-emerald-400/20 bg-emerald-400/[0.06] text-emerald-200/90"
                : "border border-white/[0.07] bg-white/[0.03] text-ink-400")
            }
          >
            {note.text}
          </div>
        )}
      </div>

      <div className="aide-stagger min-h-0 flex-1 overflow-y-auto pb-2">
        {!root ? (
          <div className="px-4 py-10 text-center text-[12px] leading-5 text-ink-600">
            {t("explorer.openFolderHint")}
            <br />
            {t("explorer.openFolderHint2")}
          </div>
        ) : query.trim() === "" ? (
          <div className="px-4 py-10 text-center text-[12px] text-ink-600">
            {t("search.placeholder")}
          </div>
        ) : ran && results.length === 0 ? (
          <div className="px-4 py-10 text-center text-[12px] text-ink-600">
            {t("search.noResults")}
          </div>
        ) : (
          results.map((r, i) => (
            <button
              type="button"
              key={`${r.path}:${r.line}:${r.column}:${i}`}
              onClick={() => {
                void goto(joinPath(root, r.path), r.line, r.column);
              }}
              className="group block w-full px-3.5 py-2 text-left transition-colors hover:bg-white/[0.04]"
            >
              <div className="flex items-center gap-1.5 text-[12px]">
                <FileText size={11} className="shrink-0 text-ink-600" />
                <span className="min-w-0 flex-1 truncate font-medium text-ink-400 group-hover:text-ink-200">
                  {r.path}
                </span>
                <span className="shrink-0 text-[10px] text-ink-600">
                  {r.line}:{r.column}
                </span>
              </div>
              <div className="mt-0.5 truncate pl-[18px] font-mono text-[11px] leading-4 text-ink-500">
                {highlight(r.text, query.trim(), caseSensitive)}
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
