import { test } from "node:test";
import assert from "node:assert/strict";
import { auditStructure, maxNesting } from "../src/lib/structureAudit.ts";

const f = (path: string, text = "x\n") => ({ path, text });
const ids = (a: ReturnType<typeof auditStructure>) => a.issues.map((i) => i.id);

/** Небольшой здоровый проект: README, лицензия, gitignore, тесты, CI, lock-файл. */
function healthy() {
  const src = Array.from({ length: 6 }, (_, i) => f(`src/mod-${i}.ts`, `export function a${i}() {\n  return ${i};\n}\n`));
  const tests = [f("tests/mod-0.test.ts", "test('a', () => {});\n"), f("tests/mod-1.test.ts", "test('b', () => {});\n")];
  const entry = f("src/index.ts", src.map((s, i) => `import { a${i} } from "./mod-${i}";\na${i}();`).join("\n") + "\n");
  const files = [entry, ...src, ...tests];
  const present = [...files.map((x) => x.path), "README.md", "LICENSE", ".gitignore", "package.json", "package-lock.json", ".github/workflows/ci.yml"];
  return { files, present };
}

test("здоровый проект: оценка «хорошая», замечаний нет, сильные стороны названы", () => {
  const { files, present } = healthy();
  const a = auditStructure(files, { present, complete: true });
  assert.deepEqual(ids(a), []);
  assert.equal(a.score, 100);
  assert.equal(a.grade, "good");
  for (const s of ["readme", "license", "gitignore", "tests", "ci", "lockfile", "small-files", "short-functions", "no-cycles", "simple-functions"]) {
    assert.ok(a.strengths.some((x) => x.id === s), s);
  }
});

test("нет README, тестов и lock-файла — это замечания, а не ошибки разбора", () => {
  const { files } = healthy();
  const src = files.filter((x) => !x.path.includes("test"));
  const a = auditStructure(src, { present: [...src.map((x) => x.path), "package.json", ".gitignore"], complete: true });
  assert.ok(ids(a).includes("no-readme") && ids(a).includes("no-tests") && ids(a).includes("no-lockfile"));
  assert.equal(a.issues[0].id, "no-tests"); // самое тяжёлое — первым
  assert.notEqual(a.grade, "good");
});

test("при неполном обходе проверки «чего-то нет» молчат", () => {
  const { files } = healthy();
  const a = auditStructure(files, { present: files.map((x) => x.path), complete: false });
  assert.deepEqual(ids(a), []);
});

test("большой файл, длинная функция и глубокая вложенность", () => {
  const body = Array.from({ length: 100 }, (_, i) => `  const v${i} = ${i};`).join("\n");
  const big = `function long() {\n${body}\n}\n` + "\n".repeat(520);
  const deep = "function d() {\n" + Array.from({ length: 9 }, (_, i) => "  ".repeat(i + 1) + "if (x) {").join("\n") + "\n}\n";
  const a = auditStructure([f("src/big.ts", big), f("src/deep.ts", deep)], { present: ["src/big.ts", "src/deep.ts"], complete: false });
  const long = a.issues.find((i) => i.id === "long-function");
  assert.equal(long?.extra, "long");
  assert.equal(long?.line, 1);
  assert.ok((long?.value ?? 0) > 100);
  assert.ok(ids(a).includes("big-file"));
  assert.ok(ids(a).includes("deep-nesting"));
});

test("maxNesting: табы и пробелы разных размеров", () => {
  assert.deepEqual(maxNesting("a\n\tb\n\t\tc"), { depth: 2, line: 3 });
  assert.deepEqual(maxNesting("a\n    b\n        c\n"), { depth: 2, line: 3 });
  assert.equal(maxNesting("").depth, 0);
});

test("перегруженная папка, свалка utils, мусор и дубликаты", () => {
  const many = Array.from({ length: 45 }, (_, i) => `src/utils/f${i}.ts`);
  const text = "export const same = 1;\n".repeat(40);
  const a = auditStructure([f("src/a.ts", text), f("src/b.ts", text)], { present: [...many, "src/a.ts", "src/b.ts", ".DS_Store", "debug.log"], complete: false });
  assert.ok(ids(a).includes("crowded-dir"));
  assert.ok(ids(a).includes("dump-dir"));
  assert.ok(ids(a).includes("junk-files"));
  const dup = a.issues.find((i) => i.id === "duplicates");
  assert.equal(dup?.file, "src/b.ts");
  assert.equal(dup?.extra, "src/a.ts");
});

test("смешанные имена файлов: kebab/snake/camel поровну", () => {
  const names = ["a-b-c", "d-e-f", "g-h-i", "j_k_l", "m_n_o", "p_q_r", "sTuV", "wXyZ"].map((n) => f(`src/${n}.ts`));
  const a = auditStructure(names, { present: names.map((x) => x.path), complete: false });
  assert.ok(ids(a).includes("mixed-naming"));
  const same = ["a-b-c", "d-e-f", "g-h-i", "j-k-l", "m-n-o", "p-q-r", "s-t-u", "w-x-y"].map((n) => f(`src/${n}.ts`));
  assert.ok(!ids(auditStructure(same, { present: same.map((x) => x.path), complete: false })).includes("mixed-naming"));
});

test("штраф за один вид замечаний ограничен потолком", () => {
  const files = Array.from({ length: 25 }, (_, i) => f(`src/big${i}.ts`, `// file ${i}\n` + "x\n".repeat(700)));
  const a = auditStructure(files, { present: files.map((x) => x.path), complete: false });
  assert.ok(a.score >= 85, String(a.score));
});

test("maxNesting не считает вложенностью продолжение цепочки вызовов", () => {
  const chain = "let x = a\n" + Array.from({ length: 12 }, (_, i) => "  ".repeat(i + 1) + ".then(f)").join("\n");
  assert.equal(maxNesting(chain).depth, 0);
});
