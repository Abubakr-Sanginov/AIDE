import { create } from "zustand";
import { checkForUpdate, type UpdateInfo } from "@/lib/updater";
import { agentNotice } from "@/lib/notify";
import { rt } from "@/i18n/tgMap";
import { appLang, isRuLike } from "@/i18n/ruLike";

// The app looks for a new version by itself: soon after start, then every few hours, and when the window is opened
// again after a while. It only looks; installing stays a button the person presses.

const EVERY = 3 * 60 * 60 * 1000;
/** Coming back to the window checks again only when the last look is older than this. */
export const FOCUS_GAP = 60 * 60 * 1000;

export const useUpdates = create<{ found: UpdateInfo | null }>(() => ({ found: null }));

export function watchUpdates(): () => void {
  let last = 0;
  let announced = "";
  const look = async () => {
    last = Date.now();
    const r = await checkForUpdate();
    // A failed look (offline) keeps what was found before.
    if (r.state === "error") return;
    useUpdates.setState({ found: r.state === "available" ? r.info : null });
    if (r.state === "available" && announced !== r.info.version) {
      announced = r.info.version;
      const where = isRuLike(appLang()) ? rt("Настройки → Обновления") : "Settings → Updates";
      agentNotice("update", `${r.info.version}: ${where}`);
    }
  };
  const first = window.setTimeout(() => void look(), 5_000);
  const timer = window.setInterval(() => void look(), EVERY);
  const onFocus = () => {
    if (Date.now() - last > FOCUS_GAP) void look();
  };
  window.addEventListener("focus", onFocus);
  return () => {
    window.clearTimeout(first);
    window.clearInterval(timer);
    window.removeEventListener("focus", onFocus);
  };
}
