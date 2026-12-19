import { test } from "node:test";
import assert from "node:assert/strict";
import {
  convertColor,
  convertRadix,
  convertTimestamp,
  csvToMarkdown,
  decodeJwt,
  htmlEscape,
  htmlUnescape,
  loremIpsum,
  newUuid,
  parseCsv,
  randomPassword,
  sha256Hex,
  sortJsonKeys,
  spacesToTabs,
  tabsToSpaces,
  toCrLf,
  toLf,
} from "../src/lib/devTools.ts";

test("sortJsonKeys сортирует рекурсивно, не трогая массивы", () => {
  assert.equal(sortJsonKeys('{"b":1,"a":{"d":1,"c":[{"z":1,"y":2}]}}'), JSON.stringify({ a: { c: [{ y: 2, z: 1 }], d: 1 }, b: 1 }, null, 2));
  assert.equal(sortJsonKeys("{bad"), null);
});

test("отступы и переводы строк", () => {
  assert.equal(tabsToSpaces("\t\tx\ty", 2), "    x\ty");
  assert.equal(spacesToTabs("    x\n   y", 2), "\t\tx\n\t y");
  assert.equal(toLf("a\r\nb\rc"), "a\nb\nc");
  assert.equal(toCrLf("a\nb\r\nc"), "a\r\nb\r\nc");
});

test("convertColor в обе стороны, мусор и 256 → null", () => {
  assert.equal(convertColor("#fff"), "rgb(255, 255, 255)");
  assert.equal(convertColor("#1A2b3C"), "rgb(26, 43, 60)");
  assert.equal(convertColor("rgb(26, 43, 60)"), "#1a2b3c");
  assert.equal(convertColor("rgb(256,0,0)"), null);
  assert.equal(convertColor("red"), null);
});

test("decodeJwt показывает заголовок и тело, не JWT → null", () => {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${enc({ alg: "HS256" })}.${enc({ sub: "1", name: "Иван" })}.sig`;
  assert.deepEqual(JSON.parse(decodeJwt(jwt)!), { header: { alg: "HS256" }, payload: { sub: "1", name: "Иван" } });
  assert.equal(decodeJwt("a.b"), null);
  assert.equal(decodeJwt("x.y.z"), null);
});

test("convertTimestamp и convertRadix", () => {
  assert.equal(convertTimestamp("1700000000"), "2023-11-14T22:13:20.000Z");
  assert.equal(convertTimestamp("1700000000000"), "2023-11-14T22:13:20.000Z");
  assert.equal(convertTimestamp("2023-11-14T22:13:20Z"), "1700000000");
  assert.equal(convertTimestamp("123"), null);
  assert.equal(convertRadix("255"), "0xff");
  assert.equal(convertRadix("0xFF"), "255");
  assert.equal(convertRadix("abc"), null);
});

test("html escape/unescape — взаимно обратны", () => {
  const s = `<a href="x">'&'</a>`;
  assert.equal(htmlEscape(s), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  assert.equal(htmlUnescape(htmlEscape(s)), s);
});

test("CSV: кавычки, разделитель ; и таблица Markdown", () => {
  assert.deepEqual(parseCsv('a,"b,1","c ""q"""\n1,2,3'), [["a", "b,1", 'c "q"'], ["1", "2", "3"]]);
  assert.deepEqual(parseCsv("a;b\n1;2\n"), [["a", "b"], ["1", "2"]]);
  assert.equal(csvToMarkdown("n,v\nx|y,1"), "| n | v |\n| --- | --- |\n| x\\|y | 1 |");
  assert.equal(csvToMarkdown("  \n"), null);
});

test("sha256, uuid, пароль, lorem", async () => {
  assert.equal(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.match(newUuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const p = randomPassword(24);
  assert.equal(p.length, 24);
  assert.notEqual(p, randomPassword(24));
  assert.equal(randomPassword(2).length, 8);
  assert.equal(loremIpsum(2).split("\n\n").length, 2);
});
