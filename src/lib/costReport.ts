// "/cost" and "/doctor": reports built on this computer, nothing is sent to a model.
import { costOf, formatCost, type Price, type Usage } from "./pricing.ts";

export interface CostedMessage {
  usage?: Usage;
  priceKey?: string;
}

export function costLines(chats: { title: string; messages: readonly CostedMessage[] }[], prices: Record<string, Price>, ru: boolean): string[] {
  return chats.map(({ title, messages }) => {
    let input = 0;
    let output = 0;
    let money = 0;
    let unpriced = 0;
    for (const m of messages) {
      if (!m.usage) continue;
      input += m.usage.input;
      output += m.usage.output;
      const price = m.priceKey ? prices[m.priceKey] : undefined;
      if (price) money += costOf(m.usage, price);
      else unpriced++;
    }
    const tokens = ru ? `вход ${input}, выход ${output} токенов` : `${input} input, ${output} output tokens`;
    const note = unpriced > 0 ? (ru ? ` (без цены: ${unpriced} отв.)` : ` (${unpriced} answers without a price)`) : "";
    return `${title}: ${tokens} · ${formatCost(money)}${note}`;
  });
}
