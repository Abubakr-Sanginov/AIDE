import { test } from "node:test";
import assert from "node:assert/strict";
import { completionPrefixKey, takeSuggestionLine } from "../src/lib/completion.ts";
import {
  COMPLETION_HOURLY_LIMIT,
  hitsLeft,
  isMutedPath,
  parseHits,
  parseMuted,
  pathKey,
  pruneHits,
  takeHit,
  toggleMuted,
} from "../src/lib/completionBudget.ts";
import {
  autoSaveDelayMs,
  editorFontSize,
  editorTabSize,
  editorWordWrap,
  formatOnSave,
  onEditorSettingsChange,
  setAutoSaveDelayMs,
  setEditorFontSize,
  setEditorTabSize,
  setEditorWordWrap,
  setFormatOnSave,
} from "../src/lib/editorSettings.ts";
import {
  HOTKEY_ACTIONS,
  actionForCombo,
  comboFromEvent,
  comboOf,
  conflictOf,
  formatCombo,
  normalizeCombo,
  parseOverrides,
  resetAllHotkeys,
  resetHotkey,
  setHotkey,
  hotkeyOverrides,
  withOverride,
} from "../src/lib/hotkeys.ts";
import { historyFor, parseHistoryMap, withRun, type TestRunRecord } from "../src/features/tests/history.ts";
import { mergeRuns } from "../src/lib/testOutput.ts";

// Общий склад для модулей, которые читают localStorage (в Node его нет).
const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  },
});

test("a suggestion is taken line by line, keeping the newline", () => {
  const text = "one\ntwo\nthree";
  const first = takeSuggestionLine(text);
  assert.equal(first.piece, "one\n");
  assert.equal(first.rest, "two\nthree");
  assert.deepEqual(takeSuggestionLine("last"), { piece: "last", rest: "" });
  assert.deepEqual(takeSuggestionLine(""), { piece: "", rest: "" });
});

test("the tail cache key follows the last lines before the cursor", () => {
  const a = completionPrefixKey("const a = 1;\nconst b = 2;\nfoo(");
  const b = completionPrefixKey("// another top\nconst a = 1;\nconst b = 2;\nfoo(");
  assert.equal(a, b);
  assert.notEqual(a, completionPrefixKey("const a = 1;\nbar("));
  assert.ok(completionPrefixKey("x".repeat(500)).length <= 240);
});

test("the hourly allowance counts only the last hour", () => {
  const now = 10_000_000;
  const hits = [now - 4_000_000, now - 1000, now - 500];
  assert.deepEqual(pruneHits(hits, now), [now - 1000, now - 500]);
  assert.equal(hitsLeft(hits, now), COMPLETION_HOURLY_LIMIT - 2);
  const full = pruneHits(hits, now);
  assert.equal(takeHit(full, now, 2).allowed, false);
  assert.equal(takeHit(full, now, 3).allowed, true);
  assert.deepEqual(takeHit(full, now, 3).hits.slice(-1), [now]);
  assert.deepEqual(parseHits('[1,"x",null,2]'), [1, 2]);
  assert.deepEqual(parseHits("not json"), []);
});

test("muted files match regardless of case and slashes", () => {
  assert.equal(pathKey("D:\\Work\\app\\Foo.ts"), "d:/work/app/foo.ts");
  const list = ["D:/Work/app/Foo.ts"];
  assert.ok(isMutedPath(list, "d:\\work\\APP\\foo.ts"));
  assert.ok(!isMutedPath(list, "d:/work/app/bar.ts"));
  assert.deepEqual(toggleMuted(list, "d:/work/app/bar.ts").length, 2);
  assert.deepEqual(toggleMuted(list, "d:\\work\\app\\foo.ts"), []);
  assert.deepEqual(parseMuted('["a"]'), ["a"]);
  assert.deepEqual(parseMuted("{}"), []);
});

test("editor settings are stored, clamped and announced", () => {
  store.clear();
  const seen: string[] = [];
  const off = onEditorSettingsChange(() => seen.push("changed"));
  assert.equal(editorWordWrap(), false);
  assert.equal(editorFontSize(), 14);
  assert.equal(editorTabSize(), 2);
  assert.equal(autoSaveDelayMs(), 0);
  assert.equal(formatOnSave(), false);
  setEditorWordWrap(true);
  assert.equal(editorWordWrap(), true);
  setEditorFontSize(99);
  assert.equal(editorFontSize(), 24);
  setEditorTabSize(4);
  assert.equal(editorTabSize(), 4);
  setAutoSaveDelayMs(-5);
  assert.equal(autoSaveDelayMs(), 0);
  setAutoSaveDelayMs(1500);
  assert.equal(autoSaveDelayMs(), 1500);
  setFormatOnSave(true);
  assert.equal(formatOnSave(), true);
  off();
  assert.ok(seen.length >= 5);
});

test("combos are canonical and layout independent", () => {
  assert.equal(normalizeCombo("Shift+Ctrl+B"), "mod+shift+b");
  assert.equal(normalizeCombo("mod+shift+b"), "mod+shift+b");
  assert.equal(formatCombo("mod+shift+f"), "Ctrl + Shift + F");
  // Русская раскладка: буква берётся из физической клавиши.
  const ruB = comboFromEvent({ key: "и", code: "KeyB", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false });
  assert.equal(ruB, "mod+b");
  assert.equal(comboFromEvent({ key: "b", code: "KeyB", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }), "");
  assert.equal(
    comboFromEvent({ key: "F", code: "KeyF", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true }),
    "mod+shift+f",
  );
  assert.equal(
    comboFromEvent({ key: "ArrowDown", code: "ArrowDown", ctrlKey: false, metaKey: false, altKey: true, shiftKey: false }),
    "alt+down",
  );
});

test("overrides are validated, conflicts are found, defaults come back", () => {
  assert.deepEqual(parseOverrides('{"save":"ctrl+alt+s","nope":"mod+x","palette":"mod+p"}'), { save: "mod+alt+s" });
  assert.deepEqual(parseOverrides("[1,2]"), {});
  assert.equal(comboOf("save", {}), "mod+s");
  const overrides = { save: "mod+alt+s" };
  assert.equal(comboOf("save", overrides), "mod+alt+s");
  assert.equal(conflictOf("mod+alt+s", overrides, "close-tab"), "save");
  assert.equal(conflictOf("mod+alt+s", overrides, "save"), null);
  assert.equal(actionForCombo("mod+alt+s", overrides), "save");
  assert.equal(actionForCombo("mod+s", overrides), null);
  assert.deepEqual(withOverride(overrides, "save", "mod+s"), {});
  assert.ok(HOTKEY_ACTIONS.length >= 9);

  store.clear();
  assert.equal(setHotkey("save", "mod+alt+s"), true);
  assert.equal(hotkeyOverrides().save, "mod+alt+s");
  assert.equal(setHotkey("nope", "mod+x"), false);
  resetHotkey("save");
  assert.deepEqual(hotkeyOverrides(), {});
  setHotkey("save", "mod+alt+s");
  resetAllHotkeys();
  assert.deepEqual(hotkeyOverrides(), {});
});

test("test run history survives restarts and forgets junk", () => {
  const record = (at: number): TestRunRecord => ({
    at,
    ok: true,
    passed: 3,
    failed: 0,
    skipped: 0,
    durationMs: 1200,
    filter: "login",
    runnerId: "npm-test-node",
  });
  const map = parseHistoryMap(
    JSON.stringify({
      "d:/p": [record(10), { junk: true }, { ...record(5), ok: false, file: "tests/a.test.ts" }],
      bad: "nope",
    }),
  );
  assert.equal(historyFor(map, "D:\\p").length, 2);
  assert.equal(historyFor(map, "D:\\p\\")[1].ok, false);
  assert.equal(historyFor(map, "D:\\p\\")[1].file, "tests/a.test.ts");
  assert.deepEqual(historyFor(map, null), []);

  let next = map;
  for (let i = 0; i < 25; i++) next = withRun(next, "d:/p", record(100 + i));
  assert.equal(next["d:/p"].length, 20);
  assert.equal(next["d:/p"][0].at, 124);

  let many = next;
  for (let i = 0; i < 6; i++) many = withRun(many, `d:/p${i}`, record(200 + i));
  assert.equal(Object.keys(many).length, 5);
  assert.ok(many["d:/p5"]);
});

test("several runs merge into one result without repeats", () => {
  const merged = mergeRuns([
    {
      cases: [{ file: "a.test.ts", name: "one", status: "failed" }],
      summary: { passed: 1, failed: 1, skipped: 0 },
      output: "run one",
      ok: false,
    },
    {
      cases: [
        { file: "a.test.ts", name: "one", status: "failed" },
        { file: "a.test.ts", name: "two", status: "passed" },
      ],
      summary: { passed: 2, failed: 0, skipped: 1 },
      output: "run two\n",
      ok: true,
    },
  ]);
  assert.deepEqual(merged.cases.map((c) => c.name), ["one", "two"]);
  assert.deepEqual(merged.summary, { passed: 3, failed: 1, skipped: 1 });
  assert.equal(merged.ok, false);
  assert.equal(merged.output, "run one\n\nrun two");
  assert.equal(mergeRuns([{ cases: [], summary: null, output: "x", ok: null }]).ok, null);
});
