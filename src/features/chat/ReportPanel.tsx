import { invoke } from "@tauri-apps/api/core";
import { X } from "@phosphor-icons/react";
import { create } from "zustand";
import { ai } from "@/api/ai";
import { codeIndexApi } from "@/api/codeIndex";
import { git } from "@/api/git";
import { costLines } from "@/lib/costReport";
import { loadPrices } from "@/lib/pricing";
import { isLocalProvider } from "@/lib/localProviders";
import { useAi } from "@/stores/ai";
import { titleOf, useChats } from "@/stores/chats";
import { useWorkspace } from "@/stores/workspace";

export const useReport = create<{ title: string; lines: string[] } | { title: null; lines: string[] }>(() => ({ title: null, lines: [] }));

export function showCost(ru: boolean): void {
  const chats = useChats.getState();
  const current = { title: ru ? "Этот чат" : "This chat", messages: useAi.getState().messages };
  const saved = chats.chats.filter((c) => c.id !== chats.activeId).slice(0, 15);
  const lines = costLines([current, ...saved.map((c) => ({ title: titleOf(c.messages) || "…", messages: c.messages }))], loadPrices(), ru);
  useReport.setState({ title: ru ? "Расход токенов" : "Token usage", lines });
}

/** Checks what the agent needs and says what is missing. Nothing is changed and no model is called. */
export async function runDoctor(ru: boolean): Promise<void> {
  const title = ru ? "Проверка настройки" : "Setup check";
  const lines: string[] = [];
  const show = () => useReport.setState({ title, lines: [...lines] });
  const check = async (name: string, fn: () => Promise<string | null> | string | null) => {
    try {
      const problem = await fn();
      lines.push(problem ? `✗ ${name}: ${problem}` : `✓ ${name}`);
    } catch (e) {
      lines.push(`✗ ${name}: ${String(e).slice(0, 160)}`);
    }
    show();
  };
  const s = useAi.getState();
  const provider = s.provider();
  await check(ru ? "Папка проекта открыта" : "Project folder is open", () => (useWorkspace.getState().root ? null : ru ? "откройте папку (Ctrl+O)" : "open a folder (Ctrl+O)"));
  await check("Git", async () => ((await git.status()) ? null : ru ? "проект не является репозиторием" : "the project is not a repository"));
  await check(`${ru ? "Вход или ключ" : "Key or sign-in"}: ${provider.name}`, async () =>
    isLocalProvider(provider.id) || provider.kind === "qoder" || (await ai.hasApiKey(provider.id)) ? null : ru ? "не настроен (Настройки → Агент)" : "not set (Settings → Agent)",
  );
  await check(ru ? "Модель выбрана" : "A model is chosen", () => (s.model ? null : ru ? "выберите модель" : "choose a model"));
  await check(ru ? "Провайдер отвечает" : "The provider answers", async () => {
    const result = await s.testConnection();
    return result.ok ? null : result.message.slice(0, 200);
  });
  await check(ru ? "Индекс кода" : "Code index", async () => ((await codeIndexApi.status()).files > 0 ? null : ru ? "ещё не построен" : "not built yet"));
  await check(ru ? "Языковые серверы" : "Language servers", async () => {
    const servers = await invoke<{ name: string; command: string | null }[]>("lsp_servers");
    return servers.some((x) => x.command) ? null : ru ? "ни один не установлен (Настройки → Языковые серверы)" : "none installed (Settings → Language servers)";
  });
}

export function ReportPanel({ ru }: { ru: boolean }) {
  const { title, lines } = useReport();
  if (!title) return null;
  const close = ru ? "Закрыть" : "Close";
  return (
    <div role="status" className="mb-2 max-h-56 overflow-y-auto rounded-2xl border border-line-strong bg-raised px-3 py-2 text-[12.5px] text-ink-300">
      <div className="flex items-center gap-2 text-ink-100">
        <span className="flex-1 font-medium">{title}</span>
        <button type="button" onClick={() => useReport.setState({ title: null, lines: [] })} title={close} aria-label={close} className="rounded p-0.5 text-ink-500 hover:text-ink-100">
          <X size={13} />
        </button>
      </div>
      {lines.map((line, i) => (
        <div key={i} className="mt-0.5 break-words">
          {line}
        </div>
      ))}
    </div>
  );
}
