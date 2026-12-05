// Generation speed of a streamed answer. Providers report exact token counts only at the end (and those include
// tool calls and hidden reasoning that are never streamed as text), so the speed is estimated from the text that
// arrives, and shown with "≈".

/** A longer silence is a tool running or a permission question, not generation: it is left out. */
export const MAX_GAP_MS = 2000;
/** Less measured time than this gives a meaningless number. */
const MIN_MEASURED_MS = 500;

export interface SpeedMeter {
  lastAt: number | null;
  tokens: number;
  ms: number;
}

export const newMeter = (): SpeedMeter => ({ lastAt: null, tokens: 0, ms: 0 });

/** About 4 Latin characters per token; Cyrillic and other scripts take about 2. */
export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++;
    else other++;
  }
  return ascii / 4 + other / 2;
}

/** A piece counts together with the time it took; the first one (and the first after a pause) only starts the clock. */
export function addPiece(m: SpeedMeter, text: string, now: number): void {
  const gap = m.lastAt === null ? null : now - m.lastAt;
  if (gap !== null && gap >= 0 && gap <= MAX_GAP_MS) {
    m.ms += gap;
    m.tokens += estimateTokens(text);
  }
  m.lastAt = now;
}

export function tokensPerSecond(m: SpeedMeter): number | undefined {
  if (m.ms < MIN_MEASURED_MS || m.tokens <= 0) return undefined;
  return Math.round((m.tokens * 1000) / m.ms);
}

/** "0.8 s", "12 s", "2 min 5 s". */
export function formatDuration(ms: number, ru: boolean): string {
  const [sec, min] = ru ? ["с", "мин"] : ["s", "min"];
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} ${sec}`;
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total} ${sec}` : `${Math.floor(total / 60)} ${min} ${total % 60} ${sec}`;
}
