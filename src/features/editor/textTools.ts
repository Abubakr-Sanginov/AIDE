import type { EditorView } from "@codemirror/view";
import { useTabs } from "@/stores/tabs";
import { useWorkspace } from "@/stores/workspace";
import { viewFor } from "@/features/exthost/views";
import { isRuLike, appLang } from "@/i18n/ruLike";
import { fmt } from "@/i18n/features";
import {
  base64Decode,
  base64Encode,
  convertName,
  formatJson,
  joinLines,
  removeBlankLines,
  reverseLines,
  sortLines,
  textStats,
  titleCase,
  trimTrailingWhitespace,
  uniqueLines,
  urlDecode,
  type NameStyle,
} from "@/lib/textTransforms";
import {
  convertColor, convertRadix, convertTimestamp, csvToMarkdown, decodeJwt, htmlEscape, htmlUnescape,
  loremIpsum, newUuid, randomPassword, sha256Hex, sortJsonKeys, spacesToTabs, tabsToSpaces, toCrLf, toLf,
} from "@/lib/devTools";

// Команды палитры для работы с текстом: сортировка строк, регистр, стиль имён, base64/JSON и т.п.
// Работают над выделением; для построчных команд без выделения берётся весь файл.

const ru = {
  noEditor: "Откройте файл в редакторе.",
  readOnlyNothing: "Нечего менять — текст уже в нужном виде.",
  badInput: "Не удалось разобрать выделенный текст.",
  sortAsc: "Строки: сортировать по возрастанию",
  sortDesc: "Строки: сортировать по убыванию",
  unique: "Строки: убрать дубликаты",
  reverse: "Строки: развернуть порядок",
  blank: "Строки: убрать пустые",
  join: "Строки: склеить в одну",
  trim: "Убрать пробелы в конце строк",
  upper: "Регистр: ВЕРХНИЙ",
  lower: "Регистр: нижний",
  title: "Регистр: Каждое Слово С Заглавной",
  camel: "Имя: camelCase",
  pascal: "Имя: PascalCase",
  snake: "Имя: snake_case",
  kebab: "Имя: kebab-case",
  constant: "Имя: CONSTANT_CASE",
  b64enc: "Кодировать в base64",
  b64dec: "Раскодировать base64",
  urlDec: "Раскодировать URL (%XX)",
  jsonPretty: "JSON: отформатировать",
  jsonMin: "JSON: свернуть в одну строку",
  stats: "Статистика текста (символы, слова, строки)",
  statsResult: "{scope}: {chars} симв. ({noSpaces} без пробелов), {words} слов, {lines} строк",
  scopeSelection: "Выделение",
  scopeFile: "Файл",
  copyAbsPath: "Копировать полный путь файла",
  copyRelPath: "Копировать путь от корня проекта",
  copied: "Скопировано: {text}",
  copyFailed: "Буфер недоступен: {text}",  sortJson: "JSON: отсортировать ключи",
  tabsSpaces: "Отступы: табы → пробелы",
  spacesTabs: "Отступы: пробелы → табы",
  toLf: "Переводы строк: → LF",
  toCrlf: "Переводы строк: → CRLF",
  color: "Цвет: #hex ⇄ rgb()",
  jwt: "JWT: показать содержимое (подпись не проверяется)",
  timestamp: "Время: unix ⇄ ISO-дата",
  radix: "Число: десятичное ⇄ hex",
  htmlEsc: "HTML: экранировать символы",
  htmlUnesc: "HTML: убрать экранирование",
  csv: "CSV → таблица Markdown",
  sha256: "Хэш SHA-256 выделенного",
  insUuid: "Вставить UUID",
  insPassword: "Вставить случайный пароль",
  insDate: "Вставить текущую дату и время (ISO)",
  insLorem: "Вставить текст-заполнитель (Lorem ipsum)",
};

const en: typeof ru = {
  noEditor: "Open a file in the editor first.",
  readOnlyNothing: "Nothing to change — the text is already in that form.",
  badInput: "Could not parse the selected text.",
  sortAsc: "Lines: sort ascending",
  sortDesc: "Lines: sort descending",
  unique: "Lines: remove duplicates",
  reverse: "Lines: reverse order",
  blank: "Lines: remove blank ones",
  join: "Lines: join into one",
  trim: "Trim trailing whitespace",
  upper: "Case: UPPER",
  lower: "Case: lower",
  title: "Case: Title Case",
  camel: "Name: camelCase",
  pascal: "Name: PascalCase",
  snake: "Name: snake_case",
  kebab: "Name: kebab-case",
  constant: "Name: CONSTANT_CASE",
  b64enc: "Encode to base64",
  b64dec: "Decode base64",
  urlDec: "Decode URL (%XX)",
  jsonPretty: "JSON: pretty-print",
  jsonMin: "JSON: minify",
  stats: "Text statistics (characters, words, lines)",
  statsResult: "{scope}: {chars} chars ({noSpaces} without spaces), {words} words, {lines} lines",
  scopeSelection: "Selection",
  scopeFile: "File",
  copyAbsPath: "Copy full file path",
  copyRelPath: "Copy path from project root",
  copied: "Copied: {text}",
  copyFailed: "Clipboard unavailable: {text}",  sortJson: "JSON: sort keys",
  tabsSpaces: "Indentation: tabs → spaces",
  spacesTabs: "Indentation: spaces → tabs",
  toLf: "Line endings: → LF",
  toCrlf: "Line endings: → CRLF",
  color: "Color: #hex ⇄ rgb()",
  jwt: "JWT: show contents (signature is not verified)",
  timestamp: "Time: unix ⇄ ISO date",
  radix: "Number: decimal ⇄ hex",
  htmlEsc: "HTML: escape characters",
  htmlUnesc: "HTML: unescape characters",
  csv: "CSV → Markdown table",
  sha256: "SHA-256 hash of selection",
  insUuid: "Insert UUID",
  insPassword: "Insert random password",
  insDate: "Insert current date and time (ISO)",
  insLorem: "Insert placeholder text (Lorem ipsum)",
};

export function textToolsText() {
  return isRuLike(appLang()) ? ru : en;
}

type Transform = (text: string) => string | null | Promise<string | null>;

function activeView(): EditorView | undefined {
  const tabs = useTabs.getState();
  const active = tabs.tabs.find((t) => t.id === tabs.activeId);
  const view = active ? viewFor(active.path) : undefined;
  if (!view) tabs.setError(textToolsText().noEditor);
  return view;
}

/** Применить преобразование к каждому непустому выделению; без выделения — к слову под курсором (wordAt) или файлу. */
async function applyTransform(fn: Transform, scope: "lines" | "words"): Promise<void> {
  const view = activeView();
  if (!view) return;
  const tt = textToolsText();
  const { state } = view;
  const doc = state.doc;
  const spans: { from: number; to: number }[] = [];
  for (const r of state.selection.ranges) {
    if (!r.empty) {
      // Построчные команды расширяем до целых строк, чтобы «Строки: …» не ломали края.
      spans.push(
        scope === "lines"
          ? { from: doc.lineAt(r.from).from, to: doc.lineAt(r.to).to }
          : { from: r.from, to: r.to },
      );
    } else if (scope === "words") {
      const w = state.wordAt(r.head);
      if (w) spans.push({ from: w.from, to: w.to });
    }
  }
  if (spans.length === 0) {
    if (scope === "words") return void useTabs.getState().setError(tt.readOnlyNothing);
    spans.push({ from: 0, to: doc.length });
  }
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const s of spans) {
    const before = doc.sliceString(s.from, s.to);
    const after = await fn(before);
    if (after === null) return void useTabs.getState().setError(tt.badInput);
    if (after !== before) changes.push({ from: s.from, to: s.to, insert: after });
  }
  if (changes.length === 0) return void useTabs.getState().setError(tt.readOnlyNothing);
  // Пока считался хэш, текст могли изменить — тогда позиции устарели, ничего не применяем.
  if (view.state.doc !== doc) return;
  view.dispatch({ changes, userEvent: "input.text-tool" });
  view.focus();
}

/** Вставить текст в позицию курсора (или заменить выделение). */
function insertText(make: () => string): void {
  const view = activeView();
  if (!view) return;
  view.dispatch(view.state.replaceSelection(make()), { userEvent: "input.text-tool", scrollIntoView: true });
  view.focus();
}

function showStats(): void {
  const view = activeView();
  if (!view) return;
  const tt = textToolsText();
  const { state } = view;
  const sel = state.selection.ranges.filter((r) => !r.empty).map((r) => state.doc.sliceString(r.from, r.to));
  const text = sel.length ? sel.join("\n") : state.doc.toString();
  const s = textStats(text);
  useTabs.getState().setError(
    fmt(tt.statsResult, {
      scope: sel.length ? tt.scopeSelection : tt.scopeFile,
      chars: s.chars,
      noSpaces: s.charsNoSpaces,
      words: s.words,
      lines: s.lines,
    }),
  );
}

async function copyPath(path: string, relative: boolean): Promise<void> {
  const tt = textToolsText();
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const root = useWorkspace.getState().root;
  const abs = norm(path);
  let text = abs;
  if (relative && root) {
    const base = norm(root);
    if (abs.toLowerCase().startsWith(base.toLowerCase() + "/")) text = abs.slice(base.length + 1);
  }
  try {
    await navigator.clipboard.writeText(text);
    useTabs.getState().setError(fmt(tt.copied, { text }));
  } catch {
    useTabs.getState().setError(fmt(tt.copyFailed, { text }));
  }
}

export interface TextToolItem {
  id: string;
  title: string;
  run: () => void;
}

/** Команды для палитры; `activePath` — путь открытой вкладки (нужен командам копирования пути). */
export function textToolItems(activePath: string): TextToolItem[] {
  const tt = textToolsText();
  const name = (style: NameStyle): Transform => (t) => convertName(t, style);
  return [
    { id: "tt-sort-asc", title: tt.sortAsc, run: () => void applyTransform((t) => sortLines(t, "asc"), "lines") },
    { id: "tt-sort-desc", title: tt.sortDesc, run: () => void applyTransform((t) => sortLines(t, "desc"), "lines") },
    { id: "tt-unique", title: tt.unique, run: () => void applyTransform(uniqueLines, "lines") },
    { id: "tt-reverse", title: tt.reverse, run: () => void applyTransform(reverseLines, "lines") },
    { id: "tt-blank", title: tt.blank, run: () => void applyTransform(removeBlankLines, "lines") },
    { id: "tt-join", title: tt.join, run: () => void applyTransform(joinLines, "lines") },
    { id: "tt-trim", title: tt.trim, run: () => void applyTransform(trimTrailingWhitespace, "lines") },
    { id: "tt-upper", title: tt.upper, run: () => void applyTransform((t) => t.toUpperCase(), "words") },
    { id: "tt-lower", title: tt.lower, run: () => void applyTransform((t) => t.toLowerCase(), "words") },
    { id: "tt-title", title: tt.title, run: () => void applyTransform(titleCase, "words") },
    { id: "tt-camel", title: tt.camel, run: () => void applyTransform(name("camel"), "words") },
    { id: "tt-pascal", title: tt.pascal, run: () => void applyTransform(name("pascal"), "words") },
    { id: "tt-snake", title: tt.snake, run: () => void applyTransform(name("snake"), "words") },
    { id: "tt-kebab", title: tt.kebab, run: () => void applyTransform(name("kebab"), "words") },
    { id: "tt-constant", title: tt.constant, run: () => void applyTransform(name("constant"), "words") },
    { id: "tt-b64enc", title: tt.b64enc, run: () => void applyTransform(base64Encode, "words") },
    { id: "tt-b64dec", title: tt.b64dec, run: () => void applyTransform(base64Decode, "words") },
    { id: "tt-urldec", title: tt.urlDec, run: () => void applyTransform(urlDecode, "words") },
    { id: "tt-json-pretty", title: tt.jsonPretty, run: () => void applyTransform((t) => formatJson(t, "pretty"), "lines") },
    { id: "tt-json-min", title: tt.jsonMin, run: () => void applyTransform((t) => formatJson(t, "minify"), "lines") },
    { id: "tt-json-sort", title: tt.sortJson, run: () => void applyTransform(sortJsonKeys, "lines") },
    { id: "tt-tabs-spaces", title: tt.tabsSpaces, run: () => void applyTransform((t) => tabsToSpaces(t, 2), "lines") },
    { id: "tt-spaces-tabs", title: tt.spacesTabs, run: () => void applyTransform((t) => spacesToTabs(t, 2), "lines") },
    { id: "tt-lf", title: tt.toLf, run: () => void applyTransform(toLf, "lines") },
    { id: "tt-crlf", title: tt.toCrlf, run: () => void applyTransform(toCrLf, "lines") },
    { id: "tt-color", title: tt.color, run: () => void applyTransform(convertColor, "words") },
    { id: "tt-jwt", title: tt.jwt, run: () => void applyTransform(decodeJwt, "words") },
    { id: "tt-time", title: tt.timestamp, run: () => void applyTransform(convertTimestamp, "words") },
    { id: "tt-radix", title: tt.radix, run: () => void applyTransform(convertRadix, "words") },
    { id: "tt-html-esc", title: tt.htmlEsc, run: () => void applyTransform(htmlEscape, "lines") },
    { id: "tt-html-unesc", title: tt.htmlUnesc, run: () => void applyTransform(htmlUnescape, "lines") },
    { id: "tt-csv", title: tt.csv, run: () => void applyTransform(csvToMarkdown, "lines") },
    { id: "tt-sha256", title: tt.sha256, run: () => void applyTransform(sha256Hex, "words") },
    { id: "tt-ins-uuid", title: tt.insUuid, run: () => insertText(newUuid) },
    { id: "tt-ins-password", title: tt.insPassword, run: () => insertText(() => randomPassword(20)) },
    { id: "tt-ins-date", title: tt.insDate, run: () => insertText(() => new Date().toISOString()) },
    { id: "tt-ins-lorem", title: tt.insLorem, run: () => insertText(() => loremIpsum(3)) },
    { id: "tt-stats", title: tt.stats, run: showStats },
    { id: "tt-copy-abs", title: tt.copyAbsPath, run: () => void copyPath(activePath, false) },
    { id: "tt-copy-rel", title: tt.copyRelPath, run: () => void copyPath(activePath, true) },
  ];
}
