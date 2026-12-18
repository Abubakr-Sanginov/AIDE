// Editor look and behaviour: word wrap, font size, tab width, autosave, format on save.
// Stored in localStorage (one key per value, mirrored to disk by persist.ts); open
// editors listen and re-apply at once, without reopening the file.

export const EDITOR_FONT_SIZES = [12, 13, 14, 16, 18] as const;
export const EDITOR_TAB_SIZES = [2, 4, 8] as const;
/** 0 — выключено, иначе пауза после последней правки в миллисекундах. */
export const AUTO_SAVE_OPTIONS = [0, 1500, 4000] as const;

const K_WRAP = "aide.editor.wordWrap";
const K_FONT = "aide.editor.fontSize";
const K_TAB = "aide.editor.tabSize";
const K_AUTOSAVE = "aide.editor.autoSave";
const K_FORMAT = "aide.editor.formatOnSave";

const DEFAULT_FONT = 14;
const DEFAULT_TAB = 2;

type Listener = () => void;
const listeners = new Set<Listener>();

/** Editors subscribe to re-apply changed options while the file stays open. */
export function onEditorSettingsChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function emit(): void {
  listeners.forEach((f) => f());
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
  emit();
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function editorWordWrap(): boolean {
  return read(K_WRAP) === "1";
}

export function setEditorWordWrap(on: boolean): void {
  write(K_WRAP, on ? "1" : "0");
}

export function editorFontSize(): number {
  const raw = read(K_FONT);
  if (raw === null || raw.trim() === "") return DEFAULT_FONT;
  return clampInt(Number(raw), 10, 24, DEFAULT_FONT);
}

export function setEditorFontSize(px: number): void {
  write(K_FONT, String(clampInt(px, 10, 24, DEFAULT_FONT)));
}

export function editorTabSize(): number {
  const raw = read(K_TAB);
  if (raw === null || raw.trim() === "") return DEFAULT_TAB;
  return clampInt(Number(raw), 1, 8, DEFAULT_TAB);
}

export function setEditorTabSize(n: number): void {
  write(K_TAB, String(clampInt(n, 1, 8, DEFAULT_TAB)));
}

/** Pause after the last edit before a dirty tab is written; 0 — autosave is off. */
export function autoSaveDelayMs(): number {
  const raw = read(K_AUTOSAVE);
  if (raw === null || raw.trim() === "") return 0;
  const ms = clampInt(Number(raw), 0, 60_000, 0);
  return ms > 0 ? ms : 0;
}

export function setAutoSaveDelayMs(ms: number): void {
  write(K_AUTOSAVE, String(clampInt(ms, 0, 60_000, 0)));
}

export function formatOnSave(): boolean {
  return read(K_FORMAT) === "1";
}

export function setFormatOnSave(on: boolean): void {
  write(K_FORMAT, on ? "1" : "0");
}
