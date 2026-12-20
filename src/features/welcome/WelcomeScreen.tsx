import { rt } from "@/i18n/tgMap";
import { isRuLike } from "@/i18n/ruLike";
import { Files, MagnifyingGlass as Search, ChatCircleText as MessageSquare, Trash as Trash2, type Icon as LucideIcon } from "@phosphor-icons/react";
import { useWorkspace } from "@/stores/workspace";
import { useRecent } from "@/stores/recent";
import { useCommands } from "@/stores/commands";
import { useUi } from "@/stores/ui";
import { useI18n } from "@/i18n";
import { basename } from "@/lib/fsUtils";

interface Row {
  icon: LucideIcon;
  label: string;
  keys: string[];
  onClick: () => void;
}

export function WelcomeScreen() {
  const { t, lang } = useI18n();
  const ru = isRuLike(lang);
  const toggleChat = useUi((s) => s.toggleRightPanel);
  const openPath = useWorkspace((s) => s.openPath);
  const recents = useWorkspace((s) => s.recents);
  const removeRecent = useWorkspace((s) => s.removeRecent);
  const openRecent = useRecent((s) => s.open);
  const openPalette = useCommands((s) => s.openWithT);
  const setPanel = useUi((s) => s.setPanel);

  const rows: Row[] = [
    { icon: Files, label: ru ? rt("Файлы и команды") : "Files and commands", keys: ["Ctrl", "P"], onClick: () => openPalette(t as (key: string) => string) },
    { icon: Search, label: ru ? rt("Поиск по проекту") : "Search the project", keys: ["Ctrl", "Shift", "F"], onClick: () => setPanel("search") },
    {
      icon: MessageSquare,
      label: ru ? rt("Спросить агента") : "Ask the agent",
      keys: [],
      onClick: () => {
        if (!useUi.getState().rightPanelVisible) toggleChat();
        useUi.getState().setRightTab("chat");
      },
    },
  ];

  return (
    <div className="relative flex min-h-0 flex-1 select-none flex-col items-center justify-center overflow-auto px-8 py-10 text-center">
      <div className="relative w-full max-w-[640px]">
        <h1 aria-label="AIDE" className="aide-wordmark text-[clamp(52px,9vw,104px)] font-extralight leading-none text-ink-50">
          {Array.from("AIDE").map((ch, i) => (
            <span key={i} aria-hidden className="aide-letter" style={{ animationDelay: `${300 + i * 140}ms` }}>
              {ch}
            </span>
          ))}
        </h1>
        <p className="aide-fade-late mx-auto mt-6 max-w-[34ch] text-[15px] font-light leading-6 text-ink-300">
          {ru ? rt("Откройте код, найдите нужное или начните с задачи для агента.") : "Open code, find what you need, or start with a task for the agent."}
        </p>

        <ul className="aide-fade-late mt-9 flex flex-wrap items-baseline justify-center gap-x-8 gap-y-4">
          {rows.map(({ label, keys, onClick }) => (
            <li key={label}>
              <button onClick={onClick} className="aide-underline group text-[14px] font-normal text-ink-50 first-letter:uppercase">
                {label}
                {keys.length > 0 && <span className="ml-2 text-[11px] text-ink-500 group-hover:text-ink-300">{keys.join(" ")}</span>}
              </button>
            </li>
          ))}
        </ul>

        {recents.length > 0 && (
          <div className="aide-fade-late mt-12 text-left">
            <h2 className="mb-3 flex items-center gap-2 text-[12px] font-normal text-ink-500">
              {t("workspace.recent")}
              <button
                onClick={openRecent}
                className="ml-auto text-ink-500 hover:text-ink-100"
                title={ru ? "Все проекты (Ctrl+R)" : "All projects (Ctrl+R)"}
              >
                <Search size={13} />
              </button>
            </h2>
            <ul>
              {recents.slice(0, 5).map((path) => (
                <li key={path} className="group relative border-b border-line">
                  <button
                    onClick={() => void openPath(path).catch(() => {})}
                    title={path}
                    className="flex w-full items-baseline gap-4 py-2.5 pr-8 text-left transition-colors hover:text-ink-50"
                  >
                    <span className="shrink-0 text-[14px] font-light text-ink-200">{basename(path)}</span>
                    <span className="min-w-0 truncate font-mono text-[11px] text-ink-600">{path}</span>
                  </button>
                  <button
                    onClick={() => removeRecent(path)}
                    aria-label={`${t("common.delete")}: ${basename(path)}`}
                    title={t("common.delete")}
                    className="absolute right-0 top-1/2 -translate-y-1/2 p-1 text-ink-500 opacity-0 transition-opacity hover:text-ink-100 group-hover:opacity-100"
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
