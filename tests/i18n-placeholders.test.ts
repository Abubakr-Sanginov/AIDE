import { test } from "node:test";
import assert from "node:assert/strict";
import translations, { LANGUAGES } from "../src/i18n/translations.ts";

// TypeScript already requires every language to define every key.
// These checks cover what types cannot see: an empty value and a mismatched {placeholder},
// which silently breaks a message at runtime ("Failed to load: {error}" vs "... {err}").

const english = translations.en as Record<string, string>;
const keys = Object.keys(english);

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

test("every language is listed in LANGUAGES and has the same keys", () => {
  assert.deepEqual(
    Object.keys(translations).sort(),
    LANGUAGES.map((lang) => lang.id).sort(),
  );
  for (const lang of LANGUAGES) {
    const dict = translations[lang.id] as Record<string, string>;
    assert.deepEqual(Object.keys(dict).sort(), keys.slice().sort(), `${lang.id}: key set differs from en`);
  }
});

test("no language has empty strings or mismatched {placeholder} names", () => {
  for (const lang of LANGUAGES) {
    const dict = translations[lang.id] as Record<string, string>;
    for (const key of keys) {
      const value = dict[key];
      assert.ok(typeof value === "string" && value.trim().length > 0, `${lang.id}: "${key}" is empty`);
      assert.deepEqual(
        placeholders(value),
        placeholders(english[key]),
        `${lang.id}: "${key}" has different placeholders than en (${JSON.stringify(value)})`,
      );
    }
  }
});
