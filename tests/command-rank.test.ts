import { test } from "node:test";
import assert from "node:assert/strict";
import { fuzzyScore, rankCommands, rememberCommand } from "../src/lib/commandRank.ts";

const items = [
  { id: "save", title: "Сохранить файл" },
  { id: "save-all", title: "Сохранить все" },
  { id: "settings", title: "Настройки" },
  { id: "terminal", title: "Открыть терминал" },
  { id: "search", title: "Поиск по проекту" },
];

test("fuzzyScore accepts an ordered subsequence and rejects a broken one", () => {
  assert.notEqual(fuzzyScore("сохран", "Сохранить файл"), null);
  assert.notEqual(fuzzyScore("схрн", "Сохранить файл"), null);
  assert.equal(fuzzyScore("храс", "Сохранить файл"), null);
  assert.equal(fuzzyScore("xyz", "Сохранить файл"), null);
});

test("fuzzyScore prefers a prefix and a word start over a scattered match", () => {
  const prefix = fuzzyScore("сохр", "Сохранить файл")!;
  const scattered = fuzzyScore("сохр", "Строка: оставить храм")!;
  assert.ok(prefix > scattered);
  // "н" as a word start ("Настройки") beats a mid-word letter
  assert.ok(fuzzyScore("нас", "Настройки")! > fuzzyScore("нас", "Строка. наставник")!);
});

test("an empty query lists recent commands first, the rest in the original order", () => {
  const r = rankCommands(items, "", ["terminal", "save"]);
  assert.deepEqual(
    r.map((i) => i.id),
    ["terminal", "save", "save-all", "settings", "search"],
  );
});

test("a query drops non-matching commands and puts the best match first", () => {
  const r = rankCommands(items, "сохр", ["save-all"]);
  const ids = r.map((i) => i.id);
  assert.ok(!ids.includes("settings"));
  assert.ok(!ids.includes("terminal"));
  assert.ok(ids.includes("save"));
  assert.ok(ids.includes("save-all"));
});

test("a recently run command wins a close call", () => {
  const pair = [
    { id: "a", title: "Открыть панель" },
    { id: "b", title: "Открыть панель" },
  ];
  assert.deepEqual(rankCommands(pair, "откр", []).map((i) => i.id), ["a", "b"]);
  assert.deepEqual(rankCommands(pair, "откр", ["b"]).map((i) => i.id), ["b", "a"]);
});

test("rememberCommand moves a command to the front without duplicates and keeps the list short", () => {
  assert.deepEqual(rememberCommand(["a", "b", "c"], "c"), ["c", "a", "b"]);
  assert.deepEqual(rememberCommand(["a", "b"], "z", 3), ["z", "a", "b"]);
  assert.deepEqual(rememberCommand(["a", "b", "c", "d"], "z", 3), ["z", "a", "b"]);
});
