import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { BracketsCurly as Braces, Cube as Box, FileText, Hash, Stack as Layers, TreeStructure as ListTree, MagnifyingGlass as Search, Shapes, TextT as Type, FlowArrow as Workflow } from "@phosphor-icons/react";
import { extractOutline, filterOutline, hasOutline, symbolAtLine, type OutlineSymbol, type SymbolKind } from "@/lib/outline";
import { useTabs } from "@/stores/tabs";
import { useInsightText } from "@/features/insight/strings";

const ICON: Record<SymbolKind, typeof Braces> = {
  class: Box,
  interface: Shapes,
  type: Type,
  enum: Layers,
  function: Workflow,
  method: Workflow,
  const: Hash,
  struct: Box,
  trait: Shapes,
  impl: Braces,
  module: ListTree,
  heading: FileText,
};

const TONE: Partial<Record<SymbolKind, string>> = {
  class: "text-amber-300",
  struct: "text-amber-300",
  interface: "text-sky-300",
  trait: "text-sky-300",
  type: "text-sky-300",
  enum: "text-violet-300",
  function: "text-brand-300",
  method: "text-brand-300",
  impl: "text-ink-400",
};

/** Структура открытого файла: пересчитывается при правках, подсвечивает символ под курсором. */
export function OutlineView() {
  const text = useInsightText();
  const active = useTabs((s) => s.tabs.find((t) => t.id === s.activeId));
  const line = useTabs((s) => s.cursor.line);
  const [query, setQuery] = useState("");
  const content = useDeferredValue(active?.content ?? "");
  const path = active?.path ?? "";
  const supported = !!active && !active.media && hasOutline(path);
  const symbols = useMemo(() => (supported ? extractOutline(path, content) : []), [supported, path, content]);
  const visible = useMemo(() => filterOutline(symbols, query), [symbols, query]);
  const current = symbolAtLine(symbols, line);
  const currentRef = useRef<HTMLButtonElement | null>(null);

  // Подсветка следует за курсором: держим текущий символ в зоне видимости.
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: "nearest" });
  }, [current, path]);

  if (!active) return <div className="px-5 py-10 text-center text-[12px] text-ink-600">{text.outlineNoFile}</div>;
  if (!supported) return <div className="px-5 py-10 text-center text-[12px] text-ink-600">{text.outlineUnsupported}</div>;

  const go = (s: OutlineSymbol) => void useTabs.getState().goto(path, s.line, 1);

  return (
    <>
      <div className="px-3 pt-2">
        <div className="flex items-center gap-2 rounded-lg border border-white/[0.09] bg-black/20 px-2 py-1.5 focus-within:border-brand-400/50">
          <Search size={12} className="shrink-0 text-ink-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={text.outlineSearch}
            aria-label={text.outlineSearch}
            className="w-full min-w-0 bg-transparent text-[12px] text-ink-100 outline-none placeholder:text-ink-600"
          />
        </div>
      </div>
      {visible.length === 0 ? (
        <div className="px-5 py-10 text-center text-[12px] leading-5 text-ink-500">{symbols.length === 0 ? text.outlineEmpty : text.noMatches}</div>
      ) : (
        <div role="list" className="px-2 pt-2 pb-3">
          {visible.map((s) => {
            const Icon = ICON[s.kind];
            const isCurrent = !query && symbols[current] === s;
            return (
              <button
                key={`${s.line}:${s.name}`}
                ref={isCurrent ? currentRef : undefined}
                role="listitem"
                aria-current={isCurrent ? "true" : undefined}
                title={`${text.kinds[s.kind]} — ${s.name}:${s.line}`}
                onClick={() => go(s)}
                style={{ paddingLeft: 6 + (query ? 0 : Math.min(s.depth, 8)) * 12 }}
                className={
                  "flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left transition-colors hover:bg-white/[0.05] " +
                  (isCurrent ? "bg-brand-400/[0.12]" : "")
                }
              >
                <Icon size={12} className={"shrink-0 " + (TONE[s.kind] ?? "text-ink-500")} />
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-200">{s.name}</span>
                <span className="shrink-0 text-[10px] tabular-nums text-ink-600">{s.line}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
