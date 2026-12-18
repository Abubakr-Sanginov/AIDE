import { test } from "node:test";
import assert from "node:assert/strict";
import { testNameAtCursor } from "../src/features/tests/cursor.ts";

test("finds the vitest/jest test around the cursor", () => {
  const text = [
    "describe('git panel', () => {",
    "  it('commits staged files', async () => {",
    "    const a = 1;",
    "    expect(a).toBe(1);",
    "  });",
    "  test.each([1, 2])('runs %i', (n) => {",
    "    expect(n).toBeGreaterThan(0);",
    "  });",
    "});",
  ].join("\n");
  assert.equal(testNameAtCursor(text, 3), "commits staged files");
  assert.equal(testNameAtCursor(text, 5), "commits staged files");
  assert.equal(testNameAtCursor(text, 7), "runs %i");
  // Курсор на самом describe — фильтр по имени блока.
  assert.equal(testNameAtCursor(text, 1), "git panel");
});

test("finds pytest, go, php and rust tests", () => {
  const py = "def helper():\n    pass\n\ndef test_parses_blame():\n    x = 1\n    assert x\n";
  assert.equal(testNameAtCursor(py, 5), "test_parses_blame");
  assert.equal(testNameAtCursor(py, 2), null);

  const go = "func TestParse(t *testing.T) {\n\tif true {\n\t}\n}\n";
  assert.equal(testNameAtCursor(go, 2), "TestParse");

  const php = "class A {\n  public function testWorks() {\n    $this->assertTrue(true);\n  }\n}\n";
  assert.equal(testNameAtCursor(php, 3), "testWorks");

  const rs = "#[test]\nfn blame_history_and_commit_diff_flow() {\n    let x = 1;\n    assert_eq!(x, 1);\n}\n";
  assert.equal(testNameAtCursor(rs, 3), "blame_history_and_commit_diff_flow");
  // Атрибут без теста выше: обычная функция тестом не считается.
  const plain = "fn main() {\n    println!(\"hi\");\n}\n";
  assert.equal(testNameAtCursor(plain, 1), null);
});

test("returns null outside tests and clamps bad line numbers", () => {
  assert.equal(testNameAtCursor("", 1), null);
  assert.equal(testNameAtCursor("const x = 1;\nexport const y = 2;\n", 1), null);
  assert.equal(testNameAtCursor("it('edge', () => {});\n", 0), "edge");
  assert.equal(testNameAtCursor("it('edge', () => {});\n", 999), "edge");
});
