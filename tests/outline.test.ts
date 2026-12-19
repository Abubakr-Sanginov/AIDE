import { test } from "node:test";
import assert from "node:assert/strict";
import { extractOutline, filterOutline, hasOutline, symbolAtLine } from "../src/lib/outline.ts";

const view = (path: string, text: string) => extractOutline(path, text).map((s) => `${s.depth}:${s.kind}:${s.name}@${s.line}`);

test("TypeScript: классы, методы, функции, типы; вызовы внутри методов не считаются", () => {
  const src = [
    "export interface Opts { a: number }",
    "export type Id = string;",
    "export enum Mode { A, B }",
    "export class Store {",
    "  private count = 0;",
    "  async load(id: string): Promise<void> {",
    "    if (id) {",
    "      this.run(id);",
    "    }",
    "  }",
    "  static make<T>(x: T) {",
    "    return x;",
    "  }",
    "}",
    "export async function boot() {}",
    "export const useX = (a: number) => a;",
    "const plain = 5;",
    "// function commented() {}",
  ].join("\n");
  assert.deepEqual(view("a.ts", src), [
    "0:interface:Opts@1",
    "0:type:Id@2",
    "0:enum:Mode@3",
    "0:class:Store@4",
    "1:method:load@6",
    "1:method:make@11",
    "0:function:boot@15",
    "0:function:useX@16",
  ]);
});

test("Python: вложенность по отступам, async def, комментарии пропускаются", () => {
  const src = "class A:\n    def m(self):\n        pass\n    # def no():\n\nasync def top():\n    def inner(): pass\n";
  assert.deepEqual(view("a.py", src), ["0:class:A@1", "1:method:m@2", "0:function:top@6", "1:function:inner@7"]);
});

test("Rust: fn в impl — метод, struct/enum/trait/mod", () => {
  const src = "pub struct S;\nimpl S {\n    pub fn new() -> Self { S }\n}\nimpl<T> Tr for S<T> where T: X {\n}\npub(crate) async fn go() {}\nmod m {\n    pub trait T { fn f(&self); }\n}";
  assert.deepEqual(view("a.rs", src), [
    "0:struct:S@1",
    "0:impl:S@2",
    "1:method:new@3",
    "0:impl:Tr for S<T>@5",
    "0:function:go@7",
    "0:module:m@8",
    "1:trait:T@9",
  ]);
});

test("Go: методы с приёмником, struct, interface", () => {
  const src = "type A struct {\n}\ntype I interface {\n}\nfunc (a *A) Run() {}\nfunc Main() {}\ntype ID int";
  assert.deepEqual(view("a.go", src), ["0:struct:A@1", "0:interface:I@3", "0:method:A.Run@5", "0:function:Main@6", "0:type:ID@7"]);
});

test("Markdown: заголовки с уровнями, код в ``` пропускается", () => {
  const src = "# Title\ntext\n## Sub ##\n```\n# not heading\n```\n### Deep";
  assert.deepEqual(view("a.md", src), ["0:heading:Title@1", "1:heading:Sub@3", "2:heading:Deep@7"]);
});

test("hasOutline, symbolAtLine, filterOutline, блочные комментарии", () => {
  assert.equal(hasOutline("x.TS"), true);
  assert.equal(hasOutline("x.png"), false);
  assert.deepEqual(extractOutline("x.png", "function a(){}"), []);
  const s = extractOutline("a.ts", "/*\nfunction hidden() {}\n*/\nfunction a() {}\nfunction b() {}\n");
  assert.deepEqual(s.map((x) => x.name), ["a", "b"]);
  assert.equal(symbolAtLine(s, 3), -1);
  assert.equal(symbolAtLine(s, 4), 0);
  assert.equal(symbolAtLine(s, 99), 1);
  assert.deepEqual(filterOutline(s, "B").map((x) => x.name), ["b"]);
});
