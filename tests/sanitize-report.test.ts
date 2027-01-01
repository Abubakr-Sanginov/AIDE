import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeReport } from "../src/lib/sanitizeReport.ts";

test("имя пользователя убирается из путей всех систем", () => {
  assert.equal(sanitizeReport("at C:\\Users\\Ivan Petrov\\app\\a.js:1"), "at C:\\Users\\<user>\\app\\a.js:1");
  assert.equal(sanitizeReport("file:///C:/Users/ivan/x.ts"), "file:///C:/Users/<user>/x.ts");
  assert.equal(sanitizeReport("/home/ivan/p/a.rs /Users/ann/b"), "/home/<user>/p/a.rs /Users/<user>/b");
});

test("почта, ключи, токены и параметры адресов скрываются", () => {
  const out = sanitizeReport('a@b.co sk-abcdefgh12345 ghp_abcdefghij12345 Bearer abc.def.ghi12 api_key="s3cretvalue" https://x.io/p?token=abc');
  assert.ok(!/a@b\.co|abcdefgh12345|ghp_|abc\.def|s3cretvalue|token=abc/.test(out), out);
  assert.match(out, /https:\/\/x\.io\/p\?<query>/);
});

test("обычный стек не меняется", () => {
  const s = "TypeError: x is undefined\n    at run (http://localhost:1420/src/a.ts:10:5)";
  assert.equal(sanitizeReport(s), s);
});

test("короткий путь не съедает остаток строки, а C:\\users чистится в любом регистре", () => {
  assert.equal(sanitizeReport("cannot open /home/ivan (permission denied)"), "cannot open /home/<user> (permission denied)");
  assert.equal(sanitizeReport("at c:\\users\\bob\\app"), "at c:\\users\\<user>\\app");
});
