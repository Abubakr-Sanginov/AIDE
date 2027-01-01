import { test } from "node:test";
import assert from "node:assert/strict";
import { clampMinutes, dueTask, parseTasks } from "../src/lib/schedule.ts";

test("интервал ограничен, мусор в хранилище отбрасывается", () => {
  assert.equal(clampMinutes(1), 15);
  assert.equal(clampMinutes(Number.NaN), 60);
  assert.deepEqual(parseTasks("{"), []);
  const [t, ...rest] = parseTasks(JSON.stringify([{ id: "1", root: "r", prompt: "p", everyMinutes: 1, enabled: "yes" }, null, { id: 2 }]));
  assert.equal(rest.length, 0);
  assert.equal(t.enabled, false);
  assert.equal(t.everyMinutes, 15);
});

test("пора только включённой задаче открытого проекта, самой давней", () => {
  const base = { root: "r", prompt: "p", everyMinutes: 15, enabled: true };
  const tasks = [
    { ...base, id: "new", lastRun: 100 },
    { ...base, id: "old", lastRun: 50 },
    { ...base, id: "off", lastRun: 0, enabled: false },
    { ...base, id: "other", lastRun: 0, root: "x" },
  ];
  assert.equal(dueTask(tasks, "r", 100 + 15 * 60_000)?.id, "old");
  assert.equal(dueTask(tasks, "r", 1000), null);
});

test("путь проекта сравнивается без учёта регистра и разделителей", () => {
  const tasks = [{ id: "w", root: "D:\\Work\\App\\", prompt: "p", everyMinutes: 15, enabled: true, lastRun: 0 }];
  assert.equal(dueTask(tasks, "d:/work/app", 15 * 60_000)?.id, "w");
  assert.equal(dueTask(tasks, null, 15 * 60_000), null);
});
