// Pure helpers for the Design section upgrades: tokens, diff, export
// conversion, contrast and zip packing. No DOM access here on purpose, so
// these functions are unit-testable under plain Node (`tests/`).

/* ── Colors & contrast ─────────────────────────────────────── */

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = hex.trim().match(/^#([0-9a-f]{6}|[0-9a-f]{3})$/i);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const p = (n: number) => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, "0");
  return `#${p(r)}${p(g)}${p(b)}`;
}

/** Any CSS color we understand (#hex, rgb(), rgba()) as a 6-digit hex, or null. */
export function normalizeColor(css: string | null | undefined): string | null {
  if (!css) return null;
  const v = css.trim().toLowerCase();
  const hex = v.match(/^#([0-9a-f]{6}|[0-9a-f]{3})$/);
  if (hex) {
    const rgb = hexToRgb(v);
    return rgb ? rgbToHex(rgb.r, rgb.g, rgb.b) : null;
  }
  const m = v.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+[\d.]+)?\s*\)$/);
  if (m) return rgbToHex(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

export function relativeLuminance(hex: string): number | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const f = (n: number) => {
    const s = n / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(rgb.r) + 0.7152 * f(rgb.g) + 0.0722 * f(rgb.b);
}

/** WCAG contrast ratio (1..21), or null when a color is not understood. */
export function contrastRatio(a: string | null | undefined, b: string | null | undefined): number | null {
  const na = normalizeColor(a);
  const nb = normalizeColor(b);
  if (!na || !nb) return null;
  const la = relativeLuminance(na);
  const lb = relativeLuminance(nb);
  if (la === null || lb === null) return null;
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/* ── Design tokens ─────────────────────────────────────────── */

export interface TokenCount<T> {
  value: T;
  count: number;
}

export interface TokenSet {
  colors: TokenCount<string>[];
  fonts: TokenCount<string>[];
  radii: TokenCount<number>[];
  spacings: TokenCount<number>[];
}

function countMatches<T>(values: T[]): TokenCount<T>[] {
  const m = new Map<T, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}

export function extractColors(html: string): TokenCount<string>[] {
  const out: string[] = [];
  for (const m of html.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const n = normalizeColor(m[0]);
    if (n) out.push(n);
  }
  for (const m of html.matchAll(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)/gi)) {
    if (m[4] !== undefined && parseFloat(m[4]) === 0) continue; // fully transparent
    out.push(rgbToHex(Number(m[1]), Number(m[2]), Number(m[3])));
  }
  return countMatches(out);
}

export function extractFonts(html: string): TokenCount<string>[] {
  const out: string[] = [];
  for (const m of html.matchAll(/font-family\s*:\s*([^;}"]+)/gi)) {
    const first = m[1].split(",")[0]?.trim().replace(/^['"]|['"]$/g, "").trim();
    if (first) out.push(first);
  }
  return countMatches(out);
}

function pxNumbers(text: string): number[] {
  return [...text.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => Math.round(parseFloat(m[1])));
}

export function extractRadii(html: string): TokenCount<number>[] {
  const out: number[] = [];
  for (const m of html.matchAll(/border-radius\s*:\s*([^;}]+)/gi)) {
    const nums = pxNumbers(m[1]);
    if (nums.length) out.push(nums[0]);
  }
  return countMatches(out);
}

export function extractSpacings(html: string): TokenCount<number>[] {
  const out: number[] = [];
  for (const m of html.matchAll(/(?:padding|margin|gap|row-gap|column-gap)\s*:\s*([^;}]+)/gi)) {
    for (const n of pxNumbers(m[1])) if (n > 0) out.push(n);
  }
  return countMatches(out);
}

export function extractTokens(htmls: string[]): TokenSet {
  const joined = htmls.join("\n");
  return {
    colors: extractColors(joined),
    fonts: extractFonts(joined),
    radii: extractRadii(joined),
    spacings: extractSpacings(joined),
  };
}

function escRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type TokenKind = "color" | "font" | "radius" | "spacing";

/** Replaces every literal use of a token value across a document. */
export function applyTokenReplace(html: string, kind: TokenKind, from: string, to: string): string {
  if (kind === "color") {
    const hex = normalizeColor(from);
    const target = normalizeColor(to) ?? to;
    let out = html;
    if (hex) {
      const rgb = hexToRgb(hex);
      out = out.replace(new RegExp(escRe(hex), "gi"), target);
      // Short #rgb form of the same color.
      if (rgb && (rgb.r >> 4) === (rgb.r & 15) && (rgb.g >> 4) === (rgb.g & 15) && (rgb.b >> 4) === (rgb.b & 15)) {
        const short = `#${((rgb.r >> 4) & 15).toString(16)}${((rgb.g >> 4) & 15).toString(16)}${((rgb.b >> 4) & 15).toString(16)}`;
        out = out.replace(new RegExp(`(^|[^0-9a-f])${escRe(short)}(?![0-9a-f])`, "gi"), `$1${target}`);
      }
      if (rgb) {
        out = out.replace(new RegExp(`rgba?\\(\\s*${rgb.r}[,\\s]+${rgb.g}[,\\s]+${rgb.b}(?:[,\\s/]+[\\d.]+)?\\s*\\)`, "gi"), target);
      }
    }
    return out;
  }
  if (kind === "font") {
    const norm = (s: string) => s.trim().replace(/^['"]|['"]$/g, "").trim().toLowerCase();
    return html.replace(/font-family\s*:\s*([^;}"]+)/gi, (m, value: string) => {
      const first = value.split(",")[0];
      return norm(first) === norm(from) ? m.replace(value, ` ${to}`) : m;
    });
  }
  if (kind === "radius") {
    const n = Number(from);
    if (!Number.isFinite(n)) return html;
    return html.replace(/(border-radius\s*:\s*)([^;}"]+)/gi, (m, _pre: string, value: string) =>
      m.replace(value, value.replace(new RegExp(`(^|[\\s,])${n}px(?=$|[\\s,])`), `$1${to}px`)),
    );
  }
  // spacing
  const n = Number(from);
  if (!Number.isFinite(n)) return html;
  return html.replace(/((?:padding|margin|gap|row-gap|column-gap)\s*:\s*)([^;}"]+)/gi, (m, _pre: string, value: string) =>
    m.replace(value, value.replace(new RegExp(`(^|[\\s,])${n}px(?=$|[\\s,])`), `$1${to}px`)),
  );
}

/* ── Line diff ─────────────────────────────────────────────── */

export interface DiffLine {
  type: "same" | "add" | "del";
  text: string;
}

/** Trimmed-common-affix + LCS line diff, bounded for huge inputs. */
export function lineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split("\n");
  const b = newText.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const out: DiffLine[] = [];
  for (let i = 0; i < start; i++) out.push({ type: "same", text: a[i] });
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length > 400 || midB.length > 400) {
    for (const t of midA) out.push({ type: "del", text: t });
    for (const t of midB) out.push({ type: "add", text: t });
  } else {
    // LCS lengths
    const rows = midA.length + 1;
    const cols = midB.length + 1;
    const dp: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
    for (let i = midA.length - 1; i >= 0; i--) {
      for (let j = midB.length - 1; j >= 0; j--) {
        dp[i][j] = midA[i] === midB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) {
        out.push({ type: "same", text: midA[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        out.push({ type: "del", text: midA[i] });
        i++;
      } else {
        out.push({ type: "add", text: midB[j] });
        j++;
      }
    }
    while (i < midA.length) out.push({ type: "del", text: midA[i++] });
    while (j < midB.length) out.push({ type: "add", text: midB[j++] });
  }
  for (let i = endA; i < a.length; i++) out.push({ type: "same", text: a[i] });
  return out;
}

/* ── Export conversion: pretty HTML -> JSX / Tailwind ──────── */

function decodeEntities(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

function parseStyle(style: string): [string, string][] {
  const out: [string, string][] = [];
  for (const part of decodeEntities(style).split(";")) {
    const i = part.indexOf(":");
    if (i <= 0) continue;
    const prop = part.slice(0, i).trim().toLowerCase();
    const val = part.slice(i + 1).trim();
    if (prop && val) out.push([prop, val]);
  }
  return out;
}

function camel(prop: string): string {
  return prop.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

/** `font-size:16px;color:#111` -> `{ fontSize: "16px", color: "#111" }` body (no braces). */
export function styleToJsxObject(style: string): string {
  return parseStyle(style)
    .map(([prop, val]) => {
      const key = prop.startsWith("--") ? JSON.stringify(prop) : camel(prop);
      const v = /^-?\d+(\.\d+)?$/.test(val) ? val : JSON.stringify(val);
      return `${key}: ${v}`;
    })
    .join(", ");
}

const SPACING_SCALE: Record<number, string> = {
  0: "0", 1: "px", 2: "0.5", 4: "1", 6: "1.5", 8: "2", 10: "2.5", 12: "3", 14: "3.5",
  16: "4", 20: "5", 24: "6", 28: "7", 32: "8", 36: "9", 40: "10", 44: "11", 48: "12",
  56: "14", 64: "16", 80: "20", 96: "24",
};

function spacingClass(prefix: string, value: string): string {
  const v = value.trim();
  const px = v.match(/^(-?\d+(?:\.\d+)?)px$/);
  if (px) {
    const n = parseFloat(px[1]);
    if (Number.isInteger(n) && SPACING_SCALE[n] !== undefined) return `${prefix}-${SPACING_SCALE[n]}`;
    return `${prefix}-[${n}px]`;
  }
  if (v === "auto") return `${prefix}-auto`;
  return `${prefix}-[${v.replace(/\s+/g, "_")}]`;
}

/** Inline style declarations -> Tailwind utility classes. */
export function styleToTailwind(style: string): string {
  const classes: string[] = [];
  for (const [prop, val] of parseStyle(style)) {
    const v = val.trim();
    switch (prop) {
      case "display":
        classes.push(v === "none" ? "hidden" : v);
        break;
      case "flex-direction":
        classes.push(v.startsWith("column") ? "flex-col" : "flex-row");
        break;
      case "align-items":
        classes.push({ center: "items-center", "flex-start": "items-start", "flex-end": "items-end", stretch: "items-stretch", baseline: "items-baseline" }[v] ?? `items-[${v}]`);
        break;
      case "justify-content":
        classes.push({ center: "justify-center", "flex-start": "justify-start", "flex-end": "justify-end", "space-between": "justify-between", "space-around": "justify-around", "space-evenly": "justify-evenly" }[v] ?? `justify-[${v}]`);
        break;
      case "flex-wrap":
        classes.push(v === "wrap" ? "flex-wrap" : v === "nowrap" ? "flex-nowrap" : "flex-wrap-reverse");
        break;
      case "gap":
      case "row-gap":
        classes.push(spacingClass(prop === "row-gap" ? "gap-y" : "gap", v));
        break;
      case "column-gap":
        classes.push(spacingClass("gap-x", v));
        break;
      case "padding":
        classes.push(spacingClass("p", v));
        break;
      case "padding-left":
      case "padding-right":
        classes.push(spacingClass("px", v));
        break;
      case "padding-top":
      case "padding-bottom":
        classes.push(spacingClass("py", v));
        break;
      case "margin":
        classes.push(spacingClass("m", v));
        break;
      case "margin-left":
      case "margin-right":
        classes.push(spacingClass("mx", v));
        break;
      case "margin-top":
      case "margin-bottom":
        classes.push(spacingClass("my", v));
        break;
      case "width":
        classes.push(v === "100%" ? "w-full" : v === "auto" ? "w-auto" : spacingClass("w", v));
        break;
      case "height":
        classes.push(v === "100%" ? "h-full" : v === "auto" ? "h-auto" : spacingClass("h", v));
        break;
      case "min-width":
        classes.push(spacingClass("min-w", v));
        break;
      case "max-width":
        classes.push(v === "100%" ? "max-w-full" : spacingClass("max-w", v));
        break;
      case "min-height":
        classes.push(spacingClass("min-h", v));
        break;
      case "font-size":
        classes.push(v.endsWith("px") ? `text-[${v}]` : `text-[${v}]`);
        break;
      case "font-weight": {
        const w = { 300: "font-light", 400: "font-normal", 500: "font-medium", 600: "font-semibold", 700: "font-bold", 800: "font-extrabold", 900: "font-black", normal: "font-normal", bold: "font-bold" }[v];
        classes.push(w ?? `font-[${v}]`);
        break;
      }
      case "font-style":
        classes.push(v === "italic" ? "italic" : "not-italic");
        break;
      case "text-align":
        classes.push(`text-${v}`);
        break;
      case "line-height":
        classes.push(`leading-[${v}]`);
        break;
      case "letter-spacing":
        classes.push(`tracking-[${v}]`);
        break;
      case "color":
        classes.push(`text-[${v.replace(/\s+/g, "_")}]`);
        break;
      case "background-color":
        classes.push(`bg-[${v.replace(/\s+/g, "_")}]`);
        break;
      case "background":
      case "background-image":
        classes.push(`bg-[${v.replace(/\s+/g, "_")}]`);
        break;
      case "border-radius":
        classes.push(v === "0px" || v === "0" ? "rounded-none" : `rounded-[${v.replace(/\s+/g, "_")}]`);
        break;
      case "border-width":
        classes.push(`border-[${v.replace(/\s+/g, "_")}]`);
        break;
      case "border-color":
        classes.push(`border-[${v.replace(/\s+/g, "_")}]`);
        break;
      case "border-style":
        if (v !== "none") classes.push(`border-${v}`);
        break;
      case "opacity": {
        const n = parseFloat(v);
        classes.push(Number.isFinite(n) ? `opacity-${Math.round(n * 100)}` : `opacity-[${v}]`);
        break;
      }
      case "box-shadow":
        classes.push(v === "none" ? "shadow-none" : `shadow-[${v.replace(/\s+/g, "_")}]`);
        break;
      case "text-decoration":
        if (v.includes("underline")) classes.push("underline");
        else if (v.includes("line-through")) classes.push("line-through");
        else classes.push("no-underline");
        break;
      case "text-transform":
        classes.push(v === "none" ? "normal-case" : `${v}`.startsWith("uppercase") || v === "lowercase" || v === "capitalize" ? v : `uppercase`);
        break;
      case "object-fit":
        classes.push(`object-${v}`);
        break;
      case "font-family":
        classes.push(`[font-family:${v.replace(/\s+/g, "_")}]`);
        break;
      default:
        classes.push(`[${prop}:${v.replace(/\s+/g, "_")}]`);
    }
  }
  return classes.join(" ");
}

function componentName(name: string): string {
  const words = name.replace(/[^a-zA-Z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const id = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("") || "Screen";
  return /^[A-Za-z_$]/.test(id) ? id : `Screen${id}`;
}

function indentLines(text: string, pad: string): string {
  return text.split("\n").map((l) => (l.trim() ? pad + l : l)).join("\n");
}

/** Pretty HTML -> a React component string with className/style objects. */
export function toJsxComponent(pretty: string, name: string): string {
  let out = decodeEntities(pretty);
  out = out.replace(/<!--[\s\S]*?-->/g, "");
  out = out.replace(/\sclass="/g, " className=\"");
  out = out.replace(/\sfor="/g, " htmlFor=\"");
  out = out.replace(/\sstyle="([^"]*)"/g, (_m, style: string) => {
    const obj = styleToJsxObject(style);
    return obj ? ` style={{ ${obj} }}` : "";
  });
  // React voids that prettyHtml may leave unclosed in odd cases.
  out = out.replace(/<(input|img|br|hr)([^>]*[^/])>/g, "<$1$2 />");
  return `export function ${componentName(name)}() {\n  return (\n${indentLines(out.trim(), "    ")}\n  );\n}\n`;
}

/** Pretty HTML -> a React component string using Tailwind utilities. */
export function toTailwindComponent(pretty: string, name: string): string {
  let out = decodeEntities(pretty);
  out = out.replace(/<!--[\s\S]*?-->/g, "");
  out = out.replace(/\sclass="([^"]*)"(\s+)style="([^"]*)"/g, (_m, cls: string, _sp: string, style: string) => {
    const tw = styleToTailwind(style);
    return ` className="${[cls.trim(), tw].filter(Boolean).join(" ")}"`;
  });
  out = out.replace(/\sstyle="([^"]*)"(\s+)class="([^"]*)"/g, (_m, style: string, _sp: string, cls: string) => {
    const tw = styleToTailwind(style);
    return ` className="${[tw, cls.trim()].filter(Boolean).join(" ")}"`;
  });
  out = out.replace(/\sstyle="([^"]*)"/g, (_m, style: string) => {
    const tw = styleToTailwind(style);
    return tw ? ` className="${tw}"` : "";
  });
  out = out.replace(/\sclass="/g, " className=\"");
  out = out.replace(/\sfor="/g, " htmlFor=\"");
  out = out.replace(/<(input|img|br|hr)([^>]*[^/])>/g, "<$1$2 />");
  return `export function ${componentName(name)}() {\n  return (\n${indentLines(out.trim(), "    ")}\n  );\n}\n`;
}

/* ── Minimal ZIP (stored, no compression) ──────────────────── */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipFile {
  name: string;
  data: string | Uint8Array;
}

/** Packs files into a ZIP archive (STORE method). Good for design HTML exports. */
export function createZip(files: ZipFile[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
  const dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
  const push = (arr: Uint8Array) => {
    parts.push(arr);
    offset += arr.length;
  };
  for (const f of files) {
    const nameBytes = enc.encode(f.name.replace(/\\/g, "/"));
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    push(new Uint8Array(local.buffer));
    push(nameBytes);
    push(data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, dosTime, true);
    cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset - 30 - nameBytes.length - data.length, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
  }
  const centralStart = offset;
  let centralSize = 0;
  for (const c of central) {
    parts.push(c);
    centralSize += c.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  parts.push(new Uint8Array(end.buffer));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}
