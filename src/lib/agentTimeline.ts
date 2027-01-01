// Лента действий агента за разговор: что читал, что менял, какие команды запускал. Считается из сообщений чата.

export type ActionKind = "write" | "command" | "read" | "web" | "other";

export interface ActionSource {
  id: string;
  role: "user" | "assistant";
  tools?: { tool: string; args: string; status: string }[];
}

export interface AgentAction {
  /** Ответ, в котором это было: по нему можно отменить правки. */
  messageId: string;
  kind: ActionKind;
  tool: string;
  target: string;
  status: string;
}

/** Инструменты с «write/create» в имени, которые не меняют файлы проекта: план, задачи, память. */
const NOT_FILE_TOOLS = /^(?:mcp__memory__|todo_write$|remember_note$)/i;

export function kindOf(tool: string): ActionKind {
  if (!NOT_FILE_TOOLS.test(tool) && /write|edit|patch|create|delete|rename|apply/i.test(tool)) return "write";
  if (/command|terminal|shell|run_|exec/i.test(tool)) return "command";
  if (/fetch|web|browser|search_web/i.test(tool)) return "web";
  if (/read|list|search|grep|glob|outline|tree|diagnostics/i.test(tool)) return "read";
  return "other";
}

/** Главное из аргументов инструмента: путь, команда, адрес или запрос — одной строкой. */
export function targetOf(args: string): string {
  let text = args;
  try {
    const parsed = JSON.parse(args) as unknown;
    if (parsed && typeof parsed === "object") {
      const o = parsed as Record<string, unknown>;
      const hit = ["path", "command", "cmd", "url", "query", "pattern", "name"].map((k) => o[k]).find((v) => typeof v === "string" && v);
      if (typeof hit === "string") text = hit;
    }
  } catch {
    // Аргументы уже строкой.
  }
  text = text.replace(/\s+/g, " ").trim();
  return text.length > 160 ? text.slice(0, 159) + "…" : text;
}

export function agentTimeline(messages: readonly ActionSource[]): AgentAction[] {
  const out: AgentAction[] = [];
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const t of m.tools ?? []) out.push({ messageId: m.id, kind: kindOf(t.tool), tool: t.tool, target: targetOf(t.args), status: t.status });
  }
  return out;
}

export function countActions(actions: readonly AgentAction[]): Record<ActionKind, number> {
  const out: Record<ActionKind, number> = { write: 0, command: 0, read: 0, web: 0, other: 0 };
  for (const a of actions) out[a.kind]++;
  return out;
}
