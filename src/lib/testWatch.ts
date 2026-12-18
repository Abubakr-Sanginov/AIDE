// Watch-режим панели «Тесты»: после сохранения файла перезапускает только упавшие тесты.
// Решение о перезапуске — чистая функция, поэтому его можно проверить без интерфейса.

export interface WatchInput {
  /** Слежение включено пользователем. */
  watching: boolean;
  /** Прогон ещё идёт — новый не запускаем. */
  running: boolean;
  /** Сколько тестов упало в последнем прогоне. */
  failed: number;
  /** Сколько миллисекунд прошло с прошлого автоматического перезапуска. */
  sinceLastMs: number;
}

/** Сохранение пачки файлов (форматирование, массовая замена) даёт один перезапуск, а не десяток. */
export const WATCH_DEBOUNCE_MS = 700;
/** Но если файлы сохраняют постоянно, прогоны всё равно не идут чаще, чем раз в этот промежуток. */
export const WATCH_MIN_GAP_MS = 1500;

export function shouldRerunAfterSave(input: WatchInput): boolean {
  if (!input.watching || input.running) return false;
  if (input.failed <= 0) return false;
  return input.sinceLastMs >= WATCH_MIN_GAP_MS;
}

/** Сколько упавших тестов в сводке последнего прогона (0 — перезапускать нечего). */
export function failedCount(summary: { failed?: number } | null): number {
  const n = summary?.failed;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}
