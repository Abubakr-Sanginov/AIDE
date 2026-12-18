import { RangeSet, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, GutterMarker, gutter } from "@codemirror/view";
import type { BlameRow } from "@/features/git/blameModel";

// Полоса blame рядом с номерами строк: автор и возраст последнего изменения строки.
// Показывается только по включённому переключателю (useGit.blameOn); текст из
// репозитория (имена авторов) выводится через textContent, без разметки.

class BlameMarker extends GutterMarker {
  constructor(readonly row: BlameRow) {
    super();
  }
  eq(other: GutterMarker): boolean {
    return other instanceof BlameMarker && other.row.label === this.row.label && other.row.title === this.row.title;
  }
  toDOM(): Node {
    const el = document.createElement("div");
    el.className = "aide-blame";
    el.textContent = this.row.label;
    el.title = this.row.title;
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}

class SpacerMarker extends GutterMarker {
  toDOM(): Node {
    const el = document.createElement("div");
    el.className = "aide-blame-spacer";
    return el;
  }
}
const spacer = new SpacerMarker();

const setRows = StateEffect.define<BlameRow[] | null>();

const theme = EditorView.baseTheme({
  ".cm-gutter.aide-blame-gutter": { width: "134px", borderRight: "1px solid rgba(255,255,255,0.055)" },
  ".aide-blame-spacer": { width: "126px", visibility: "hidden" },
  ".aide-blame": {
    width: "126px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    paddingLeft: "6px",
    fontSize: "10.5px",
    color: "rgba(255,255,255,0.34)",
    cursor: "help",
  },
});

export interface BlameGutter {
  extension: Extension;
  /** Пересобирает подписи строк; `null` убирает полосу целиком. */
  set: (view: EditorView, rows: BlameRow[] | null) => void;
}

export function createBlameGutter(): BlameGutter {
  const field = StateField.define<RangeSet<GutterMarker>>({
    create: () => RangeSet.empty,
    update(value, tr) {
      // Правки сдвигают строки, а blame описывает файл на диске: до пересчёта снимаем.
      if (tr.docChanged) value = RangeSet.empty;
      for (const e of tr.effects) {
        if (!e.is(setRows)) continue;
        if (!e.value) {
          value = RangeSet.empty;
          continue;
        }
        const doc = tr.state.doc;
        const sorted = [...e.value].filter((r) => r.label !== "" && r.line >= 1 && r.line <= doc.lines).sort((a, b) => a.line - b.line);
        value = RangeSet.of(
          sorted.map((r) => new BlameMarker(r).range(doc.line(r.line).from)),
          true,
        );
      }
      return value;
    },
  });

  const extension: Extension = [
    field,
    theme,
    gutter({
      class: "aide-blame-gutter",
      markers: (v) => v.state.field(field),
      initialSpacer: () => spacer,
    }),
  ];

  return {
    extension,
    set(view, rows) {
      view.dispatch({ effects: setRows.of(rows) });
    },
  };
}
