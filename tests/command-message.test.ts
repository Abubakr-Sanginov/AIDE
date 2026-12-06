import { test } from "node:test";
import assert from "node:assert/strict";
import { commandInside, displayText, parseCommand, replaceArgs, splitAtCommand, wrapCommand } from "../src/lib/commandMessage.ts";
import { costLines } from "../src/lib/costReport.ts";
import { rewindPlan } from "../src/lib/rewind.ts";

test("the chat shows the command, not its instructions", () => {
  const sent = wrapCommand("brag", "про мой проект", "Long instructions\nfor the model. $ARGUMENTS");
  assert.equal(displayText(sent), "/brag про мой проект");
  assert.ok(sent.includes("Long instructions") && !sent.includes("$ARGUMENTS"));
  assert.equal(displayText(wrapCommand("review", "", "x")), "/review");
  assert.equal(displayText("обычный текст /brag"), "обычный текст /brag");
});

test("a command inside a sentence keeps the sentence", () => {
  const sent = wrapCommand("brag", "сделай это /brag пожалуйста", "i");
  assert.equal(displayText(sent), "сделай это /brag пожалуйста");
  assert.equal(commandInside("сделай это /brag, а не /other", ["other", "brag"]), "brag");
  assert.equal(commandInside("путь src/brag/x и /bragging", ["brag"]), null);
  assert.deepEqual(splitAtCommand("a /brag b", "brag"), ["a ", "/brag", " b"]);
});

test("editing replaces only the user's text", () => {
  const edited = replaceArgs(wrapCommand("brag", "old", "keep me"), "new");
  assert.deepEqual(parseCommand(edited), { name: "brag", args: "new" });
  assert.ok(edited.endsWith("keep me"));
});

test("usage report counts tokens and money", () => {
  const messages = [{ usage: { input: 1_000_000, output: 0, cached: 0 }, priceKey: "a/m" }, { usage: { input: 5, output: 5, cached: 0 } }, {}];
  const [line] = costLines([{ title: "T", messages }], { "a/m": { input: 2, output: 4 } }, false);
  assert.equal(line, "T: 1000005 input, 5 output tokens · $2.00 (1 answers without a price)");
});

test("rewind undoes later answers newest first and reports what cannot be restored", () => {
  const messages = [
    { id: "q1", role: "user" as const },
    { id: "a1", role: "assistant" as const },
    { id: "q2", role: "user" as const },
    { id: "a2", role: "assistant" as const },
    { id: "q3", role: "user" as const },
    { id: "a3", role: "assistant" as const, tools: [{ tool: "write_file", status: "ok" }] },
    { id: "q4", role: "user" as const },
    { id: "a4", role: "assistant" as const },
  ];
  const saved = { a1: { allRestorable: true }, a2: { allRestorable: true }, a4: { allRestorable: true } };
  assert.deepEqual(rewindPlan(messages, "q2", saved, {}), { keep: 2, undo: ["a4", "a2"], lost: 1 });
  assert.equal(rewindPlan(messages, "a1", saved, {}), null);
});
