import { test } from "node:test";
import assert from "node:assert/strict";
import {
  auditProject,
  filterFindings,
  findingKey,
  formatReport,
  gitignoreCovers,
  isScannable,
  isTestPath,
  maskValue,
  summarize,
  type AuditInputFile,
  type AuditFinding,
} from "../src/lib/securityAudit.ts";

const file = (path: string, lines: string[]): AuditInputFile => ({ path, text: lines.join("\n") });

function rulesOf(files: AuditInputFile[], ruleId?: string): AuditFinding[] {
  const { findings } = auditProject(files);
  return ruleId ? findings.filter((f) => f.ruleId === ruleId) : findings;
}

test("секреты в коде находятся, но в находке и отчёте они замаскированы", () => {
  const key = "sk-proj-9fQ2xT7bK1mZ4vR6wY8cL3pN5hJ0";
  const files = [file("src/config.ts", [`export const apiKey = "${key}";`])];
  const { findings } = auditProject(files);

  assert.ok(findings.some((f) => f.ruleId === "provider-key"), "ключ провайдера найден");
  // Конкретное правило токена точнее общего: дублировать ту же строку не нужно.
  assert.equal(findings.filter((f) => f.ruleId === "hardcoded-secret").length, 0);
  for (const f of findings) {
    assert.ok(!f.snippet.includes(key), `секрет не должен попадать в находку: ${f.snippet}`);
    assert.ok(f.snippet.includes("•••"));
  }
  const report = formatReport(findings, {
    title: "Аудит",
    project: "Проект",
    generated: "2026-01-01",
    empty: "Пусто",
    summary: "Итог",
    severity: { high: "Высокие", medium: "Средние", low: "Низкие" },
    rule: (id) => id,
  });
  assert.ok(report.startsWith("# Аудит"));
  assert.ok(!report.includes(key), "полный секрет не попадает в отчёт");
  assert.ok(report.includes("Высокие"));
});

test("маскировка оставляет опознаваемые края и не прячет короткие значения целиком", () => {
  assert.equal(maskValue("sk-proj-abcdefghijklmnop"), "sk-•••op");
  assert.equal(maskValue('"short"'), "•••");
  assert.equal(maskValue("abcdefgh"), "abc•••gh");
});

test("секреты в .env не считаются жёстко заданными, но .env без .gitignore — находка", () => {
  const env = file(".env", ["DATABASE_URL=postgres://real:Xk29fLq@db.internal/app", "API_KEY=sk-proj-abcdefghijklmnopqrstu"]);
  const withIgnore = [env, file(".gitignore", ["node_modules", ".env"])];
  const without = [env, file(".gitignore", ["node_modules"])];

  assert.equal(rulesOf(withIgnore, "hardcoded-secret").length, 0);
  assert.equal(rulesOf(withIgnore, "env-not-ignored").length, 0);
  const leaked = rulesOf(without, "env-not-ignored");
  assert.equal(leaked.length, 1);
  assert.equal(leaked[0].file, ".env");
  assert.equal(leaked[0].severity, "high");
});

test(".env.example и .env.sample секретами не считаются", () => {
  const files = [file(".env.example", ["API_KEY=your-key-here"])];
  assert.equal(rulesOf(files, "env-not-ignored").length, 0);
});

test("правила .gitignore понимают вложенность и шаблоны", () => {
  assert.ok(gitignoreCovers(".env", ".env"));
  assert.ok(gitignoreCovers("*.env\n", "config/.env"));
  assert.ok(gitignoreCovers("config/.env", "config/.env"));
  assert.ok(gitignoreCovers("**/secrets.env", "a/b/secrets.env"));
  assert.ok(gitignoreCovers("**/secrets.env", "secrets.env"));
  assert.ok(gitignoreCovers("build/", "build/output.js"));
  assert.ok(!gitignoreCovers("node_modules", ".env"));
  assert.ok(!gitignoreCovers("!.env", ".env"));
});

test("опасные вызовы: eval, innerHTML, child_process.exec", () => {
  const files = [
    file("src/render.ts", [
      "// eval(input) — в комментарии не считаем",
      "const value = eval(userInput);",
      "el.innerHTML = value;",
      "document.write(value);",
    ]),
    file("src/run.js", ["const { exec } = require('node:child_process');", "child_process.exec(command);"]),
  ];
  const evalHits = rulesOf(files, "eval");
  assert.equal(evalHits.length, 1);
  assert.equal(evalHits[0].line, 2);
  assert.equal(rulesOf(files, "inner-html").length, 1);
  assert.equal(rulesOf(files, "document-write").length, 1);
  assert.equal(rulesOf(files, "child-process-exec").length, 1);
});

test("правило eval не срабатывает на .md, .py и на своей же регулярке", () => {
  const files = [
    file("README.md", ["eval(userInput)"]),
    file("src/eval-like.ts", ['const re = /\\beval\\s*\\(/;', "retrieval(input);"]),
  ];
  assert.equal(rulesOf(files, "eval").length, 0);
});

test("текст в кавычках — не вызов: подписи правил не считаются находками", () => {
  const files = [
    file("src/labels.ts", [
      'export const labels = { eval: "eval() на входных данных", html: "dangerouslySetInnerHTML" };',
      "const run = eval(code);",
    ]),
  ];
  assert.equal(rulesOf(files, "eval").length, 1);
  assert.equal(rulesOf(files, "dangerous-html").length, 0);
});

test("Python: shell=True, os.system, pickle, небезопасный yaml", () => {
  const files = [
    file("app.py", [
      "import os, pickle, yaml, subprocess",
      "subprocess.run(cmd, shell=True)",
      "os.system(cmd)",
      "pickle.loads(blob)",
      "yaml.load(stream)",
      "yaml.load(stream, Loader=yaml.SafeLoader)",
      "yaml.safe_load(stream)",
    ]),
  ];
  assert.equal(rulesOf(files, "shell-true").length, 1);
  assert.equal(rulesOf(files, "os-command").length, 1);
  assert.equal(rulesOf(files, "pickle").length, 1);
  assert.equal(rulesOf(files, "unsafe-yaml").length, 1);
});

test("отключённая проверка TLS и CORS со звёздочкой — это высокий риск", () => {
  const files = [
    file("api/http.ts", ["await fetch(url, { rejectUnauthorized: false });", "res.setHeader('Access-Control-Allow-Origin', '*');"]),
    file("api/client.py", ["requests.get(url, verify=False)"]),
  ];
  assert.equal(rulesOf(files, "tls-verify-off").length, 2);
  assert.equal(rulesOf(files, "cors-any").length, 1);
});

test("значения из окружения и заглушки не считаются секретами", () => {
  const files = [
    file("src/env.ts", [
      "const password = process.env.DB_PASSWORD;",
      'const apiKey = "${API_KEY}";',
      'const token = "changeme";',
      'const secret = "very-secret-value";',
    ]),
  ];
  const hits = rulesOf(files, "hardcoded-secret");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 4);
});

test("логин и пароль в URL: примеры пропускаем, настоящие — нет", () => {
  const files = [
    file("docs/db.ts", ['const demo = "postgres://user:pass@localhost/app";']),
    file("src/db.ts", ['const url = "postgres://admin:Xk29fLq@db.internal/app";']),
  ];
  const hits = rulesOf(files, "url-credentials");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].file, "src/db.ts");
  assert.ok(!hits[0].snippet.includes("Xk29fLq"));
});

test("SQL: f-строка опасна, параметры — нет", () => {
  const files = [
    file("repo.py", ['cur.execute(f"SELECT * FROM users WHERE id = {uid}")', 'cur.execute("SELECT * FROM users WHERE id = %s", (uid,))']),
    file("repo.ts", ["db.query(`SELECT * FROM users WHERE id = ${id}`);", 'db.query("SELECT 1");']),
  ];
  assert.equal(rulesOf(files, "sql-fstring").length, 1);
  assert.equal(rulesOf(files, "sql-template").length, 1);
});

test("токен или роль в localStorage — находка", () => {
  const files = [file("src/auth.ts", ['localStorage.setItem("token", t);', 'localStorage.getItem("theme");'])];
  const hits = rulesOf(files, "token-in-storage");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 1);
});

test("что не сканируем: node_modules, dist, бинарники, lock-файлы, минифицированное", () => {
  assert.ok(isScannable("src/app.ts"));
  assert.ok(isScannable(".env"));
  assert.ok(isScannable("Dockerfile"));
  assert.ok(isScannable("src-tauri/src/main.rs"));
  assert.ok(!isScannable("node_modules/react/index.js"));
  assert.ok(!isScannable("dist/assets/app.js"));
  assert.ok(!isScannable("public/logo.png"));
  assert.ok(!isScannable("package-lock.json"));
  assert.ok(!isScannable("src/app.min.js"));
});

test("зависимости: незакреплённые версии и отсутствие lock-файла", () => {
  const pkg = JSON.stringify({
    dependencies: { react: "^19.0.0", zustand: "5.0.2", local: "file:../x" },
    devDependencies: { vite: "~7.0.4" },
  });
  const files = [file("package.json", [pkg]), file("package-lock.json", ["{}"])];
  const unpinned = rulesOf(files, "unpinned-deps");
  assert.equal(unpinned.length, 1);
  assert.equal(unpinned[0].detail, "2");
  assert.ok(unpinned[0].snippet.includes("^19.0.0"), "пример незакреплённой версии виден в сниппете");
  assert.equal(rulesOf(files, "no-lockfile").length, 0);

  const noLock = rulesOf([file("package.json", [pkg])], "no-lockfile");
  assert.equal(noLock.length, 1);
  assert.equal(noLock[0].severity, "medium");

  // Lock-файл не читаем (он большой), но его наличие должны учитывать.
  const withPresent = auditProject([file("package.json", [pkg])], {
    presentFiles: ["package.json", "package-lock.json"],
  });
  assert.equal(withPresent.findings.filter((f) => f.ruleId === "no-lockfile").length, 0);
});

test("итоги, порядок и скрытые находки", () => {
  const files = [
    file("src/a.ts", ["eval(x);"]),
    file("src/b.py", ["os.system(cmd);", "DEBUG = True"]),
  ];
  const { findings, summary, files: scanned } = auditProject(files);
  assert.equal(scanned, 2);
  assert.deepEqual(summary, summarize(findings));
  assert.equal(summary.high, 2);
  assert.equal(summary.low, 1);
  const severities = findings.map((f) => f.severity);
  assert.deepEqual([...severities].sort((a, b) => severities.indexOf(a) - severities.indexOf(b)), severities);
  assert.equal(findings[0].severity, "high");

  const hidden = findingKey(findings[0]);
  const visible = filterFindings(findings, { ignored: [hidden] });
  assert.equal(visible.length, findings.length - 1);

  assert.equal(filterFindings(findings, { severities: ["low"] }).length, 1);
  assert.equal(filterFindings(findings, { query: "os.system" }).length, 1);
  assert.equal(filterFindings(findings, { query: "ничего" }).length, 0);
});

test("пустой отчёт говорит, что находок нет", () => {
  const text = formatReport([], {
    title: "Аудит",
    project: "Проект",
    generated: "2026-01-01",
    empty: "Проблем не найдено.",
    summary: "0",
    severity: { high: "В", medium: "С", low: "Н" },
    rule: (id) => id,
  });
  assert.ok(text.includes("Проблем не найдено."));
  assert.ok(!text.includes("##"));
});

test("тест и фикстура распознаются по пути", () => {
  assert.ok(isTestPath("tests/security-audit.test.ts"));
  assert.ok(isTestPath("src/lib/db.spec.ts"));
  assert.ok(isTestPath("server/app_test.py"));
  assert.ok(isTestPath("spec/api/login.ts"));
  assert.ok(!isTestPath("src/lib/securityAudit.ts"));
  assert.ok(!isTestPath("src/latest.ts"));
});

test("примеры кода в тестах — образец, а не находка", () => {
  const sample = 'file("api/http.ts", ["res.setHeader(\'Access-Control-Allow-Origin\', \'*\');", "localStorage.setItem(\'token\', t);"]),';
  const inTests = rulesOf([file("tests/sample.test.ts", [sample])]);
  assert.equal(inTests.length, 0, `в тесте не должно быть находок: ${inTests.map((f) => f.ruleId)}`);

  // Тот же код в обычном файле — уже настоящая находка.
  const inSource = rulesOf([file("api/http.ts", [sample])]);
  assert.ok(inSource.some((f) => f.ruleId === "cors-any"));
  assert.equal(rulesOf([file("api/http.ts", [sample])], "token-in-storage").length, 1);

  // То, что в тесте написано кодом, а не строкой, проверяется как обычно.
  assert.equal(rulesOf([file("tests/helper.ts", ["el.innerHTML = value;"])], "inner-html").length, 1);
});

test("заглушки вместо ключей не считаются секретами", () => {
  const placeholders = [
    file("src-tauri/src/agent_accounts.rs", ['let v = json!({"accessToken": "sk-ant-oat01-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"});']),
    file("examples/demo.ts", ['const key = "sk-proj-abcdefghijklmnopqrstuvwx";']),
    file("src/github.ts", ['const t = "ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";']),
  ];
  assert.equal(rulesOf(placeholders, "provider-key").length, 0);
  assert.equal(rulesOf(placeholders, "github-token").length, 0);

  // Настоящий ключ по-прежнему виден.
  const live = file("src/config.ts", ['const key = "sk-proj-9fQ2xT7bK1mZ4vR6wY8cL3pN5hJ0";']);
  assert.equal(rulesOf([live], "provider-key").length, 1);
});

test("макет приватного ключа без тела — не находка", () => {
  const stub = file("src-tauri/src/secret_guard.rs", ['let text = "-----BEGIN RSA PRIVATE KEY-----\\nMIIabc\\n-----END RSA PRIVATE KEY-----";']);
  assert.equal(rulesOf([stub], "private-key").length, 0);
  assert.equal(rulesOf([file("deploy.pem", ["-----BEGIN RSA PRIVATE KEY-----"])], "private-key").length, 1);
});

test("шаблон внутри регулярного выражения — не вызов", () => {
  const files = [file("src/rules.ts", ["  re: /dangerouslySetInnerHTML/g,", "const re = /\\beval\\s*\\(/;"])];
  assert.equal(rulesOf(files, "dangerous-html").length, 0);
  assert.equal(rulesOf(files, "eval").length, 0);
  assert.equal(rulesOf([file("src/view.tsx", ["dangerouslySetInnerHTML = x;"])], "dangerous-html").length, 1);
});
