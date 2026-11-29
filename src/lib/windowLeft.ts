// Menus close when the person leaves the window. A bare "blur" is not enough for that: hiding the embedded browser
// (it steps aside as soon as a menu appears) moves native focus back to the app, and the window blurs for a moment.
// Closing on that blink made dropdowns vanish before anything could be picked.

const GRACE_MS = 150;

export function onWindowLeft(
  left: () => void,
  win: Pick<Window, "addEventListener" | "removeEventListener" | "setTimeout" | "clearTimeout"> = window,
  doc: Pick<Document, "hasFocus"> = document,
): () => void {
  let timer = 0;
  const onBlur = () => {
    win.clearTimeout(timer);
    timer = win.setTimeout(() => {
      if (!doc.hasFocus()) left();
    }, GRACE_MS);
  };
  win.addEventListener("blur", onBlur);
  return () => {
    win.clearTimeout(timer);
    win.removeEventListener("blur", onBlur);
  };
}
