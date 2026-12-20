import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ShieldWarning as ShieldAlert } from "@phosphor-icons/react";
import { create } from "zustand";
import { ai, onAiDone, onAiError, onAiPermission } from "@/api/ai";
import { agentNotice } from "@/lib/notify";
import { parsePreviewHunks, type PreviewHunk } from "@/lib/hunkDiff";
import { useI18n } from "@/i18n";

// Permission questions of the agent (and of the Crew roles) are shown by ONE dialog at the top of the
// whole window. They used to live inside the chat panel, so when that panel was not on screen (another
// tab, another mode, the browser opened) the agent waited for an answer nobody could see.

interface Ask {
  requestId: string;
  tool: string;
  args: string;
  preview?: string | null;
  /** Правку в diff можно одобрить по кускам: сервер ждёт номера выбранных ханков. */
  selectable?: boolean;
}

interface GateState {
  queue: Ask[];
  push: (a: Ask) => void;
  /** Drops the questions of a request that has ended or was stopped. */
  forget: (requestId: string) => void;
  /** allow=false — отказ; hunks — номера выбранных кусков (только если выбирали по кускам). */
  answer: (allow: boolean, hunks?: number[]) => void;
}

export const usePermissionGate = create<GateState>((set, get) => ({
  queue: [],
  push: (a) => set((s) => ({ queue: [...s.queue, a] })),
  forget: (requestId) => set((s) => ({ queue: s.queue.filter((x) => x.requestId !== requestId) })),
  answer: (allow, hunks) => {
    const first = get().queue[0];
    if (!first) return;
    set((s) => ({ queue: s.queue.slice(1) }));
    void ai.respondPermission(first.requestId, allow, hunks).catch(() => {});
  },
}));

let wired = false;
export function ensurePermissionEvents() {
  if (wired) return;
  wired = true;
  const gate = () => usePermissionGate.getState();
  onAiPermission((e) => {
    gate().push({
      requestId: e.request_id,
      tool: e.tool,
      args: e.args,
      preview: e.preview,
      selectable: e.selectable,
    });
    // The agent is blocked until the user answers: tell them even if they are in another window.
    agentNotice("permission", e.tool);
  });
  // A finished or failed request has nothing left to ask.
  onAiDone((e) => gate().forget(e.request_id));
  onAiError((e) => gate().forget(e.request_id));
}

const TEXT = {
  ru: {
    title: "Агент просит разрешение",
    allow: "Разрешить",
    deny: "Отклонить",
    more: (n: number) => `Ещё запросов в очереди: ${n}`,
    picked: (n: number, total: number) => `Применить выбранное (${n} из ${total})`,
    all: "Отметить все",
    none: "Снять все",
  },
  en: {
    title: "The agent asks for permission",
    allow: "Allow",
    deny: "Deny",
    more: (n: number) => `More requests waiting: ${n}`,
    picked: (n: number, total: number) => `Apply selected (${n} of ${total})`,
    all: "Select all",
    none: "Clear all",
  },
  tg: {
    title: "Агент иҷозат мепурсад",
    allow: "Иҷозат додан",
    deny: "Рад кардан",
    more: (n: number) => `Дархостҳои дигар дар навбат: ${n}`,
    picked: (n: number, total: number) => `Интихобшударо татбиқ кун (${n} аз ${total})`,
    all: "Ҳамаро интихоб кун",
    none: "Ҳамаро гирифтан",
  },
};

type Dict = (typeof TEXT)["ru"];

/** Куски правки с галочками: пользователь решает, какие применить. */
function HunkList({
  hunks,
  off,
  toggle,
}: {
  hunks: PreviewHunk[];
  off: ReadonlySet<number>;
  toggle: (i: number) => void;
}) {
  let lastFile = "";
  return (
    <div className="aide-scroll mt-1 max-h-72 overflow-auto font-mono text-[12px] leading-5">
      {hunks.map((h, i) => {
        const showFile = h.file !== lastFile;
        lastFile = h.file;
        const on = !off.has(i);
        return (
          <div
            key={i}
            className={
              "mt-1 rounded-lg border " + (on ? "border-line-strong" : "border-transparent opacity-45")
            }
          >
            <label className="flex cursor-pointer items-center gap-2 px-2 py-1 text-ink-300">
              <input
                type="checkbox"
                checked={on}
                onChange={() => toggle(i)}
                aria-label={`${h.file} ${h.header}`}
                className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
              />
              <span className="truncate text-brand-300">{showFile ? h.file : ""}</span>
              <span className="truncate text-ink-500">{h.header}</span>
              <span className="ml-auto shrink-0 text-[11px]">
                <span className="text-emerald-300">+{h.added}</span>{" "}
                <span className="text-red-300">−{h.removed}</span>
              </span>
            </label>
            {h.lines.map((l, j) => (
              <div
                key={j}
                className={
                  "whitespace-pre-wrap break-all px-2 " +
                  (l.kind === "+"
                    ? "bg-emerald-400/10 text-emerald-200"
                    : l.kind === "-"
                      ? "bg-red-400/10 text-red-200"
                      : "text-ink-400")
                }
              >
                {l.kind}
                {l.text}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Preview({ diff }: { diff: string }) {
  return (
    <div className="aide-scroll mt-1 max-h-72 overflow-auto font-mono text-[12px] leading-5">
      {diff.split("\n").map((line, i) => (
        <div
          key={i}
          className={
            "whitespace-pre-wrap break-all rounded px-1 " +
            (line.startsWith("+") && !line.startsWith("+++")
              ? "bg-emerald-400/10 text-emerald-200"
              : line.startsWith("-") && !line.startsWith("---")
                ? "bg-red-400/10 text-red-200"
                : line.startsWith("@@")
                  ? "text-brand-300"
                  : "text-ink-300")
          }
        >
          {line || " "}
        </div>
      ))}
    </div>
  );
}

function PermissionDialog({
  ask,
  waiting,
  answer,
  L,
}: {
  ask: Ask;
  waiting: number;
  answer: (allow: boolean, hunks?: number[]) => void;
  L: Dict;
}) {
  const hunks = useMemo(
    () => (ask.selectable && ask.preview ? parsePreviewHunks(ask.preview) : []),
    [ask.selectable, ask.preview],
  );
  const hunked = hunks.length > 0;
  // Номера снятых кусков (по умолчанию отмечены все).
  const [off, setOff] = useState<ReadonlySet<number>>(new Set());
  const picked = hunks.map((_, i) => i).filter((i) => !off.has(i));
  const toggle = (i: number) =>
    setOff((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  const canAllow = !hunked || picked.length > 0;
  const allow = () => {
    if (!canAllow) return;
    // Выбраны все — отправляем обычное «разрешить» (сервер не пересобирает diff).
    if (!hunked || picked.length === hunks.length) answer(true);
    else answer(true, picked);
  };

  // Keyboard: Enter allows (выбранные куски), Esc denies (the dialog is modal, so nothing else needs these keys now).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        if (!canAllow) return;
        e.preventDefault();
        allow();
      } else if (e.key === "Escape") {
        e.preventDefault();
        answer(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  return (
    <div className="aide-fade fixed inset-0 z-[120] flex items-center justify-center bg-black/55 px-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={L.title}
        className={
          "aide-pop w-full rounded-3xl border border-line-strong bg-overlay p-5 shadow-2xl shadow-black/70 " +
          (ask.preview ? "max-w-[720px]" : "max-w-[420px]")
        }
      >
        <div className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-ink-50">
          <ShieldAlert size={16} className="text-accent" />
          {L.title}
        </div>
        <div className="mb-4 rounded-xl bg-ink-950/60 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <div className="font-mono text-[12.5px] font-semibold text-brand-300">{ask.tool}</div>
            {hunked && (
              <div className="ml-auto flex gap-2 text-[11.5px] text-ink-400">
                <button className="hover:text-ink-100" onClick={() => setOff(new Set())}>
                  {L.all}
                </button>
                <button className="hover:text-ink-100" onClick={() => setOff(new Set(hunks.map((_, i) => i)))}>
                  {L.none}
                </button>
              </div>
            )}
          </div>
          {hunked && ask.preview ? (
            <HunkList hunks={hunks} off={off} toggle={toggle} />
          ) : ask.preview ? (
            <Preview diff={ask.preview} />
          ) : (
            <pre className="aide-scroll mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-5 text-ink-400">
              {ask.args}
            </pre>
          )}
        </div>
        <div className="flex items-center gap-2">
          {waiting > 0 && <span className="text-[12px] text-ink-500">{L.more(waiting)}</span>}
          <div className="ml-auto flex gap-2">
            <button
              onClick={() => answer(false)}
              className="h-9 rounded-xl px-4 text-[13px] text-ink-200 transition-colors hover:bg-white/[0.07]"
            >
              {L.deny}
            </button>
            <button
              autoFocus
              disabled={!canAllow}
              onClick={allow}
              className="h-9 rounded-xl bg-accent px-5 text-[13px] font-medium text-canvas transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {hunked && picked.length < hunks.length ? L.picked(picked.length, hunks.length) : L.allow}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PermissionGate() {
  const { lang } = useI18n();
  const first = usePermissionGate((s) => s.queue[0]);
  const waiting = usePermissionGate((s) => s.queue.length - 1);
  const answer = usePermissionGate((s) => s.answer);
  const L = TEXT[lang === "tg" ? "tg" : lang === "ru" ? "ru" : "en"];

  if (!first) return null;
  return createPortal(
    <PermissionDialog key={first.requestId} ask={first} waiting={waiting} answer={answer} L={L} />,
    document.body,
  );
}
