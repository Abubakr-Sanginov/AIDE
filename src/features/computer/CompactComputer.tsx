import { ArrowsOut as Maximize2, X } from "@phosphor-icons/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";
import { rt } from "@/i18n/tgMap";
import { ChatPanel } from "@/features/chat/ChatPanel";
import { undockWindow } from "@/features/computer/dock";

/** The whole interface while the window is a narrow strip: the computer chat and a way back to the full window. */
export function CompactComputer() {
  const { lang } = useI18n();
  const ru = isRuLike(lang);
  const expand = ru ? rt("Развернуть окно") : "Expand the window";
  return (
    <>
      <header data-tauri-drag-region className="flex h-[var(--aide-titlebar)] shrink-0 select-none items-center gap-2 pl-4 pr-1">
        <img src="/logo.svg" alt="" draggable={false} className="size-6 rounded-[7px]" />
        <span data-tauri-drag-region className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink-50">
          {ru ? rt("Компьютер") : "Computer"}
        </span>
        <button className="aide-icon-button size-8" title={expand} aria-label={expand} onClick={() => void undockWindow()}>
          <Maximize2 size={15} />
        </button>
        <button className="aide-icon-button size-8" aria-label="Close" onClick={() => void getCurrentWindow().close()}>
          <X size={16} />
        </button>
      </header>
      <main className="aide-island min-h-0 flex-1">
        <div className="h-full">
          <ChatPanel computerTab />
        </div>
      </main>
    </>
  );
}
