// The prompt box "travels" from the welcome screen to the chat composer: the
// welcome screen remembers where it was, the chat animates from that place.

let origin: { rect: DOMRect; at: number } | null = null;

export function rememberComposer(el: Element | null) {
  origin = el ? { rect: el.getBoundingClientRect(), at: Date.now() } : null;
}

export function flyComposer(el: HTMLElement | null) {
  if (!el || !origin) return;
  const { rect, at } = origin;
  origin = null;
  if (Date.now() - at > 1500 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const to = el.getBoundingClientRect();
  if (!to.width || !to.height) return;
  el.animate(
    [
      {
        transformOrigin: "top left",
        transform: `translate(${rect.left - to.left}px, ${rect.top - to.top}px) scale(${rect.width / to.width}, ${rect.height / to.height})`,
      },
      { transformOrigin: "top left", transform: "none" },
    ],
    { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  );
}
