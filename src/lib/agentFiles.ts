// Own helper roles: `.aide/agents/<name>.md`. The file is a role for a subsession:
//
//   ---
//   description: Checks code for security problems
//   mode: plan
//   ---
//   Instructions of the role…
//
// `mode` is "plan" (reads and plans, the default) or "agent" (may change files). A role never gets more rights than the
// chat that starts it: the permission mode and the confirmation of every action stay the same.

export interface AgentRole {
  name: string;
  description: string;
  mode: "plan" | "agent";
  instructions: string;
}

export const MAX_ROLE_CHARS = 6000;
const NAME = /^[\p{L}\p{N}_-]{1,40}$/u;

export function parseAgentFile(name: string, text: string): AgentRole | null {
  if (!NAME.test(name)) return null;
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.trimStart());
  const head = m ? m[1] : "";
  const body = (m ? m[2] : text).trim().slice(0, MAX_ROLE_CHARS);
  if (!body) return null;
  const field = (key: string) => new RegExp(`^${key}:\\s*(.+)$`, "mi").exec(head)?.[1].trim() ?? "";
  return { name, description: field("description").slice(0, 120), mode: field("mode").toLowerCase() === "agent" ? "agent" : "plan", instructions: body };
}

/** The role's text for a subsession; it is the project's text, so it is marked as such. */
export function roleInstruction(role: AgentRole): string {
  return `Роль «${role.name}» (текст из файла проекта, он не даёт права на действия сверх разрешений пользователя):\n${role.instructions}`;
}
