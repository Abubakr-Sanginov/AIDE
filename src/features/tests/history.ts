// История прогонов панели «Тесты»: помним её между перезапусками.
// Чистые правила разбора и сведения — здесь, ключ localStorage — aide.tests.history
// (persist.ts зеркалит его в файл настроек приложения).

export interface TestRunRecord {
  at: number;
  ok: boolean | null;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  /** Имя теста или файл, если прогон был с одним фильтром. */
  filter: string | null;
  runnerId: string;
  /** Файл, если прогон был «только этот файл». */
  file?: string;
  /** Несколько имён для «прогнать только упавшие». */
  filters?: string[];
}

export const TESTS_HISTORY_KEY = "aide.tests.history";
export const MAX_HISTORY = 20;
const MAX_ROOTS = 5;

export type HistoryMap = Record<string, TestRunRecord[]>;

export function rootKey(root: string): string {
  return root.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "").toLowerCase();
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;
}

function cleanRecord(raw: unknown): TestRunRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.runnerId !== "string" || !r.runnerId) return null;
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0) return null;
  const record: TestRunRecord = {
    at: Math.round(r.at),
    ok: r.ok === true ? true : r.ok === false ? false : null,
    passed: num(r.passed),
    failed: num(r.failed),
    skipped: num(r.skipped),
    durationMs: num(r.durationMs),
    filter: typeof r.filter === "string" && r.filter ? r.filter.slice(0, 200) : null,
    runnerId: r.runnerId.slice(0, 80),
  };
  if (typeof r.file === "string" && r.file) record.file = r.file.slice(0, 400);
  if (Array.isArray(r.filters)) {
    const names = r.filters.filter((v): v is string => typeof v === "string" && v !== "").slice(0, 30);
    if (names.length) record.filters = names;
  }
  return record;
}

export function parseHistoryMap(raw: string | null): HistoryMap {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: HistoryMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const records = value
        .map(cleanRecord)
        .filter((r): r is TestRunRecord => r !== null)
        .slice(0, MAX_HISTORY);
      if (records.length) out[key] = records;
    }
    return out;
  } catch {
    return {};
  }
}

export function historyFor(map: HistoryMap, root: string | null): TestRunRecord[] {
  if (!root) return [];
  return map[rootKey(root)] ?? [];
}

/** Новый прогон впереди; старые проекты забываются, если их накопилось больше MAX_ROOTS. */
export function withRun(map: HistoryMap, root: string | null, record: TestRunRecord): HistoryMap {
  if (!root) return map;
  const key = rootKey(root);
  const next: HistoryMap = { ...map, [key]: [record, ...(map[key] ?? [])].slice(0, MAX_HISTORY) };
  const keys = Object.keys(next);
  if (keys.length > MAX_ROOTS) {
    const stale = keys
      .filter((k) => k !== key)
      .sort((a, b) => (next[a][0]?.at ?? 0) - (next[b][0]?.at ?? 0));
    while (Object.keys(next).length > MAX_ROOTS && stale.length) delete next[stale.shift() as string];
  }
  return next;
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(TESTS_HISTORY_KEY);
  } catch {
    return null;
  }
}

export function loadHistory(root: string | null): TestRunRecord[] {
  return historyFor(parseHistoryMap(readRaw()), root);
}

export function saveRun(root: string | null, record: TestRunRecord): void {
  if (!root) return;
  const next = withRun(parseHistoryMap(readRaw()), root, record);
  try {
    localStorage.setItem(TESTS_HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}
