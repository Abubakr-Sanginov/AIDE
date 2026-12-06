// A message sent with "/command": the model gets the command's instructions, the chat shows only what the user
// typed, with the command highlighted. Both live in the message text, so the queue, retries and saved history need
// nothing extra.

export interface CommandMessage {
  name: string;
  /** What the user typed: the text after the command, or the whole message when the command stood inside it. */
  args: string;
}

const NAME = "[\\p{L}\\p{N}_:-]+";
const HEADER = new RegExp(`^<command name="(${NAME})">\\n([\\s\\S]*?)\\n</command>\\n\\n`, "u");

export function wrapCommand(name: string, args: string, instructions: string): string {
  const body = instructions.split("$ARGUMENTS").join("(текст пользователя — в теге command выше)").trim();
  return `<command name="${name}">\n${args}\n</command>\n\n${body}`;
}

export function parseCommand(content: string): CommandMessage | null {
  const m = HEADER.exec(content);
  return m ? { name: m[1], args: m[2] } : null;
}

/** The same command and instructions with other user text (editing a sent message). */
export function replaceArgs(content: string, args: string): string {
  const m = HEADER.exec(content);
  return m ? `<command name="${m[1]}">\n${args}\n</command>\n\n${content.slice(m[0].length)}` : args;
}

const mentions = (text: string, name: string) => new RegExp(`(^|\\s)/${name.replace(/[-:]/g, "\\$&")}(?=$|[\\s.,!?])`).test(text);

/** What the chat shows for a message. */
export function displayText(content: string): string {
  const c = parseCommand(content);
  if (!c) return content;
  return mentions(c.args, c.name) ? c.args : `/${c.name}${c.args ? " " + c.args : ""}`;
}

/** Text split around the first "/name", for highlighting; null when it is not there. */
export function splitAtCommand(text: string, name: string): [string, string, string] | null {
  const token = "/" + name;
  const m = new RegExp(`(^|\\s)/${name.replace(/[-:]/g, "\\$&")}(?=$|[\\s.,!?])`).exec(text);
  if (!m) return null;
  const at = m.index + m[1].length;
  return [text.slice(0, at), token, text.slice(at + token.length)];
}

/** The first of `names` written inside a message ("сделай это /brag пожалуйста"). */
export function commandInside(text: string, names: readonly string[]): string | null {
  let best: { name: string; at: number } | null = null;
  for (const name of names) {
    const parts = splitAtCommand(text, name);
    if (parts && (!best || parts[0].length < best.at)) best = { name, at: parts[0].length };
  }
  return best?.name ?? null;
}
