import { rt } from "@/i18n/tgMap";
import { isRuLike } from "@/i18n/ruLike";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ScrollText, BadgeCheck, Bell, Bot, Braces, CircleAlert, Cpu, FileSearch, FileCode2, Brain, FileText, Check, ChevronLeft, Download, Keyboard, Mic, Loader2, Palette, Plug, Plus, Puzzle, RefreshCw, Search, Sparkles, SquareTerminal, Trash2, type LucideIcon } from "lucide-react";
import { useI18n } from "@/i18n";
import { Select } from "@/ui/Select";
import { LANGUAGES, type Lang } from "@/i18n/translations";
import { useAi } from "@/stores/ai";
import { SkillsSection } from "@/features/settings/SkillsSection";
import { AgentSkillsSection } from "@/features/skills/AgentSkillsSection";
import { ExtensionsSection } from "@/features/settings/ExtensionsSection";
import { EXTENSIONS_ENABLED } from "@/features/extensions/flag";
import { ScheduleSection } from "@/features/settings/ScheduleSection";
import { useAppearance } from "@/features/appearance/store";
import { THEMES, type Theme } from "@/lib/appearance";
import { dirOf, getMotionPref, setMotionPref, viewTransition, type MotionPref } from "@/lib/motion";
import { Indicator, useIndicator } from "@/ui/Indicator";
import { McpSection } from "@/features/settings/McpSection";
import { LspSection } from "@/features/settings/LspSection";
import { LocalModelsSection } from "@/features/settings/LocalModelsSection";
import { NotificationsSection } from "@/features/settings/NotificationsSection";
import { UpdatesSection } from "@/features/settings/UpdatesSection";
import { onSettingsPage, takeAddProviderRequest, takeSettingsPage } from "@/features/settings/settingsPage";
import { ComputerLogSection } from "@/features/settings/ComputerLogSection";
import { Switch } from "@/ui/Switch";
import { RemoteControlSection } from "@/features/settings/RemoteControlSection";
import { PuterProviderRow } from "@/features/settings/PuterProviderRow";
import { VoiceControlSection } from "@/features/settings/VoiceControlSection";
import {
  COMPLETION_DELAY_OPTIONS,
  COMPLETION_HOURLY_LIMIT,
  COMPLETION_MAX_LINES_OPTIONS,
  completionDelayMs,
  completionEnabled,
  completionHitsLeft,
  completionMaxLines,
  completionModelFor,
  completionOnCursor,
  setCompletionDelayMs,
  setCompletionEnabled,
  setCompletionMaxLines,
  setCompletionModelFor,
  setCompletionOnCursor,
} from "@/lib/completionSettings";
import {
  AUTO_SAVE_OPTIONS,
  EDITOR_FONT_SIZES,
  EDITOR_TAB_SIZES,
  autoSaveDelayMs,
  editorFontSize,
  editorTabSize,
  editorWordWrap,
  formatOnSave,
  setAutoSaveDelayMs,
  setEditorFontSize,
  setEditorTabSize,
  setEditorWordWrap,
  setFormatOnSave,
} from "@/lib/editorSettings";
import {
  HOTKEY_ACTIONS,
  comboFromEvent,
  comboOf,
  conflictOf,
  formatCombo,
  hotkeyOverrides,
  onHotkeysChange,
  resetAllHotkeys,
  resetHotkey,
  setHotkey,
} from "@/lib/hotkeys";
import { setCompletionStatus } from "@/features/editor/completionState";
import { completionStrings } from "@/features/editor/completionStrings";
import { AgentAccountsSection } from "@/features/settings/AgentAccountsSection";
import { QoderProviderRow } from "@/features/settings/QoderProviderRow";
import { CodeIndexSection } from "@/features/settings/CodeIndexSection";
import { isLocalProvider, isLoopbackUrl } from "@/lib/localProviders";
import { MemorySection, RulesSection } from "@/features/settings/ContextSections";
import { useUi } from "@/stores/ui";
import { SHELL_LABEL, useTerminal } from "@/stores/terminal";
import type { ShellKind } from "@/api/terminal";
import { invoke } from "@tauri-apps/api/core";
import { refreshWhisper } from "@/features/kins/voice";
import type { CliToolInfo, ProviderConfig, ProviderKind } from "@/api/ai";

/** Kinds a custom provider can have: Qoder is built in only. */
type ApiKind = Exclude<ProviderKind, "qoder" | "puter">;
const KIND_NAMES: Record<ApiKind, string> = {
  openai: "OpenAI-compatible",
  anthropic: "Anthropic",
  google: "Google Gemini",
};

const KIND_DEFAULTS: Record<ApiKind, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  google: "https://generativelanguage.googleapis.com",
};

import { providerSlug } from "@/lib/customProvider";
import { normalizeModelId } from "@/lib/modelSelection";

/* ── Building blocks ───────────────────────────────────────── */

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="mb-2.5 px-1 text-[13px] font-medium text-ink-400">{title}</h2>
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-raised">{children}</div>
    </section>
  );
}

export function Row({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 px-5 py-4">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium text-ink-100">{title}</div>
        {hint && <div className="mt-0.5 text-[12.5px] leading-5 text-ink-400">{hint}</div>}
      </div>
      {children && <div className="w-[300px] shrink-0">{children}</div>}
    </div>
  );
}

export const inputClass =
  "h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13px] text-ink-100 outline-none transition-colors placeholder:text-ink-500 focus:border-white/30";

type BtnVariant = "primary" | "secondary" | "ghost" | "danger";

export function Btn({
  variant = "secondary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant }) {
  const styles: Record<BtnVariant, string> = {
    primary: "bg-ink-100 text-canvas hover:bg-white",
    secondary: "bg-white/[0.07] text-ink-100 hover:bg-white/[0.12]",
    ghost: "text-ink-300 hover:bg-white/[0.06] hover:text-ink-50",
    danger: "text-ink-300 hover:bg-red-500/15 hover:text-red-300",
  };
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${styles[variant]} ${className}`}
    />
  );
}

/* ── Navigation ────────────────────────────────────────────── */

type PageId = "agent" | "memory" | "rules" | "voice" | "mcp" | "skills" | "extensions" | "appearance" | "editor" | "terminal" | "hotkeys" | "lsp" | "local" | "index" | "notifications" | "updates" | "accounts" | "computerlog";

interface NavItem {
  id: PageId;
  ru: string;
  en: string;
  keys: string;
  icon: LucideIcon;
}

const NAV: { id: string; ru: string; en: string; items: NavItem[] }[] = [
  {
    id: "project",
    ru: "Агент и проект",
    en: "Agent and project",
    items: [
      { id: "agent", ru: "Агент", en: "Agent", keys: "модель ключ провайдер api model key provider openrouter openai anthropic", icon: Bot },
      { id: "accounts", ru: "Подписки ИИ", en: "AI subscriptions", keys: "подписка тариф аккаунт план claude codex gemini copilot cursor агенты subscription plan account agents", icon: BadgeCheck },
      { id: "local", ru: "Локальные модели", en: "Local models", keys: "ollama lm studio локально офлайн без ключа local offline llama qwen", icon: Cpu },
      { id: "index", ru: "Индекс кода", en: "Code index", keys: "индекс поиск символы определения функции search symbols index map project карта проекта", icon: FileSearch },
      { id: "memory", ru: "Память", en: "Memory", keys: "заметки предпочтения notes memory", icon: Brain },
      { id: "rules", ru: "Правила проекта", en: "Project rules", keys: "agents.md claude.md правила rules", icon: FileText },
      { id: "voice", ru: "Голос", en: "Voice", keys: "whisper groq микрофон речь распознавание speech microphone", icon: Mic },
      { id: "mcp", ru: "Серверы MCP", en: "MCP servers", keys: "mcp инструменты tools протокол server", icon: Plug },
      { id: "skills", ru: "Навыки", en: "Skills", keys: "skills навыки", icon: Sparkles },
      ...(EXTENSIONS_ENABLED ? [{ id: "extensions", ru: "Расширения", en: "Extensions", keys: "плагины vscode open vsx extensions plugins", icon: Puzzle } as NavItem] : []),
    ],
  },
  {
    id: "computer",
    ru: "Этот компьютер",
    en: "This computer",
    items: [
      { id: "appearance", ru: "Внешний вид", en: "Appearance", keys: "тема язык theme language", icon: Palette },
      { id: "editor", ru: "Редактор", en: "Editor", keys: "редактор шрифт перенос строк автосохранение форматирование таб editor font wrap autosave format tab", icon: FileCode2 },
      { id: "terminal", ru: "Терминал", en: "Terminal", keys: "шелл powershell cmd bash shell", icon: SquareTerminal },
      { id: "lsp", ru: "Языковые серверы", en: "Language servers", keys: "lsp автодополнение completion typescript rust python go clangd ошибки errors", icon: Braces },
      { id: "notifications", ru: "Уведомления", en: "Notifications", keys: "уведомления звук тихие часы push notifications sound quiet", icon: Bell },
      { id: "computerlog", ru: "Журнал «Компьютера»", en: "Computer log", keys: "журнал компьютер действия клики мышь история log computer actions history", icon: ScrollText },
      { id: "updates", ru: "Обновления", en: "Updates", keys: "обновление версия update version upgrade", icon: Download },
      { id: "hotkeys", ru: "Горячие клавиши", en: "Hotkeys", keys: "shortcuts клавиши сочетания", icon: Keyboard },
    ],
  },
];

const TITLES: Record<PageId, { ru: [string, string]; en: [string, string] }> = {
  agent: {
    ru: ["Агент", "Выберите провайдера, ключ и модель для агента."],
    en: ["Agent", "Pick the provider, key and model for the agent."],
  },
  memory: { ru: ["Память", "Заметки, которые агент видит в каждом запросе."], en: ["Memory", "Notes the agent sees in every request."] },
  rules: { ru: ["Правила проекта", "Что агент должен знать об этом проекте."], en: ["Project rules", "What the agent should know about this project."] },
  voice: { ru: ["Голос", "Распознавание речи для созвона Экипажа."], en: ["Voice", "Speech recognition for the crew call."] },
  mcp: { ru: ["Серверы MCP", "Внешние инструменты для агента: память, браузер, свои программы."], en: ["MCP servers", "External tools for the agent: memory, browser, your own programs."] },
  skills: { ru: ["Навыки", "Готовые инструкции, которые агент подключает по задаче."], en: ["Skills", "Ready-made instructions the agent loads when a task needs them."] },
  extensions: { ru: ["Расширения", "Расширения VS Code из Open VSX: темы, языки, форматтеры."], en: ["Extensions", "VS Code extensions from Open VSX: themes, languages, formatters."] },
  appearance: { ru: ["Внешний вид", "Тема и язык интерфейса."], en: ["Appearance", "Theme and interface language."] },
  editor: { ru: ["Редактор", "Шрифт, перенос строк, отступы, автосохранение и форматирование."], en: ["Editor", "Font, line wrap, indentation, autosave and formatting."] },
  terminal: { ru: ["Терминал", "Какая оболочка открывается по умолчанию."], en: ["Terminal", "Which shell opens by default."] },
  hotkeys: { ru: ["Горячие клавиши", "Сочетания клавиш в редакторе."], en: ["Hotkeys", "Keyboard shortcuts in the editor."] },
  index: { ru: ["Индекс кода", "Карта проекта и умный поиск: агент сам находит нужные файлы."], en: ["Code index", "A map of the project and smart search: the agent finds the right files itself."] },
  local: { ru: ["Локальные модели", "Ollama и LM Studio: модели на вашем компьютере, без ключа и интернета."], en: ["Local models", "Ollama and LM Studio: models on your computer, no key and no internet."] },
  notifications: { ru: ["Уведомления", "О чём и когда AIDE сообщает, пока вы в другом окне."], en: ["Notifications", "What AIDE tells you about, and when, while you are in another window."] },
  accounts: { ru: ["Подписки ИИ", "Какие ИИ-агенты есть на этом компьютере и на каком тарифе каждый."], en: ["AI subscriptions", "Which AI agents are on this computer and which plan each one has."] },
  computerlog: { ru: ["Журнал «Компьютера»", "Что агент делал мышью и клавиатурой, когда и чем закончилось."], en: ["Computer log", "What the agent did with the mouse and keyboard, when, and how it ended."] },
  updates: { ru: ["Обновления", "Версия AIDE и поиск новой версии."], en: ["Updates", "AIDE version and checking for a new one."] },
  lsp: { ru: ["Языковые серверы", "Подсказки по типам, переход к определению и ошибки в коде."], en: ["Language servers", "Type-aware completion, go to definition and errors in the code."] },
};
const title = (p: PageId, ru: boolean) => (ru ? rt(TITLES[p].ru[0]) : TITLES[p].en[0]);
const subtitle = (p: PageId, ru: boolean) => (ru ? rt(TITLES[p].ru[1]) : TITLES[p].en[1]);

function EditorSettingsSection({ ru }: { ru: boolean }) {
  const [wrap, setWrap] = useState(editorWordWrap);
  const [font, setFont] = useState(editorFontSize);
  const [tabSize, setTabSize] = useState(editorTabSize);
  const [autoSave, setAutoSave] = useState(autoSaveDelayMs);
  const [formatSave, setFormatSave] = useState(formatOnSave);
  return (
    <Section title={ru ? "Редактор" : "Editor"}>
      <Row
        title={ru ? "Переносить длинные строки" : "Wrap long lines"}
        hint={ru ? "Длинная строка переносится по ширине окна вместо горизонтальной прокрутки." : "A long line wraps to the window width instead of scrolling sideways."}
      >
        <Switch
          on={wrap}
          label={ru ? "Перенос строк" : "Word wrap"}
          onChange={() => {
            const next = !wrap;
            setEditorWordWrap(next);
            setWrap(next);
          }}
        />
      </Row>
      <Row
        title={ru ? "Размер шрифта" : "Font size"}
        hint={ru ? "Применяется сразу к открытым файлам, переоткрывать не нужно." : "Applies to open files at once, no need to reopen."}
      >
        <Select
          variant="field"
          value={String(font)}
          onChange={(v) => {
            setEditorFontSize(Number(v));
            setFont(editorFontSize());
          }}
          options={EDITOR_FONT_SIZES.map((n) => ({ value: String(n), label: `${n} px` }))}
        />
      </Row>
      <Row
        title={ru ? "Ширина отступа" : "Tab width"}
        hint={ru ? "Сколько пробелов даёт Tab и автоотступ." : "How many spaces Tab and auto-indent insert."}
      >
        <Select
          variant="field"
          value={String(tabSize)}
          onChange={(v) => {
            setEditorTabSize(Number(v));
            setTabSize(editorTabSize());
          }}
          options={EDITOR_TAB_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
        />
      </Row>
      <Row
        title={ru ? "Автосохранение" : "Autosave"}
        hint={
          ru
            ? "Файл записывается сам после паузы в правке. Пока изменений нет, на диск ничего не пишется."
            : "The file is written by itself after a pause in editing. Nothing is written while there are no changes."
        }
      >
        <Select
          variant="field"
          value={String(autoSave)}
          onChange={(v) => {
            setAutoSaveDelayMs(Number(v));
            setAutoSave(autoSaveDelayMs());
          }}
          options={AUTO_SAVE_OPTIONS.map((ms) => ({
            value: String(ms),
            label:
              ms === 0
                ? ru
                  ? "Выключено"
                  : "Off"
                : ru
                  ? `через ${ms / 1000} с`
                  : `after ${ms / 1000} s`,
          }))}
        />
      </Row>
      <Row
        title={ru ? "Форматировать при сохранении" : "Format on save"}
        hint={
          ru
            ? "Перед записью документ форматируется установленным форматтером (языковой сервер или расширение). Если форматтера нет, файл сохраняется как есть."
            : "Before writing, the document is formatted by an installed formatter (a language server or an extension). Without one the file is saved as it is."
        }
      >
        <Switch
          on={formatSave}
          label={ru ? "Форматировать при сохранении" : "Format on save"}
          onChange={() => {
            const next = !formatSave;
            setFormatOnSave(next);
            setFormatSave(next);
          }}
        />
      </Row>
    </Section>
  );
}

function CompletionSetting({ ru }: { ru: boolean }) {
  const cs = completionStrings(ru ? "ru" : "en");
  const providerId = useAi((s) => s.providerId);
  const models = useAi((s) => s.models);
  const chatModel = useAi((s) => s.model);
  const [on, setOn] = useState(completionEnabled);
  const [delay, setDelay] = useState(completionDelayMs);
  const [onCursor, setOnCursor] = useState(completionOnCursor);
  const [maxLines, setMaxLines] = useState(completionMaxLines);
  const [model, setModel] = useState(() => completionModelFor(providerId));

  useEffect(() => {
    setModel(completionModelFor(providerId));
  }, [providerId]);

  const modelOptions = [
    { value: "", label: cs.modelSame.replace("{model}", chatModel || "—") },
    ...models.map((m) => ({ value: m, label: m })),
  ];
  if (model && !models.includes(model)) modelOptions.push({ value: model, label: model });

  const label = cs.settingTitle;
  return (
    <Section title={cs.title}>
      <Row
        title={label}
        hint={`${cs.settingHint.replace("{n}", String(COMPLETION_HOURLY_LIMIT))} ${
          ru ? "Осталось в этом часе" : "Left this hour"
        }: ${completionHitsLeft()}.`}
      >
        <Switch
          on={on}
          label={label}
          onChange={() => {
            const next = !on;
            setCompletionEnabled(next);
            setOn(next);
            setCompletionStatus(next ? "idle" : "off");
          }}
        />
      </Row>
      <Row title={cs.modelTitle} hint={cs.modelHint}>
        <Select
          variant="field"
          value={model}
          onChange={(v) => {
            setCompletionModelFor(providerId, v);
            setModel(v);
          }}
          className="w-full min-w-0"
          options={modelOptions}
        />
      </Row>
      <Row title={cs.delayTitle} hint={cs.delayHint}>
        <Select
          variant="field"
          value={String(delay)}
          onChange={(v) => {
            setCompletionDelayMs(Number(v));
            setDelay(completionDelayMs());
          }}
          options={COMPLETION_DELAY_OPTIONS.map((ms) => ({
            value: String(ms),
            label: ms === 400 ? cs.delayFast : ms === 700 ? cs.delayNormal : cs.delaySlow,
          }))}
        />
      </Row>
      <Row title={cs.cursorTitle} hint={cs.cursorHint}>
        <Switch
          on={onCursor}
          label={cs.cursorTitle}
          onChange={() => {
            const next = !onCursor;
            setCompletionOnCursor(next);
            setOnCursor(next);
          }}
        />
      </Row>
      <Row title={cs.linesTitle} hint={cs.linesHint}>
        <Select
          variant="field"
          value={String(maxLines)}
          onChange={(v) => {
            setCompletionMaxLines(Number(v));
            setMaxLines(completionMaxLines());
          }}
          options={COMPLETION_MAX_LINES_OPTIONS.map((n) => ({
            value: String(n),
            label: cs.linesN.replace("{n}", String(n)),
          }))}
        />
      </Row>
    </Section>
  );
}

function WebSearchSetting({ ru }: { ru: boolean }) {
  const [has, setHas] = useState(false);
  const [key, setKey] = useState("");
  const [msg, setMsg] = useState("");
  const refresh = () => void invoke<boolean>("search_key_has").then(setHas).catch(() => setHas(false));
  useEffect(refresh, []);
  const run = (fn: () => Promise<unknown>) => {
    setMsg("");
    void fn().then(refresh).catch((e) => setMsg(String(e)));
  };
  return (
    <Section title={ru ? "Поиск в интернете" : "Web search"}>
      <Row
        title="Brave Search"
        hint={
          ru
            ? "Даёт агенту инструмент поиска (режимы «План» и «Агент»). Нужен ключ с brave.com/search/api (есть бесплатный тариф). Запрос уходит в Brave, поэтому каждый поиск подтверждается. Ключ хранится в хранилище Windows."
            : "Gives the agent a search tool (Plan and Agent modes). Needs a key from brave.com/search/api (there is a free plan). The query goes to Brave, so every search is confirmed. The key is kept in the Windows credential store."
        }
      >
        <div className="space-y-2">
          <input type="password" value={key} autoComplete="off" spellCheck={false} placeholder={has ? (ru ? "Заменить ключ…" : "Replace key…") : "BSA…"} onChange={(e) => setKey(e.target.value)} className={inputClass} />
          <div className="flex gap-2">
            <Btn variant="primary" disabled={!key.trim()} onClick={() => run(async () => { await invoke("search_key_save", { key }); setKey(""); })}>
              {ru ? "Сохранить" : "Save"}
            </Btn>
            {has && (
              <Btn variant="danger" onClick={() => run(() => invoke("search_key_clear"))}>
                {ru ? "Удалить" : "Remove"}
              </Btn>
            )}
          </div>
          {has && !msg && <p className="text-[12.5px] text-ink-300">{ru ? "Ключ сохранён." : "Key saved."}</p>}
          {msg && <p role="alert" className="break-words text-[12.5px] text-red-400">{msg}</p>}
        </div>
      </Row>
    </Section>
  );
}

function VoiceSettings({ ru }: { ru: boolean }) {
  const [has, setHas] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void refreshWhisper().then(setHas);
  }, []);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setHas(await refreshWhisper());
    } catch (e) {
      setMsg({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Whisper · Groq">
      <Row
        title={ru ? rt("Ключ Groq") : "Groq key"}
        hint={
          has ? (
            <span className="inline-flex items-center gap-1 text-ink-300">
              <Check size={13} />
              {ru ? rt("Ключ сохранён. Созвон слушает через Whisper (whisper-large-v3-turbo).") : "Key saved. The call listens through Whisper (whisper-large-v3-turbo)."}
            </span>
          ) : ru ? (
            rt("Без ключа используется распознавание браузера, если оно есть в этом окне. Ключ хранится в защищённом хранилище Windows и не показывается после сохранения.")
          ) : (
            "Without a key the browser's recognizer is used when this window has one. The key is kept in the Windows credential store and is never shown again."
          )
        }
      >
        <div className="space-y-2">
          <input
            type="password"
            value={key}
            autoComplete="off"
            spellCheck={false}
            placeholder={has ? (ru ? rt("Заменить ключ…") : "Replace key…") : "gsk_…"}
            onChange={(e) => setKey(e.target.value)}
            className={inputClass}
          />
          <div className="flex items-center gap-2">
            <Btn
              variant="primary"
              disabled={busy || !key.trim()}
              onClick={() =>
                void run(async () => {
                  await invoke("stt_save_key", { key });
                  setKey("");
                  setMsg({ ok: true, text: ru ? rt("Ключ сохранён") : "Key saved" });
                })
              }
            >
              {ru ? rt("Сохранить") : "Save"}
            </Btn>
            {has && (
              <Btn
                variant="danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await invoke("stt_clear_key");
                    setMsg({ ok: true, text: ru ? rt("Ключ удалён") : "Key removed" });
                  })
                }
              >
                {ru ? rt("Удалить") : "Remove"}
              </Btn>
            )}
            {busy && <Loader2 size={14} className="animate-spin text-ink-500" />}
          </div>
          {msg && <div className={"text-[12.5px] " + (msg.ok ? "text-ink-300" : "text-red-400")}>{msg.text}</div>}
        </div>
      </Row>
    </Section>
  );
}

function TerminalSettings({ ru }: { ru: boolean }) {
  const shells = useTerminal((s) => s.shells);
  const last = useTerminal((s) => s.lastShell);
  return (
    <Section title={ru ? rt("Оболочка") : "Shell"}>
      <Row
        title={ru ? rt("Оболочка по умолчанию") : "Default shell"}
        hint={ru ? rt("Её откроет кнопка «+» в терминале. Другие можно выбрать стрелкой рядом.") : "Opened by the + button in the terminal. Pick others with the arrow next to it."}
      >
        <Select
          variant="field"
          value={last}
          onChange={(v) => useTerminal.setState({ lastShell: v as ShellKind })}
          options={shells.map((k) => ({ value: k, label: SHELL_LABEL[k] }))}
        />
      </Row>
    </Section>
  );
}

function HotkeysSection({ ru }: { ru: boolean }) {
  const [overrides, setOverrides] = useState(hotkeyOverrides);
  const [capturing, setCapturing] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => onHotkeysChange(() => setOverrides(hotkeyOverrides())), []);

  // Пока идёт запись сочетания, перехватываем следующее нажатие (в фазе захвата, до редактора).
  useEffect(() => {
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setCapturing(null);
        setNote(null);
        return;
      }
      const combo = comboFromEvent(e);
      if (!combo) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const clash = conflictOf(combo, hotkeyOverrides(), capturing);
      if (clash) {
        const other = HOTKEY_ACTIONS.find((a) => a.id === clash);
        setNote((ru ? "Сочетание уже занято: " : "Already used by: ") + (other ? (ru ? other.ru : other.en) : clash));
        return;
      }
      setHotkey(capturing, combo);
      setNote(null);
      setCapturing(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [capturing, ru]);

  const fixed: [string, string, string][] = [
    ["Alt + \\", "Запросить подсказку модели", "Ask the model for a suggestion"],
    ["Tab / Esc", "Принять / скрыть серую подсказку", "Accept / dismiss the grey suggestion"],
    ["Alt + ↓", "Принять следующую строку подсказки", "Accept the next line of the suggestion"],
    ["Ctrl + →", "Принять часть серой подсказки", "Accept part of the grey suggestion"],
    ["Ctrl + Shift + M", "Голосовой ввод в чате", "Voice input in the chat"],
    ["Ctrl + Alt + ↑ / ↓", "Добавить курсор выше или ниже", "Add a cursor above or below"],
    ["Ctrl + D / Ctrl + Shift + L", "Следующее совпадение / все совпадения", "Next occurrence / all occurrences"],
    ["Shift + Alt + F", "Форматировать документ", "Format document"],
    ["Ctrl + K", "Правка выделенного агентом", "Edit the selection with the agent"],
  ];

  return (
    <>
      <Section title={ru ? rt("Сочетания") : "Shortcuts"}>
        {HOTKEY_ACTIONS.map((a) => {
          const combo = comboOf(a.id, overrides);
          const changed = overrides[a.id] !== undefined;
          const busy = capturing === a.id;
          const title = ru ? rt(a.ru) : a.en;
          return (
            <Row
              key={a.id}
              title={title}
              hint={changed ? `${ru ? "Изменено; по умолчанию" : "Changed; default"} ${formatCombo(a.combo)}` : undefined}
            >
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label={`${ru ? "Изменить сочетание" : "Change shortcut"}: ${title}`}
                  aria-pressed={busy}
                  onClick={() => {
                    setNote(null);
                    setCapturing(busy ? null : a.id);
                  }}
                  className={
                    "rounded-md px-2 py-1 font-mono text-[12.5px] transition-colors duration-150 " +
                    (busy
                      ? "bg-brand-300/20 text-brand-200 ring-1 ring-brand-300/50"
                      : "bg-white/[0.07] text-ink-200 hover:bg-white/[0.12]")
                  }
                >
                  {busy ? (ru ? "нажмите клавиши…" : "press keys…") : formatCombo(combo)}
                </button>
                {changed && (
                  <button
                    type="button"
                    title={ru ? "Вернуть по умолчанию" : "Reset to default"}
                    aria-label={`${ru ? "Вернуть по умолчанию" : "Reset to default"}: ${title}`}
                    onClick={() => resetHotkey(a.id)}
                    className="rounded-md p-1 text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-100"
                  >
                    <RefreshCw size={12} />
                  </button>
                )}
              </div>
            </Row>
          );
        })}
        {note && (
          <p role="alert" className="px-1 py-1 text-[12px] text-amber-300">
            {note}
          </p>
        )}
        {!!Object.keys(overrides).length && (
          <div className="px-1 pt-1">
            <Btn onClick={resetAllHotkeys}>{ru ? "Вернуть все сочетания" : "Reset all shortcuts"}</Btn>
          </div>
        )}
      </Section>
      <Section title={ru ? "Закреплённые за редактором" : "Fixed in the editor"}>
        {fixed.map(([keys, r, e]) => (
          <Row key={keys} title={ru ? rt(r) : e}>
            <kbd className="ml-auto block w-fit rounded-md bg-white/[0.07] px-2 py-1 font-mono text-[12.5px] text-ink-200">{keys}</kbd>
          </Row>
        ))}
      </Section>
    </>
  );
}

/* ── Page ──────────────────────────────────────────────────── */

export function SettingsPage() {
  const { t, lang, setLang } = useI18n();
  const closeSettings = useUi((s) => s.closeSettings);
  const {
    providers,
    providerId,
    hasKey,
    models,
    model,
    modelsLoading,
    modelsError,
    setProvider,
    setModel,
    saveKey,
    clearKey,
    refreshModels,
    addCustomProvider,
    removeCustomProvider,
    importCliTools,
    useCliTool,
    testConnection,
  } = useAi();
  const [manualModel, setManualModel] = useState("");
  const [modelError, setModelError] = useState(false);
  useEffect(() => {
    setManualModel(model);
    setModelError(false);
  }, [providerId, model]);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [cliError, setCliError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [kind, setKind] = useState<ApiKind>("openai");
  const [baseUrl, setBaseUrl] = useState(KIND_DEFAULTS.openai);
  const [customKey, setCustomKey] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [formField, setFormField] = useState<"name" | "id" | "url" | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const [cliToolsList, setCliToolsList] = useState<CliToolInfo[]>([]);
  const [cliBusy, setCliBusy] = useState(false);
  const [page, setPage] = useState<PageId>(() => (takeSettingsPage() as PageId | null) ?? "agent");
  useEffect(() => onSettingsPage((id) => {
    takeSettingsPage();
    setPage(id as PageId);
    if (takeAddProviderRequest()) setShowForm(true);
  }), []);
  useEffect(() => {
    // Settings opened from Chat with "Add provider": expand the form once Settings is on screen.
    if (takeAddProviderRequest()) setShowForm(true);
  }, []);
  useEffect(() => {
    if (!showForm) return;
    // The form sits below the fold on a small window: bring it fully into view and focus the name field.
    formRef.current?.scrollIntoView({ block: "nearest" });
    nameRef.current?.focus({ preventScroll: true });
  }, [showForm]);
  useEffect(() => {
    // An error message adds height to the form: keep the buttons and the message in view.
    if (formError) formRef.current?.scrollIntoView({ block: "nearest" });
  }, [formError]);
  const navIndicator = useIndicator<HTMLElement>(page);
  const [motion, setMotion] = useState<MotionPref>(getMotionPref);
  const { theme, backdrop, setTheme, setBackdrop } = useAppearance();
  const goPage = (id: PageId) => {
    if (id === page) return;
    const order = NAV.flatMap((g) => g.items.map((i) => i.id));
    viewTransition(() => setPage(id), "settings", dirOf(order, page, id));
  };
  const [query, setQuery] = useState("");

  const selected = providers.find((p) => p.id === providerId);

  useEffect(() => {
    void importCliTools().then((list) => setCliToolsList(Array.isArray(list) ? list : []));
  }, [importCliTools]);

  const run = async (fn: () => Promise<void>, onError: (e: unknown) => string = String) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setNotice({ kind: "error", text: onError(e) });
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (!key.trim()) return;
    void run(async () => {
      await saveKey(key);
      setKey("");
      setNotice({ kind: "ok", text: t("settings.keySaved") });
    });
  };

  const clear = () =>
    void run(async () => {
      await clearKey();
      setNotice({ kind: "ok", text: t("settings.keySaved") });
    });

  const editForm = () => {
    if (formError) setFormError(null);
    if (formField) setFormField(null);
  };

  const failForm = (text: string, field: "name" | "id" | "url") => {
    setNotice(null);
    setFormError(text);
    setFormField(field);
    requestAnimationFrame(() => {
      const input = field === "name" ? nameRef.current : field === "id" ? idRef.current : urlRef.current;
      input?.focus();
    });
  };

  const addCustom = () => {
    const ruError = isRuLike(lang);
    const cleanName = name.trim();
    if (!cleanName) return failForm(ruError ? "Укажите название провайдера." : "Enter a provider name.", "name");
    const pid = id.trim() || providerSlug(cleanName);
    // Same rule as addCustomProvider in stores/ai.ts: a keyless loopback server becomes a local-* provider.
    const effectiveId = !customKey.trim() && isLoopbackUrl(baseUrl) && !isLocalProvider(pid) ? `local-${pid}`.slice(0, 40) : pid;
    if (!/^[a-zA-Z0-9-]{2,40}$/.test(effectiveId)) return failForm(t("settings.providerIdHint"), "id");
    if (!baseUrl.trim()) return failForm(ruError ? "Укажите Base URL провайдера." : "Enter the provider's Base URL.", "url");
    setBusy(true);
    setNotice(null);
    setFormError(null);
    setFormField(null);
    void (async () => {
      try {
        const cfg: ProviderConfig = {
          id: pid,
          name: cleanName,
          kind,
          baseUrl: baseUrl.trim().replace(/\/+$/, ""),
          custom: true,
        };
        await addCustomProvider(cfg, customKey);
        setName("");
        setId("");
        setCustomKey("");
        setShowForm(false);
        setNotice({ kind: "ok", text: t("settings.providerAdded", { name: cfg.name }) });
      } catch (e) {
        const code = e instanceof Error ? e.message : String(e);
        const errors: Record<string, string> = {
          "provider-duplicate": ruError
            ? `Провайдер с ID «${effectiveId}» уже есть — выберите его в списке или укажите другой ID.`
            : `A provider with ID "${effectiveId}" already exists — pick it in the list or enter a different ID.`,
          "provider-url": ruError ? "Укажите адрес API с http:// или https://, без пароля, параметров и #." : "Enter an HTTP(S) API URL without credentials, query or fragment.",
          "provider-id": t("settings.providerIdHint"),
          "provider-name": ruError ? "Укажите название провайдера." : "Enter a provider name.",
          "provider-kind": ruError ? "Этот тип API не поддерживается для своего провайдера." : "This API type is not supported for a custom provider.",
        };
        const field = code === "provider-duplicate" || code === "provider-id" ? "id" : code === "provider-url" ? "url" : code === "provider-name" ? "name" : null;
        setFormError(t("settings.providerAddError", { error: errors[code] ?? code }));
        setFormField(field);
        // Show the colliding ID in the field so it can be edited right away.
        if (code === "provider-duplicate" && !id.trim()) setId(effectiveId);
        requestAnimationFrame(() => {
          const input = field === "id" ? idRef.current : field === "url" ? urlRef.current : field === "name" ? nameRef.current : null;
          input?.focus();
          if (field === "id") input?.select();
        });
      } finally {
        setBusy(false);
      }
    })();
  };

  const remove = (cfg: ProviderConfig) =>
    void run(
      async () => {
        await removeCustomProvider(cfg.id);
        setNotice({ kind: "ok", text: t("settings.providerRemoved", { name: cfg.name }) });
      },
      (e) => t("settings.providerRemoveError", { error: String(e) }),
    );

  const runTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await testConnection());
    } finally {
      setTesting(false);
    }
  };

  const ru = isRuLike(lang);
  const needle = query.trim().toLowerCase();
  const groups = NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => !needle || i.ru.toLowerCase().includes(needle) || i.en.toLowerCase().includes(needle) || i.keys.includes(needle)),
  })).filter((g) => g.items.length > 0);
  const fieldClass = (field: "name" | "id" | "url") =>
    inputClass + (formField === field ? " ring-1 ring-red-400/60 focus:border-red-400" : "");

  return (
    <div className="flex min-h-0 flex-1">
      <nav ref={navIndicator.ref} aria-label={t("sidebar.settings")} className="aide-scroll aide-stagger focus-settings-nav relative isolate flex w-[300px] shrink-0 flex-col overflow-y-auto px-3 pb-6 pt-4">
        <Indicator box={navIndicator.box} radius={6} />
        <button onClick={closeSettings} className="mb-3 flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[15px] font-semibold text-ink-50 hover:bg-white/[0.05]">
          <ChevronLeft size={16} />
          {t("sidebar.settings")}
        </button>
        <div className="mb-3 flex h-10 items-center gap-2 rounded-xl bg-white/[0.05] px-3 text-ink-400 focus-within:bg-white/[0.08]">
          <Search size={15} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={ru ? rt("Поиск настроек") : "Search settings"}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink-100 outline-none placeholder:text-ink-500"
          />
        </div>
        {groups.map((g) => (
          <div key={g.id} className="mb-3">
            <div className="px-2 pb-1 pt-2 text-[13px] text-ink-500">{ru ? rt(g.ru) : g.en}</div>
            {g.items.map((i) => {
              const Icon = i.icon;
              return (
                <button
                  key={i.id}
                  aria-current={page === i.id}
                  onClick={() => goPage(i.id)}
                  className="group/nav flex h-10 w-full items-center gap-3 rounded-xl px-3 text-left text-[14.5px] text-ink-200 transition-colors hover:bg-white/[0.04] aria-[current=true]:text-ink-50"
                >
                  <Icon size={17} className="shrink-0 text-ink-400 transition-transform duration-300 group-hover/nav:scale-110 group-aria-[current=true]/nav:text-teal-200" />
                  {ru ? rt(i.ru) : i.en}
                </button>
              );
            })}
          </div>
        ))}
        {groups.length === 0 && <div className="px-3 py-2 text-[13px] text-ink-500">{ru ? rt("Ничего не найдено") : "Nothing found"}</div>}
      </nav>

      <div className="aide-scroll min-h-0 flex-1 overflow-y-auto">
        <div key={page} className="aide-vt-settings-body aide-stagger focus-settings-page mx-auto w-full max-w-[760px] px-8 pb-16 pt-10">
          <h1 className="text-[30px] font-semibold tracking-tight text-ink-50">{title(page, ru)}</h1>
          <p className="mb-8 mt-2 text-[15px] text-ink-300">{subtitle(page, ru)}</p>

          {page === "agent" && (
            <>
        <CompletionSetting ru={ru} />
        <WebSearchSetting ru={ru} />
        <RemoteControlSection />
        <ScheduleSection ru={ru} />
        <Section title={t("settings.provider")}>
          <Row title={t("settings.provider")} hint={selected ? (selected.kind === "qoder" ? "Qoder CLI (ACP)" : selected.kind === "puter" ? "Puter Drivers API · api.puter.com" : `${KIND_NAMES[selected.kind]} · ${selected.baseUrl}`) : undefined}>
            <div className="flex items-center gap-2">
              <Select
                variant="field"
                value={providerId}
                onChange={(v) => {
                  setProvider(v);
                  setNotice(null);
                  setFormError(null);
                  setFormField(null);
                }}
                className="min-w-0 flex-1"
                options={providers.map((p) => ({
                  value: p.id,
                  label: `${p.name}${p.custom ? ` (${t("settings.custom")})` : ""}`,
                }))}
              />
              <Btn
                className="!px-2"
                title={t("settings.addCustom")}
                aria-label={t("settings.addCustom")}
                aria-expanded={showForm}
                onClick={() => {
                  setShowForm((v) => !v);
                  setNotice(null);
                  setFormError(null);
                  setFormField(null);
                }}
              >
                <Plus size={15} />
              </Btn>
              {selected?.custom && (
                <Btn
                  variant="danger"
                  className="!px-2"
                  title={t("settings.deleteProvider")}
                  aria-label={t("settings.deleteProvider")}
                  onClick={() => remove(selected)}
                  disabled={busy}
                >
                  <Trash2 size={15} />
                </Btn>
              )}
            </div>
          </Row>

          {notice && (
            <div
              role={notice.kind === "error" ? "alert" : "status"}
              data-provider-notice={notice.kind}
              className={
                "flex items-start gap-2 px-5 py-3 text-[12.5px] leading-5 " +
                (notice.kind === "error" ? "bg-red-500/[0.07] text-red-300" : "bg-emerald-500/[0.06] text-ink-200")
              }
            >
              {notice.kind === "error" ? (
                <CircleAlert size={14} className="mt-0.5 shrink-0" />
              ) : (
                <Check size={14} className="mt-0.5 shrink-0 text-emerald-300" />
              )}
              <span className="min-w-0 break-words">{notice.text}</span>
            </div>
          )}

          {showForm && (
            <form
              ref={formRef}
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                addCustom();
              }}
              className="space-y-2.5 bg-canvas/40 px-5 py-4"
            >
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  ref={nameRef}
                  value={name}
                  placeholder={t("settings.providerName")}
                  aria-label={t("settings.providerName")}
                  aria-invalid={formField === "name" || undefined}
                  onChange={(e) => {
                    setName(e.target.value);
                    // An empty ID is derived from the complete name on submission.
                    editForm();
                  }}
                  className={fieldClass("name")}
                />
                <input
                  ref={idRef}
                  value={id}
                  title={t("settings.providerId")}
                  aria-label={t("settings.providerId")}
                  aria-invalid={formField === "id" || undefined}
                  placeholder={providerSlug(name)}
                  onChange={(e) => {
                    setId(e.target.value);
                    editForm();
                  }}
                  className={fieldClass("id")}
                />
              </div>
              <Select
                variant="field"
                value={kind}
                onChange={(v) => {
                  const k = v as ApiKind;
                  setKind(k);
                  if (baseUrl === KIND_DEFAULTS[kind]) setBaseUrl(KIND_DEFAULTS[k]);
                  editForm();
                }}
                options={(Object.keys(KIND_NAMES) as ApiKind[]).map((k) => ({ value: k, label: `API: ${KIND_NAMES[k]}` }))}
              />
              <input
                ref={urlRef}
                value={baseUrl}
                placeholder={t("settings.baseUrl")}
                aria-label={t("settings.baseUrl")}
                aria-invalid={formField === "url" || undefined}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  editForm();
                }}
                className={fieldClass("url")}
              />
              <input
                type="password"
                value={customKey}
                placeholder={t("settings.apiKeyOptional")}
                aria-label={t("settings.apiKeyOptional")}
                onChange={(e) => {
                  setCustomKey(e.target.value);
                  editForm();
                }}
                className={inputClass}
                autoComplete="off"
              />
              {formError && (
                <p role="alert" data-form-error className="flex items-start gap-2 rounded-lg border border-red-500/25 bg-red-500/[0.08] px-3 py-2 text-[12.5px] leading-5 text-red-300">
                  <CircleAlert size={14} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 break-words">{formError}</span>
                </p>
              )}
              <div className="flex items-center gap-2 pt-1">
                <Btn type="submit" variant="primary" disabled={busy}>
                  {t("settings.add")}
                </Btn>
                <Btn
                  variant="ghost"
                  onClick={() => {
                    setShowForm(false);
                    setFormError(null);
                    setFormField(null);
                    setNotice(null);
                  }}
                >
                  {t("settings.cancel")}
                </Btn>
                {busy && <Loader2 size={14} className="animate-spin text-ink-500" />}
              </div>
            </form>
          )}

          {selected?.kind === "puter" ? (
            <PuterProviderRow />
          ) : selected?.kind === "qoder" ? (
            <QoderProviderRow />
          ) : isLocalProvider(providerId) ? (
            <Row
              title={`${t("settings.apiKey")} ${selected?.name ?? ""}`}
              hint={ru ? rt("Не нужен: модель работает на вашем компьютере. Список моделей и запуск серверов — на странице «Локальные модели».") : "Not needed: the model runs on your computer. Models and how to start the servers are on the “Local models” page."}
            />
          ) : (
          <Row
            title={`${t("settings.apiKey")} ${selected?.name ?? ""}`}
            hint={
              hasKey ? (
                <span className="inline-flex items-center gap-1 text-ink-300">
                  <Check size={13} />
                  {t("settings.keySaved")}
                </span>
              ) : undefined
            }
          >
            <div className="space-y-2">
              <input
                type="password"
                value={key}
                autoComplete="off"
                placeholder={hasKey ? t("settings.keyPlaceholder") : t("settings.pasteKey")}
                onChange={(e) => setKey(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") save();
                }}
                className={inputClass}
              />
              <div className="flex items-center gap-2">
                <Btn variant="primary" onClick={save} disabled={busy || !key.trim()}>
                  {t("settings.save")}
                </Btn>
                {hasKey && (
                  <Btn variant="danger" onClick={clear} disabled={busy}>
                    {t("settings.delete")}
                  </Btn>
                )}
                {busy && <Loader2 size={14} className="animate-spin text-ink-500" />}
              </div>
            </div>
          </Row>
          )}

          <Row title={t("settings.model")} hint={!hasKey ? t("settings.modelHint") : undefined}>
            {hasKey &&
              (modelsLoading ? (
                <div className="flex h-9 items-center gap-2 text-[13px] text-ink-400">
                  <Loader2 size={14} className="animate-spin" />
                  {t("settings.modelsLoading")}
                </div>
              ) : models.length > 0 ? (
                <div className="flex items-center gap-2">
                  <Select
                    variant="field"
                    value={model}
                    onChange={setModel}
                    className="min-w-0 flex-1"
                    options={models.map((m) => ({ value: m, label: m }))}
                  />
                  <Btn className="!px-2" onClick={() => void refreshModels()} title={t("settings.retry")} aria-label={t("settings.retry")}>
                    <RefreshCw size={15} />
                  </Btn>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] text-red-400">{modelsError ?? t("settings.modelsEmpty")}</span>
                  <Btn onClick={() => void refreshModels()}>
                    <RefreshCw size={13} />
                    {t("settings.retry")}
                  </Btn>
                </div>
              ))}
          </Row>

          <Row
            title={ru ? rt("ID модели вручную") : "Manual model ID"}
            hint={ru ? rt("Если модели нет в списке, укажите точный ID из документации провайдера. Доступность проверяется при отправке запроса.") : "If a model is missing, enter its exact provider ID. Availability is checked when sending a request."}
          >
            <form className="space-y-2" onSubmit={(e) => {
              e.preventDefault();
              try {
                setModel(normalizeModelId(manualModel));
                setModelError(false);
              } catch {
                setModelError(true);
              }
            }}>
              <input
                aria-label={ru ? rt("ID модели вручную") : "Manual model ID"}
                aria-invalid={modelError}
                value={manualModel}
                onChange={(e) => { setManualModel(e.target.value); setModelError(false); }}
                placeholder="provider/model-id"
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
              <Btn type="submit" variant="primary" disabled={!manualModel.trim() || manualModel.trim() === model}>
                {t("settings.save")}
              </Btn>
              {modelError && <p role="alert" className="text-[12.5px] text-red-400">{ru ? rt("Укажите ID до 256 символов без пробелов и управляющих символов.") : "Enter an ID up to 256 characters, without spaces or control characters."}</p>}
              {model && <p role="status" className="break-all text-[12.5px] text-ink-300">{ru ? rt("Выбрана модель:") : "Selected model:"} {model}</p>}
            </form>
          </Row>

          {hasKey && (
            <Row
              title={t("settings.test")}
              hint={
                testResult ? (
                  <span className={"break-all " + (testResult.ok ? "text-ink-300" : "text-red-400")}>{testResult.message}</span>
                ) : undefined
              }
            >
              <Btn onClick={() => void runTest()} disabled={testing}>
                {testing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                {testing ? t("settings.testing") : t("settings.test")}
              </Btn>
            </Row>
          )}
        </Section>

        {cliError && <p role="alert" className="-mt-4 mb-8 px-1 text-[13px] text-red-300">{cliError}</p>}

        {cliToolsList.length > 0 && (
          <Section title={t("cli.detected")}>
            {cliToolsList.map((tool) => (
              <Row
                key={tool.id}
                title={tool.name}
                hint={tool.has_key ? t("cli.keyFound") : t("cli.keyNotFound")}
              >
                {tool.has_key && (
                  <Btn
                    disabled={cliBusy}
                    onClick={async () => {
                      setCliBusy(true);
                      try {
                        await useCliTool(tool);
                      } catch (e) {
                        setCliError(String(e));
                      } finally {
                        setCliBusy(false);
                      }
                    }}
                  >
                    <Download size={14} />
                    {t("cli.use")}
                  </Btn>
                )}
              </Row>
            ))}
          </Section>
        )}

        <p className="px-1 text-[12.5px] leading-5 text-ink-500">
          {t("settings.keyStorageNote1")} {t("settings.keyStorageNote2")}
        </p>
            </>
          )}
          {page === "memory" && <MemorySection />}
          {page === "rules" && <RulesSection />}
          {page === "voice" && (
            <>
              <VoiceSettings ru={ru} />
              <VoiceControlSection />
            </>
          )}
          {page === "mcp" && <McpSection />}
          {page === "lsp" && <LspSection />}
          {page === "local" && <LocalModelsSection />}
          {page === "notifications" && <NotificationsSection />}
          {page === "updates" && <UpdatesSection />}
          {page === "computerlog" && <ComputerLogSection />}
          {page === "accounts" && <AgentAccountsSection />}
          {page === "index" && <CodeIndexSection />}
          {page === "skills" && (
            <>
              <AgentSkillsSection />
              <SkillsSection />
            </>
          )}
          {EXTENSIONS_ENABLED && page === "extensions" && <ExtensionsSection />}
          {page === "editor" && <EditorSettingsSection ru={ru} />}
          {page === "appearance" && (
            <>
        <Section title={t("settings.theme")}>
          <Row title={t("settings.theme")} hint={ru ? "Все темы тёмные: меняются оттенок фона и акцент." : "All themes are dark: the background tint and accent change."}>
            <Select
              variant="field"
              value={theme}
              onChange={(v) => setTheme(v as Theme)}
              options={THEMES.map((id) => ({ value: id, label: id === "mono" ? "Mono" : id === "warm" ? (ru ? "Тёплая" : "Warm") : ru ? "Зелёная" : "Green" }))}
            />
          </Row>
          <Row
            title={ru ? "Фон из пыли" : "Dust backdrop"}
            hint={ru ? "Выключите на слабом компьютере: это лёгкий режим без фоновой отрисовки." : "Turn off on a slow computer: a light mode with no background drawing."}
          >
            <Select
              variant="field"
              value={backdrop ? "on" : "off"}
              onChange={(v) => setBackdrop(v === "on")}
              options={[
                { value: "on", label: ru ? "Включён" : "On" },
                { value: "off", label: ru ? "Выключен" : "Off" },
              ]}
            />
          </Row>
          <Row
            title={ru ? rt("Анимации") : "Animations"}
            hint={ru ? rt("Переходы между режимами, панелями и вкладками, всплывающие меню, эффекты кнопок.") : "Transitions between modes, panels and tabs, popping menus, button effects."}
          >
            <Select
              variant="field"
              value={motion}
              onChange={(v) => {
                const next = v as MotionPref;
                setMotion(next);
                setMotionPref(next);
              }}
              options={[
                { value: "system", label: ru ? rt("Как в Windows") : "Follow Windows" },
                { value: "on", label: ru ? rt("Всегда включены") : "Always on" },
                { value: "off", label: ru ? rt("Выключены") : "Off" },
              ]}
            />
          </Row>
          <Row title={t("settings.language")}>
            <Select
              variant="field"
              value={lang}
              onChange={(v) => setLang(v as Lang)}
              options={LANGUAGES.map((l) => ({ value: l.id, label: l.label }))}
            />
          </Row>
        </Section>
            </>
          )}
          {page === "terminal" && <TerminalSettings ru={ru} />}
          {page === "hotkeys" && <HotkeysSection ru={ru} />}
        </div>
      </div>
    </div>
  );
}
