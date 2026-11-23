import { RangeSet, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutter, hoverTooltip, type DecorationSet } from "@codemirror/view";
import { hoverExpression, pathKey } from "@/lib/breakpoints";
import { useDebug } from "@/features/debug/store";

// Debugger in the editor: red dots in the gutter (click toggles), the line where the program is stopped,
// and a value tooltip on hover while stopped.

class DotMarker extends GutterMarker {
  toDOM() {
    const d = document.createElement("div");
    d.className = "aide-bp-dot";
    return d;
  }
}
const dot = new DotMarker();

const setBreakLines = StateEffect.define<number[]>();
const setCurrentLine = StateEffect.define<number | null>();

const breakField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    value = value.map(tr.changes); // dots move with the text
    for (const e of tr.effects) {
      if (e.is(setBreakLines)) {
        const doc = tr.state.doc;
        value = RangeSet.of(
          e.value.filter((n) => n >= 1 && n <= doc.lines).map((n) => dot.range(doc.line(n).from)),
          true,
        );
      }
    }
    return value;
  },
});

const currentField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setCurrentLine)) {
        value =
          e.value && e.value <= tr.state.doc.lines
            ? Decoration.set([Decoration.line({ class: "aide-debug-line" }).range(tr.state.doc.line(e.value).from)])
            : Decoration.none;
      }
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function linesIn(view: EditorView): number[] {
  const out: number[] = [];
  const cur = view.state.field(breakField).iter();
  while (cur.value) {
    const n = view.state.doc.lineAt(cur.from).number;
    if (out[out.length - 1] !== n) out.push(n);
    cur.next();
  }
  return out;
}

const theme = EditorView.baseTheme({
  ".cm-gutter.aide-bp-gutter": { width: "16px", cursor: "pointer" },
  ".aide-bp-dot": {
    width: "10px",
    height: "10px",
    margin: "5px 0 0 3px",
    borderRadius: "50%",
    background: "#e5484d",
  },
  ".aide-debug-line": { backgroundColor: "rgba(250, 204, 21, 0.18)", boxShadow: "inset 3px 0 0 #facc15" },
});

/** Everything the editor needs for debugging a file. Only JS files (Node) can run, so hover is for them only. */
export function debugExtension(path: string, debuggable: boolean): Extension {
  return [
    breakField,
    currentField,
    gutter({
      class: "aide-bp-gutter",
      markers: (v) => v.state.field(breakField),
      initialSpacer: () => dot,
      domEventHandlers: {
        mousedown(view, line) {
          useDebug.getState().toggleBreakpoint(path, view.state.doc.lineAt(line.from).number);
          return true;
        },
      },
    }),
    theme,
    EditorView.updateListener.of((u) => {
      // Edits moved the dots: tell the store (it also forwards them to a running session).
      if (u.docChanged) useDebug.getState().syncBreakpoints(path, linesIn(u.view));
    }),
    ...(debuggable
      ? [
          hoverTooltip(async (view, pos) => {
            if (useDebug.getState().status !== "paused") return null;
            const line = view.state.doc.lineAt(pos);
            const expr = hoverExpression(line.text, pos - line.from);
            if (!expr) return null;
            const value = await useDebug.getState().evaluate(expr);
            if (value === null) return null;
            const start = line.from + Math.max(0, line.text.lastIndexOf(expr, pos - line.from));
            return {
              pos: start,
              end: pos,
              above: true,
              create() {
                const dom = document.createElement("div");
                dom.style.cssText = "padding:4px 8px;font:12px ui-monospace,monospace;max-width:480px;white-space:pre-wrap";
                dom.textContent = `${expr} = ${value}`; // textContent: the value is program data, never HTML
                return { dom };
              },
            };
          }),
        ]
      : []),
  ];
}

/** Shows the store's breakpoints and stop line in the view. Returns the unsubscribe. */
export function bindDebug(view: EditorView, path: string): () => void {
  const key = pathKey(path);
  const apply = () => {
    const s = useDebug.getState();
    const lines = s.breakpoints[key]?.lines ?? [];
    const cur = s.current && pathKey(s.current.path) === key ? s.current.line : null;
    const have = linesIn(view);
    const same = lines.length === have.length && lines.every((l, i) => l === have[i]);
    view.dispatch({ effects: [...(same ? [] : [setBreakLines.of(lines)]), setCurrentLine.of(cur)] });
  };
  apply();
  return useDebug.subscribe((s, prev) => {
    if (s.breakpoints !== prev.breakpoints || s.current !== prev.current) apply();
  });
}
