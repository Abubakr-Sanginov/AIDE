import { test } from "node:test";
import assert from "node:assert/strict";
import {
  base64Decode,
  base64Encode,
  convertName,
  formatJson,
  joinLines,
  removeBlankLines,
  reverseLines,
  sortLines,
  textStats,
  titleCase,
  trimTrailingWhitespace,
  uniqueLines,
  urlDecode,
} from "../src/lib/textTransforms.ts";

test("sortLines: натуральный порядок, пустые строки в конце", () => {
  assert.equal(sortLines("a10\na2\n\nb1"), "a2\na10\nb1\n");
  assert.equal(sortLines("a\nc\nb", "desc"), "c\nb\na");
});

test("uniqueLines оставляет первое вхождение и не трогает пустые строки", () => {
  assert.equal(uniqueLines("a\nb\na\n\n\nb\nc"), "a\nb\n\n\nc");
});

test("reverseLines, removeBlankLines, joinLines", () => {
  assert.equal(reverseLines("1\n2\n3"), "3\n2\n1");
  assert.equal(removeBlankLines("a\n  \nb\n\n"), "a\nb");
  assert.equal(joinLines("  a\n\n  b \r\nc"), "a b c");
});

test("trimTrailingWhitespace работает и с CRLF", () => {
  assert.equal(trimTrailingWhitespace("a  \nb\t\r\nc "), "a\nb\r\nc");
});

test("convertName между стилями", () => {
  assert.equal(convertName("fooBarBaz", "snake"), "foo_bar_baz");
  assert.equal(convertName("foo_bar-baz qux", "camel"), "fooBarBazQux");
  assert.equal(convertName("HTTPServerError", "kebab"), "http-server-error");
  assert.equal(convertName("my value", "constant"), "MY_VALUE");
  assert.equal(convertName("my value", "pascal"), "MyValue");
  assert.equal(convertName("---", "snake"), "---");
});

test("titleCase", () => {
  assert.equal(titleCase("hELLO wORLD it's"), "Hello World It's");
  assert.equal(titleCase("привет мир"), "Привет Мир");
});

test("textStats", () => {
  assert.deepEqual(textStats("one two\nthree"), { chars: 13, charsNoSpaces: 11, words: 3, lines: 2 });
  assert.deepEqual(textStats(""), { chars: 0, charsNoSpaces: 0, words: 0, lines: 0 });
});

test("base64 туда и обратно с юникодом; мусор → null", () => {
  const enc = base64Encode("Привет, мир");
  assert.equal(base64Decode(enc), "Привет, мир");
  assert.equal(base64Decode("%%%"), null);
  assert.equal(base64Decode("/w=="), null); // не UTF-8
});

test("urlDecode и formatJson", () => {
  assert.equal(urlDecode("a%20b%2Fc"), "a b/c");
  assert.equal(urlDecode("%E0%A4%A"), null);
  assert.equal(formatJson('{"a":[1,2]}', "pretty"), '{\n  "a": [\n    1,\n    2\n  ]\n}');
  assert.equal(formatJson('{ "a": 1 }', "minify"), '{"a":1}');
  assert.equal(formatJson("{oops", "pretty"), null);
});
