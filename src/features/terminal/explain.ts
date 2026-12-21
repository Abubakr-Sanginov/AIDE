import { getTerm } from "@/features/terminal/xterms";
import { handOffToAgent, type HandOff } from "@/features/insight/agent";
import { appLang, isRuLike } from "@/i18n/ruLike";
import { tailOutput, terminalExplainPrompt } from "@/lib/terminalPrompt";

/** Текст последних строк терминала (из буфера xterm), чтобы отправить его агенту. */
export function terminalTail(id: string): string {
  const term = getTerm(id)?.term;
  if (!term) return "";
  const buf = term.buffer.active;
  const lines: string[] = [];
  for (let i = Math.max(0, buf.length - 200); i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? "");
  return tailOutput(lines);
}

/** Отправить вывод активного терминала агенту: «разобрать ошибку». Пустой терминал агенту не отправляется. */
export function explainTerminal(id: string): HandOff | "empty" {
  const out = terminalTail(id);
  if (!out.trim()) return "empty";
  return handOffToAgent(terminalExplainPrompt(isRuLike(appLang()) ? "ru" : "en", out));
}
