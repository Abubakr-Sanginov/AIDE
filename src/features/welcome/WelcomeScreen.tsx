import { rt } from "@/i18n/tgMap";
import { isRuLike } from "@/i18n/ruLike";
import { ArrowRight, ArrowUp, Bot, Bug, ChevronDown, ChevronRight, Code, FolderOpen, Layers, MessageSquare } from "lucide-react";
import { useState } from "react";
import { useWorkspace } from "@/stores/workspace";
import { useUi } from "@/stores/ui";
import { useI18n } from "@/i18n";
import { useAi, type AiMode } from "@/stores/ai";
import { Select } from "@/ui/Select";
import { PixelMark } from "@/features/welcome/PixelMark";
import { EffortPicker } from "@/features/chat/EffortPicker";
import { rememberComposer } from "@/lib/composerFlight";

export function WelcomeScreen() {
  const { t, lang } = useI18n();
  const ru = isRuLike(lang);
  const openFolder = useWorkspace((s) => s.openFolder);
  const folder = useWorkspace((s) => s.root?.split(/[\\/]/).filter(Boolean).pop());
  const setPanel = useUi((s) => s.setPanel);
  const hasKey = useAi((s) => s.hasKey);
  const streaming = useAi((s) => s.streaming);
  const send = useAi((s) => s.send);
  const model = useAi((s) => s.model);
  const models = useAi((s) => s.models);
  const setModel = useAi((s) => s.setModel);
  const aiMode = useAi((s) => s.mode);
  const setAiMode = useAi((s) => s.setMode);
  const [prompt, setPrompt] = useState("");

  const suggestions = [
    { icon: Code, label: t("chat.suggestExplain"), hint: ru ? "Как всё устроено" : "How it fits together" },
    { icon: Bug, label: t("chat.suggestBugs"), hint: ru ? "Найти причину и предложить правку" : "Find the cause and propose a fix" },
    { icon: MessageSquare, label: t("chat.suggestTests"), hint: ru ? "Проверки с нуля" : "Build checks from scratch" },
  ];

  const openChat = () => {
    const ui = useUi.getState();
    if (!ui.rightPanelVisible) ui.toggleRightPanel();
    ui.setRightTab("chat");
  };

  const sendPrompt = async (text: string) => {
    const clean = text.trim();
    if (!clean || streaming) return;
    if (!hasKey) {
      setPanel("settings");
      return;
    }
    rememberComposer(document.querySelector(".focus-prompt-card"));
    setPrompt("");
    openChat();
    await send(clean);
  };

  return (
    <div className="focus-welcome select-none">
      <div className="focus-welcome-inner">
        <h1 className="mb-6">
          <PixelMark text="AIDE" />
        </h1>
        <button type="button" className="focus-folder" onClick={() => void openFolder()}>
          <FolderOpen size={14} />
          <span className="max-w-[220px] truncate">{folder ?? (ru ? "Открыть папку" : "Add folder")}</span>
          <ChevronDown size={12} />
        </button>
        <div className="focus-prompt-card">
          <textarea
            autoFocus
            value={prompt}
            rows={2}
            aria-label={ru ? rt("Запрос к агенту") : "Message the agent"}
            placeholder={
              hasKey
                ? ru
                  ? rt("Спросите что угодно о проекте…")
                  : "Ask anything about the project…"
                : t("chat.placeholderNoKey")
            }
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void sendPrompt(prompt);
              }
            }}
            className="focus-prompt-input"
          />
          <div className="focus-prompt-foot">
            <Select
              title={ru ? rt("Режим агента") : "Agent mode"}
              value={aiMode}
              onChange={(v) => setAiMode(v as AiMode)}
              icon={<Bot size={14} />}
              options={[
                { value: "chat", label: t("chat.modeChat") },
                { value: "plan", label: t("chat.modePlan") },
                { value: "agent", label: t("chat.modeAgent") },
              ]}
              className="composer-chip shrink-0"
              menuMinWidth={160}
            />
            {models.length > 0 ? (
              <Select
                title={t("settings.model")}
                value={model}
                onChange={setModel}
                icon={<Layers size={14} />}
                options={models.map((m) => ({ value: m, label: m }))}
                className="composer-chip min-w-0"
                menuMinWidth={240}
              />
            ) : (
              <button
                type="button"
                className="composer-chip"
                title={t("settings.model")}
                onClick={() => setPanel("settings")}
              >
                {model || (ru ? "Выбрать модель" : "Choose model")}
              </button>
            )}
            <EffortPicker />
            <button
              type="button"
              aria-label={t("common.send")}
              title={streaming ? t("chat.stop") : t("common.send")}
              disabled={!hasKey || streaming || !prompt.trim()}
              onClick={() => void sendPrompt(prompt)}
              className="focus-prompt-send"
            >
              <ArrowUp size={16} strokeWidth={2.4} />
            </button>
          </div>
        </div>

        {!hasKey && (
          <button
            type="button"
            className="focus-hero-note"
            onClick={() => setPanel("settings")}
          >
            {ru ? rt("Настройте провайдера и API-ключ, чтобы начать") : "Configure a provider and API key to get started"}
            <ArrowRight size={12} />
          </button>
        )}

        <div className="mt-2 flex w-full flex-col">
          {suggestions.map(({ icon: Icon, label, hint }) => (
            <button key={label} type="button" className="focus-suggestion" onClick={() => void sendPrompt(label)}>
              <Icon size={15} />
              <span>{label}</span>
              <span className="focus-suggestion-hint">{hint}</span>
              <ChevronRight size={14} className="focus-suggestion-arrow" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
