import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";

/** The «+» of the composer: everything that does not fit the one-line toolbar. */
export function ComposerMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    // Dropdowns opened from inside the menu are portals ([data-popup]).
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!root.current?.contains(target) && !target.closest("[data-popup]")) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="composer-plus relative">
      <button type="button" title={label} aria-label={label} aria-expanded={open} onClick={() => setOpen((v) => !v)} className="composer-chip composer-chip-square">
        <Plus size={18} />
      </button>
      {open && (
        <div role="dialog" aria-label={label} className="composer-menu">
          {children}
        </div>
      )}
    </div>
  );
}
