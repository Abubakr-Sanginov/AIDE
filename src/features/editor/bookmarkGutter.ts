import { StateEffect, StateField } from "@codemirror/state";
import { EditorView, GutterMarker, gutter } from "@codemirror/view";

// Полоса закладок слева от номеров строк: точка на строках с закладкой, клик ставит или снимает закладку.

class Dot extends GutterMarker {
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-bookmark-dot";
    el.setAttribute("aria-label", "bookmark");
    return el;
  }
}
const dot = new Dot();

export const setBookmarkLines = StateEffect.define<number[]>();

const lines = StateField.define<number[]>({
  create: () => [],
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setBookmarkLines)) return e.value;
    return value;
  },
});

/** `toggle(line)` вызывается по клику на полосе; `initial` — строки закладок при открытии файла. */
export function bookmarkGutter(initial: number[], toggle: (line: number) => void) {
  return [
    lines.init(() => initial),
    gutter({
      class: "cm-bookmark-gutter",
      lineMarker: (view, line) => (view.state.field(lines).includes(view.state.doc.lineAt(line.from).number) ? dot : null),
      lineMarkerChange: (u) => u.transactions.some((tr) => tr.effects.some((e) => e.is(setBookmarkLines))),
      initialSpacer: () => dot,
      domEventHandlers: {
        mousedown(view, block) {
          toggle(view.state.doc.lineAt(block.from).number);
          return true;
        },
      },
    }),
    EditorView.baseTheme({
      ".cm-bookmark-gutter": { width: "12px", cursor: "pointer" },
      ".cm-bookmark-gutter .cm-gutterElement": { display: "flex", alignItems: "center", justifyContent: "center" },
      ".cm-bookmark-dot": { width: "8px", height: "9px", borderRadius: "2px 2px 0 0", background: "#f59e0b", clipPath: "polygon(0 0,100% 0,100% 100%,50% 70%,0 100%)" },
    }),
  ];
}
