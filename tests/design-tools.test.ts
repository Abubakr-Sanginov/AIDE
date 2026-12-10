import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyTokenReplace,
  contrastRatio,
  crc32,
  createZip,
  extractTokens,
  lineDiff,
  normalizeColor,
  styleToJsxObject,
  styleToTailwind,
  toJsxComponent,
  toTailwindComponent,
} from "../src/features/design/designTools.ts";

test("contrast: black on white is 21, identical colors are 1", () => {
  assert.equal(contrastRatio("#000000", "#ffffff"), 21);
  assert.equal(contrastRatio("#336699", "#336699"), 1);
  const mid = contrastRatio("#777777", "#ffffff");
  assert.ok(mid !== null && mid > 4 && mid < 4.6);
  assert.equal(contrastRatio("transparent", "#ffffff"), null);
});

test("normalizeColor understands hex, rgb and rgba", () => {
  assert.equal(normalizeColor("#ABC"), "#aabbcc");
  assert.equal(normalizeColor("rgb(255, 0, 128)"), "#ff0080");
  assert.equal(normalizeColor("rgba(17, 24, 39, 0.5)"), "#111827");
  assert.equal(normalizeColor("red"), null);
});

test("tokens are extracted with counts from mixed css", () => {
  const html =
    '<div style="color:#111827;background-color:#111827;padding:16px;gap:8px;border-radius:12px;font-family:Inter, sans-serif"></div>' +
    '<p style="color:rgb(17, 24, 39);margin:16px 24px;border-radius:12px;font-family:Inter">x</p>';
  const t = extractTokens([html]);
  assert.deepEqual(t.colors, [{ value: "#111827", count: 3 }]);
  assert.deepEqual(t.fonts, [{ value: "Inter", count: 2 }]);
  assert.deepEqual(t.radii, [{ value: 12, count: 2 }]);
  assert.equal(t.spacings.find((s) => s.value === 16)?.count, 2);
});

test("token replacement updates inline styles and style blocks", () => {
  const html = '<style>.a{color:#111827;border-radius:8px}</style><div style="color:#111827;padding:16px">x</div>';
  const colored = applyTokenReplace(html, "color", "#111827", "#ff0000");
  assert.ok(!colored.includes("#111827"));
  assert.ok(colored.includes("#ff0000"));
  const radii = applyTokenReplace(html, "radius", "8", "20");
  assert.ok(radii.includes("border-radius:20px"));
  const spaced = applyTokenReplace(html, "spacing", "16", "28");
  assert.ok(spaced.includes("padding:28px"));
  const fonted = applyTokenReplace('<p style="font-family:Inter, sans-serif">x</p>', "font", "Inter", "Manrope");
  assert.ok(fonted.includes("font-family: Manrope"));
});

test("line diff marks additions and deletions", () => {
  const d = lineDiff("a\nb\nc", "a\nx\nc\nd");
  assert.deepEqual(
    d.map((l) => `${l.type}:${l.text}`),
    ["same:a", "del:b", "add:x", "same:c", "add:d"],
  );
});

test("style conversion to JSX objects and Tailwind classes", () => {
  assert.equal(styleToJsxObject("font-size:16px;opacity:0.5"), 'fontSize: "16px", opacity: 0.5');
  const tw = styleToTailwind("display:flex;gap:16px;padding:12px;color:#111827;font-weight:700");
  assert.ok(tw.includes("flex"));
  assert.ok(tw.includes("gap-4"));
  assert.ok(tw.includes("p-3"));
  assert.ok(tw.includes("text-[#111827]"));
  assert.ok(tw.includes("font-bold"));
});

test("components convert class/style attributes", () => {
  const pretty = '<div class="card" style="padding:16px">\n  <p>Hello</p>\n</div>';
  const jsx = toJsxComponent(pretty, "My Card");
  assert.ok(jsx.includes("export function MyCard()"));
  assert.ok(jsx.includes("className=\"card\""));
  assert.ok(jsx.includes("style={{ padding: \"16px\" }}"));
  const tw = toTailwindComponent(pretty, "My Card");
  assert.ok(tw.includes("className=\"card p-4\""));
  assert.ok(!tw.includes("style="));
});

test("zip packs stored files with a sane end record", () => {
  const zip = createZip([
    { name: "index.html", data: "<h1>x</h1>" },
    { name: "screen.html", data: "hello" },
  ]);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50); // local header
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50); // end of central directory
  assert.equal(view.getUint16(zip.length - 22 + 10, true), 2); // two entries
  assert.equal(crc32(new TextEncoder().encode("hello")), crc32(new TextEncoder().encode("hello")));
  assert.notEqual(crc32(new TextEncoder().encode("hello")), crc32(new TextEncoder().encode("bye")));
});
