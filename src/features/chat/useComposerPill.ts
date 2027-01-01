import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** Animates the composer between the resting pill and the full card, and folds it back when the user leaves it. */
export function useComposerPill(ref: RefObject<HTMLDivElement | null>, compact: boolean, leave: () => void) {
  const size = useRef<{ width: number; height: number } | null>(null);
  const was = useRef(compact);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = { width: el.offsetWidth, height: el.offsetHeight };
    const prev = size.current;
    const changed = was.current !== compact;
    was.current = compact;
    size.current = next;
    if (!changed || !prev?.width || !next.width || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate(
      [
        { width: `${prev.width}px`, height: `${prev.height}px`, overflow: "hidden" },
        { width: `${next.width}px`, height: `${next.height}px`, overflow: "hidden" },
      ],
      { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  });

  useEffect(() => {
    // Menus opened from the composer are portals: using them is not leaving it.
    const outside = (target: EventTarget | null) =>
      target instanceof Element && !ref.current?.contains(target) && !target.closest('[role="listbox"],[role="menu"],[role="dialog"],[data-popup]');
    const onDown = (e: PointerEvent) => outside(e.target) && leave();
    const onFocus = (e: FocusEvent) => outside(e.target) && leave();
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("focusin", onFocus);
    };
  }, [ref, leave]);
}
