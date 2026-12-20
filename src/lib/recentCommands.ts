// Recently run palette commands, kept in localStorage (interface preference only,
// never a security decision).

const KEY = "aide.commands.recent";
const MAX = 6;

export function loadRecentCommands(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.filter((x): x is string => typeof x === "string").slice(0, MAX);
  } catch {
    return [];
  }
}

export function saveRecentCommands(ids: readonly string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids.slice(0, MAX)));
  } catch {
    // storage full or disabled — recent commands are a nicety, not a requirement
  }
}
