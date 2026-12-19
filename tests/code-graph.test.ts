import { test } from "node:test";
import assert from "node:assert/strict";
import {
  analyseGraph,
  buildGraph,
  complexityOf,
  findCycles,
  functionComplexities,
  joinPath,
  parseImports,
  resolveImport,
} from "../src/lib/codeGraph.ts";

const f = (path: string, text = "") => ({ path, text });

test("joinPath", () => {
  assert.equal(joinPath("a/b", "../c"), "a/c");
  assert.equal(joinPath("a", "./x/y"), "a/x/y");
  assert.equal(joinPath("", "../x"), null);
});

test("complexityOf: ветвления, строки и комментарии не считаются", () => {
  assert.equal(complexityOf("return 1;", "ts"), 1);
  assert.equal(complexityOf('if (a && b) {\n} else if (c || d) {}\nfor (;;) {}\nconst s = "if while";\n// if', "ts"), 6);
  assert.equal(complexityOf("x = a ? b : c;", "ts"), 2);
  assert.equal(complexityOf("if a and b:\n  pass\nelif c:\n  pass\n# if", "py"), 4);
});

test("functionComplexities: у каждой функции своя оценка", () => {
  const src = "function easy() {\n  return 1;\n}\nfunction hard(a) {\n  if (a) {}\n  if (a) {}\n  while (a) {}\n}\n";
  const r = functionComplexities(f("a.ts", src));
  assert.deepEqual(r.map((x) => [x.name, x.complexity, x.length]), [["easy", 1, 3], ["hard", 4, 5]]);
});

test("parseImports: TS, Python, Rust", () => {
  const ts = 'import a from "./a";\nimport type { B } from "../b";\nexport * from "./c";\nconst d = require("./d");\nconst e = await import("./e");\nimport "./side";';
  assert.deepEqual(parseImports("x.ts", ts).sort(), ["../b", "./a", "./c", "./d", "./e", "./side"]);
  assert.deepEqual(parseImports("p.py", "from .util import x\nfrom pkg.mod import y\nimport os").sort(), [".util", "os", "pkg.mod"]);
  assert.deepEqual(parseImports("lib.rs", "pub mod a;\nmod b;\nmod c { }"), ["mod:a", "mod:b"]);
});

test("resolveImport: расширения, index, алиас @/, mod в Rust, внешние пакеты", () => {
  const all = new Set(["src/a.ts", "src/ui/index.tsx", "src/lib/x.ts", "src/m/mod.rs", "src/m/inner.rs", "src/lib.rs", "src/m/mod.rs"]);
  assert.equal(resolveImport("src/b.ts", "./a", all), "src/a.ts");
  assert.equal(resolveImport("src/b.ts", "./ui", all), "src/ui/index.tsx");
  assert.equal(resolveImport("src/ui/c.ts", "@/lib/x", all), "src/lib/x.ts");
  assert.equal(resolveImport("src/b.ts", "./a.js", all), "src/a.ts");
  assert.equal(resolveImport("src/b.ts", "react", all), null);
  assert.equal(resolveImport("src/lib.rs", "mod:m", all), "src/m/mod.rs");
  assert.equal(resolveImport("src/m/mod.rs", "mod:inner", all), "src/m/inner.rs");
});

test("циклы: Тарьян находит A↔B↔C и не трогает цепочки", () => {
  const files = [f("src/a.ts", 'import "./b";'), f("src/b.ts", 'import "./c";'), f("src/c.ts", 'import "./a";'), f("src/d.ts", 'import "./a";')];
  const cycles = findCycles(buildGraph(files));
  assert.deepEqual(cycles, [["src/a.ts", "src/b.ts", "src/c.ts"]]);
});

test("analyseGraph: неиспользуемые файлы и экспорты, точки входа и тесты не в счёт", () => {
  const files = [
    f("src/main.ts", 'import { used } from "./used";\nused();'),
    f("src/used.ts", "export function used() {}\nexport function lonely() {}\nexport const shared = 1;"),
    f("src/other.ts", 'import { shared } from "./used";\nshared;'),
    f("src/orphan.ts", "export const x = 1;"),
    f("src/orphan.test.ts", 'import "./orphan";'),
    f("vite.config.ts", "export default {};"),
  ];
  const r = analyseGraph(files);
  assert.ok(r.unusedFiles.includes("src/other.ts"));
  assert.ok(!r.unusedFiles.includes("src/main.ts") && !r.unusedFiles.includes("vite.config.ts"));
  assert.ok(!r.unusedFiles.includes("src/orphan.ts")); // его подключает тест
  assert.deepEqual(r.unusedExports.map((e) => e.name).sort(), ["lonely", "x"].sort());
  assert.equal(r.edges, 3);
});

test("хабы: файл, который подключают многие", () => {
  const importers = Array.from({ length: 5 }, (_, i) => f(`src/m${i}.ts`, 'import "./core";'));
  const r = analyseGraph([f("src/core.ts", "export {};"), ...importers], { hubMin: 5 });
  assert.deepEqual(r.hubs, [{ file: "src/core.ts", fanIn: 5 }]);
});
