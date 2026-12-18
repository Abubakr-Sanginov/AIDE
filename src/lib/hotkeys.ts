// Keyboard shortcuts of the app: defaults, the person's overrides, matching a key event.
// Pure rules first (tests import this file directly), storage glue at the bottom.

export interface HotkeyAction {
  id: string;
  /** Canonical combo: modifiers in order mod, ctrl, alt, shift, then the key. */
  combo: string;
  ru: string;
  en: string;
}

export const HOTKEY_ACTIONS: HotkeyAction[] = [
  { id: "palette", combo: "mod+p", ru: "Файлы и команды", en: "Files and commands" },
  { id: "save", combo: "mod+s", ru: "Сохранить файл", en: "Save file" },
  { id: "close-tab", combo: "mod+w", ru: "Закрыть вкладку", en: "Close tab" },
  { id: "open-folder", combo: "mod+o", ru: "Открыть папку", en: "Open folder" },
  { id: "toggle-sidebar", combo: "mod+b", ru: "Показать или скрыть боковую панель", en: "Toggle the sidebar" },
  { id: "toggle-terminal", combo: "mod+j", ru: "Показать или скрыть терминал", en: "Toggle the terminal" },
  { id: "search-project", combo: "mod+shift+f", ru: "Поиск по проекту", en: "Search in project" },
  { id: "open-scm", combo: "mod+shift+g", ru: "Система контроля версий", en: "Source control" },
  { id: "recent", combo: "mod+r", ru: "Недавние папки", en: "Recent folders" },
];

export const HOTKEY_DEFAULTS: Record<string, string> = Object.fromEntries(
  HOTKEY_ACTIONS.map((a) => [a.id, a.combo]),
);

const K_OVERRIDES = "aide.hotkeys";
const MOD_ORDER = ["mod", "ctrl", "alt", "shift"];

function canonKey(key: string): string {
  const k = key.toLowerCase();
  switch (k) {
    case "arrowup":
      return "up";
    case "arrowdown":
      return "down";
    case "arrowleft":
      return "left";
    case "arrowright":
      return "right";
    case "escape":
      return "esc";
    case " ":
    case "spacebar":
      return "space";
    case "backslash":
      return "\\";
    default:
      return k;
  }
}

/** "Shift+Ctrl+B" и "mod+shift+b" — одно и то же: "mod+shift+b". */
export function normalizeCombo(raw: string): string {
  const tokens = raw
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return "";
  const key = canonKey(tokens[tokens.length - 1]);
  if (!key) return "";
  const mods = new Set(tokens.slice(0, -1));
  // mod и ctrl — одно и то же семейство (Ctrl в Windows, Cmd в macOS): держим одно имя.
  if (mods.has("ctrl") && !mods.has("mod")) {
    mods.delete("ctrl");
    mods.add("mod");
  }
  const ordered = MOD_ORDER.filter((m) => mods.has(m));
  return [...ordered, key].join("+");
}

export interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Key name independent of the keyboard layout (Russian layout still gives "b"). */
function keyOf(e: KeyLike): string {
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  switch (e.code) {
    case "BracketLeft":
      return "[";
    case "BracketRight":
      return "]";
    case "Backslash":
      return "\\";
    case "Comma":
      return ",";
    case "Equal":
      return "=";
    case "Minus":
      return "-";
    case "Slash":
      return "/";
    case "Semicolon":
      return ";";
    case "Quote":
      return "'";
    case "Backquote":
      return "`";
    case "Space":
      return "space";
    case "Escape":
      return "esc";
  }
  if (/^Arrow/.test(e.code)) return e.code.slice(5).toLowerCase();
  return canonKey(e.key);
}

/** Combo of a key press; "" when there is no modifier (plain typing is never a shortcut). */
export function comboFromEvent(e: KeyLike): string {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return "";
  const key = keyOf(e);
  if (!key || key === "control" || key === "shift" || key === "alt" || key === "meta") return "";
  const tokens: string[] = [];
  if (e.ctrlKey || e.metaKey) tokens.push("mod");
  if (e.altKey) tokens.push("alt");
  if (e.shiftKey) tokens.push("shift");
  if (!tokens.length) return "";
  return normalizeCombo([...tokens, key].join("+"));
}

const KEY_LABEL: Record<string, string> = {
  mod: "Ctrl",
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  esc: "Esc",
  space: "Space",
};

export function formatCombo(combo: string): string {
  return normalizeCombo(combo)
    .split("+")
    .filter(Boolean)
    .map((token) => {
      const known = KEY_LABEL[token];
      if (known) return known;
      if (token.length === 1) return token.toUpperCase();
      return token.charAt(0).toUpperCase() + token.slice(1);
    })
    .join(" + ");
}

/** Only known actions and usable combos survive a read from storage. */
export function parseOverrides(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const action of HOTKEY_ACTIONS) {
      const value = (parsed as Record<string, unknown>)[action.id];
      if (typeof value !== "string") continue;
      const combo = normalizeCombo(value);
      if (combo && combo !== HOTKEY_DEFAULTS[action.id]) out[action.id] = combo;
    }
    return out;
  } catch {
    return {};
  }
}

export function comboOf(id: string, overrides: Record<string, string>): string {
  return overrides[id] ?? HOTKEY_DEFAULTS[id] ?? "";
}

/** The action already bound to this combo (except `exceptId`), if any. */
export function conflictOf(combo: string, overrides: Record<string, string>, exceptId?: string): string | null {
  const want = normalizeCombo(combo);
  if (!want) return null;
  for (const action of HOTKEY_ACTIONS) {
    if (action.id === exceptId) continue;
    if (comboOf(action.id, overrides) === want) return action.id;
  }
  return null;
}

export function actionForCombo(combo: string, overrides: Record<string, string>): string | null {
  const want = normalizeCombo(combo);
  if (!want) return null;
  for (const action of HOTKEY_ACTIONS) {
    if (comboOf(action.id, overrides) === want) return action.id;
  }
  return null;
}

/** Переопределения в том виде, в каком их хранит localStorage (без действий по умолчанию). */
export function withOverride(
  overrides: Record<string, string>,
  id: string,
  combo: string,
): Record<string, string> {
  const next = { ...overrides };
  const clean = normalizeCombo(combo);
  if (!clean || clean === HOTKEY_DEFAULTS[id]) delete next[id];
  else next[id] = clean;
  return next;
}

/* ── Storage ───────────────────────────────────────────────── */

type Listener = () => void;
const listeners = new Set<Listener>();

export function onHotkeysChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function emit(): void {
  listeners.forEach((f) => f());
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(K_OVERRIDES);
  } catch {
    return null;
  }
}

export function hotkeyOverrides(): Record<string, string> {
  return parseOverrides(readRaw());
}

export function hotkeyCombo(id: string): string {
  return comboOf(id, hotkeyOverrides());
}

export function setHotkey(id: string, combo: string): boolean {
  if (!(id in HOTKEY_DEFAULTS)) return false;
  const clean = normalizeCombo(combo);
  if (!clean) return false;
  const next = withOverride(hotkeyOverrides(), id, clean);
  try {
    if (Object.keys(next).length) localStorage.setItem(K_OVERRIDES, JSON.stringify(next));
    else localStorage.removeItem(K_OVERRIDES);
  } catch {
    return false;
  }
  emit();
  return true;
}

export function resetHotkey(id: string): void {
  if (!(id in HOTKEY_DEFAULTS)) return;
  const next = withOverride(hotkeyOverrides(), id, HOTKEY_DEFAULTS[id]);
  try {
    if (Object.keys(next).length) localStorage.setItem(K_OVERRIDES, JSON.stringify(next));
    else localStorage.removeItem(K_OVERRIDES);
  } catch {
    /* storage unavailable */
  }
  emit();
}

export function resetAllHotkeys(): void {
  try {
    localStorage.removeItem(K_OVERRIDES);
  } catch {
    /* storage unavailable */
  }
  emit();
}
