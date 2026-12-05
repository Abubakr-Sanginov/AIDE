// GET /api/downloads -> { total }. Same origin for the page, so visitors' browsers never contact GitHub for it.
import { releases, totalDownloads } from "./_releases.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();
  try {
    const total = totalDownloads(await releases());
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=86400");
    res.status(200).json({ total });
  } catch {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: "unavailable" });
  }
}
