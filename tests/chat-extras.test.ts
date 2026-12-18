import { test } from "node:test";
import assert from "node:assert/strict";
import { chatToMarkdown } from "../src/lib/chatExport.ts";
import { cleanSuggestion, completionPrompt, isSecretPath, redactSecrets, takeSuggestionPiece, worthAsking } from "../src/lib/completion.ts";
import { costOf, formatCost, parsePrices } from "../src/lib/pricing.ts";
import { formatDuration } from "../src/lib/tokenSpeed.ts";

test("cost counts cached input at its own price", () => {
  const usage = { input: 1_000_000, output: 1_000_000, cached: 500_000 };
  assert.equal(costOf(usage, { input: 2, output: 10 }), 12);
  assert.equal(costOf(usage, { input: 2, output: 10, cached: 0.2 }), 11.1);
  assert.equal(formatCost(0.00001), "<$0.0001");
});

test("malformed prices are dropped", () => {
  assert.deepEqual(parsePrices('{"a/m":{"input":1,"output":2},"b":{"input":-1,"output":2},"c":null}'), { "a/m": { input: 1, output: 2 } });
  assert.deepEqual(parsePrices("not json"), {});
});

test("durations are readable", () => {
  assert.equal(formatDuration(800, false), "0.8 s");
  assert.equal(formatDuration(125_000, false), "2 min 5 s");
});

test("export keeps the conversation and leaves out file contents", () => {
  const md = chatToMarkdown([{ role: "user", content: "hi", attachments: [{ name: "a.txt", data: "SECRET" } as { name: string }] }, { role: "assistant", content: "hello" }], false);
  assert.match(md, /## You[\s\S]*a\.txt[\s\S]*hi[\s\S]*## Agent[\s\S]*hello/);
  assert.ok(!md.includes("SECRET"));
});

test("secret files are never sent for completion", () => {
  for (const p of ["D:\\p\\.env", "/p/.env.local", "/p/server.pem", "/p/credentials.json", "/home/u/.ssh/config", "/p/.npmrc"]) assert.ok(isSecretPath(p), p);
  for (const p of ["/p/src/env.ts", "/p/keys.ts"]) assert.ok(!isSecretPath(p), p);
});

test("completion is asked at the end of a line and the reply is cleaned", () => {
  assert.ok(worthAsking(")\nnext"));
  assert.ok(!worthAsking("value\n"));
  assert.ok(worthAsking(""));
  assert.ok(worthAsking("  \nnext"));
  assert.ok(completionPrompt("a.ts", "ab", "cd").includes("ab<CURSOR>cd"));
  assert.equal(cleanSuggestion("```ts\nfoo();\n```", "x\n"), "foo();");
  assert.equal(cleanSuggestion("const a = 1;", "const a = "), "1;");
  assert.equal(cleanSuggestion("   \n", "abc"), "");
  assert.equal(cleanSuggestion("a\nb\nc\nd", "", 2), "a\nb");
});

test("secrets and tokens are removed from the completion context", () => {
  const code = 'const apiKey = "sk-abcdefghijklmnopqrstuv";\nconst ok = 1;';
  const safe = redactSecrets(code);
  assert.ok(!safe.includes("sk-abcdef"));
  assert.ok(safe.includes('apiKey = "[REDACTED]"'));
  assert.ok(safe.includes("const ok = 1"));
  assert.ok(redactSecrets('const author = "Pushkin";').includes("Pushkin"));
  assert.equal(redactSecrets("-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----"), "[REDACTED PRIVATE KEY]");
  assert.ok(!redactSecrets("https://user:hunter2@example.com/x").includes("hunter2"));
  assert.ok(!redactSecrets("token: ghp_abcdefghijklmnopqrstuvwxyz0123456789").includes("ghp_abc"));
  assert.ok(!completionPrompt("a.ts", code, "x").includes("sk-abcdef"));
});

test("a suggestion can be accepted word by word", () => {
  assert.deepEqual(takeSuggestionPiece("foo(bar)"), { piece: "foo", rest: "(bar)" });
  assert.deepEqual(takeSuggestionPiece("  return x;"), { piece: "  return", rest: " x;" });
  assert.deepEqual(takeSuggestionPiece('"hello world" + x'), { piece: '"hello world"', rest: " + x" });
  assert.deepEqual(takeSuggestionPiece(""), { piece: "", rest: "" });
});
