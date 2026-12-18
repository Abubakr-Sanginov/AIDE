// Дневной лимит расходов на ИИ. Считается по ценам, которые пользователь указал сам
// (lib/pricing.ts): ответы моделей без цены в лимит не входят — придумывать цену нельзя.
import { costOf, formatCost, loadPrices, type Usage } from "./pricing.ts";

export const LIMIT_KEY = "aide.spendLimitUsd";
export const LEDGER_KEY = "aide.spendLedger";
/** Верхняя граница лимита: опечатка в поле не должна отключать модели навсегда. */
export const MAX_LIMIT_USD = 10_000;

export interface SpendLedger {
  /** День, за который посчитан расход, по местному времени. */
  day: string;
  usd: number;
}

/** День по местному времени: лимит обнуляется в полночь там, где сидит человек. */
export function dayKey(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}

/** 0 — лимита нет. Мусор и отрицательные числа тоже означают «без лимита». */
export function parseLimit(raw: string | null): number {
  if (raw === null || raw.trim() === "") return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= MAX_LIMIT_USD ? n : 0;
}

export function parseLedger(raw: string | null): SpendLedger | null {
  try {
    const data: unknown = raw ? JSON.parse(raw) : null;
    if (!data || typeof data !== "object") return null;
    const { day, usd } = data as Partial<SpendLedger>;
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) return null;
    return { day, usd };
  } catch {
    return null;
  }
}

/** Прибавляет расход; новый день начинает счёт заново. */
export function addSpend(ledger: SpendLedger | null, day: string, usd: number): SpendLedger {
  const base = ledger && ledger.day === day ? ledger.usd : 0;
  return { day, usd: base + (Number.isFinite(usd) && usd > 0 ? usd : 0) };
}

export function spentOn(ledger: SpendLedger | null, day: string): number {
  return ledger && ledger.day === day ? ledger.usd : 0;
}

/** Лимит 0 — без ограничения. */
export function limitReached(spent: number, limit: number): boolean {
  return limit > 0 && spent >= limit;
}

export function loadLimit(): number {
  try {
    return parseLimit(localStorage.getItem(LIMIT_KEY));
  } catch {
    return 0;
  }
}

export function storeLimit(usd: number): void {
  try {
    localStorage.setItem(LIMIT_KEY, String(parseLimit(String(usd))));
  } catch {
    /* хранилище недоступно: лимит живёт до перезапуска */
  }
}

export function loadLedger(): SpendLedger | null {
  try {
    return parseLedger(localStorage.getItem(LEDGER_KEY));
  } catch {
    return null;
  }
}

/**
 * Учитывает расход ответа и возвращает потраченное за сегодня.
 * Ответ модели без указанной цены счёт не меняет.
 */
export function recordSpend(key: string, usage: Usage | undefined, now: Date = new Date()): number {
  const day = dayKey(now);
  const ledger = loadLedger();
  if (!usage) return spentOn(ledger, day);
  const price = loadPrices()[key];
  const next = addSpend(ledger, day, price ? costOf(usage, price) : 0);
  try {
    localStorage.setItem(LEDGER_KEY, JSON.stringify(next));
  } catch {
    /* некуда записать: счёт останется прежним */
  }
  return spentOn(next, day);
}

/** Текст отказа, если дневной лимит уже исчерпан; `null` — можно отправлять запрос. */
export function spendBlockReason(ru: boolean, now: Date = new Date()): string | null {
  const limit = loadLimit();
  if (!limit) return null;
  const spent = spentOn(loadLedger(), dayKey(now));
  if (!limitReached(spent, limit)) return null;
  return ru
    ? `Дневной лимит расходов исчерпан: ${formatCost(spent)} из ${formatCost(limit)}. Лимит можно изменить в шапке чата.`
    : `Daily spending limit reached: ${formatCost(spent)} of ${formatCost(limit)}. The limit can be changed in the chat header.`;
}
