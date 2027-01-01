import { test } from "node:test";
import assert from "node:assert/strict";
import { fixAllPrompt, issueKey, MAX_FIX_ITEMS, withoutIgnored } from "../src/lib/qualityIgnore.ts";

test("ключ замечания не зависит от строки и различает функции одного файла", () => {
  const a = { id: "long-function", file: "a.ts", extra: "run", line: 1 };
  assert.equal(issueKey(a), issueKey({ ...a, line: 90 }));
  assert.notEqual(issueKey(a), issueKey({ ...a, extra: "stop" }));
});

test("withoutIgnored убирает только скрытые", () => {
  const list = [{ id: "unused-file", file: "a.ts" }, { id: "no-readme" }];
  assert.deepEqual(withoutIgnored(list, [issueKey(list[0])]), [list[1]]);
  assert.equal(withoutIgnored(list, []).length, 2);
});

test("fixAllPrompt: пронумерованный список, не больше лимита, без блоков кода из названий", () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ title: `t${i} \`\`\``, file: "src/a.ts", line: i + 1 }));
  const p = fixAllPrompt("ru", items);
  assert.equal(p.match(/^\d+\. /gm)?.length, MAX_FIX_ITEMS);
  assert.ok(!p.includes("```"));
  assert.match(fixAllPrompt("en", [{ title: "No README" }]), /1\. No README\n/);
});
