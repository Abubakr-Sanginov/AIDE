import { rt } from "@/i18n/tgMap";
import { isRuLike } from "@/i18n/ruLike";
import { VoiceButton } from "@/features/chat/VoiceButton";
import { commandInside, displayText, parseCommand, replaceArgs, splitAtCommand, wrapCommand } from "@/lib/commandMessage";
import { clearGoal, startGoal } from "@/features/chat/goal";
import { GoalBar } from "@/features/chat/GoalBar";
import { BackgroundBar } from "@/features/chat/BackgroundBar";
import { planFor, rewindTo } from "@/features/chat/rewind";
import { confirm as confirmDialog } from "@tauri-apps/plugin-dialog";
import { ReportPanel, runDoctor, showCost } from "@/features/chat/ReportPanel";
import { parseGoalArgs } from "@/lib/goal";
import { listProject, MentionMenu } from "@/features/chat/MentionMenu";
import { insertMention, matchEntries, mentionAt, type ProjectEntry } from "@/lib/mentions";
import { COMMIT_PROMPT, DEPLOY_PROMPT, FROM_IMAGE_PROMPT, INIT_PROMPT, PR_REVIEW_PROMPT, REVIEW_PROMPT, SPEC_PROMPT } from "@/lib/agentCommands";
import { isSecretPath } from "@/lib/completion";
import { AnswerStats, ChatCost, ExportButton, SpendToday } from "@/features/chat/AnswerStats";
import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { loadTasks, openCount } from "@/lib/sessionTasks";
import { useUi } from "@/stores/ui";
import { useKins } from "@/features/kins/store";
import { Markdown } from "@/ui/Markdown";
import { ComputerConsent } from "@/features/chat/ComputerConsent";
import { grantComputerConsent, hasComputerConsent } from "@/lib/computerMode";
import { applyVoiceControl } from "@/features/voice/voiceControl";
import { SlashMenu } from "@/features/chat/SlashMenu";
import { loadAgents } from "@/features/sessions/agents";
import { filterItems, loadProjectCommands, roleCommands, skillCommands, type SlashItem } from "@/features/chat/slash";
import { cleanScenario, scenarioPrompt } from "@/lib/scenario";
import { useSkills } from "@/features/design/skills/store";
import { useWorkspace } from "@/stores/workspace";
import { joinPath } from "@/lib/fsUtils";
import { ClockCounterClockwise as History, GitFork, ArrowUp, Brain, Check, CaretDown as ChevronDown, CopySimple as Copy, WarningCircle as CircleAlert, Clock, FileText, FolderSimple as FolderCode, Archive, Monitor, Cube as CubeIcon, Paperclip, PencilSimple as Pencil, ArrowsClockwise as RefreshCw, ShieldCheck, Square, Sparkle as Sparkles, Trash as Trash2, X } from "@phosphor-icons/react";
import { useI18n } from "@/i18n";
import { Select } from "@/ui/Select";
import { ChatSessionButtons, type ChatItem } from "@/ui/ChatHistory";
import { titleOf, useChats } from "@/stores/chats";
import { useAi, type AiMode, type ChatMessage, type ToolEvent } from "@/stores/ai";
import { ToolActivity } from "@/ui/ToolActivity";
import { PlanCard } from "@/ui/PlanCard";
import { isLastAnswer } from "@/lib/messageActions";
import { planOfTools } from "@/lib/plan";
import { AgentChanges } from "@/features/chat/AgentChanges";
import { Indicator, useIndicator } from "@/ui/Indicator";
import { type Attachment, type PermissionMode, type TokenUsage } from "@/api/ai";
import { addQueued, nextQueued, prioritizeQueued, removeQueued, type QueuedItem } from "@/lib/queue";
import { SubsessionBar } from "@/features/sessions/SubsessionBar";
import { appendHist, nextIndex, prevIndex } from "@/lib/inputHistory";
import { fs } from "@/api/fs";
import { codeIndexApi, type SymbolHit } from "@/api/codeIndex";
import { basename } from "@/lib/fsUtils";
import { AIDE_PATH_MIME, isFileDrag } from "@/lib/dnd";


function ThinkingBlock({ text }: { text: string }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="mb-2">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-[12px] text-ink-400 transition-colors hover:bg-white/[0.05] hover:text-ink-200"
      >
        <Brain size={13} className="shrink-0" />
        {t("chat.thinking")}
        <ChevronDown
          size={12}
          className={`shrink-0 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {expanded && (
        <div className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap border-l border-line-strong pl-3 text-[12px] leading-5 text-ink-500">
          {text}
        </div>
      )}
    </div>
  );
}

/** Small icon button of a message toolbar. */
function MsgAction({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} disabled={disabled} className="aide-icon-button size-6 disabled:opacity-40">
      {children}
    </button>
  );
}

/** Delete with a second click to confirm: deleting cannot be undone. */
function DeleteAction({ label, confirm, onDelete, disabled }: { label: string; confirm: string; onDelete: () => void; disabled?: boolean }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const id = window.setTimeout(() => setAsking(false), 4000);
    return () => window.clearTimeout(id);
  }, [asking]);
  if (asking) {
    return (
      <button type="button" onClick={onDelete} className="h-6 rounded-md bg-red-400/15 px-2 text-[11.5px] text-red-300 hover:bg-red-400/25">
        {confirm}
      </button>
    );
  }
  return (
    <MsgAction label={label} onClick={() => setAsking(true)} disabled={disabled}>
      <Trash2 size={13} />
    </MsgAction>
  );
}

/** A question of the person: copy, edit and ask again, delete. */
function UserMessage({ m, busy }: { m: ChatMessage; busy: boolean }) {
  const { lang } = useI18n();
  const ru = isRuLike(lang);
  const [editing, setEditing] = useState(false);
  const command = parseCommand(m.content);
  const shownText = displayText(m.content);
  // A command message is edited by its user text only; the instructions stay.
  const editable = command ? command.args : m.content;
  const [draft, setDraft] = useState(editable);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(shownText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };
  const save = () => {
    const text = draft.trim();
    if (!text) return;
    setEditing(false);
    void useAi.getState().editAndResend(m.id, command ? replaceArgs(m.content, text) : text);
  };
  const cancel = () => {
    setEditing(false);
    setDraft(editable);
  };
  const pill = command ? splitAtCommand(shownText, command.name) : null;
  return (
    <div className="aide-msg-user group flex justify-end">
      <div className="max-w-[85%]">
        <AttachmentsGrid atts={m.attachments ?? []} />
        {editing ? (
          <div className="rounded-[26px] bg-raised p-2">
            <textarea
              autoFocus
              value={draft}
              rows={Math.min(10, Math.max(2, draft.split("\n").length))}
              aria-label={ru ? rt("Изменить сообщение") : "Edit message"}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  save();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  cancel();
                }
              }}
              className="w-full resize-none bg-transparent px-2 py-1 text-[14px] leading-6 text-ink-50 outline-none"
            />
            <div className="flex items-center justify-end gap-1.5 pt-1">
              <span className="mr-auto pl-2 text-[11px] text-ink-600">{ru ? rt("Ответы ниже заменятся") : "Replies below will be replaced"}</span>
              <button type="button" onClick={cancel} className="h-7 rounded-lg px-2.5 text-[12.5px] text-ink-300 hover:bg-white/[0.07]">
                {ru ? rt("Отмена") : "Cancel"}
              </button>
              <button type="button" onClick={save} disabled={!draft.trim()} className="h-7 rounded-lg bg-ink-100 px-2.5 text-[12.5px] font-medium text-canvas hover:bg-white disabled:opacity-40">
                {ru ? rt("Отправить") : "Send"}
              </button>
            </div>
          </div>
        ) : (
          <div className="whitespace-pre-wrap rounded-[26px] bg-raised px-4 py-2.5 text-[14px] leading-6 text-ink-50">
            {pill ? (
              <>
                {pill[0]}
                <span className="rounded-md bg-sky-500/20 px-1.5 py-0.5 font-mono text-[13px] text-sky-300">{pill[1]}</span>
                {pill[2]}
              </>
            ) : (
              shownText
            )}
          </div>
        )}
        {!editing && (
          <div className="mt-1 flex justify-end gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            <MsgAction label={ru ? rt("Копировать") : "Copy"} onClick={copy}>
              {copied ? <Check size={13} className="text-emerald-300" /> : <Copy size={13} />}
            </MsgAction>
            <MsgAction
              label={ru ? rt("Изменить и отправить заново") : "Edit and send again"}
              onClick={() => {
                setDraft(editable);
                setEditing(true);
              }}
              disabled={busy}
            >
              <Pencil size={13} />
            </MsgAction>
            <RewindAction questionId={m.id} text={editable} ru={ru} busy={busy} />
            <MsgAction label={ru ? "Ответвить новый чат отсюда" : "Branch a new chat from here"} onClick={() => useChats.getState().forkChat(m.id)} disabled={busy}>
              <GitFork size={13} />
            </MsgAction>
            <DeleteAction label={ru ? rt("Удалить вопрос и ответы на него") : "Delete the question and its replies"} confirm={ru ? rt("Удалить?") : "Delete?"} onDelete={() => useAi.getState().removeMessage(m.id)} disabled={busy} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Back to the moment before this question: files are restored and the question returns to the input. */
function RewindAction({ questionId, text, ru, busy }: { questionId: string; text: string; ru: boolean; busy: boolean }) {
  const label = ru ? "Откатить сюда: чат и файлы" : "Rewind here: chat and files";
  const run = async () => {
    const plan = planFor(questionId);
    if (!plan) return;
    const question = [
      ru ? "Откатить чат и файлы к моменту до этого сообщения?" : "Rewind the chat and the files to before this message?",
      ru ? `Ответов с правками файлов, которые вернутся: ${plan.undo.length}. Ваши более поздние правки этих файлов тоже пропадут.` : `Answers whose file changes are restored: ${plan.undo.length}. Your later edits of those files are lost too.`,
      plan.lost > 0 ? (ru ? `Внимание: для ${plan.lost} ответов файлы вернуть нельзя (полностью или частично).` : `Warning: files of ${plan.lost} answers cannot be restored, fully or in part.`) : "",
      ru ? "Изменения, сделанные командами терминала, не откатываются." : "Changes made by terminal commands are not undone.",
    ];
    // The native dialog: inside Tauri window.confirm does not block, so its answer cannot be trusted.
    if (!(await confirmDialog(question.filter(Boolean).join("\n\n"), { title: "AIDE", kind: "warning" }))) return;
    void rewindTo(questionId).then((error) => {
      if (error) useAi.setState({ error });
      else window.dispatchEvent(new CustomEvent("aide-restore-input", { detail: text }));
    });
  };
  return (
    <MsgAction label={label} onClick={() => void run()} disabled={busy}>
      <History size={13} />
    </MsgAction>
  );
}

function AssistantMessage({
  content,
  thinking,
  error,
  errorText,
  tools,
  live,
  onRegenerate,
  onDelete,
}: {
  content: string;
  thinking?: string;
  error?: boolean;
  errorText?: string;
  tools?: ToolEvent[];
  live?: boolean;
  /** Ask again for a different answer (only for the last answer, when nothing is running). */
  onRegenerate?: () => void;
  onDelete?: () => void;
}) {
  const { t, lang } = useI18n();
  const ru = isRuLike(lang);
  const [copied, setCopied] = useState(false);

  const copy = () => {
    void navigator.clipboard.writeText(content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  if (error && !content) {
    const detail = errorText && errorText !== "canceled" ? errorText : "";
    return (
      <div title={detail} className="flex items-start gap-2 text-[13px] text-ink-300">
        <CircleAlert size={15} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0">
          <div className="font-medium text-ink-100">{t("chat.error")}</div>
          {detail && (
            <div className="mt-0.5 break-words text-ink-400">
              {detail.length > 400 ? `${detail.slice(0, 400)}…` : detail}
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="group relative text-[14px] leading-6 text-ink-100">
      {thinking && <ThinkingBlock text={thinking} />}
      {content && (
        <div className={live ? "aide-live-caret" : undefined}>
        {live ? <div className="whitespace-pre-wrap break-words">{content}</div> : <Markdown content={content} />}
        </div>
      )}
      {(() => {
        const plan = planOfTools(tools);
        return plan ? <PlanCard steps={plan} /> : null;
      })()}
      {tools && tools.length > 0 && <ToolActivity items={tools.filter((x) => x.tool !== "update_plan")} live={live} />}
      {content && !live && (
        <div className="mt-1 flex gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          <MsgAction label={t("chat.copyTitle")} onClick={copy}>
            {copied ? <Check key="ok" size={13} className="aide-icon-in text-emerald-300" /> : <Copy key="copy" size={13} />}
          </MsgAction>
          {onRegenerate && (
            <MsgAction label={ru ? rt("Ответить заново (файлы, изменённые агентом, останутся)") : "Answer again (files the agent changed stay changed)"} onClick={onRegenerate}>
              <RefreshCw size={13} />
            </MsgAction>
          )}
          {onDelete && <DeleteAction label={ru ? rt("Удалить ответ") : "Delete the reply"} confirm={ru ? rt("Удалить?") : "Delete?"} onDelete={onDelete} />}
        </div>
      )}
      {content && live && (
        <button
          title={t("chat.copyTitle")}
          aria-label={t("chat.copyTitle")}
          onClick={copy}
          className="aide-icon-button mt-1 size-6 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
        >
          {copied ? <Check key="ok" size={13} className="aide-icon-in text-emerald-300" /> : <Copy key="copy" size={13} />}
        </button>
      )}
    </div>
  );
}

/** "Tokens: 12,345 · in 11,000 (8,000 cached) · out 1,345" under a finished answer. */
function TokenLine({ usage, lang }: { usage: TokenUsage; lang: string }) {
  const nf = new Intl.NumberFormat(lang === "ru" || lang === "tg" ? "ru" : "en");
  const total = usage.input + usage.output;
  const T =
    lang === "tg"
      ? { head: "Токенҳо", inn: "вурудӣ", cached: "аз кэш", out: "баромад" }
      : lang === "ru"
        ? { head: "Токенов", inn: "вход", cached: "из кэша", out: "выход" }
        : { head: "Tokens", inn: "in", cached: "cached", out: "out" };
  return (
    <div className="aide-fade mt-1.5 pl-1 text-[11.5px] tabular-nums text-ink-500" title={`${nf.format(usage.input)} + ${nf.format(usage.output)}`}>
      {T.head}: <span className="text-ink-300">{nf.format(total)}</span> · {T.inn} {nf.format(usage.input)}
      {usage.cached > 0 ? ` (${T.cached} ${nf.format(usage.cached)})` : ""} · {T.out} {nf.format(usage.output)}
    </div>
  );
}

function AttachmentChip({
  att,
  onRemove,
}: {
  att: Attachment;
  onRemove?: () => void;
}) {
  const isImage = att.mime.startsWith("image/");
  return (
    <div className="aide-pop flex max-w-[200px] items-center gap-1.5 rounded-lg bg-white/[0.06] py-0.5 pl-1.5 pr-1">
      {isImage ? (
        <img
          src={`data:${att.mime};base64,${att.data}`}
          alt={att.name}
          className="size-5 shrink-0 rounded object-cover"
        />
      ) : (
        <FileText size={12} className="shrink-0 text-ink-400" />
      )}
      <span className="truncate text-[12px] text-ink-200">{att.name}</span>
      {onRemove && (
        <button
          aria-label="Remove"
          onClick={onRemove}
          className="shrink-0 rounded p-0.5 text-ink-500 hover:bg-white/[0.1] hover:text-ink-100"
        >
          <X size={11} />
        </button>
      )}
    </div>
  );
}

function AttachmentsGrid({ atts }: { atts: Attachment[] }) {
  if (!atts || atts.length === 0) return null;
  const images = atts.filter((a) => a.mime.startsWith("image/"));
  const files = atts.filter((a) => !a.mime.startsWith("image/"));
  return (
    <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
      {images.map((a, i) => (
        <img
          key={i}
          src={`data:${a.mime};base64,${a.data}`}
          alt={a.name}
          className="size-14 rounded-lg border border-line object-cover"
        />
      ))}
      {files.map((a, i) => (
        <AttachmentChip key={i} att={a} />
      ))}
    </div>
  );
}

/** "vibe": full-width agent workspace — no tab row, centered column, provider in the composer. */
export function ChatPanel({ variant = "panel", computerTab = false, studioTab = false }: { variant?: "panel" | "vibe"; computerTab?: boolean; studioTab?: boolean } = {}) {
  const vibe = variant === "vibe";
  const column = vibe ? "px-[max(1rem,calc((100%-820px)/2))]" : "px-4";
  const composerColumn = vibe ? "px-[max(0.5rem,calc((100%-836px)/2))]" : "px-2";
  const { t, lang } = useI18n();
  const {
    messages, streaming, streamingId, error, attachFile, hasKey, mode, model,
    providers, providerId, models, setMode, setProvider, setModel, plannerModel, setPlannerModel,
    permissionMode, setPermissionMode, autoCheck, setAutoCheck, attachments,
    addFiles, removeAttachment,
    send, retry, stop, clear, setAttachFile,
  } = useAi();

  // After /compact the earlier messages stay on screen but out of the request: they can be folded away.
  const [showOlder, setShowOlder] = useState(false);
  const summaryAt = (() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].summary) return i;
    return -1;
  })();
  const olderCount = summaryAt > 0 ? summaryAt : 0;
  const shown = olderCount > 0 && !showOlder ? messages.slice(summaryAt) : messages;
  const [input, setInput] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [attachNote, setAttachNote] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  // The "Computer" tab of the right panel is this same chat locked to computer mode; the "Agent" tab never stays in it.
  useEffect(() => {
    if (computerTab) {
      if (hasComputerConsent()) {
        if (useAi.getState().mode !== "computer") useAi.getState().setMode("computer");
      } else setConsentOpen(true);
    } else if (studioTab) {
      if (useAi.getState().mode !== "studio") useAi.getState().setMode("studio");
    } else if (useAi.getState().mode === "computer" || useAi.getState().mode === "studio") {
      useAi.getState().setMode("agent");
    }
  }, [computerTab, studioTab, variant]);
  // ArrowUp/ArrowDown history of the input: sent messages, plus the draft that was there
  // before browsing started (so walking down past the newest restores what you typed).
  const [hist, setHist] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState<number | null>(null);
  const [histDraft, setHistDraft] = useState("");
  const ru = isRuLike(lang);

  // After a rewind the question comes back into the input, to be changed and sent again.
  useEffect(() => {
    const restore = (e: Event) => {
      setInput(String((e as CustomEvent).detail ?? ""));
      inputRef.current?.focus();
    };
    window.addEventListener("aide-restore-input", restore);
    return () => window.removeEventListener("aide-restore-input", restore);
  }, []);

  useEffect(() => {
    if (!attachNote) return;
    const id = window.setTimeout(() => setAttachNote(null), 9000);
    return () => window.clearTimeout(id);
  }, [attachNote]);

  // A drag that ends outside the panel (or is cancelled) must not leave the drop overlay on screen.
  useEffect(() => {
    const reset = () => {
      dragDepth.current = 0;
      setDragging(false);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, []);

  /** Attaches files (picked, dropped or pasted) and says which ones did not fit and why. */
  const attach = async (files: File[]) => {
    if (files.length === 0) return;
    const { skipped } = await addFiles(files);
    if (skipped.length === 0) {
      setAttachNote(null);
      return;
    }
    const why = (r: string) =>
      r === "count"
        ? ru ? rt("не больше 20 файлов за раз") : "20 files at most"
        : ru ? rt("не читается (папку прикрепить нельзя)") : "cannot be read (folders are not supported)";
    const list = skipped.slice(0, 4).map((x) => `${x.name} — ${why(x.reason)}`).join("; ");
    setAttachNote((ru ? rt("Не прикреплено: ") : "Not attached: ") + list + (skipped.length > 4 ? ` (+${skipped.length - 4})` : ""));
  };

  /** A file dragged from the project tree: read through the workspace (no access outside the project). */
  const attachProjectFile = async (path: string) => {
    try {
      const text = await fs.readFile(path);
      await attach([new File([text], basename(path), { type: "text/plain" })]);
    } catch (e) {
      setAttachNote((ru ? rt("Не удалось прочитать файл: ") : "Could not read the file: ") + String(e).slice(0, 200));
    }
  };

  /** "@symbol": attach the definition neighbourhood from the code index as a text file. */
  const attachSymbol = async (hit: { name: string; path: string; line: number }) => {
    if (!root) return;
    try {
      const text = await fs.readFile(joinPath(root, hit.path));
      const lines = text.split("\n");
      const start = Math.max(0, hit.line - 1);
      const snippet = lines.slice(start, start + 45).join("\n");
      await attach([new File([`// ${hit.path}:${hit.line} ${hit.name}\n${snippet}`], `${hit.name}@${basename(hit.path)}`, { type: "text/plain" })]);
    } catch (e) {
      setAttachNote((ru ? "Не удалось прочитать символ: " : "Could not read symbol: ") + String(e).slice(0, 200));
    }
  };

  const onDragEnter = (e: ReactDragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    dragDepth.current += 1;
    if (!dragging) setDragging(true);
  };
  const onDragOver = (e: ReactDragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const onDragLeave = (e: ReactDragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (e: ReactDragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const path = e.dataTransfer.getData(AIDE_PATH_MIME);
    if (path) void attachProjectFile(path);
    else void attach(Array.from(e.dataTransfer.files));
  };
  const modeIndicator = useIndicator(mode);

  const PERMISSIONS: { id: PermissionMode; label: string }[] = [
    { id: "ask", label: t("permission.ask") },
    { id: "auto", label: t("permission.auto") },
    { id: "full", label: t("permission.full") },
  ];


  const MODES: { id: AiMode; label: string; icon: typeof Sparkles; active: string }[] = [
    { id: "chat", label: t("chat.modeChat"), icon: Sparkles, active: "border-transparent bg-white/10 text-ink-50" },
    { id: "plan", label: t("chat.modePlan"), icon: Brain, active: "border-transparent bg-white/10 text-ink-50" },
    { id: "agent", label: t("chat.modeAgent"), icon: FolderCode, active: "border-transparent bg-white/10 text-ink-50" },
    { id: "computer", label: ru ? rt("Компьютер") : "Computer", icon: Monitor, active: "border-transparent bg-white/10 text-ink-50" },
    { id: "studio", label: ru ? rt("Студия 3D") : "3D Studio", icon: CubeIcon, active: "border-transparent bg-white/10 text-ink-50" },
  ];

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  useEffect(() => { inputRef.current?.focus(); }, []);

  useEffect(() => {
    const textarea = inputRef.current;
    if (!textarea) return;
    // Measure the new height, then let the box grow / shrink to it smoothly.
    const from = textarea.offsetHeight;
    textarea.style.transition = "none";
    textarea.style.height = "auto";
    const to = Math.min(textarea.scrollHeight, 240);
    textarea.style.height = `${from}px`;
    void textarea.offsetHeight;
    textarea.style.transition = "";
    textarea.style.height = `${to}px`;
  }, [input]);

  // Messages written while the agent works wait and are sent when it finishes.
  // They stay visible as a numbered list («В очереди N») above the input: the arrow sends that one right away
  // (it stops the running agent first), pencil edits, trash removes, chevron folds.
  const [queued, setQueued] = useState<QueuedItem[]>([]);
  const [queuedOpen, setQueuedOpen] = useState(true);
  useEffect(() => {
    if (!streaming && queued.length > 0) {
      const nxt = nextQueued(queued);
      if (nxt) {
        setQueued(nxt.rest);
        void send(nxt.first.text);
      }
    }
  }, [streaming, queued, send]);

  const queueText = (text: string) => {
    setQueued((q) => addQueued(q, text));
    setQueuedOpen(true);
  };

  // ── "/" commands ──
  const root = useWorkspace((s) => s.root);
  const [projectCmds, setProjectCmds] = useState<SlashItem[]>([]);
  const [slashIdx, setSlashIdx] = useState(0);
  const [slashOff, setSlashOff] = useState<string | null>(null);
  const slashActive = input.startsWith("/") && !/s/.test(input);
  useEffect(() => {
    if (!slashActive) return;
    let live = true;
    void Promise.all([loadProjectCommands(), loadAgents()]).then(([c, roles]) => live && setProjectCmds([...c, ...roleCommands(roles)]));
    return () => { live = false; };
  }, [slashActive, root]);
  const skills = useSkills((x) => x.skills);
  const BUILTIN_NAMES = ["new", "clear", "chat", "plan", "agent", "compact", "scenario", "explain", "bugs", "tests", "review", "commit", "init", "goal", "budget", "critic", "swarm", "cost", "doctor"];
  const slashItems: SlashItem[] = [
    { name: "new", desc: ru ? rt("Новый чат") : "New chat", source: "builtin", action: "new" },
    { name: "clear", desc: ru ? rt("Очистить этот чат") : "Clear this chat", source: "builtin", action: "clear" },
    { name: "chat", desc: ru ? rt("Режим: вопросы без изменений") : "Mode: ask only", source: "builtin", action: "chat" },
    { name: "plan", desc: ru ? rt("Режим: план без изменений файлов") : "Mode: plan, no file changes", source: "builtin", action: "plan" },
    { name: "agent", desc: ru ? rt("Режим: агент сам правит проект") : "Mode: the agent edits the project", source: "builtin", action: "agent" },
    { name: "compact", desc: ru ? rt("Сжать переписку в резюме и освободить контекст") : "Compact the conversation into a summary", source: "builtin", action: "compact" },
    {
      name: "scenario",
      desc: ru ? rt("Пройти сценарий и дать отчёт: /scenario что проверить") : "Walk through a scenario and report: /scenario what to check",
      source: "builtin",
      needsArgs: true,
    },
    { name: "explain", desc: t("chat.suggestExplain"), source: "builtin", prompt: t("chat.suggestExplain") },
    { name: "bugs", desc: t("chat.suggestBugs"), source: "builtin", prompt: t("chat.suggestBugs") },
    { name: "tests", desc: t("chat.suggestTests"), source: "builtin", prompt: t("chat.suggestTests") },
    { name: "review", desc: ru ? "Проверить незакоммиченные изменения" : "Review uncommitted changes", source: "builtin", prompt: REVIEW_PROMPT, asAgent: true },
    { name: "commit", desc: ru ? "Коммит с сообщением — после вашего согласия" : "Commit, after you approve the message", source: "builtin", prompt: COMMIT_PROMPT, asAgent: true },
    { name: "init", desc: ru ? "Изучить проект и составить AGENTS.md" : "Study the project and write AGENTS.md", source: "builtin", prompt: INIT_PROMPT, asAgent: true },
    { name: "spec", desc: ru ? "Спецификация перед кодом: требования, дизайн, задачи — после вашего одобрения: /spec задача" : "Spec before code: requirements, design, tasks, after your approval: /spec task", source: "builtin", prompt: SPEC_PROMPT, asAgent: true, needsArgs: true },
    { name: "deploy", desc: ru ? "Собрать и опубликовать проект — только после вашего подтверждения" : "Build and publish the project, only after you confirm", source: "builtin", prompt: DEPLOY_PROMPT, asAgent: true },
    { name: "pr-review", desc: ru ? "Проверить pull request: /pr-review номер или ссылка" : "Review a pull request: /pr-review number or link", source: "builtin", prompt: PR_REVIEW_PROMPT, asAgent: true },
    { name: "from-image", desc: ru ? "Воссоздать интерфейс по приложенной картинке: /from-image пожелания" : "Rebuild an interface from the attached image: /from-image notes", source: "builtin", prompt: FROM_IMAGE_PROMPT, asAgent: true },
    { name: "goal", desc: ru ? "Работать до цели: /goal что должно получиться" : "Work until a goal: /goal what must be true", source: "builtin", needsArgs: true },
    { name: "budget", desc: ru ? "Лимит токенов на задачу: /budget 200k (0 — выкл.)" : "Token budget per task: /budget 200k (0 = off)", source: "builtin", needsArgs: true },
    { name: "critic", desc: ru ? "Автопроверка-ревью после правок агента (вкл/выкл)" : "Auto-review after agent edits (toggle)", source: "builtin" },
    {
      name: "swarm",
      desc: ru ? "Рой подсессий: несколько подходов, выбрать лучший: /swarm задача" : "Subsession swarm: several approaches, pick the best: /swarm task",
      source: "builtin",
      needsArgs: true,
      asAgent: true,
      prompt:
        "Задача: $ARGUMENTS\n\nРаботай роем в изолированных подсессиях: 1) update_plan — разбей задачу на 2-3 независимых подхода. 2) Запусти 2-3 подсессии инструментом sessions (start_sub, isolate=true), каждому дай полное самодостаточное задание и критерии приёмки. 3) Дождись отчётов (check_sub), сравни их: попроси у каждого список изменённых файлов и вывод тестов (run_tests/get_diagnostics в своей копии). 4) Выбери лучший по критериям: тесты проходят > меньше изменений > проще. 5) Перенеси результат победителя в основной проект, запусти проверки. 6) Итог: что выбрал и почему, что отбросил. Если подсессии недоступны — реши задачу сам и честно скажи об этом.",
    },
    { name: "cost", desc: ru ? "Расход токенов и денег по чатам" : "Tokens and cost by chat", source: "builtin" },
    { name: "doctor", desc: ru ? "Проверить, всё ли настроено" : "Check the setup", source: "builtin" },
    ...projectCmds.filter((c) => !BUILTIN_NAMES.includes(c.name)),
  ];
  slashItems.push(...skillCommands(skills, new Set(slashItems.map((c) => c.name))));
  const slashQuery = /^\/([^\s/]*)$/.exec(input)?.[1];
  const slashRows = slashQuery !== undefined && slashOff !== input ? filterItems(slashItems, slashQuery) : [];
  const slashOpen = slashRows.length > 0;
  const typedName = commandInside(input, slashItems.map((c) => c.name));
  // Built-in commands work only at the start of a message; skills and project commands anywhere.
  const typed = typedName ? splitAtCommand(input, typedName) : null;
  const highlight = typed && (typed[0] === "" || slashItems.some((c) => c.name === typedName && c.source !== "builtin")) ? typed : null;
  const mirrorRef = useRef<HTMLDivElement>(null);
  const runSlash = (item: SlashItem, args: string) => {
    if (item.action === "new") useChats.getState().newChat();
    else if (item.action === "clear") clear();
    else if (item.action === "compact") void useAi.getState().compact();
    else if (item.action) setMode(item.action);
    else if (item.name === "scenario" && item.source === "builtin") {
      const scenario = cleanScenario(args);
      if (!scenario) {
        // Nothing to walk through yet: wait for the scenario text.
        setInput("/scenario ");
        inputRef.current?.focus();
        return;
      }
      const text = wrapCommand("scenario", args, scenarioPrompt(scenario, mode));
      if (streaming) queueText(text);
      else void send(text);
    } else if (item.name === "goal" && item.source === "builtin") {
      const goal = parseGoalArgs(args);
      if (goal.kind === "clear") clearGoal();
      else if (goal.kind === "status") {
        // Nothing to set: wait for the text (an active goal is shown above the input).
        setInput("/goal ");
        inputRef.current?.focus();
        return;
      } else if (computerTab || studioTab || streaming) {
        setAttachNote(
          streaming
            ? ru ? "Дождитесь конца ответа и задайте цель" : "Wait for the answer to finish, then set the goal"
            : ru ? "Эта команда работает на вкладке «Агент»" : "This command works on the Agent tab",
        );
        return;
      } else startGoal(goal.goal);
    } else if (item.name === "budget" && item.source === "builtin") {
      const raw = args.trim().toLowerCase();
      const mult = raw.endsWith("k") ? 1000 : 1;
      const n = Number(raw.replace(/k$/, ""));
      if (!raw || !Number.isFinite(n) || n < 0) {
        setInput("/budget ");
        inputRef.current?.focus();
        return;
      }
      const val = Math.round(n * mult);
      useAi.getState().setTokenBudget(val);
      setAttachNote(val === 0 ? (ru ? "Бюджет токенов выключен" : "Token budget off") : ru ? `Бюджет токенов на задачу: ${val.toLocaleString()}` : `Token budget per task: ${val.toLocaleString()}`);
    } else if (item.name === "critic" && item.source === "builtin") {
      const next = !useAi.getState().autoCritic;
      useAi.getState().setAutoCritic(next);
      setAttachNote(
        next
          ? ru ? "Автопроверка-ревью включена: после правок агент сам проверит результат коротким запросом" : "Auto-review on: after edits the agent reviews its own result with one short call"
          : ru ? "Автопроверка-ревью выключена" : "Auto-review off",
      );
    } else if (item.name === "cost" && item.source === "builtin") {
      showCost(ru);
    } else if (item.name === "doctor" && item.source === "builtin") {
      void runDoctor(ru);
    } else if (item.prompt) {
      if (item.asAgent) {
        // The Computer and 3D tabs are locked to their own mode, which has no project terminal.
        if (computerTab || studioTab) {
          setAttachNote(ru ? "Эта команда работает на вкладке «Агент»" : "This command works on the Agent tab");
          setInput("");
          return;
        }
        setMode("agent");
      }
      const text = wrapCommand(item.name, args, item.prompt);
      if (streaming) queueText(text);
      else void send(text);
    }
    setInput("");
    setHistIdx(null);
  };
  const pickSlash = (i: number) => {
    const row = slashRows[i];
    if (!row) return;
    // Commands that need no text run right away; templates wait for arguments (Enter again sends).
    if (row.item.action || (row.item.source === "builtin" && !row.item.needsArgs)) runSlash(row.item, "");
    else {
      setInput("/" + row.item.name + " ");
      inputRef.current?.focus();
    }
  };

  // "@file": the list opens while a mention is being typed.
  const [caret, setCaret] = useState(0);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionOff, setMentionOff] = useState<string | null>(null);
  const [projectEntries, setProjectEntries] = useState<ProjectEntry[]>([]);
  const [symbolHits, setSymbolHits] = useState<SymbolHit[]>([]);
  const mention = mentionAt(input, caret);
  const mentionActive = mention !== null;
  useEffect(() => {
    if (!mentionActive || !root) return;
    let live = true;
    void listProject(root).then((list) => live && setProjectEntries(list));
    return () => {
      live = false;
    };
  }, [mentionActive, root]);
  const mentionQuery = mention?.query ?? "";
  useEffect(() => {
    if (!mentionActive || !root || mentionQuery.length < 2 || mentionQuery.includes("/") || mentionQuery.includes(".")) {
      setSymbolHits([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void codeIndexApi
        .symbols(mentionQuery, 6)
        .then((hits) => live && setSymbolHits(hits ?? []))
        .catch(() => live && setSymbolHits([]));
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [mentionActive, root, mentionQuery]);
  const fileMentionRows = mention && root && mentionOff !== input ? matchEntries(projectEntries, mention.query) : [];
  const mentionRows: ProjectEntry[] = [
    ...fileMentionRows,
    ...symbolHits.map((s) => ({
      path: `ƒ ${s.name} — ${s.path}:${s.line}`,
      isDir: false,
      symbol: { name: s.name, path: s.path, line: s.line },
    })),
  ];
  const mentionOpen = mentionRows.length > 0;
  const pickMention = (i: number) => {
    const row = mentionRows[i];
    if (!row || !mention || !root) return;
    if (row.symbol) {
      const next = insertMention(input, mention, `symbol:${row.symbol.name}`);
      setInput(next.text);
      setCaret(next.caret);
      setMentionIdx(0);
      requestAnimationFrame(() => inputRef.current?.setSelectionRange(next.caret, next.caret));
      void attachSymbol(row.symbol);
      return;
    }
    const next = insertMention(input, mention, row.path);
    setInput(next.text);
    setCaret(next.caret);
    setMentionIdx(0);
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(next.caret, next.caret));
    if (row.isDir) return; // the agent reads a folder itself
    if (isSecretPath(row.path)) {
      setAttachNote(ru ? "Файл похож на хранилище секретов: его содержимое не прикреплено" : "This file looks like it holds secrets: its content was not attached");
    } else void attachProjectFile(joinPath(root, row.path));
  };

  const submit = () => {
    const text = input.trim();
    if (!text) return;
    const m = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(text);
    const cmd = m ? slashItems.find((c) => c.name === m[1]) : undefined;
    if (m && cmd) {
      runSlash(cmd, (m[2] ?? "").trim());
      return;
    }
    // "…сделай это /brag": a skill or a project command written inside the message applies to the whole message.
    const inside = commandInside(text, slashItems.filter((c) => c.source !== "builtin").map((c) => c.name));
    const used = slashItems.find((c) => c.name === inside && c.source !== "builtin");
    if (used?.prompt) {
      setHist((h) => appendHist(h, text));
      setInput("");
      setHistIdx(null);
      const wrapped = wrapCommand(used.name, text, used.prompt);
      if (streaming) queueText(wrapped);
      else void send(wrapped);
      return;
    }
    setInput("");
    setHist((h) => appendHist(h, text));
    setHistIdx(null);
    if (streaming) queueText(text);
    else void send(text);
  };

  return (
    <div
      className="relative flex h-full flex-col bg-transparent"
      data-dropzone
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* Tab row */}
      {!vibe && (
      <div className="flex h-10 shrink-0 items-center justify-end gap-2 px-2">
        <div className="flex min-w-0 items-center gap-1">
          <Select
            title={t("settings.provider")}
            value={providerId}
            onChange={setProvider}
            options={providers.map((p) => ({ value: p.id, label: p.name }))}
            className="max-w-[160px] text-[13px] text-ink-300"
            menuMinWidth={200}
          />
          <ChatCost ru={ru} />
          <SpendToday ru={ru} />
          {messages.length > 0 && <ExportButton ru={ru} />}
          <SessionButtons />
          {messages.length > 0 && (
            <button
              title={t("chat.clearChat")}
              aria-label={t("chat.clearChat")}
              onClick={clear}
              className="aide-icon-button size-8"
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </div>
      )}

      {/* Messages */}
      <div ref={listRef} className={"aide-scroll min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden py-3 " + column}>
        {messages.length === 0 && !error && (
          <div className="aide-stagger relative flex h-full flex-col items-center justify-center gap-4 overflow-hidden px-4">
            <div aria-hidden className="aide-ambient" />
            <div aria-hidden className="aide-float relative flex size-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-teal-200 shadow-[0_10px_40px_-10px_rgba(94,234,212,0.45)]">
              <Sparkles size={20} />
            </div>
            <div className="relative text-center">
              <div className="aide-display text-[22px] text-ink-100">{t("chat.emptyTitle")}</div>
              <div className="mt-0.5 text-[13px] text-ink-500">{t("chat.emptySubtitle")}</div>
            </div>
            {hasKey && model && (
              <div className="aide-stagger relative flex w-full max-w-xs flex-col gap-1">
                {[t("chat.suggestExplain"), t("chat.suggestBugs"), t("chat.suggestTests")].map((s) => (
                  <button
                    key={s}
                    onClick={() => {
                      setInput(s);
                      inputRef.current?.focus();
                    }}
                    className="aide-lift rounded-lg border border-transparent px-3 py-1.5 text-left text-[13px] text-ink-300 hover:border-white/10 hover:bg-white/[0.05] hover:text-ink-50"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {olderCount > 0 && (
          <div className="flex justify-center">
            <button
              onClick={() => setShowOlder((v) => !v)}
              className="rounded-full border border-line/60 px-3 py-1 text-[11.5px] text-ink-500 transition-colors hover:border-teal-300/30 hover:text-ink-200"
            >
              {showOlder ? t("chat.hideOlder") : t("chat.showOlder", { n: String(olderCount) })}
            </button>
          </div>
        )}

        {shown.map((m) =>
          m.role === "user" ? (
            <UserMessage key={m.id} m={m} busy={streaming} />
          ) : (
            <div key={m.id} className="aide-msg-ai flex justify-start">
              <div className="min-w-0 max-w-[95%] flex-1">
                {m.summary && (
                  <div className="mb-1.5 flex items-center gap-1.5 pl-1 text-[11px] text-ink-600">
                    <Archive size={11} />
                    <span>{t("chat.compactSummary")}</span>
                    <div className="h-px flex-1 bg-ink-800/40" />
                  </div>
                )}
                {m.tools && m.tools.length > 0 && (
                  <div className="mb-1.5 flex items-center gap-1.5 pl-1 text-[11px] text-ink-600">
                    <div className="h-px flex-1 bg-ink-800/40" />
                    <span>{mode === "agent" ? t("chat.modeAgent") : mode === "plan" ? t("chat.modePlan") : mode === "computer" ? (ru ? rt("Компьютер") : "Computer") : mode === "studio" ? (ru ? rt("Студия 3D") : "3D Studio") : t("chat.modeChat")}</span>
                    {m.iterations !== undefined && (
                      <span className="text-ink-700">· {t("chat.iteration")} {m.iterations + 1}</span>
                    )}
                    <div className="h-px flex-1 bg-ink-800/40" />
                  </div>
                )}
                <AssistantMessage
                  content={m.content}
                  thinking={m.thinking}
                  error={m.error}
                  errorText={m.errorText}
                  tools={m.tools}
                  live={m.id === streamingId && streaming}
                  onRegenerate={!streaming && !m.summary && isLastAnswer(messages, m.id) ? () => void useAi.getState().regenerate(m.id) : undefined}
                  onDelete={!streaming ? () => useAi.getState().removeMessage(m.id) : undefined}
                />
                <AgentChanges requestId={m.id} />
                {m.usage && !(m.id === streamingId && streaming) && <TokenLine usage={m.usage} lang={lang} />}
                <AnswerStats message={m} ru={ru} live={m.id === streamingId && streaming} />
                {m.id === streamingId && streaming && (
                  <div className="mt-1.5 flex items-center gap-1.5 pl-1 text-[11px] text-ink-500">
                    <div className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-400 opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-brand-500" />
                    </div>
                    <span className="aide-fade">
                      {(m.retryStatus
                        ? `${t("common.retry")} ${m.retryStatus.attempt}/${m.retryStatus.max}`
                        : m.tools && m.tools.length > 0
                        ? `${t("chat.iteration")} ${(m.tools[m.tools.length - 1]?.iteration ?? 0) + 1}`
                        : m.thinking && !m.content
                          ? t("chat.thinkingDots")
                          : t("chat.generating")
                      ).replace(/[.…]+$/, "")}
                    </span>
                    <span className="aide-dots" aria-hidden>
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                )}
              </div>
            </div>
          ),
        )}

        {error && !streaming && (
          <div className="aide-shake rounded-[28px] border border-line bg-raised p-4">
            <div className="flex items-start gap-2.5">
              <CircleAlert size={16} className="mt-0.5 shrink-0 text-accent" />
              <div className="max-h-40 min-w-0 flex-1 overflow-auto break-words text-[13px] leading-5 text-ink-300">
                {error}
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <button
                onClick={() => void retry()}
                className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-canvas transition-[filter] hover:brightness-110"
              >
                <RefreshCw size={13} />
                {t("common.retry")}
              </button>
              <button
                onClick={() => { void navigator.clipboard.writeText(error); }}
                className="flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-3 py-1.5 text-[13px] text-ink-100 transition-colors hover:bg-white/[0.1]"
              >
                <Copy size={13} />
                {t("chat.copyError")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Prompt input */}
      <div className={"relative shrink-0 pb-3 pt-1 " + composerColumn}>
        <SubsessionBar />
        <ReportPanel ru={ru} />
        <BackgroundBar ru={ru} />
        <GoalBar ru={ru} />
        {mentionOpen && <MentionMenu rows={mentionRows} index={Math.min(mentionIdx, mentionRows.length - 1)} onPick={pickMention} onHover={setMentionIdx} />}
        {slashOpen && <SlashMenu rows={slashRows} index={Math.min(slashIdx, slashRows.length - 1)} onPick={pickSlash} onHover={setSlashIdx} />}
        {queued.length > 0 && (
          <div className="aide-pop mb-2 overflow-hidden rounded-[20px] border border-line-strong bg-raised">
            <button
              onClick={() => setQueuedOpen((v) => !v)}
              aria-expanded={queuedOpen}
              className="flex h-9 w-full items-center gap-2 px-3 text-[12.5px] text-ink-300 hover:bg-white/[0.03]"
            >
              <Clock size={13} className="shrink-0 text-accent" />
              <span className="font-semibold text-ink-100">{ru ? rt("В очереди") : "Queue"}</span>
              <span className="flex size-5 items-center justify-center rounded-full bg-white/[0.08] text-[11px] text-ink-200">
                {queued.length}
              </span>
              <span className="truncate text-ink-500">
                {ru ? rt("Отправится, когда агент закончит") : "Will be sent when the agent finishes"}
              </span>
              <ChevronDown size={14} className={`ml-auto shrink-0 transition-transform ${queuedOpen ? "rotate-180" : ""}`} />
            </button>
            {queuedOpen && (
              <div className="aide-scroll max-h-40 overflow-y-auto border-t border-line/60">
                {queued.map((item, idx) => (
                  <div key={item.id} className="group flex items-center gap-2 border-b border-line/40 px-3 py-2 last:border-b-0">
                    <span className="size-5 shrink-0 rounded-md bg-white/[0.06] text-center text-[11px] leading-5 text-ink-400">
                      {idx + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] text-ink-100">{item.text}</span>
                    <button
                      title={ru ? rt("Отправить сейчас: прервать агента и отправить это сообщение") : "Send now: stop the agent and send this message"}
                      aria-label={ru ? rt("Отправить сейчас") : "Send now"}
                      onClick={() => {
                        if (streaming) {
                          // Forced send: the message goes to the front of the queue and the running work is stopped
                          // (the answer so far stays); the queue effect then sends the first message right away.
                          setQueued((q) => prioritizeQueued(q, item.id));
                          stop();
                          return;
                        }
                        setQueued((q) => removeQueued(q, item.id));
                        void send(item.text);
                      }}
                      className="aide-icon-button size-7 shrink-0"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      title={ru ? rt("Редактировать") : "Edit"}
                      aria-label={ru ? rt("Редактировать") : "Edit"}
                      onClick={() => {
                        setInput(item.text);
                        setQueued((q) => removeQueued(q, item.id));
                        inputRef.current?.focus();
                      }}
                      className="aide-icon-button size-7 shrink-0"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      title={ru ? rt("Удалить") : "Delete"}
                      aria-label={ru ? rt("Удалить") : "Delete"}
                      onClick={() => setQueued((q) => removeQueued(q, item.id))}
                      className="aide-icon-button size-7 shrink-0"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div
          className="aide-composer aide-rise rounded-[30px] border border-line-strong bg-raised px-2 pb-2 pt-1.5 shadow-[0_2px_12px_rgba(0,0,0,0.25)]"
          data-busy={streaming}
          data-drag={dragging}
        >
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-1.5 pt-1.5">
              {attachments.map((a, i) => (
                <AttachmentChip key={i} att={a} onRemove={() => removeAttachment(i)} />
              ))}
            </div>
          )}
          <div className="relative">
          {highlight && (
            // The same text and metrics as the textarea, invisible except for the box behind the command.
            <div ref={mirrorRef} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words px-2.5 py-2.5 text-[14.5px] leading-6 text-transparent">
              {highlight[0]}
              <span className="rounded-md bg-sky-500/30 shadow-[0_0_0_2px_rgba(14,165,233,0.3)]">{highlight[1]}</span>
              {highlight[2]}
            </div>
          )}
          <textarea
            ref={inputRef}
            value={input}
            rows={1}
            placeholder={
              hasKey
                ? streaming
                  ? isRuLike(lang)
                    ? rt("Следующее сообщение — отправится, когда агент закончит")
                    : "Next message — sent when the agent finishes"
                  : mode === "computer"
                  ? (ru ? rt("Что сделать на компьютере? Например: проверь бота в Telegram") : "What should I do on the computer? For example: test the Telegram bot")
                  : mode === "studio"
                  ? (ru ? rt("Что сделать в 3D? Например: собери в Blender уютную комнату и покажи рендер") : "What should I build in 3D? For example: model a cozy room in Blender and show a render")
                  : mode === "agent"
                  ? t("chat.placeholderAgent")
                  : mode === "plan"
                    ? t("chat.placeholderPlan")
                    : t("chat.placeholderChat")
                : t("chat.placeholderNoKey")
            }
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onChange={(e) => {
              setInput(e.target.value);
              setCaret(e.target.selectionStart ?? 0);
              setMentionIdx(0);
              setSlashIdx(0);
              if (histIdx !== null) setHistIdx(null);
            }}
            onPaste={(e) => {
              // Screenshots and files copied in Explorer arrive as clipboard files.
              const files = Array.from(e.clipboardData?.files ?? []);
              if (files.length > 0) {
                e.preventDefault();
                void attach(files);
              }
            }}
            onKeyDown={(e) => {
              // The mention list takes the arrows, Enter, Tab and Esc while it is open.
              if (mentionOpen) {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setMentionIdx((i) => (i + (e.key === "ArrowDown" ? 1 : mentionRows.length - 1)) % mentionRows.length);
                  return;
                }
                if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                  e.preventDefault();
                  pickMention(Math.min(mentionIdx, mentionRows.length - 1));
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setMentionOff(input);
                  return;
                }
              }
              // ArrowUp/ArrowDown recall previous messages (like a terminal).
              // Only when the cursor is on the first / last line, so multi-line
              // editing still moves within the text.
              if (e.key === "ArrowUp" && !e.shiftKey && !e.altKey) {
                const pos = e.currentTarget.selectionStart ?? 0;
                const before = e.currentTarget.value.slice(0, pos);
                if (!before.includes("\n")) {
                  const next = prevIndex(hist, histIdx);
                  if (next !== null) {
                    e.preventDefault();
                    if (histIdx === null) setHistDraft(input);
                    setHistIdx(next);
                    setInput(hist[next]);
                  }
                }
              }
              if (e.key === "ArrowDown" && !e.shiftKey && !e.altKey) {
                const pos = e.currentTarget.selectionStart ?? 0;
                const after = e.currentTarget.value.slice(pos);
                if (!after.includes("\n")) {
                  const next = nextIndex(hist, histIdx);
                  if (next !== null) {
                    e.preventDefault();
                    setHistIdx(next);
                    setInput(hist[next]);
                  } else if (histIdx !== null) {
                    e.preventDefault();
                    setHistIdx(null);
                    setInput(histDraft);
                  }
                }
              }
              if (slashOpen) {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashIdx((i) => (i + (e.key === "ArrowDown" ? 1 : slashRows.length - 1)) % slashRows.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  pickSlash(Math.min(slashIdx, slashRows.length - 1));
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSlashOff(input);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            className="relative block max-h-56 min-h-11 w-full resize-none overflow-y-auto bg-transparent px-2.5 py-2.5 text-[14.5px] leading-6 text-ink-100 placeholder:text-ink-500 focus:outline-none"
            onScroll={(e) => {
              if (mirrorRef.current) mirrorRef.current.scrollTop = e.currentTarget.scrollTop;
            }}
          />
          </div>
          <div className="flex items-center gap-1 px-0.5 pt-0.5">
            <button
              onClick={() => fileInputRef.current?.click()}
              title={t("chat.attachFiles")}
              aria-label={t("chat.attachFiles")}
              className="aide-icon-button size-8 rounded-full"
              aria-pressed={attachments.length > 0}
            >
              <Paperclip size={16} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length > 0) void attach(files);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              title={attachFile ? t("chat.detachFile") : t("chat.attachFile")}
              aria-label={attachFile ? t("chat.detachFile") : t("chat.attachFile")}
              aria-pressed={attachFile}
              onClick={() => setAttachFile(!attachFile)}
              className="aide-icon-button size-8 rounded-full aria-pressed:bg-white/[0.08] aria-pressed:text-ink-50"
            >
              <FileText size={16} />
            </button>
            <div ref={modeIndicator.ref} role="group" className="relative isolate ml-1 flex min-w-0 items-center gap-0.5 rounded-full bg-white/[0.04] p-0.5">
              <Indicator box={modeIndicator.box} radius={999} />
              {MODES.filter((m) => (computerTab ? m.id === "computer" : studioTab ? m.id === "studio" : m.id !== "computer" && m.id !== "studio")).map((item) => {
                const Icon = item.icon;
                const selected = mode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.label}
                    aria-label={item.label}
                    aria-pressed={selected}
                    onClick={() => (item.id === "computer" && !hasComputerConsent() ? setConsentOpen(true) : setMode(item.id))}
                    className={
                      "flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-full text-[12.5px] font-medium transition-colors " +
                      (selected ? "px-2.5 text-ink-50" : "w-7 text-ink-500 hover:text-ink-200")
                    }
                  >
                    <Icon size={14} className={"transition-transform duration-300 " + (selected ? "rotate-[-8deg] scale-110" : "")} />
                    {selected && <span key={item.id} className="aide-slide-in truncate">{item.label}</span>}
                  </button>
                );
              })}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <VoiceButton
                lang={lang}
                onText={(text) => {
                  setInput((value) => (value.trim() ? `${value.trimEnd()} ${text}` : text));
                  inputRef.current?.focus();
                }}
                onProblem={setAttachNote}
              />
              {streaming ? (
                <button
                  onClick={stop}
                  title={t("chat.stop")}
                  aria-label={t("chat.stop")}
                  className="aide-working flex size-8 items-center justify-center rounded-full bg-teal-300 text-canvas transition-colors hover:bg-teal-200"
                >
                  <Square size={12} fill="currentColor" className="aide-icon-in" />
                </button>
              ) : (
                <button
                  onClick={submit}
                  title={t("common.send")}
                  aria-label={t("common.send")}
                  disabled={!input.trim()}
                  className={
                    "flex size-8 items-center justify-center rounded-full bg-ink-100 text-canvas transition-colors hover:bg-white disabled:bg-white/[0.06] disabled:text-ink-600 " +
                    (input.trim() ? "aide-send-pop" : "")
                  }
                >
                  <ArrowUp size={16} strokeWidth={2.4} className="aide-icon-in" />
                </button>
              )}
            </div>
          </div>
          <div className="mt-1.5 flex min-w-0 items-center gap-0.5 border-t border-white/[0.06] px-0.5 pt-1.5">
            {/* In the side panel the provider is chosen in the top row; a second copy here only got squeezed to nothing. */}
            {vibe && (
              <Select
                title={t("settings.provider")}
                value={providerId}
                onChange={setProvider}
                options={providers.map((p) => ({ value: p.id, label: p.name }))}
                className="min-w-[4.5rem] max-w-32"
                menuMinWidth={200}
              />
            )}
            {hasKey && models.length > 0 && (
              <Select
                title={t("settings.model")}
                value={model}
                onChange={setModel}
                options={models.map((m) => ({ value: m, label: m }))}
                className="min-w-0 max-w-[11rem]"
                menuMinWidth={240}
              />
            )}
            {mode === "plan" && hasKey && models.length > 0 && (
              <Select
                title={ru ? "Модель для плана (правки делает основная)" : "Model for the plan (edits use the main one)"}
                value={plannerModel}
                onChange={setPlannerModel}
                options={[{ value: "", label: ru ? "План: как основная" : "Plan: same as main" }, ...models.map((m) => ({ value: m, label: (ru ? "План: " : "Plan: ") + m }))]}
                className="min-w-0 max-w-[10rem]"
                menuMinWidth={240}
              />
            )}
            {mode === "agent" && (
              <button
                type="button"
                aria-pressed={autoCheck}
                aria-label={t("autocheck.label")}
                title={`${t("autocheck.label")}: ${t("autocheck.hint")}`}
                onClick={() => setAutoCheck(!autoCheck)}
                className={
                  "ml-auto flex h-7 shrink-0 items-center gap-1 rounded-lg px-1.5 text-[12px] transition-colors " +
                  (autoCheck ? "bg-teal-300/10 text-teal-200 hover:bg-teal-300/15" : "text-ink-500 hover:bg-white/5 hover:text-ink-200")
                }
              >
                <ShieldCheck size={13} />
                <span className="hidden sm:inline">{t("autocheck.short")}</span>
              </button>
            )}
            <Select
              title={t("permission.label")}
              value={permissionMode}
              onChange={(v) => setPermissionMode(v as PermissionMode)}
              options={PERMISSIONS.map((p) => ({ value: p.id, label: p.label }))}
              className={(mode === "agent" ? "" : "ml-auto ") + "max-w-28 shrink-0"}
              menuMinWidth={150}
            />
          </div>
        </div>
        {mode === "computer" && (
          <div role="note" className={"mt-1.5 flex items-start gap-1.5 px-2 text-[12px] leading-5 " + (permissionMode === "full" ? "text-amber-300" : "text-ink-500")}>
            <Monitor size={13} className="mt-1 shrink-0" />
            <span className="min-w-0 flex-1 break-words">
              {permissionMode === "full"
                ? (ru ? rt("Режим «Свобода»: клики и ввод выполняются без подтверждения. Остановить: «Стоп» или мышь в левый верхний угол.") : "“Full” mode: clicks and typing run without confirmation. Stop: the Stop button or the mouse in the top-left corner.")
                : (ru ? rt("Агент смотрит на экран и управляет мышью и клавиатурой. Остановить: «Стоп» или мышь в левый верхний угол.") : "The agent looks at the screen and uses the mouse and keyboard. Stop: the Stop button or the mouse in the top-left corner.")}
            </span>
          </div>
        )}
        {attachNote && (
          <div role="alert" className="mt-1.5 flex items-start gap-1.5 px-2 text-[12.5px] leading-5 text-red-300">
            <CircleAlert size={13} className="mt-1 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{attachNote}</span>
            <button aria-label={ru ? rt("Закрыть") : "Close"} onClick={() => setAttachNote(null)} className="mt-0.5 rounded p-0.5 text-ink-500 hover:text-ink-100">
              <X size={12} />
            </button>
          </div>
        )}
      </div>

      {consentOpen && (
        <ComputerConsent
          onCancel={() => {
            setConsentOpen(false);
            // Without consent there is nothing to show on the Computer tab: go back to the Agent tab.
            if (computerTab) {
              if (variant === "vibe") useKins.getState().setTab("agent");
              else useUi.getState().setRightTab("chat");
            }
          }}
          onAccept={() => {
            grantComputerConsent();
            void applyVoiceControl().catch(() => {}); // voice control may have been waiting for this consent
            setConsentOpen(false);
            setMode("computer");
          }}
        />
      )}

      {dragging && (
        <div className="aide-fade pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded-[30px] border-2 border-dashed border-teal-300/60 bg-canvas/85 px-6 text-center backdrop-blur-sm">
          <div className="aide-pop flex size-12 items-center justify-center rounded-2xl bg-teal-300/15 text-teal-200 shadow-[0_10px_40px_-10px_rgba(94,234,212,0.6)]">
            <Paperclip size={22} />
          </div>
          <div className="text-[14px] font-medium text-ink-50">{ru ? rt("Отпустите, чтобы прикрепить") : "Drop to attach"}</div>
          <div className="text-[12px] text-ink-400">{ru ? rt("Файлы с компьютера или из дерева проекта") : "Files from your computer or the project tree"}</div>
        </div>
      )}
    </div>
  );
}

// New chat + history for the main chat.
function SessionButtons() {
  const chats = useChats((s) => s.chats);
  const activeId = useChats((s) => s.activeId);
  const messages = useAi((s) => s.messages);
  const streaming = useAi((s) => s.streaming);
  // Tasks the agent keeps per chat (stored apart from the chats); read again whenever the list changes.
  const taskMap = useMemo(() => loadTasks(), [chats, messages.length, streaming]);
  const items: ChatItem[] = [
    ...(messages.length > 0
      ? [
          {
            id: activeId ?? "current",
            title: titleOf(messages),
            updatedAt: chats.find((c) => c.id === activeId)?.updatedAt ?? Date.now(),
            active: true,
            tasks: openCount(taskMap, activeId ?? "current"),
          },
        ]
      : []),
    ...chats.filter((c) => c.id !== activeId).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, active: false, tasks: openCount(taskMap, c.id) })),
  ];
  return (
    <ChatSessionButtons
      items={items}
      busy={streaming}
      onNew={() => useChats.getState().newChat()}
      onOpen={(id) => useChats.getState().openChat(id)}
      onDelete={(id) => (id === "current" ? useAi.getState().clear() : useChats.getState().deleteChat(id))}
    />
  );
}
