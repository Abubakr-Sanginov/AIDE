// A chat as a Markdown file: questions and answers. Thinking, tool output and attached file contents are left out,
// they may hold secrets that were never part of the visible conversation.

export interface ExportedMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: { name: string }[];
  summary?: boolean;
}

export function chatToMarkdown(messages: readonly ExportedMessage[], ru: boolean): string {
  const parts = [ru ? "# Чат AIDE" : "# AIDE chat"];
  for (const m of messages) {
    const files = m.attachments?.map((a) => a.name).join(", ");
    if (!m.content.trim() && !files) continue;
    const who = m.summary ? (ru ? "Сводка" : "Summary") : m.role === "user" ? (ru ? "Вы" : "You") : ru ? "Агент" : "Agent";
    parts.push(`## ${who}`);
    if (files) parts.push(`_${ru ? "Вложения" : "Attachments"}: ${files}_`);
    if (m.content.trim()) parts.push(m.content.trim());
  }
  return parts.join("\n\n") + "\n";
}
