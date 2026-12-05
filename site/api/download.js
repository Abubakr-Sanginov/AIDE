// GET /api/download -> redirect to the newest installer on GitHub, so that GitHub counts the download.
// If GitHub does not answer, the copy kept on the site is served instead.
import { releases, latestInstaller } from "./_releases.js";

const FALLBACK = "/downloads/AIDE-latest-x64-setup.exe";

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return res.status(405).end();
  let target = FALLBACK;
  try {
    target = latestInstaller(await releases()) ?? FALLBACK;
  } catch {
    /* the fallback */
  }
  // Not cached: every click has to reach GitHub to be counted.
  res.setHeader("Cache-Control", "no-store");
  res.writeHead(302, { Location: target });
  res.end();
}
