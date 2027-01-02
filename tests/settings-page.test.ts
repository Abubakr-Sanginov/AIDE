import { test } from "node:test";
import assert from "node:assert/strict";
import {
  onSettingsPage,
  requestAddProvider,
  requestSettingsPage,
  takeAddProviderRequest,
  takeSettingsPage,
} from "../src/features/settings/settingsPage.ts";

test("an add-provider request opens the agent page and expands the form exactly once", () => {
  const pages: string[] = [];
  const off = onSettingsPage((page) => pages.push(page));
  try {
    requestAddProvider();
    assert.deepEqual(pages, ["agent"]);
    assert.equal(takeSettingsPage(), "agent");
    assert.equal(takeAddProviderRequest(), true);
    assert.equal(takeAddProviderRequest(), false);

    pages.length = 0;
    requestSettingsPage("voice");
    assert.deepEqual(pages, ["voice"]);
    assert.equal(takeSettingsPage(), "voice");
    assert.equal(takeAddProviderRequest(), false);
  } finally {
    off();
    takeSettingsPage();
    takeAddProviderRequest();
  }
});
