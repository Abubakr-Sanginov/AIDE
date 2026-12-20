import { useEffect, useState, type FormEvent } from "react";
import { dayKey, limitReached, loadLedger, loadLimit, parseLimit, spentOn, storeLimit } from "@/lib/spendLimit";
import { invoke } from "@tauri-apps/api/core";
import { DownloadSimple as Download } from "@phosphor-icons/react";
import { create } from "zustand";
import { chatToMarkdown } from "@/lib/chatExport";
import { costOf, formatCost, loadPrices, storePrices, type Price } from "@/lib/pricing";
import { formatDuration } from "@/lib/tokenSpeed";
import { useAi, type ChatMessage } from "@/stores/ai";

const usePrices = create<{ prices: Record<string, Price>; set: (key: string, price: Price | null) => void }>((set) => ({
  prices: loadPrices(),
  set: (key, price) =>
    set((s) => {
      const prices = { ...s.prices };
      if (price) prices[key] = price;
      else delete prices[key];
      storePrices(prices);
      return { prices };
    }),
}));

/** Speed, timing and cost under an answer. */
export function AnswerStats({ message: m, ru, live }: { message: ChatMessage; ru: boolean; live: boolean }) {
  const price = usePrices((s) => (m.priceKey ? s.prices[m.priceKey] : undefined));
  const [editing, setEditing] = useState(false);
  const parts: string[] = [];
  if (m.speed !== undefined) parts.push(`≈ ${m.speed} ${ru ? "ток/с" : "tok/s"}`);
  if (m.firstTokenMs !== undefined) parts.push(`${ru ? "первый токен" : "first token"} ${formatDuration(m.firstTokenMs, ru)}`);
  if (m.durationMs !== undefined) parts.push(`${ru ? "всего" : "total"} ${formatDuration(m.durationMs, ru)}`);
  const priced = !live && m.usage && m.priceKey;
  if (parts.length === 0 && !priced) return null;
  return (
    <div className="mt-1 pl-1 text-[11.5px] tabular-nums text-ink-500">
      {parts.join(" · ")}
      {priced && (
        <>
          {parts.length > 0 ? " · " : ""}
          <button type="button" className="underline decoration-dotted hover:text-ink-200" title={m.priceKey} onClick={() => setEditing((v) => !v)}>
            {price ? formatCost(costOf(m.usage!, price)) : ru ? "указать цену" : "set price"}
          </button>
        </>
      )}
      {editing && m.priceKey && <PriceForm priceKey={m.priceKey} ru={ru} onClose={() => setEditing(false)} />}
    </div>
  );
}

function PriceForm({ priceKey, ru, onClose }: { priceKey: string; ru: boolean; onClose: () => void }) {
  const { prices, set } = usePrices();
  const current = prices[priceKey];
  const [input, setInput] = useState(current ? String(current.input) : "");
  const [output, setOutput] = useState(current ? String(current.output) : "");
  const [cached, setCached] = useState(current?.cached !== undefined ? String(current.cached) : "");
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v.replace(",", ".")));
  const ok = (n: number | undefined) => n !== undefined && Number.isFinite(n) && n >= 0 && n <= 100_000;
  const ready = ok(num(input)) && ok(num(output)) && (num(cached) === undefined || ok(num(cached)));

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const c = num(cached);
    set(priceKey, { input: num(input)!, output: num(output)!, ...(c !== undefined ? { cached: c } : {}) });
    onClose();
  };
  const field = (label: string, value: string, onChange: (v: string) => void) => (
    <label className="flex items-center gap-1">
      {label}
      <input value={value} inputMode="decimal" onChange={(e) => onChange(e.target.value)} className="h-6 w-16 rounded-md bg-white/[0.06] px-1.5 text-ink-100 outline-none" />
    </label>
  );
  return (
    <form onSubmit={save} className="mt-1 flex flex-wrap items-center gap-2">
      <span>{ru ? "$ за 1 млн токенов:" : "$ per 1M tokens:"}</span>
      {field(ru ? "вход" : "input", input, setInput)}
      {field(ru ? "выход" : "output", output, setOutput)}
      {field(ru ? "кэш" : "cached", cached, setCached)}
      <button type="submit" disabled={!ready} className="rounded-md bg-white/[0.08] px-2 text-ink-100 disabled:opacity-40">
        {ru ? "Сохранить" : "Save"}
      </button>
      {current && (
        <button type="button" className="text-ink-400 hover:text-ink-100" onClick={() => (set(priceKey, null), onClose())}>
          {ru ? "Убрать" : "Remove"}
        </button>
      )}
    </form>
  );
}

/** Total of the priced answers of the open chat. */
export function ChatCost({ ru }: { ru: boolean }) {
  const messages = useAi((s) => s.messages);
  const prices = usePrices((s) => s.prices);
  let total = 0;
  let counted = 0;
  for (const m of messages) {
    const price = m.priceKey ? prices[m.priceKey] : undefined;
    if (!m.usage || !price) continue;
    total += costOf(m.usage, price);
    counted++;
  }
  if (counted === 0) return null;
  return (
    <span className="shrink-0 text-[12px] tabular-nums text-ink-500" title={ru ? "Стоимость ответов этого чата с указанной ценой" : "Cost of this chat's answers that have a price"}>
      {formatCost(total)}
    </span>
  );
}

/** Расходы за сегодня и дневной лимит; клик по сумме — изменить лимит. */
export function SpendToday({ ru }: { ru: boolean }) {
  const [limit, setLimit] = useState(loadLimit);
  const [spent, setSpent] = useState(() => spentOn(loadLedger(), dayKey()));
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(limit ? String(limit) : "");
  const messages = useAi((s) => s.messages);
  // Счёт пополняется в конце ответа — перечитываем его при каждом обновлении чата.
  useEffect(() => setSpent(spentOn(loadLedger(), dayKey())), [messages]);
  const over = limitReached(spent, limit);
  const label = ru
    ? `Расходы за сегодня: ${formatCost(spent)}${limit ? ` из ${formatCost(limit)}` : ""}`
    : `Spent today: ${formatCost(spent)}${limit ? ` of ${formatCost(limit)}` : ""}`;
  const shown = limit ? `${formatCost(spent)} / ${formatCost(limit)}` : spent > 0 ? formatCost(spent) : ru ? "лимит" : "limit";
  const save = (e: FormEvent) => {
    e.preventDefault();
    const next = parseLimit(input.replace(",", "."));
    storeLimit(next);
    setLimit(next);
    setInput(next ? String(next) : "");
    setEditing(false);
  };
  return (
    <span className="relative shrink-0 text-[12px] tabular-nums">
      <button type="button" className={over ? "text-amber-400" : "text-ink-500 hover:text-ink-200"} title={label} onClick={() => setEditing((v) => !v)}>
        {shown}
      </button>
      {editing && (
        <form className="absolute right-0 top-6 z-20 flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/10 bg-[#141418] px-2 py-1.5 text-[12px] shadow-xl" onSubmit={save}>
          <span>{ru ? "Лимит в день, $ (0 — без лимита):" : "Daily limit, $ (0 — none):"}</span>
          <input
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            inputMode="decimal"
            aria-label={ru ? "Дневной лимит расходов в долларах" : "Daily spending limit in dollars"}
            className="w-16 rounded border border-white/10 bg-transparent px-1 text-ink-100 outline-none"
            placeholder="0"
          />
          <button type="submit" className="rounded bg-white/[0.08] px-2 text-ink-100">
            {ru ? "ОК" : "OK"}
          </button>
        </form>
      )}
    </span>
  );
}

export function ExportButton({ ru }: { ru: boolean }) {
  const save = () => {
    const content = chatToMarkdown(useAi.getState().messages, ru);
    // The save dialog is opened by the backend: the page cannot choose where the file goes.
    void invoke("export_markdown", { content }).catch((e) => useAi.setState({ error: String(e) }));
  };
  const label = ru ? "Экспорт чата в Markdown" : "Export chat to Markdown";
  return (
    <button type="button" onClick={save} title={label} aria-label={label} className="aide-icon-button size-8">
      <Download size={15} />
    </button>
  );
}
