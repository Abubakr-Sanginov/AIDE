// Debugger breakpoints: pure state helpers (the UI and the Tauri calls live in features/debug).

/** Breakpoints of all files, keyed by pathKey(path). Lines are 1-based, sorted, without repeats. */
export type Breakpoints = Record<string, { path: string; lines: number[] }>;

/** Same file whatever the spelling: Windows paths compare without case and with / instead of \. */
export function pathKey(path: string): string {
  const s = path.replace(/\\/g, "/");
  return /^[a-zA-Z]:\//.test(s) || path.includes("\\") ? s.toLowerCase() : s;
}

export function linesOf(bps: Breakpoints, path: string): number[] {
  return bps[pathKey(path)]?.lines ?? [];
}

export function hasBreakpoint(bps: Breakpoints, path: string, line: number): boolean {
  return linesOf(bps, path).includes(line);
}

function cleanLines(lines: number[]): number[] {
  return [...new Set(lines.filter((l) => Number.isInteger(l) && l >= 1))].sort((a, b) => a - b);
}

/** Replaces the lines of one file (an empty list removes the file). Returns the same object if nothing changed. */
export function setLines(bps: Breakpoints, path: string, lines: number[]): Breakpoints {
  const key = pathKey(path);
  const next = cleanLines(lines);
  const prev = bps[key]?.lines ?? [];
  if (next.length === prev.length && next.every((l, i) => l === prev[i])) return bps;
  const out = { ...bps };
  if (next.length === 0) delete out[key];
  else out[key] = { path, lines: next };
  return out;
}

/** Click in the gutter: adds the breakpoint, or removes it if the line already has one. */
export function toggleBreakpoint(bps: Breakpoints, path: string, line: number): Breakpoints {
  const lines = linesOf(bps, path);
  return setLines(bps, path, lines.includes(line) ? lines.filter((l) => l !== line) : [...lines, line]);
}

/** Argument for the `dap_start` command. */
export function toStartFiles(bps: Breakpoints): { path: string; lines: number[] }[] {
  return Object.values(bps).map((b) => ({ path: b.path, lines: b.lines }));
}

/** Only JavaScript can be debugged for now (Node.js). */
export function canDebug(fileName: string): boolean {
  return /\.(js|mjs|cjs)$/i.test(fileName);
}

/**
 * The expression under the mouse for the value tooltip: an identifier or a chain `a.b.c`.
 * Anything with calls, operators or brackets is refused, so hovering never runs code of the program.
 */
export function hoverExpression(lineText: string, offset: number): string | null {
  const isId = (c: string | undefined) => !!c && /[A-Za-z0-9_$]/.test(c);
  if (offset < 0 || offset > lineText.length) return null;
  let from = offset;
  let to = offset;
  while (from > 0 && (isId(lineText[from - 1]) || lineText[from - 1] === ".")) from--;
  while (to < lineText.length && isId(lineText[to])) to++;
  const expr = lineText.slice(from, to);
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$/.test(expr)) return null;
  if (/^(?:if|for|while|function|return|const|let|var|new|typeof|class|else|switch|case|await|async|import|export|true|false|null|undefined|this)$/.test(expr)) return null;
  return expr;
}
