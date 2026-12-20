import { isRuLike } from "@/i18n/ruLike";
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CircleNotch as Loader2, ArrowsClockwise as RefreshCw, Trash as Trash2 } from "@phosphor-icons/react";
import { useI18n } from "@/i18n";
import { Btn, Row, Section } from "@/features/settings/SettingsPanel";
import { dockEnabled, setDockEnabled } from "@/features/computer/dock";

interface Entry {
  ts: number;
  tool: string;
  summary: string;
  ok: boolean;
  note: string;
}

const TEXT = {
  en: {
    title: "Computer mode log",
    dock: "Shrink the window while the agent works",
    dockHint: "AIDE becomes a narrow strip on the right edge, on top of other windows, and returns to its size when the run ends.",
    intro:
      "Every action of the agent in Computer mode (clicks, keys, windows, launches), when it happened and how it ended. Typed text is not recorded, only its length; links lose everything after “?”. Stored only on this computer, last 500 records.",
    refresh: "Refresh",
    clear: "Clear the log",
    empty: "No actions yet.",
    failed: "failed",
    ok: "ok",
    count: (n: number) => `Records: ${n}`,
    error: "Could not read the log:",
  },
  ru: {
    title: "Журнал режима «Компьютер»",
    dock: "Уменьшать окно, пока агент работает",
    dockHint: "AIDE становится узкой полосой у правого края поверх других окон и возвращает прежний размер, когда работа закончена.",
    intro:
      "Каждое действие агента в режиме «Компьютер» (клики, клавиши, окна, запуск программ): когда было и чем закончилось. Введённый текст не записывается, только его длина; у ссылок отбрасывается всё после «?». Хранится только на этом компьютере, последние 500 записей.",
    refresh: "Обновить",
    clear: "Очистить журнал",
    empty: "Действий пока не было.",
    failed: "не удалось",
    ok: "ок",
    count: (n: number) => `Записей: ${n}`,
    error: "Не удалось прочитать журнал:",
  },
  tg: {
    title: "Рӯзномаи реҷаи «Компютер»",
    dock: "Хурд кардани равзана ҳангоми кори агент",
    dockHint: "AIDE ба навори танг дар канори рост табдил меёбад, болои равзанаҳои дигар, ва пас аз анҷоми кор ба андозаи пештара бармегардад.",
    intro:
      "Ҳар амали агент дар реҷаи «Компютер» (клик, тугмаҳо, равзанаҳо, оғози барномаҳо): кай буд ва чӣ тавр анҷом ёфт. Матни воридшуда сабт намешавад, танҳо дарозии он; дар суроғаҳо ҳама чиз пас аз «?» хориҷ карда мешавад. Танҳо дар ин компютер нигоҳ дошта мешавад, 500 сабти охирин.",
    refresh: "Нав кардан",
    clear: "Тоза кардани рӯзнома",
    empty: "Ҳоло амале нашудааст.",
    failed: "нашуд",
    ok: "хуб",
    count: (n: number) => `Сабтҳо: ${n}`,
    error: "Рӯзномаро хондан нашуд:",
  },
};

export function ComputerLogSection() {
  const { lang } = useI18n();
  const L = lang === "tg" ? TEXT.tg : isRuLike(lang) ? TEXT.ru : TEXT.en;
  const [list, setList] = useState<Entry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dock, setDock] = useState(dockEnabled);

  const load = useCallback(() => {
    setBusy(true);
    setError("");
    void invoke<Entry[]>("computer_log_list", { limit: 200 })
      .then(setList)
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  }, []);
  useEffect(load, [load]);

  const clear = () => {
    void invoke("computer_log_clear")
      .then(() => setList([]))
      .catch((e) => setError(String(e)));
  };

  const when = (ts: number) => new Date(ts).toLocaleString(lang === "tg" ? "ru-RU" : lang);

  return (
    <Section title={L.title}>
      <Row title={L.dock} hint={L.dockHint}>
        <div className="flex justify-end">
          <input
            type="checkbox"
            className="size-4 accent-teal-300"
            aria-label={L.dock}
            checked={dock}
            onChange={(e) => {
              setDock(e.target.checked);
              setDockEnabled(e.target.checked);
            }}
          />
        </div>
      </Row>
      <Row title={list ? L.count(list.length) : L.title} hint={L.intro}>
        <div className="flex justify-end gap-2">
          <Btn onClick={load} disabled={busy}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            {L.refresh}
          </Btn>
          <Btn onClick={clear} disabled={!list || list.length === 0}>
            <Trash2 size={14} />
            {L.clear}
          </Btn>
        </div>
      </Row>
      {error && <Row title={<span role="alert" className="text-red-300">{L.error} {error}</span>} />}
      {list && list.length === 0 && <Row title={L.empty} />}
      {list?.map((e, i) => (
        <Row
          key={`${e.ts}-${i}`}
          title={<span className="break-words text-[13px] font-normal">{e.summary}</span>}
          hint={
            <span className="block break-words">
              <span className="font-mono">{e.tool}</span> · {when(e.ts)}
              {e.note && <span className="block text-red-300">{e.note}</span>}
            </span>
          }
        >
          <div className="flex justify-end">
            <span className={"rounded px-1.5 py-px text-[11px] " + (e.ok ? "bg-teal-300/10 text-teal-200" : "bg-red-400/10 text-red-300")}>{e.ok ? L.ok : L.failed}</span>
          </div>
        </Row>
      ))}
    </Section>
  );
}
