// Разбор вывода тестовых раннеров: node --test, vitest, jest, mocha, pytest, cargo test, go test.
// Функции чистые — по строке вывода отдают список тестов, поэтому их видно в тестах
// (tests/test-output.test.ts), а не только в живом прогоне.

export type TestStatus = "passed" | "failed" | "skipped";

export interface TestPosition {
  file: string;
  line: number;
}

export interface TestCase {
  /** Файл, если раннер его печатает; иначе пустая строка. */
  file: string;
  name: string;
  status: TestStatus;
  /** Длительность одного теста, если раннер её пишет. */
  ms?: number;
  /** Куда перейти по клику: файл и строка. */
  position?: TestPosition;
}

export interface TestSummary {
  passed: number;
  failed: number;
  skipped: number;
}

export interface TestGroup {
  file: string;
  cases: TestCase[];
}

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** `(12.3ms)`, `(2 ms)` — длительность в конце строки теста. */
const TRAILING_MS = /\s+\((\d+(?:\.\d+)?)\s*ms\)$/;
/** Путь тестового файла: по нему строка считается заголовком файла, а не тестом. */
const TEST_FILE = /(^|\/)[\w.@-]+\.(?:test|spec)\.\w+$/;
/** Хвост `# SKIP` / `# TODO` у TAP и `# SKIP` у node. */
const TAP_DIRECTIVE = /\s+#\s*(SKIP|TODO)\b/i;
const SPEC_MARK = /^([✔✓✖✗×✕❯↓﹣])\s+(.+)$/u;

function cleanPath(raw: string): string {
  return raw
    .replace(/^file:\/\//, "")
    .replace(/\\/g, "/")
    .replace(/^\/?(?:[A-Za-z]:)\//, "")
    .trim();
}

/** Строка `test at tests\a.test.ts:8:1` — где объявлен упавший тест. */
function testAtLine(line: string): TestPosition | null {
  const m = /^test at (.+):(\d+):(\d+)$/.exec(line);
  if (!m) return null;
  return { file: cleanPath(m[1]), line: Number(m[2]) };
}

/** Строка стека `at ... (file:///D:/p/tests/a.ts:9:10)` — где упало утверждение. */
function stackPosition(line: string): TestPosition | null {
  if (!/^\s*at\s/.test(line)) return null;
  const m = /(?:\(|\s|^)((?:file:\/\/\/)?[^()\s]+\.\w+):(\d+):(\d+)\)?$/.exec(line.trim());
  if (!m) return null;
  return { file: cleanPath(m[1]), line: Number(m[2]) };
}

function fileHeader(line: string): string | null {
  // jest / vitest: PASS src/a.test.ts, FAIL src/a.test.ts
  const jest = /^(?:PASS|FAIL)\s+(\S+)$/.exec(line);
  if (jest) return cleanPath(jest[1]);
  // cargo: Running unittests src/lib.rs (target/debug/deps/...) или Running tests/a.rs (...)
  const cargo = /^Running\s+\S+\s+(\S+?)(?:\s+\(|$)/.exec(line);
  if (cargo) return cleanPath(cargo[1]);
  return null;
}

function normalizeStatus(raw: string): TestStatus | null {
  const word = raw.toUpperCase();
  if (word === "PASSED" || word === "PASS" || word === "OK") return "passed";
  if (word === "FAILED" || word === "FAIL" || word === "ERROR") return "failed";
  if (word === "SKIPPED" || word === "SKIP" || word === "IGNORED" || word === "XFAIL") return "skipped";
  if (word === "XPASS") return "passed";
  return null;
}

/**
 * Тесты из вывода раннера, в порядке появления. Одно и то же имя из итогового
 * блока «failing tests» склеивается с основным списком — и позиция берётся та,
 * что точнее (строка утверждения, а не объявления теста).
 */
export function parseTestOutput(output: string): TestCase[] {
  const lines = output.replace(ANSI, "").split(/\r?\n/);
  const cases: TestCase[] = [];
  const seen = new Map<string, TestCase>();
  let file = "";
  let pending: TestPosition | null = null;
  const cur: { item: TestCase | null } = { item: null };

  const push = (name: string, status: TestStatus, ms?: number) => {
    const key = `${file}\u0000${name}\u0000${status}`;
    const existing = seen.get(key);
    if (existing) {
      if (ms !== undefined) existing.ms = ms;
      cur.item = existing;
      return existing;
    }
    const item: TestCase = { file, name, status, ...(ms === undefined ? {} : { ms }) };
    seen.set(key, item);
    cases.push(item);
    cur.item = item;
    return item;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      cur.item = null;
      continue;
    }

    const at = testAtLine(line);
    if (at) {
      pending = at;
      const failed = cur.item?.status === "failed" ? cur.item : null;
      if (failed && !failed.position) failed.position = at;
      continue;
    }

    const stack = stackPosition(line);
    if (stack) {
      const failed = cur.item?.status === "failed" ? cur.item : null;
      if (failed && !failed.position) failed.position = stack;
      continue;
    }

    const header = fileHeader(line);
    if (header) {
      file = header;
      cur.item = null;
      continue;
    }

    // pytest: path/test_x.py::test_name PASSED [ 10%]
    const pytest = /^(\S+\.py)::(\S+?)\s+(PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)\b/.exec(line);
    if (pytest) {
      file = cleanPath(pytest[1]);
      const status = normalizeStatus(pytest[3]) ?? "passed";
      push(pytest[2], status);
      continue;
    }

    // go test: --- PASS: TestName (0.00s)
    const go = /^--- (PASS|FAIL|SKIP): (\S+)/.exec(line);
    if (go) {
      push(go[2], normalizeStatus(go[1]) ?? "passed");
      continue;
    }

    // cargo test: test module::name ... ok
    const cargo = /^test (\S+) \.\.\. (ok|FAILED|ignored)$/.exec(line);
    if (cargo) {
      push(cargo[1], normalizeStatus(cargo[2]) ?? "passed");
      continue;
    }

    // TAP: ok 1 - name / not ok 2 - name # SKIP
    const tap = /^(not ok|ok)\s+\d+\s*(?:-\s*)?(.*)$/.exec(line);
    if (tap) {
      const skip = TAP_DIRECTIVE.exec(tap[2]);
      const name = tap[2].replace(TAP_DIRECTIVE, "").trim();
      if (name) push(name, skip ? "skipped" : tap[1] === "ok" ? "passed" : "failed");
      continue;
    }

    // node --test, vitest, mocha: ✔ name (2ms) / ✖ name / ﹣ name # SKIP
    const spec = SPEC_MARK.exec(line);
    if (spec) {
      const mark = spec[1];
      let name = spec[2];
      const skip = TAP_DIRECTIVE.exec(name);
      name = name.replace(TAP_DIRECTIVE, "");
      let msValue: number | undefined;
      const ms = TRAILING_MS.exec(name);
      if (ms) {
        name = name.slice(0, ms.index);
        msValue = Number(ms[1]);
      } else {
        // vitest пишет время без скобок, а заголовок файла — ещё и число тестов:
        // «✓ adds two numbers 2ms», «✓ tests/a.test.ts (3 tests) 12ms».
        const bare = /^(.*?)\s+(\d+(?:\.\d+)?)\s*ms$/.exec(name);
        if (bare) {
          name = bare[1];
          msValue = Number(bare[2]);
        }
      }
      name = name.replace(/\s+\(\d+\s+tests?\)$/, "").trim();
      if (!name) continue;
      // Служебный заголовок итогового блока node: «✖ failing tests:» — это не тест.
      if (/^(?:failing|cancelled|skipped|todo|passing)\s+(?:tests?|suites?):?$/i.test(name)) continue;
      // Заголовок файла в отчёте — контекст для следующих тестов, а не сам тест.
      if (TEST_FILE.test(name.replace(/\\/g, "/"))) {
        file = cleanPath(name);
        cur.item = null;
        pending = null;
        continue;
      }
      if (mark === "❯") {
        file = cleanPath(name);
        cur.item = null;
        continue;
      }
      const status: TestStatus = skip ? "skipped" : mark === "✔" || mark === "✓" ? "passed" : mark === "↓" || mark === "﹣" ? "skipped" : "failed";
      const item = push(name, status, msValue);
      if (pending && status === "failed" && !item.position) item.position = pending;
      pending = null;
      continue;
    }

    cur.item = null;
  }

  return cases;
}

/**
 * Итоговые числа, если раннер их напечатал (node: `ℹ pass 201`; vitest: `Tests 1 failed`;
 * cargo: `test result: ok. 40 passed`; pytest: `=== 1 failed, 39 passed ===`).
 * Нужны, когда упал не тест, а сборка: отдельных имён в выводе нет.
 */
export function parseSummary(output: string): TestSummary | null {
  const text = output.replace(ANSI, "");
  const found: TestSummary = { passed: 0, failed: 0, skipped: 0 };
  let any = false;

  for (const m of text.matchAll(/^\s*(?:ℹ|#)\s*(pass|fail|skipped|cancelled)\s+(\d+)\s*$/gm)) {
    const n = Number(m[2]);
    if (m[1] === "pass") found.passed = n;
    else if (m[1] === "fail") found.failed = n;
    else if (m[1] === "skipped") found.skipped = n;
    any = true;
  }

  const vitest = /Tests:?\s+(?:(\d+)\s+failed\s*\|\s*)?(\d+)\s+passed/.exec(text);
  if (vitest) {
    found.failed = Math.max(found.failed, Number(vitest[1] ?? 0));
    found.passed = Math.max(found.passed, Number(vitest[2]));
    any = true;
  }

  const cargo = /test result: \w+\.\s+(\d+) passed;\s+(\d+) failed;\s+(\d+) ignored/.exec(text);
  if (cargo) {
    found.passed = Math.max(found.passed, Number(cargo[1]));
    found.failed = Math.max(found.failed, Number(cargo[2]));
    found.skipped = Math.max(found.skipped, Number(cargo[3]));
    any = true;
  }

  const pytest = /(?:^|\s)(\d+) failed[,\s]|(?:^|\s)(\d+) passed[,\s]|(?:^|\s)(\d+) skipped/gm;
  for (const m of text.matchAll(pytest)) {
    if (m[1]) found.failed = Math.max(found.failed, Number(m[1]));
    if (m[2]) found.passed = Math.max(found.passed, Number(m[2]));
    if (m[3]) found.skipped = Math.max(found.skipped, Number(m[3]));
    any = true;
  }

  return any ? found : null;
}

export function testTotals(cases: TestCase[]): TestSummary {
  const totals: TestSummary = { passed: 0, failed: 0, skipped: 0 };
  for (const c of cases) totals[c.status] += 1;
  return totals;
}

/**
 * Группы по файлам. Если раннер не печатает имена файлов (node --test в обычном
 * отчёте), всё остаётся одним списком — притворяться, что мы знаем файлы, нельзя.
 */
export function groupCases(cases: TestCase[]): TestGroup[] {
  if (!cases.length) return [];
  if (!cases.every((c) => c.file)) return [{ file: "", cases }];
  const order: string[] = [];
  const byFile = new Map<string, TestCase[]>();
  for (const c of cases) {
    if (!byFile.has(c.file)) {
      byFile.set(c.file, []);
      order.push(c.file);
    }
    byFile.get(c.file)!.push(c);
  }
  return order.map((file) => ({ file, cases: byFile.get(file)! }));
}

/** Короткий хвост вывода: по нему видно, чем всё кончилось, когда тестов не разобрали. */
export function lastLines(output: string, count = 40): string {
  const lines = output.replace(ANSI, "").trimEnd().split(/\r?\n/);
  return lines.slice(Math.max(0, lines.length - count)).join("\n");
}

export interface TestRunPart {
  cases: TestCase[];
  summary: TestSummary | null;
  output: string;
  /** null — прогон прерван по таймауту. */
  ok: boolean | null;
}

/** Сводит несколько прогонов (по одному на имя теста) в один: тесты без повторов, итог — сумма. */
export function mergeRuns(parts: TestRunPart[]): TestRunPart {
  const cases: TestCase[] = [];
  const seen = new Set<string>();
  let summary: TestSummary | null = null;
  let ok: boolean | null = parts.length ? true : null;
  const outputs: string[] = [];
  for (const part of parts) {
    for (const c of part.cases) {
      const key = `${c.file}\u0000${c.name}\u0000${c.status}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cases.push(c);
    }
    if (part.summary) {
      summary = summary
        ? {
            passed: summary.passed + part.summary.passed,
            failed: summary.failed + part.summary.failed,
            skipped: summary.skipped + part.summary.skipped,
          }
        : { ...part.summary };
    }
    if (part.ok === false) ok = false;
    else if (part.ok === null && ok !== false) ok = null;
    const text = part.output.trimEnd();
    if (text) outputs.push(text);
  }
  return { cases, summary, ok, output: outputs.join("\n\n") };
}
