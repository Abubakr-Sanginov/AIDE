// Settings of the model's code completion (stored in localStorage, one key per value).

import { COMPLETION_HOURLY_LIMIT, hitsLeft, isMutedPath, parseHits, parseMuted, takeHit, toggleMuted } from "./completionBudget";

export const COMPLETION_DELAY_OPTIONS = [400, 700, 1200] as const;
export const COMPLETION_MAX_LINES_OPTIONS = [4, 8, 12] as const;

const K_ENABLED = "aide.completion";
const K_DELAY = "aide.completion.delay";
const K_CURSOR = "aide.completion.cursor";
const K_MAX_LINES = "aide.completion.maxLines";
const K_MODEL = "aide.completion.model";

const DEFAULT_DELAY = 700;
const DEFAULT_MAX_LINES = 12;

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
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function completionEnabled(): boolean {
  return read(K_ENABLED) === "1";
}

export function setCompletionEnabled(on: boolean): void {
  write(K_ENABLED, on ? "1" : "0");
}

export function completionDelayMs(): number {
  const raw = read(K_DELAY);
  if (raw === null || raw.trim() === "") return DEFAULT_DELAY;
  return clampInt(Number(raw), 200, 5000, DEFAULT_DELAY);
}

export function setCompletionDelayMs(ms: number): void {
  write(K_DELAY, String(clampInt(ms, 200, 5000, DEFAULT_DELAY)));
}

/** Ask also on focus/cursor movement; when off, only after typing or by hand. */
export function completionOnCursor(): boolean {
  return read(K_CURSOR) !== "0";
}

export function setCompletionOnCursor(on: boolean): void {
  write(K_CURSOR, on ? "1" : "0");
}

export function completionMaxLines(): number {
  const raw = read(K_MAX_LINES);
  if (raw === null || raw.trim() === "") return DEFAULT_MAX_LINES;
  return clampInt(Number(raw), 1, 40, DEFAULT_MAX_LINES);
}

export function setCompletionMaxLines(lines: number): void {
  write(K_MAX_LINES, String(clampInt(lines, 1, 40, DEFAULT_MAX_LINES)));
}

/** A model chosen for completion for one provider; empty means "the chat model". */
export function completionModelFor(providerId: string): string {
  try {
    const raw = read(K_MODEL);
    if (!raw) return "";
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
    const value = (parsed as Record<string, unknown>)[providerId];
    return typeof value === "string" ? value.trim().slice(0, 200) : "";
  } catch {
    return "";
  }
}

export function setCompletionModelFor(providerId: string, model: string): void {
  try {
    const data: Record<string, string> = {};
    const raw = read(K_MODEL);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (key.length <= 80 && typeof value === "string") data[key] = value.trim().slice(0, 200);
        }
      }
    }
    const clean = model.trim().slice(0, 200);
    if (clean) data[providerId] = clean;
    else delete data[providerId];
    write(K_MODEL, JSON.stringify(data));
  } catch {
    /* storage unavailable */
  }
}

/* ── Hourly allowance and muted files ─────────────────────── */

const K_HITS = "aide.completion.hits";
const K_MUTED = "aide.completion.muted";

/** Сколько запросов к модели осталось в текущем часе. */
export function completionHitsLeft(now = Date.now()): number {
  return hitsLeft(parseHits(read(K_HITS)), now, COMPLETION_HOURLY_LIMIT);
}

export { COMPLETION_HOURLY_LIMIT };

/** Занимает место в часовом лимите; false — лимит исчерпан, запрос не отправляем. */
export function completionTakeSlot(now = Date.now()): boolean {
  const res = takeHit(parseHits(read(K_HITS)), now, COMPLETION_HOURLY_LIMIT);
  write(K_HITS, JSON.stringify(res.hits));
  return res.allowed;
}

export function completionMutedPaths(): string[] {
  return parseMuted(read(K_MUTED));
}

export function completionMuted(path: string): boolean {
  return isMutedPath(completionMutedPaths(), path);
}

/** Переключает «не подсказывать в этом файле»; возвращает true, если файл теперь в списке. */
export function toggleCompletionMuted(path: string): boolean {
  const next = toggleMuted(completionMutedPaths(), path);
  write(K_MUTED, JSON.stringify(next));
  return isMutedPath(next, path);
}

export function clearCompletionMuted(): void {
  write(K_MUTED, "[]");
}
