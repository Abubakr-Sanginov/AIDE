// Cost of answers. Prices differ between providers and change often, so none are built in: the user enters the price
// of a model once (USD per million tokens) and it is kept on this computer.

export interface Price {
  input: number;
  output: number;
  /** Price of input read from the provider's prompt cache; without it the input price is used. */
  cached?: number;
}

export interface Usage {
  input: number;
  output: number;
  cached: number;
}

const KEY = "aide.modelPrices";

export const priceKey = (providerId: string, model: string) => `${providerId}/${model}`;

const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100_000;

/** Saved prices; malformed entries are dropped. */
export function parsePrices(raw: string | null): Record<string, Price> {
  const out: Record<string, Price> = {};
  try {
    const data: unknown = raw ? JSON.parse(raw) : null;
    if (!data || typeof data !== "object" || Array.isArray(data)) return out;
    for (const [key, value] of Object.entries(data)) {
      const p = value as Partial<Price> | null;
      if (p && valid(p.input) && valid(p.output)) out[key] = { input: p.input, output: p.output, ...(valid(p.cached) ? { cached: p.cached } : {}) };
    }
  } catch {
    /* corrupt value: no prices */
  }
  return out;
}

/** Cost in USD. `usage.cached` is part of `usage.input`. */
export function costOf(usage: Usage, price: Price): number {
  const cached = Math.min(usage.cached, usage.input);
  return ((usage.input - cached) * price.input + cached * (price.cached ?? price.input) + usage.output * price.output) / 1_000_000;
}

export function formatCost(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.0001) return "<$0.0001";
  return `$${usd.toFixed(usd < 1 ? 4 : 2)}`;
}

export function loadPrices(): Record<string, Price> {
  try {
    return parsePrices(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

export function storePrices(prices: Record<string, Price>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prices));
  } catch {
    /* storage unavailable: prices last until restart */
  }
}
