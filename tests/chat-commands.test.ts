import { MAX_CHARS, MAX_CHATS, MAX_MESSAGES, MAX_PROJECTS, remoteSnapshot } from "../src/lib/remoteSnapshot.ts";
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

test("the remote screen gets plain text only", () => {
  const long = "x".repeat(MAX_CHARS + 50);
  const snap = JSON.parse(remoteSnapshot([{ id: "1", role: "user", content: '<command name="brag">\nпривет\n</command>\n\nSECRET INSTRUCTIONS' }, { id: "2", role: "assistant", content: long, tools: [{ tool: "read_file", status: "ok" }] }], true, "2"));
  assert.equal(snap.messages[0].content, "/brag привет");
  assert.equal(snap.messages[1].content.length, MAX_CHARS);
  assert.equal(snap.messages[1].pending, true);
  assert.ok(!JSON.stringify(snap).includes("SECRET INSTRUCTIONS"));
  assert.equal(JSON.parse(remoteSnapshot(Array.from({ length: 60 }, (_, i) => ({ id: String(i), role: "user" as const, content: "a" })), false, null)).messages.length, MAX_MESSAGES);
});

test("the remote screen gets the chats and projects of the window, kept short", () => {
  const menu = {
    chat: { id: "c1", title: "ч".repeat(200) },
    chats: Array.from({ length: MAX_CHATS + 5 }, (_, i) => ({ id: "c" + i, title: "t" + i, updatedAt: i })),
    projects: Array.from({ length: MAX_PROJECTS + 5 }, (_, i) => ({ root: "D:\\p" + i, name: "p" + i })),
    project: "D:\\p0",
    mode: "design",
    panel: "git",
    rightTab: "browser",
    terminal: true,
  };
  const snap = JSON.parse(remoteSnapshot([], false, null, menu));
  assert.equal(snap.chat.title.length, 80);
  assert.equal(snap.chats.length, MAX_CHATS);
  assert.equal(snap.projects.length, MAX_PROJECTS);
  assert.equal(snap.project, "D:\\p0");
  assert.equal(snap.mode, "design");
  assert.equal(snap.panel, "git");
  assert.equal(snap.rightTab, "browser");
  assert.equal(snap.terminal, true);
  // Без меню снимок остаётся прежним: устройство старой версии не получит неожиданных полей.
  const plain = JSON.parse(remoteSnapshot([], false, null));
  assert.equal(plain.chats, undefined);
  assert.equal(plain.project, undefined);
});
