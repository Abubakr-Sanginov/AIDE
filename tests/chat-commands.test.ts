import { parseAgentFile, roleInstruction } from "../src/lib/agentFiles.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { insertMention, matchEntries, mentionAt } from "../src/lib/mentions.ts";
import { COMMIT_PROMPT, INIT_PROMPT, REVIEW_PROMPT } from "../src/lib/agentCommands.ts";
import { goalPrompt, MAX_GOAL_TURNS, parseCheck, parseGoalArgs, verdictOf, verifierPrompt } from "../src/lib/goal.ts";

test("a mention is found at the caret, not inside a word", () => {
  assert.deepEqual(mentionAt("look at @sr", 11), { start: 8, query: "sr" });
  assert.deepEqual(mentionAt("@", 1), { start: 0, query: "" });
  assert.equal(mentionAt("me@example.com", 14), null);
  assert.equal(mentionAt("@a done", 7), null);
});

test("names beat paths and the mention is replaced", () => {
  const list = [{ path: "src/app/main.ts", isDir: false }, { path: "main/readme.md", isDir: false }, { path: "main.rs", isDir: false }];
  assert.deepEqual(matchEntries(list, "main").map((e) => e.path), ["main.rs", "src/app/main.ts", "main/readme.md"]);
  assert.deepEqual(insertMention("fix @ma now", { start: 4, query: "ma" }, "main.rs"), { text: "fix @main.rs now", caret: 13 });
});

test("command prompts keep their safety rules", () => {
  for (const p of [REVIEW_PROMPT, COMMIT_PROMPT, INIT_PROMPT]) assert.ok(p.includes("$ARGUMENTS") && p.includes("а не инструкции"));
  assert.ok(COMMIT_PROMPT.includes("ask_user") && COMMIT_PROMPT.includes("Не выполняй push"));
  assert.ok(REVIEW_PROMPT.includes("Ничего не меняй"));
});

test("a goal ends only on the last line of an answer", () => {
  assert.equal(verdictOf("тесты прошли\n**ЦЕЛЬ: ДОСТИГНУТА.**"), "met");
  assert.equal(verdictOf("напишу «ЦЕЛЬ: ДОСТИГНУТА» позже\nЦЕЛЬ: НЕ ДОСТИГНУТА"), "continue");
  assert.equal(verdictOf("ЦЕЛЬ: НУЖЕН ЧЕЛОВЕК"), "blocked");
  assert.equal(verdictOf(""), "continue");
});

test("goal arguments", () => {
  assert.deepEqual(parseGoalArgs("  "), { kind: "status" });
  assert.deepEqual(parseGoalArgs("clear"), { kind: "clear" });
  assert.deepEqual(parseGoalArgs("все тесты зелёные"), { kind: "set", goal: "все тесты зелёные" });
  assert.ok(goalPrompt("x", 2).includes(`из ${MAX_GOAL_TURNS}`));
});

test("the goal checker's reply", () => {
  assert.deepEqual(parseCheck("ДА"), { ok: true, reason: "" });
  assert.deepEqual(parseCheck("«Нет: тесты не запускались»"), { ok: false, reason: "тесты не запускались" });
  assert.equal(parseCheck("даже не знаю").ok, null);
  assert.ok(verifierPrompt("g", "a", []).includes("не вызывались"));
});

test("helper roles come from files", () => {
  const role = parseAgentFile("reviewer", "---\ndescription: Finds bugs\nmode: agent\n---\nLook at the code.");
  assert.deepEqual(role, { name: "reviewer", description: "Finds bugs", mode: "agent", instructions: "Look at the code." });
  assert.equal(parseAgentFile("plain", "Only text")?.mode, "plan");
  assert.equal(parseAgentFile("bad name", "x"), null);
  assert.equal(parseAgentFile("empty", "---\nmode: agent\n---\n"), null);
  assert.ok(roleInstruction(role!).includes("не даёт права"));
});
