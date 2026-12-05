import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain JavaScript of the site
import { DOWNLOAD_PREFIX, latestInstaller, totalDownloads } from "../site/api/_releases.js";

const list = [
  { assets: [{ name: "AIDE_2_x64-setup.exe", download_count: 3, browser_download_url: `${DOWNLOAD_PREFIX}v2/AIDE_2_x64-setup.exe` }, { name: "AIDE_2_x64-setup.exe.sig", download_count: 99 }, { name: "latest.json", download_count: 500 }] },
  { assets: [{ name: "AIDE_1_x64_en-US.msi", download_count: 2 }] },
];

test("only installers are counted", () => {
  assert.equal(totalDownloads(list), 5);
  assert.equal(totalDownloads([]), 0);
});

test("the download goes only to this repository", () => {
  assert.equal(latestInstaller(list), `${DOWNLOAD_PREFIX}v2/AIDE_2_x64-setup.exe`);
  assert.equal(latestInstaller([{ assets: [{ name: "x-setup.exe", browser_download_url: "https://evil.example/x-setup.exe" }] }]), undefined);
});
