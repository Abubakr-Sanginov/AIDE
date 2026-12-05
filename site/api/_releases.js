// Releases of AIDE on GitHub. The URL is fixed: nothing from the visitor's request is used.
const REPO = "Abubakr-Sanginov/AIDE";
const API = `https://api.github.com/repos/${REPO}/releases?per_page=100`;
export const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;
const INSTALLER = /(-setup\.exe|\.msi)$/i;

export async function releases() {
  const res = await fetch(API, {
    headers: { accept: "application/vnd.github+json", "user-agent": "aide-site" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`github ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list)) throw new Error("github: unexpected answer");
  return list.filter((r) => !r.draft && !r.prerelease);
}

/** Downloads of the installers over all releases, as GitHub counts them. */
export const totalDownloads = (list) =>
  list
    .flatMap((r) => r.assets ?? [])
    .filter((a) => INSTALLER.test(a.name))
    .reduce((sum, a) => sum + (Number.isInteger(a.download_count) ? a.download_count : 0), 0);

/** The installer of the newest release (the API lists newest first); only this repository's own address. */
export const latestInstaller = (list) =>
  list[0]?.assets?.find((a) => /-setup\.exe$/i.test(a.name) && a.browser_download_url?.startsWith(DOWNLOAD_PREFIX))?.browser_download_url;
