import { create } from "zustand";
import { mergeProviders, providerSlug, validateCustomProvider } from "@/lib/customProvider";
import {
  LOCAL_DEFAULTS,
  LOCAL_URLS_KEY,
  isLocalProvider,
  isLoopbackUrl,
  normalizeLocalUrl,
  parseLocalUrls,
  type LocalServerId,
} from "@/lib/localProviders";
import { modelSelection, normalizeModelId } from "@/lib/modelSelection";
import { CONTINUE_REQUEST, resumeContent } from "@/lib/agentResume";
import { mergeToolEvent } from "@/lib/toolEvents";
import { priceKey } from "@/lib/pricing";
import { recordSpend, spendBlockReason } from "@/lib/spendLimit";
import { addPiece, newMeter, tokensPerSecond, type SpeedMeter } from "@/lib/tokenSpeed";
import { qoderApi } from "@/api/qoder";
import { filterAssistantChunk, stripToolCallEcho, visibleAssistantOutput, type OutputFilterState } from "@/lib/assistantOutput";
import {
  ai,
  chatHistory,
  cliTools,
  onAiChunk,
  onAiThinking,
  onAiRetry,
  onAiDone,
  onAiError,
  onAiTool,
  type AgentMode,
  type PermissionMode,
  type ProviderConfig,
  type Attachment,
  type TokenUsage,
  type FallbackCandidate,
} from "@/api/ai";
import { useTabs } from "@/stores/tabs";
import { currentRoot, keyFor, projectScope, sameRoot } from "@/lib/workspaceKey";
import { historyFor } from "@/lib/chatHistoryWindow";
import { t } from "@/i18n/t";
import { parseEffort } from "@/lib/effort";
import type { Effort } from "@/api/ai";
import { usePermissionGate } from "@/features/chat/PermissionGate";
import { agentNotice } from "@/lib/notify";
import { hasComputerConsent } from "@/lib/computerMode";
import { isLastAnswer, questionOf, removeMessage as dropMessage, truncateBefore } from "@/lib/messageActions";

export type AiMode = "chat" | AgentMode;

// Размер файлов не ограничиваем: лимит мог бы молча отбросить большой файл на входе.
// Ограничиваем только число вложений (модель и провайдер всё равно имеют свои пределы).
export const MAX_ATTACH_FILES = 20;

export interface AttachResult {
  added: number;
  skipped: { name: string; reason: "count" | "read" }[];
}

export interface ToolEvent {
  tool: string;
  args: string;
  status: "running" | "ok" | "error" | "denied";
  result: string;
  iteration: number;
}

export const BUILTIN_PROVIDERS: ProviderConfig[] = [
  { id: "openai", name: "OpenAI", kind: "openai", baseUrl: "https://api.openai.com/v1" },
  { id: "anthropic", name: "Anthropic", kind: "anthropic", baseUrl: "https://api.anthropic.com" },
  { id: "codex", name: "Codex (OpenAI)", kind: "openai", baseUrl: "https://api.openai.com/v1" },
  { id: "openrouter", name: "OpenRouter", kind: "openai", baseUrl: "https://openrouter.ai/api/v1" },
  {
    id: "google",
    name: "Google Gemini",
    kind: "google",
    baseUrl: "https://generativelanguage.googleapis.com",
  },
  { id: "groq", name: "Groq", kind: "openai", baseUrl: "https://api.groq.com/openai/v1" },
  { id: "deepseek", name: "DeepSeek", kind: "openai", baseUrl: "https://api.deepseek.com/v1" },
  { id: "mistral", name: "Mistral", kind: "openai", baseUrl: "https://api.mistral.ai/v1" },
  { id: "xai", name: "xAI (Grok)", kind: "openai", baseUrl: "https://api.x.ai/v1" },
  { id: "together", name: "Together AI", kind: "openai", baseUrl: "https://api.together.xyz/v1" },
  // On this computer, no key. The address can be changed in Settings (another port).
  { id: "ollama", name: "Ollama", kind: "openai", baseUrl: LOCAL_DEFAULTS.ollama },
  { id: "lmstudio", name: "LM Studio", kind: "openai", baseUrl: LOCAL_DEFAULTS.lmstudio },
  // The Qoder subscription, through the official Qoder CLI (no API address, no key kept by this store).
  { id: "qoder", name: "Qoder", kind: "qoder", baseUrl: "" },
  // The user's own Puter account pays (User Pays); signing in replaces the API key. Not OpenAI-compatible.
  { id: "puter", name: "Puter (User Pays)", kind: "puter", baseUrl: "https://api.puter.com" },
];

/** Built-in providers with the user's saved address for local servers (a non-default port). */
function withLocalUrls(list: ProviderConfig[]): ProviderConfig[] {
  let urls: ReturnType<typeof parseLocalUrls> = {};
  try {
    urls = parseLocalUrls(localStorage.getItem(LOCAL_URLS_KEY));
  } catch {
    /* storage unavailable: defaults */
  }
  return list.map((p) => (p.id === "ollama" || p.id === "lmstudio") && urls[p.id] ? { ...p, baseUrl: urls[p.id] as string } : p);
}

const CUSTOM_KEY = "aide.customProviders";
const KEY_PROVIDER = "aide.provider";
const KEY_ATTACH = "aide.attachFile";
const KEY_MODE = "aide.mode";
const KEY_AUTH_PREFIX = "aide.auth.";

export function authOf(providerId: string): "key" | "bearer" {
  return localStorage.getItem(KEY_AUTH_PREFIX + providerId) === "bearer" ? "bearer" : "key";
}

const OPENCODE_UA = "opencode/1.18.5";

export function uaOf(providerId: string): string | undefined {
  return providerId === "opencode" ? OPENCODE_UA : undefined;
}

const ANTHROPIC_FALLBACK_MODELS = [
  "claude-opus-4-1",
  "claude-sonnet-4-5",
  "claude-3-7-sonnet-latest",
  "claude-3-5-haiku-latest",
];

function loadCustomProviders(): ProviderConfig[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveCustomProviders(list: ProviderConfig[]) {
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(list));
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  error?: boolean;
  errorText?: string;
  retryStatus?: { attempt: number; max: number };
  tools?: ToolEvent[];
  iterations?: number;
  /** Tokens this answer cost; shown under it. */
  usage?: TokenUsage;
  /** Estimated generation speed, tokens per second. */
  speed?: number;
  /** Time to the first streamed text and to the end of the answer, milliseconds. */
  firstTokenMs?: number;
  durationMs?: number;
  /** "provider/model" that wrote the answer: the price of this key gives its cost. */
  priceKey?: string;
  attachments?: Attachment[];
  /** The answer was written in Plan mode: its steps are listed in the Context tab. */
  plan?: boolean;
  /** A compacted handover note that stands in for the messages before it. */
  summary?: boolean;
  /** How many messages this summary replaced. */
  compactOf?: number;
  /** Appended by the opt-in auto-critic after an agent task (not a model chat answer). */
  critic?: boolean;
}

/** Cap for the transcript sent to the model when compacting: the summary must not cost more than it saves. */
const MAX_COMPACT_CHARS = 60_000;

/** Auto-compact before sending when the visible history grows past this many characters (~45k tokens). */
const AUTO_COMPACT_CHARS = 180_000;

/** Tool names whose execution counts as "the agent changed files" for the opt-in critic pass. */
const CRITIC_WRITE_TOOLS = new Set([
  "write_file", "create_file", "delete_file", "apply_edit", "apply_patch", "apply_edits", "create_dir",
  "move_file", "lsp_format", "lsp_rename", "git_commit",
]);
const criticReviewed = new Set<string>();

// The model only sees the messages from the last compaction summary on (see historyFor).
export { historyFor };

interface AiState {
  providers: ProviderConfig[];
  providerId: string;
  hasKey: boolean;
  models: string[];
  model: string;
  modelsLoading: boolean;
  modelsError: string | null;
  attachFile: boolean;
  mode: AiMode;
  permissionMode: PermissionMode;
  /** Self-check after the agent's edits (typecheck, lint, tests). */
  autoCheck: boolean;
  setAutoCheck: (on: boolean) => void;
  /** Per-run token budget for agent tasks (0 = off). Set with /budget. */
  tokenBudget: number;
  setTokenBudget: (n: number) => void;
  effort: Effort | "auto";
  setEffort: (effort: Effort | "auto") => void;
  /** After an agent task that changed files, ask the model to review its own diff (one extra short call). */
  autoCritic: boolean;
  setAutoCritic: (on: boolean) => void;
  /** Local models: shorter instructions and fewer tools for the agent, so small models cope. Default on. */
  localCompact: boolean;
  setLocalCompact: (on: boolean) => void;
  /** Change the address of Ollama / LM Studio (loopback addresses only). Returns an error key or null. */
  setLocalUrl: (id: LocalServerId, url: string) => "invalid" | null;
  /** Make a model of a local server the active one. */
  selectLocalModel: (providerId: string, model: string) => void;
  messages: ChatMessage[];
  attachments: Attachment[];
  streaming: boolean;
  streamingId: string | null;
  error: string | null;
  /** The running request is a /compact summarisation, not a normal answer. */
  compacting: boolean;
  /** Replaces the conversation with one summary so the model has room to work (/compact). */
  compact: () => Promise<void>;
  provider: () => ProviderConfig;
  setProvider: (providerId: string) => void;
  setModel: (model: string) => void;
  /** Model for Plan mode: plans are drawn by it, edits are made by the main model. Empty = the main model. */
  plannerModel: string;
  setPlannerModel: (model: string) => void;
  setAttachFile: (attach: boolean) => void;
  setMode: (mode: AiMode) => void;
  setPermissionMode: (mode: PermissionMode) => void;
  /** Adds files to the next message; reports the ones that could not be attached and why. */
  addFiles: (files: File[]) => Promise<AttachResult>;
  removeAttachment: (index: number) => void;
  clearAttachments: () => void;
  refreshKey: () => Promise<void>;
  importCliTools: () => Promise<import("@/api/ai").CliToolInfo[]>;
  useCliTool: (tool: import("@/api/ai").CliToolInfo) => Promise<void>;
  saveKey: (key: string) => Promise<void>;
  clearKey: () => Promise<void>;
  refreshModels: () => Promise<void>;
  testConnection: () => Promise<{ ok: boolean; message: string }>;
  addCustomProvider: (cfg: ProviderConfig, key: string) => Promise<void>;
  /** A provider whose key the backend already stored (taken from another agent's files): no key passes through here. */
  registerImportedProvider: (cfg: ProviderConfig) => void;
  removeCustomProvider: (providerId: string) => void;
  send: (text: string) => Promise<void>;
  retry: () => Promise<void>;
  /** Replace a question with new text, drop everything after it and ask again. */
  editAndResend: (id: string, text: string) => Promise<void>;
  /** Ask the same question again to get a different answer (only for the last answer). */
  regenerate: (answerId: string) => Promise<void>;
  /** Delete a message; deleting a question also deletes the answers that followed it. */
  removeMessage: (id: string) => void;
  stop: () => void;
  clear: () => void;
  commit: (requestId: string, text: string) => void;
  thinkingEvent: (requestId: string, text: string) => void;
  done: (requestId: string, iterations?: number, usage?: TokenUsage) => void;
  fail: (requestId: string, message: string) => void;
  toolEvent: (requestId: string, event: ToolEvent) => void;
}

/** Backup candidates for the agent loop: another model of the same provider, then providers with a known model list. */
function buildFallbacks(
  s: Pick<AiState, "providers" | "models" | "model" | "mode">,
  cfg: ProviderConfig,
): FallbackCandidate[] | undefined {
  if (s.mode !== "agent" && s.mode !== "plan") return undefined;
  const out: FallbackCandidate[] = [];
  const alt = s.models.find((m) => m !== s.model);
  if (alt) out.push({ providerId: cfg.id, kind: cfg.kind, baseUrl: cfg.baseUrl, model: alt });
  for (const p of s.providers) {
    if (out.length >= 3) break;
    if (p.id === cfg.id || p.kind === "qoder" || !p.models?.length) continue;
    out.push({ providerId: p.id, kind: p.kind, baseUrl: p.baseUrl, model: p.models[0] });
  }
  return out.length > 0 ? out : undefined;
}

/** Why a message cannot be sent right now (an error text for the chat), or null when it can. */
function sendBlocker(s: Pick<AiState, "hasKey" | "model" | "mode">): string | null {
  if (!navigator.onLine) return t("chat.offline");
  if (!s.hasKey) return t("inlineEdit.noKey");
  if (s.mode === "computer" && !hasComputerConsent()) {
    return "Computer mode needs your consent: switch to the Computer tab and confirm. / Режим «Компьютер» нужно сначала подтвердить: переключитесь на вкладку «Компьютер».";
  }
  if (!s.model) return t("inlineEdit.noModels");
  const cap = spendBlockReason((localStorage.getItem("aide.lang") ?? "").startsWith("ru"));
  if (cap) return cap;
  return null;
}

function modelKey(providerId: string) {
  return `aide.model.${providerId}`;
}

/** The model used in Plan mode (the "architect"); empty = the main model. It is per provider, like the main one. */
function plannerKey(providerId: string) {
  return `aide.plannerModel.${providerId}`;
}

function loadPlanner(providerId: string): string {
  try {
    const v = localStorage.getItem(plannerKey(providerId)) ?? "";
    return v ? normalizeModelId(v) : "";
  } catch {
    return "";
  }
}

function buildContext(): string | null {
  const tabs = useTabs.getState();
  const active = tabs.tabs.find((t) => t.id === tabs.activeId);
  if (!active) return null;
  return `${t("inlineEdit.file")}: ${active.path}\n${t("inlineEdit.language")}: ${active.language}\n\n${active.content}`;
}

// Serializing the whole chat on every streamed chunk froze the UI once the history grew (every tool result is in it):
// the work is now done at most once per second, and right away when an answer ends.
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistLatest: ChatMessage[] | null = null;
function writeHistory() {
  persistTimer = null;
  const messages = persistLatest;
  persistLatest = null;
  if (!messages) return;
  const raw = JSON.stringify(messages);
  const root = currentRoot();
  try {
    localStorage.setItem(keyFor("aide.chatHistory", root), raw);
  } catch {
    /* quota exceeded: the copy on disk below is the one that counts */
  }
  void chatHistory.save(raw, projectScope(root));
}
export function persistMessages(messages: ChatMessage[]) {
  persistLatest = messages;
  if (!persistTimer) persistTimer = setTimeout(writeHistory, 1000);
}
export function flushPersist() {
  if (persistTimer) clearTimeout(persistTimer);
  writeHistory();
}

export function cleanAssistantMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => m.role === "assistant" && typeof m.content === "string"
    ? { ...m, content: visibleAssistantOutput(m.content) }
    : m);
}

function loadMessages(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(keyFor("aide.chatHistory", currentRoot()));
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? cleanAssistantMessages(arr) : [];
  } catch {
    return [];
  }
}

export const useAi = create<AiState>((set, get) => ({
  providers: mergeProviders(withLocalUrls(BUILTIN_PROVIDERS), loadCustomProviders()),
  // The former "Claude Code key" provider is gone: those users continue on the regular Anthropic one.
  providerId: ((v) => (v === "claude-code" ? "anthropic" : v || "openai"))(localStorage.getItem(KEY_PROVIDER)),
  hasKey: false,
  ...modelSelection([], localStorage.getItem(modelKey(localStorage.getItem(KEY_PROVIDER) === "claude-code" ? "anthropic" : localStorage.getItem(KEY_PROVIDER) || "openai"))),
  plannerModel: loadPlanner(((v) => (v === "claude-code" ? "anthropic" : v || "openai"))(localStorage.getItem(KEY_PROVIDER))),
  modelsLoading: false,
  modelsError: null,
  attachFile: localStorage.getItem(KEY_ATTACH) !== "0",
  mode: (localStorage.getItem(KEY_MODE) as AiMode) || "chat",
  permissionMode:
    (localStorage.getItem("aide.permissionMode") as PermissionMode) || "auto",
  autoCheck: localStorage.getItem("aide.autoCheck") !== "0",
  tokenBudget: Math.max(0, Number(localStorage.getItem("aide.tokenBudget") ?? 0) || 0),
  effort: parseEffort(localStorage.getItem("aide.effort")),
  setEffort: (effort) => {
    localStorage.setItem("aide.effort", effort);
    set({ effort });
  },
  autoCritic: localStorage.getItem("aide.autoCritic") === "1",
  localCompact: localStorage.getItem("aide.localCompact") !== "0",
  messages: loadMessages(),
  attachments: [],
  streaming: false,
  streamingId: null,
  error: null,
  compacting: false,

  provider: () =>
    get().providers.find((p) => p.id === get().providerId) ?? BUILTIN_PROVIDERS[0],

  setProvider: (providerId) => {
    localStorage.setItem(KEY_PROVIDER, providerId);
    set({
      providerId,
      hasKey: isLocalProvider(providerId),
      ...modelSelection([], localStorage.getItem(modelKey(providerId))),
      plannerModel: loadPlanner(providerId),
      modelsLoading: false,
      modelsError: null,
    });
    void get().refreshKey();
  },

  setModel: (model) => {
    const { providerId, models } = get();
    model = normalizeModelId(model);
    localStorage.setItem(modelKey(providerId), model);
    set(modelSelection(models, model));
  },

  setPlannerModel: (model) => {
    const { providerId } = get();
    const next = model ? normalizeModelId(model) : "";
    try {
      if (next) localStorage.setItem(plannerKey(providerId), next);
      else localStorage.removeItem(plannerKey(providerId));
    } catch {
      /* storage unavailable: applies for this session */
    }
    set({ plannerModel: next });
  },

  setAttachFile: (attachFile) => {
    localStorage.setItem(KEY_ATTACH, attachFile ? "1" : "0");
    set({ attachFile });
  },

  setMode: (mode) => {
    localStorage.setItem(KEY_MODE, mode);
    set({ mode });
  },

  setLocalCompact: (localCompact) => {
    localStorage.setItem("aide.localCompact", localCompact ? "1" : "0");
    set({ localCompact });
  },
  setLocalUrl: (id, url) => {
    const normalized = normalizeLocalUrl(url);
    if (!normalized) return "invalid";
    let saved: Record<string, string> = {};
    try {
      saved = JSON.parse(localStorage.getItem(LOCAL_URLS_KEY) || "{}") as Record<string, string>;
    } catch {
      saved = {};
    }
    if (normalized === LOCAL_DEFAULTS[id]) delete saved[id];
    else saved[id] = normalized;
    localStorage.setItem(LOCAL_URLS_KEY, JSON.stringify(saved));
    set((s) => ({ providers: s.providers.map((p) => (p.id === id ? { ...p, baseUrl: normalized } : p)) }));
    if (get().providerId === id) void get().refreshModels();
    return null;
  },
  selectLocalModel: (providerId, model) => {
    const id = normalizeModelId(model);
    localStorage.setItem(KEY_PROVIDER, providerId);
    localStorage.setItem(modelKey(providerId), id);
    set({ providerId, hasKey: true, ...modelSelection([id], id), modelsLoading: false, modelsError: null });
    void get().refreshModels();
  },
  setAutoCheck: (autoCheck) => {
    localStorage.setItem("aide.autoCheck", autoCheck ? "1" : "0");
    set({ autoCheck });
  },
  setTokenBudget: (tokenBudget) => {
    const n = Math.max(0, Math.floor(tokenBudget) || 0);
    localStorage.setItem("aide.tokenBudget", String(n));
    set({ tokenBudget: n });
  },
  setAutoCritic: (autoCritic) => {
    localStorage.setItem("aide.autoCritic", autoCritic ? "1" : "0");
    set({ autoCritic });
  },
  setPermissionMode: (permissionMode) => {
    localStorage.setItem("aide.permissionMode", permissionMode);
    set({ permissionMode });
  },

  addFiles: async (files) => {
    const pending = [...get().attachments];
    const before = pending.length;
    const skipped: AttachResult["skipped"] = [];
    for (const file of files.slice(0, MAX_ATTACH_FILES * 2)) {
      const name = (file.name || "file").slice(0, 200);
      if (pending.length >= MAX_ATTACH_FILES) {
        skipped.push({ name, reason: "count" });
        continue;
      }
      let data: string;
      try {
        data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("read failed"));
          reader.readAsDataURL(file);
        });
      } catch {
        // A folder or a file that is locked / gone cannot be read.
        skipped.push({ name, reason: "read" });
        continue;
      }
      const comma = data.indexOf(",");
      pending.push({
        name,
        mime: file.type || "application/octet-stream",
        data: comma >= 0 ? data.slice(comma + 1) : data,
        size: file.size,
      });
    }
    set({ attachments: pending });
    return { added: pending.length - before, skipped };
  },

  removeAttachment: (index) => {
    set((s) => ({
      attachments: s.attachments.filter((_, i) => i !== index),
    }));
  },

  clearAttachments: () => set({ attachments: [] }),

  refreshKey: async () => {
    const { providerId } = get();
    // A model on this computer needs no key: it is ready as soon as it is chosen.
    if (isLocalProvider(providerId)) {
      set({ hasKey: true });
      void get().refreshModels();
      return;
    }
    try {
      // Qoder is ready when its CLI is installed; the sign-in belongs to the CLI and is checked by listing models.
      const hasKey =
        get().provider().kind === "qoder" ? Boolean((await qoderApi.status()).cli) : await ai.hasApiKey(providerId);
      if (get().providerId !== providerId) return;
      set({ hasKey });
      if (hasKey) void get().refreshModels();
    } catch (e) {
      // Not "no key" but a real storage failure: show it instead of silently looking like an unsaved key.
      set({ hasKey: false, modelsError: String(e) });
    }
  },

  importCliTools: async () => {
    try {
      // Only detects: keys found in other tools' configs are copied into AIDE when the user presses "Use".
      const found = await cliTools.detect();
      return Array.isArray(found) ? found : [];
    } catch {
      return [];
    }
  },

  useCliTool: async (tool) => {
    if (!tool.has_key) return;
    const provId = tool.id;
    const builtin = BUILTIN_PROVIDERS.find((p) => p.id === provId);
    if (!builtin || (tool.base_url && builtin.baseUrl !== tool.base_url)) {
      const kind = tool.kind === "anthropic" ? "anthropic" : tool.kind === "google" ? "google" : "openai";
      const cfg: ProviderConfig = {
        id: provId,
        name: tool.name,
        kind,
        baseUrl: tool.base_url ?? builtin?.baseUrl ?? "https://api.openai.com/v1",
        custom: true,
      };
      const providers = [...get().providers.filter((p) => p.id !== provId), cfg];
      saveCustomProviders(providers.filter((p) => p.custom));
      set({ providers });
    }
    if (tool.auth === "bearer") {
      localStorage.setItem(KEY_AUTH_PREFIX + provId, "bearer");
    }
    if (tool.model) {
      localStorage.setItem(modelKey(provId), tool.model);
    }
    await cliTools.importKey(provId);
    get().setProvider(provId);
  },

  saveKey: async (key) => {
    const { providerId } = get();
    if (!key.trim()) return;
    await ai.setApiKey(providerId, key.trim(), get().provider().baseUrl);
    set({ hasKey: true });
    void get().refreshModels();
  },

  clearKey: async () => {
    const { providerId } = get();
    await ai.deleteApiKey(providerId);
    set({ hasKey: false, models: [], model: "", modelsError: null });
  },

  refreshModels: async () => {
    if (!navigator.onLine) {
      set({ modelsLoading: false, modelsError: "offline" });
      return;
    }
    const cfg = get().provider();
    if (!get().hasKey) return;
    set({ modelsLoading: true, modelsError: null });
    try {
      const listed = await ai.listModels(cfg.id, cfg.kind, cfg.baseUrl, authOf(cfg.id), uaOf(cfg.id));
      // A server that answers with an empty list falls back to the fixed one (agents' helper programs often do).
      const models = listed.length === 0 && cfg.models?.length ? cfg.models : listed;
      if (get().providerId !== cfg.id) return;
      const selection = modelSelection(models, localStorage.getItem(modelKey(cfg.id)));
      localStorage.setItem(modelKey(cfg.id), selection.model);
      set({ ...selection, modelsLoading: false });
    } catch (e) {
      if (get().providerId !== cfg.id) return;
      const fixed = cfg.models ?? [];
      const fallback = cfg.kind === "anthropic" ? ANTHROPIC_FALLBACK_MODELS : fixed;
      const selection = modelSelection(fallback, localStorage.getItem(modelKey(cfg.id)));
      if (fixed.length > 0) localStorage.setItem(modelKey(cfg.id), selection.model);
      set({ ...selection, modelsLoading: false, modelsError: cfg.kind === "anthropic" || fixed.length > 0 ? null : String(e) });
    }
  },

  testConnection: async () => {
    const cfg = get().provider();
    try {
      const models = await ai.listModels(cfg.id, cfg.kind, cfg.baseUrl, authOf(cfg.id), uaOf(cfg.id));
      const auth =
        cfg.kind === "qoder"
          ? "Qoder CLI"
          : cfg.kind === "puter"
          ? "Puter"
          : authOf(cfg.id) === "bearer"
          ? "Bearer"
          : cfg.kind === "anthropic"
            ? "x-api-key"
            : cfg.kind === "google"
              ? "query key"
              : "Bearer";
      return {
        ok: true,
        message: t("settings.testOk", {
          count: String(models.length),
          model: models[0] ?? "—",
          auth,
        }),
      };
    } catch (e) {
      // The server does not list models: say so honestly, and mention the list taken from the agent's file.
      const fixed = cfg.models?.length ? ` · ${cfg.models.length} models from the agent's file` : "";
      return { ok: false, message: t("settings.testFail", { error: String(e) + fixed }) };
    }
  },

  addCustomProvider: async (cfg, key) => {
    // A server on this computer without a key (llama.cpp, vLLM, …) is a local provider: its id gets the "local-" prefix.
    if (!key.trim() && isLoopbackUrl(cfg.baseUrl) && !isLocalProvider(cfg.id.trim())) {
      cfg = { ...cfg, id: `local-${cfg.id.trim() || providerSlug(cfg.name)}`.slice(0, 40) };
    }
    cfg = { ...validateCustomProvider(cfg, get().providers), custom: true };
    // Do not publish a half-added provider if secure key storage fails.
    if (key.trim()) await ai.setApiKey(cfg.id, key.trim(), cfg.baseUrl);
    const providers = [...get().providers, cfg];
    saveCustomProviders(providers.filter((p) => p.custom));
    localStorage.setItem(KEY_PROVIDER, cfg.id);
    const ready = Boolean(key.trim()) || isLocalProvider(cfg.id);
    set({ providers, providerId: cfg.id, hasKey: ready, models: [], model: "", modelsError: null });
    if (ready) void get().refreshModels();
  },

  registerImportedProvider: (cfg) => {
    const valid = { ...validateCustomProvider(cfg, get().providers), custom: true };
    const providers = [...get().providers, valid];
    saveCustomProviders(providers.filter((p) => p.custom));
    localStorage.setItem(KEY_PROVIDER, valid.id);
    set({ providers, providerId: valid.id, hasKey: true, models: [], model: "", modelsError: null });
    void get().refreshModels();
  },

  removeCustomProvider: (providerId) => {
    const rest = get().providers.filter((p) => p.id !== providerId);
    saveCustomProviders(rest.filter((p) => p.custom));
    // Removing an entry that replaced a built-in provider brings the built-in one back.
    const providers = mergeProviders(withLocalUrls(BUILTIN_PROVIDERS), rest.filter((p) => p.custom));
    set({ providers });
    void ai.deleteApiKey(providerId).catch(() => {});
    if (get().providerId === providerId) {
      get().setProvider("openai");
    }
  },

  send: async (text) => {
    let s = get();
    const trimmed = text.trim();
    if (!trimmed || s.streaming) return;
    const blocker = sendBlocker(s);
    if (blocker) {
      set({ error: blocker });
      return;
    }
    // Auto-compact: fold a long history before it overflows the model window.
    if (!s.compacting && s.messages.length >= 6) {
      const chars = historyFor(s.messages).reduce((n, m) => n + (m.content?.length ?? 0) + (m.thinking?.length ?? 0), 0);
      if (chars > AUTO_COMPACT_CHARS) {
        await get().compact();
        const deadline = Date.now() + 120_000;
        while (get().compacting && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 250));
        }
        s = get();
        if (s.streaming) return;
      }
    }
    const cfg = s.provider();
    const requestId = crypto.randomUUID();
    const atts = s.attachments.length > 0 ? [...s.attachments] : undefined;
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmed,
      attachments: atts,
    };
    const asstMsg: ChatMessage = { id: requestId, role: "assistant", content: "" };
    set({
      messages: [...s.messages, userMsg, asstMsg],
      attachments: [],
      streaming: true,
      streamingId: requestId,
      error: null,
    });
    persistMessages([...get().messages]);
    const context = s.attachFile ? buildContext() : null;
    // Everything from the last compaction summary on: earlier messages stay on screen, out of the request.
    const history = historyFor(s.messages)
      .filter((m) => !m.error || !!m.content || !!m.thinking || !!m.tools?.length)
      .map((m) => ({
        role: m.role,
        content: s.mode === "chat" ? m.content : resumeContent(m),
        reasoningContent: m.role === "assistant" ? m.thinking || "" : undefined,
        ...(m.attachments && m.attachments.length > 0
          ? { attachments: m.attachments }
          : {}),
      }));
    try {
      if (s.mode === "chat") {
        await ai.chat({
          requestId,
          providerId: cfg.id,
          kind: cfg.kind,
          baseUrl: cfg.baseUrl,
          model: s.model,
          effort: s.effort === "auto" ? undefined : s.effort,
          messages: [
            ...history,
            { role: "user", content: trimmed, attachments: atts },
          ],
          context,
          auth: authOf(cfg.id),
          userAgent: uaOf(cfg.id),
        });
      } else {
        await ai.agentChat({
          requestId,
          providerId: cfg.id,
          kind: cfg.kind,
          baseUrl: cfg.baseUrl,
          // Plan mode may run on its own model of the same provider (cheaper to do, stronger to plan, or the reverse).
          model: s.mode === "plan" && s.plannerModel ? s.plannerModel : s.model,
          mode: s.mode,
          instruction: trimmed,
          history,
          permissionMode: s.permissionMode,
          autoCheck: s.autoCheck,
          maxTokenBudget: s.tokenBudget > 0 ? s.tokenBudget : undefined,
          fallbacks: buildFallbacks(s, cfg),
          effort: s.effort === "auto" ? undefined : s.effort,
          compact: isLocalProvider(cfg.id) ? s.localCompact : undefined,
          attachments: atts,
          context,
          auth: authOf(cfg.id),
          userAgent: uaOf(cfg.id),
        });
      }
    } catch (e) {
      get().fail(requestId, String(e));
    }
  },

  editAndResend: async (id, text) => {
    const s = get();
    if (s.streaming) return;
    const m = s.messages.find((x) => x.id === id);
    if (!m || m.role !== "user" || !text.trim()) return;
    // Check first: if sending is impossible (no key, offline), the old question and its answers must not be lost.
    const blocker = sendBlocker(s);
    if (blocker) {
      set({ error: blocker });
      return;
    }
    // The attachments of the original question go along with the new one.
    set({ messages: truncateBefore(s.messages, id), attachments: m.attachments ?? [], error: null });
    persistMessages(get().messages);
    await get().send(text);
  },

  regenerate: async (answerId) => {
    const s = get();
    if (s.streaming || !isLastAnswer(s.messages, answerId)) return;
    const q = questionOf(s.messages, answerId);
    if (q) await get().editAndResend(q.id, q.content);
  },

  removeMessage: (id) => {
    const s = get();
    if (s.streaming) return;
    set({ messages: dropMessage(s.messages, id) });
    persistMessages(get().messages);
  },

  retry: async () => {
    const s = get();
    const lastUser = [...s.messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    if (s.streaming) return;
    // Preserve partial answers in every mode, not just agent mode.
    await get().send(CONTINUE_REQUEST);
  },

  /**
   * /compact: ask the model to fold the conversation into one handover note.
   *
   * The note replaces the history in the request (see historyFor), so the next task starts with
   * room to work instead of a full window. The messages themselves stay on screen — compacting
   * must never feel like losing the thread.
   */
  compact: async () => {
    const s = get();
    if (s.streaming) return;
    if (!s.model) {
      set({ error: t("inlineEdit.noModels") });
      return;
    }
    const base = historyFor(s.messages).filter((m) => m.content.trim() || m.tools?.length);
    if (base.length < 3) {
      set({ error: t("chat.compactNothing") });
      return;
    }
    const cfg = s.provider();
    const requestId = crypto.randomUUID();
    const transcript = base
      .map((m) => {
        const tools = (m.tools ?? [])
          .map((x) => `\n  - ${x.tool} (${x.status}): ${x.result.slice(0, 400)}`)
          .join("");
        return `${m.role === "user" ? "USER" : "ASSISTANT"}: ${m.content}${tools}`;
      })
      .join("\n\n")
      .slice(-MAX_COMPACT_CHARS);
    const summary: ChatMessage = {
      id: requestId,
      role: "assistant",
      content: "",
      summary: true,
      compactOf: base.length,
    };
    set({
      messages: [...s.messages, summary],
      streaming: true,
      streamingId: requestId,
      error: null,
      compacting: true,
    });
    persistMessages(get().messages);
    try {
      await ai.chat({
        requestId,
        providerId: cfg.id,
        kind: cfg.kind,
        baseUrl: cfg.baseUrl,
        model: s.model,
        // The transcript goes as the only message: the model must summarise, not continue the dialogue.
        messages: [{ role: "user", content: transcript }],
        context: null,
        system: t("chat.compactPrompt"),
        auth: authOf(cfg.id),
        userAgent: uaOf(cfg.id),
      });
    } catch (e) {
      get().fail(requestId, String(e));
    }
  },

  stop: () => {
    const id = get().streamingId;
    if (!id) return;
    // The backend drops the connection to the provider (so generation stops there too). The window does
    // not wait for that: the answer written so far stays, running steps are marked stopped, input unlocks.
    void ai.cancelChat(id).catch(() => {});
    usePermissionGate.getState().forget(id);
    outputFilters.delete(id);
    set((s) => ({
      streaming: false,
      streamingId: null,
      compacting: false,
      error: null,
      messages: s.messages.map((m) =>
        m.id === id ? { ...m, tools: m.tools?.map((x) => (x.status === "running" ? { ...x, status: "error" as const, result: "stopped" } : x)) } : m,
      ),
    }));
    persistMessages(get().messages);
  },

  clear: () => {
    if (get().streamingId) outputFilters.delete(get().streamingId!);
    set({ messages: [], streaming: false, streamingId: null, compacting: false, error: null });
    persistMessages([]);
  },

  commit: (requestId, text) => {
    if (get().streamingId !== requestId) return;
    if (!text) return;
    set((s) => ({
      messages: s.messages.map((m) =>
        m.id === requestId ? { ...m, content: m.content + text, retryStatus: undefined } : m,
      ),
    }));
    persistMessages(get().messages);
  },

  thinkingEvent: (requestId, text) => {
    if (get().streamingId !== requestId) return;
    set((s) => ({
      messages: s.messages.map((m) =>
        m.id === requestId ? { ...m, thinking: (m.thinking ?? "") + text, retryStatus: undefined } : m,
      ),
    }));
  },

  done: (requestId, iterations, usage) => {
    if (get().streamingId !== requestId) return;
    const wasCompacting = get().compacting;
    const wrotePlan = get().mode === "plan";
    set((s) => ({
      streaming: false,
      streamingId: null,
      error: null,
      compacting: false,
      messages: s.messages.map((m) =>
        m.id === requestId
          ? {
              ...m,
              content: stripToolCallEcho(m.content),
              iterations,
              usage,
              retryStatus: undefined,
              // A summary is not a plan, even when it was written in Plan mode.
              plan: m.summary ? undefined : wrotePlan || undefined,
            }
          : m,
      ),
    }));
    persistMessages(get().messages);
    const last = get().messages.find((m) => m.id === requestId);
    if (last?.usage && last.priceKey) recordSpend(last.priceKey, last.usage);
    if (wasCompacting) {
      agentNotice("done", t("chat.compacted", { n: String(last?.compactOf ?? 0) }));
      return;
    }
    // Opt-in critic: one short review call after an agent task that changed files.
    if (get().autoCritic && get().mode === "agent" && last && !last.error && !criticReviewed.has(requestId)) {
      const written = (last.tools ?? []).filter((tool) => CRITIC_WRITE_TOOLS.has(tool.tool) && tool.status === "ok");
      if (written.length > 0 && (last.content ?? "").trim()) {
        criticReviewed.add(requestId);
        const instruction = [...get().messages].reverse().find((m) => m.role === "user")?.content ?? "";
        const toolsText = written.map((tool) => `- ${tool.tool}: ${tool.args.slice(0, 300)}`).join("\n").slice(0, 4000);
        const answerText = last.content ?? "";
        void (async () => {
          try {
            const { askModel } = await import("@/api/oneShot");
            const reply = await askModel(
              "You are a strict code reviewer. You are given a task, the list of editing tools the agent ran, and its final answer. Reply in the user's language, briefly: either that everything matches the task, or a short list of concrete problems (what is missing, wrong or risky). Do not invent file contents you were not given.",
              `Task: ${instruction.slice(0, 2000)}\n\nEditing tools:\n${toolsText}\n\nFinal answer:\n${answerText.slice(0, 6000)}`,
            );
            if (reply && reply.trim()) {
              const ruLang = (localStorage.getItem("aide.lang") ?? "").startsWith("ru");
              const msg: ChatMessage = {
                id: crypto.randomUUID(),
                role: "assistant",
                content: `${ruLang ? "**Автопроверка-ревью:**" : "**Auto-review:**"} ${reply.trim().slice(0, 3000)}`,
                critic: true,
              };
              set((s2) => ({ messages: [...s2.messages, msg] }));
              persistMessages(get().messages);
            }
          } catch {
            /* critic is best-effort */
          }
        })();
      }
    }
    const snippet = (last?.content ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
    agentNotice(
      "done",
      snippet ||
        (get().mode === "agent"
          ? "Работа агента завершена"
          : get().mode === "plan"
            ? "План готов"
            : "Ответ готов"),
    );
  },

  fail: (requestId, message) => {
    if (get().streamingId !== requestId) return;
    const canceled = message === "canceled";
    set((s) => ({
      streaming: false,
      streamingId: null,
      compacting: false,
      error: canceled ? null : message,
      // A compaction that failed before writing a word leaves no empty bubble behind.
      messages: s.messages
        .filter((m) => !(m.id === requestId && m.summary && !m.content))
        .map((m) =>
          m.id === requestId
            ? {
                ...m,
                error: canceled ? false : true,
                errorText: canceled ? undefined : message,
                retryStatus: undefined,
              }
            : m,
        ),
    }));
    persistMessages(get().messages);
    if (!canceled) agentNotice("error", message);
  },

  toolEvent: (requestId, event) => {
    if (get().streamingId !== requestId) return;
    set((s) => ({
      messages: s.messages.map((m) => {
        if (m.id !== requestId) return m;
        const tools = m.tools ?? [];
        const next = mergeToolEvent(tools, event);
        return next.length === tools.length ? { ...m, tools: next } : { ...m, tools: next, retryStatus: undefined };
      }),
    }));
    persistMessages(get().messages);
  },
}));

const outputFilters = new Map<string, OutputFilterState>();
let eventsInited = false;
export function ensureAiEvents() {
  if (eventsInited) return;
  eventsInited = true;
  // Streamed text is applied in batches (every ~50 ms) instead of one store update and re-render per token.
  const buf = new Map<string, { text: string; think: string }>();
  let bufTimer: ReturnType<typeof setTimeout> | null = null;
  // Speed is measured on arrival, before batching, and written to the message together with the text.
  const meters = new Map<string, SpeedMeter>();
  const startedAt = new Map<string, number>();
  const patch = (id: string, fields: Partial<ChatMessage>) =>
    useAi.setState((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, ...fields } : m)) }));
  useAi.subscribe((s, prev) => {
    const id = s.streamingId;
    if (!id || id === prev.streamingId) return;
    startedAt.clear();
    startedAt.set(id, performance.now());
    // The model chosen now is the one that answers, even if the choice changes while it streams.
    queueMicrotask(() => patch(id, { priceKey: priceKey(s.providerId, s.model) }));
  });
  const finishTiming = (id: string) => {
    const start = startedAt.get(id);
    if (start !== undefined && useAi.getState().streamingId === id) patch(id, { durationMs: Math.round(performance.now() - start) });
  };
  const measure = (id: string, text: string) => {
    if (useAi.getState().streamingId !== id) return;
    let meter = meters.get(id);
    const start = startedAt.get(id);
    if (!meter && start !== undefined) patch(id, { firstTokenMs: Math.round(performance.now() - start) });
    if (!meter) {
      meters.clear(); // one answer streams at a time; a stopped one leaves nothing behind
      meters.set(id, (meter = newMeter()));
    }
    addPiece(meter, text, performance.now());
  };
  const flushStream = () => {
    if (bufTimer) clearTimeout(bufTimer);
    bufTimer = null;
    const items = [...buf.entries()];
    buf.clear();
    for (const [id, b] of items) {
      if (b.think) useAi.getState().thinkingEvent(id, b.think);
      if (b.text) useAi.getState().commit(id, b.text);
      const meter = meters.get(id);
      const speed = meter && tokensPerSecond(meter);
      if (speed && useAi.getState().streamingId === id) {
        useAi.setState((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, speed } : m)) }));
      }
    }
  };
  const queue = (id: string, key: "text" | "think", text: string) => {
    const b = buf.get(id) ?? { text: "", think: "" };
    b[key] += text;
    buf.set(id, b);
    if (!bufTimer) bufTimer = setTimeout(flushStream, 50);
  };
  onAiChunk((e) => {
    // Do not collect an unlimited leaked suffix in the event queue or render it.
    if (useAi.getState().streamingId !== e.request_id) return;
    measure(e.request_id, e.text);
    let filter = outputFilters.get(e.request_id);
    if (!filter) {
      filter = { pending: "", blocked: false };
      outputFilters.set(e.request_id, filter);
    }
    const visible = filterAssistantChunk(filter, e.text);
    if (visible) queue(e.request_id, "text", visible);
  });
  onAiRetry((e) => {
    if (useAi.getState().streamingId !== e.request_id) return;
    flushStream();
    useAi.setState((s) => ({ messages: s.messages.map((m) => m.id === e.request_id
      ? { ...m, retryStatus: { attempt: e.attempt, max: e.max_retries } } : m) }));
  });
  onAiThinking((e) => {
    measure(e.request_id, e.text);
    queue(e.request_id, "think", e.text);
  });
  onAiDone((e) => {
    const filter = outputFilters.get(e.request_id);
    if (filter?.pending) queue(e.request_id, "text", filter.pending);
    outputFilters.delete(e.request_id);
    flushStream();
    finishTiming(e.request_id);
    useAi.getState().done(e.request_id, e.iterations, e.usage);
    flushPersist();
  });
  onAiError((e) => {
    const filter = outputFilters.get(e.request_id);
    if (filter?.pending) queue(e.request_id, "text", filter.pending);
    outputFilters.delete(e.request_id);
    flushStream();
    useAi.getState().fail(e.request_id, e.message);
    flushPersist();
  });
  onAiTool((e) => {
    flushStream();
    useAi.getState().toolEvent(e.request_id, {
      tool: e.tool,
      args: e.args,
      status: e.status as ToolEvent["status"],
      result: e.result,
      iteration: e.iteration,
    });
  });
  loadHistoryFromDisk();
}

/**
 * История живого чата принадлежит проекту: у каждого свой файл на диске и свой
 * ключ в localStorage. Вызывается при старте и при переключении проекта — так
 * в новый проект не подтягивается переписка из предыдущего.
 */
let historyRoot: string | null | undefined;
export function loadHistoryFromDisk(force = false) {
  const root = currentRoot();
  if (!force && historyRoot !== undefined && sameRoot(historyRoot, root)) return;
  historyRoot = root;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
  persistLatest = null;
  useAi.setState({ messages: loadMessages() });
  void chatHistory.load(projectScope(root)).then((raw) => {
    try {
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return;
      // Пока читали файл, могли переключить проект — тогда эти данные уже чужие.
      if (!sameRoot(historyRoot, currentRoot())) return;
      const cleaned = cleanAssistantMessages(arr);
      useAi.setState({ messages: cleaned });
      if (cleaned.some((m, i) => m.content !== arr[i]?.content)) persistMessages(cleaned);
      else localStorage.setItem(keyFor("aide.chatHistory", root), raw);
    } catch {}
  });
}