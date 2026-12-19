// Чистые «карманные» инструменты разработчика для команд палитры: JSON, цвета, JWT, время, CSV, хэши, генераторы.
// Всё работает локально; случайность — только через crypto (не Math.random).

/** Рекурсивно отсортировать ключи JSON и вернуть с отступом 2. Невалидный JSON → null. */
export function sortJsonKeys(text: string): string | null {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort((a, b) => a.localeCompare(b))) out[k] = walk((v as Record<string, unknown>)[k]);
      return out;
    }
    return v;
  };
  try {
    return JSON.stringify(walk(JSON.parse(text)), null, 2);
  } catch {
    return null;
  }
}

/** Ведущие табы → пробелы (только отступ в начале строки). */
export function tabsToSpaces(text: string, size = 2): string {
  return text.replace(/^\t+/gm, (m) => " ".repeat(size).repeat(m.length));
}

/** Ведущие группы из `size` пробелов → табы; «хвост» меньше размера остаётся пробелами. */
export function spacesToTabs(text: string, size = 2): string {
  return text.replace(/^ +/gm, (m) => "\t".repeat(Math.floor(m.length / size)) + " ".repeat(m.length % size));
}

export const toLf = (text: string): string => text.replace(/\r\n?/g, "\n");
export const toCrLf = (text: string): string => toLf(text).replace(/\n/g, "\r\n");

/** #rgb / #rrggbb ⇄ rgb(r, g, b). Любой другой текст → null. */
export function convertColor(text: string): string | null {
  const t = text.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(t);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = [...h].map((c) => c + c).join("");
    const n = parseInt(h, 16);
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  }
  const rgb = /^rgb\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)$/i.exec(t);
  if (rgb) {
    const parts = rgb.slice(1, 4).map(Number);
    if (parts.some((p) => p > 255)) return null;
    return "#" + parts.map((p) => p.toString(16).padStart(2, "0")).join("");
  }
  return null;
}

function b64urlToUtf8(s: string): string | null {
  try {
    const std = s.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(std + "=".repeat((4 - (std.length % 4)) % 4));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/**
 * Показать заголовок и тело JWT. Подпись НЕ проверяется — это только просмотр содержимого,
 * доверять такому токену нельзя. Не JWT → null.
 */
export function decodeJwt(text: string): string | null {
  const parts = text.trim().split(".");
  if (parts.length !== 3) return null;
  const parsed: unknown[] = [];
  for (const p of parts.slice(0, 2)) {
    const json = b64urlToUtf8(p);
    if (json === null) return null;
    try {
      parsed.push(JSON.parse(json));
    } catch {
      return null;
    }
  }
  return JSON.stringify({ header: parsed[0], payload: parsed[1] }, null, 2);
}

/** Unix-время (секунды или миллисекунды) → ISO-дата, а ISO-дата → секунды. Иначе null. */
export function convertTimestamp(text: string): string | null {
  const t = text.trim();
  if (/^\d{10}$|^\d{13}$/.test(t)) {
    const ms = t.length === 10 ? Number(t) * 1000 : Number(t);
    return new Date(ms).toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) {
    const ms = Date.parse(t);
    return Number.isNaN(ms) ? null : String(Math.floor(ms / 1000));
  }
  return null;
}

/** Десятичное ⇄ шестнадцатеричное целое: `255` → `0xff`, `0xff` → `255`. */
export function convertRadix(text: string): string | null {
  const t = text.trim();
  if (/^\d{1,15}$/.test(t)) return "0x" + Number(t).toString(16);
  const m = /^0x([0-9a-f]{1,13})$/i.exec(t);
  return m ? String(parseInt(m[1], 16)) : null;
}

export function htmlEscape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export function htmlUnescape(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e] as string);
}

/** Разобрать CSV (кавычки, "" внутри, запятая или `;` или таб) в строки ячеек. */
export function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = [",", ";", "\t"].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delim) (row.push(cell), (cell = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) (row.push(cell), rows.push(row));
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

/** CSV → таблица Markdown (первая строка — заголовок). Пустой ввод → null. */
export function csvToMarkdown(text: string): string | null {
  const rows = parseCsv(text);
  if (rows.length === 0) return null;
  const width = Math.max(...rows.map((r) => r.length));
  const fmtRow = (r: string[]) =>
    "| " + Array.from({ length: width }, (_, i) => (r[i] ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ")).join(" | ") + " |";
  return [fmtRow(rows[0]), "| " + Array(width).fill("---").join(" | ") + " |", ...rows.slice(1).map(fmtRow)].join("\n");
}

/** SHA-256 (hex) строки в UTF-8. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const newUuid = (): string => crypto.randomUUID();

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+";

/** Случайный пароль без смещения (rejection sampling по crypto.getRandomValues). */
export function randomPassword(length = 20): string {
  const n = Math.min(Math.max(Math.floor(length), 8), 128);
  const limit = 256 - (256 % PASSWORD_ALPHABET.length);
  let out = "";
  const buf = new Uint8Array(64);
  while (out.length < n) {
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit && out.length < n) out += PASSWORD_ALPHABET[b % PASSWORD_ALPHABET.length];
    }
  }
  return out;
}

const LOREM =
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.";

export function loremIpsum(paragraphs = 3): string {
  return Array(Math.min(Math.max(paragraphs, 1), 20)).fill(LOREM).join("\n\n");
}
