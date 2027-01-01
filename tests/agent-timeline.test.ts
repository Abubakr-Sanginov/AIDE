import { test } from "node:test";
import assert from "node:assert/strict";
import { agentTimeline, countActions, kindOf, targetOf } from "../src/lib/agentTimeline.ts";

test("вид действия по имени инструмента", () => {
  assert.equal(kindOf("write_file"), "write");
  assert.equal(kindOf("apply_patch"), "write");
  assert.equal(kindOf("run_command"), "command");
  assert.equal(kindOf("read_file"), "read");
  assert.equal(kindOf("web_fetch"), "web");
  assert.equal(kindOf("ask_user"), "other");
  assert.equal(kindOf("mcp__memory__create_entities"), "other");
  assert.equal(kindOf("todo_write"), "other");
});

test("цель: поле из JSON, иначе сама строка, длинное обрезается", () => {
  assert.equal(targetOf('{"path":"src/a.ts","content":"x"}'), "src/a.ts");
  assert.equal(targetOf('{"command":"npm  test"}'), "npm test");
  assert.equal(targetOf("src/b.ts"), "src/b.ts");
  assert.equal(targetOf("y".repeat(400)).length, 160);
});

test("лента берёт только ответы агента и считает по видам", () => {
  const a = agentTimeline([
    { id: "u", role: "user", tools: [{ tool: "write_file", args: "x", status: "ok" }] },
    { id: "a", role: "assistant", tools: [{ tool: "read_file", args: "a", status: "ok" }, { tool: "write_file", args: "b", status: "error" }] },
  ]);
  assert.equal(a.length, 2);
  assert.equal(a[1].messageId, "a");
  assert.deepEqual(countActions(a), { write: 1, command: 0, read: 1, web: 0, other: 0 });
});
