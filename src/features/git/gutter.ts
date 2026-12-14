import { RangeSet, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, GutterMarker, gutter } from "@codemirror/view";
import type { ChangeKind } from "@/lib/gitDiff";

// Полоски изменений на полях редактора: зелёная — добавлено, синяя — изменено, красная — удалено.
// Клик по полоске открывает diff файла (как в VS Code). Источник правок — `git_diff_unified`
// против индекса, поэтому полоски показывают именно то, что попадёт в следующий коммит.

export interface GitGutterConfig {
  /** Подписи для подсказки при наведении. */
  titles: Record<ChangeKind, string>;
  /** Клик по полоске: показать diff этого файла. */
  onClick: () => void;
}

export interface GitGutter {
  extension: Extension;
  /** Пересобирает полоски по карте «номер строки → вид правки»; `null` убирает их. */
  set: (view: EditorView, marks: Map<number, ChangeKind> | null) => void;
}

class ChangeMarker extends GutterMarker {
  constructor(
    readonly kind: ChangeKind,
    readonly title: string,
  ) {
    super();
  }
  eq(other: GutterMarker): boolean {
    return other instanceof ChangeMarker && other.kind === this.kind;
  }
  toDOM(): Node {
    const el = document.createElement("div");
    el.className = `aide-gitmark aide-gitmark-${this.kind}`;
    el.title = this.title;
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}

const setMarks = StateEffect.define<Map<number, ChangeKind> | null>();

/** Распорка задаёт ширину полосы, но сама ничего не рисует. */
class SpacerMarker extends GutterMarker {
  toDOM(): Node {
    const el = document.createElement("div");
    el.className = "aide-gitmark-spacer";
    return el;
  }
}
const spacer = new SpacerMarker();

const theme = EditorView.baseTheme({
  ".cm-gutter.aide-git-gutter": { width: "5px", cursor: "pointer" },
  ".aide-gitmark": { width: "5px", height: "100%", minHeight: "1.2em" },
  ".aide-gitmark-spacer": { width: "5px", visibility: "hidden" },
  ".aide-gitmark-added": { background: "#2ea043" },
  ".aide-gitmark-modified": { background: "#3b82f6" },
  ".aide-gitmark-removed": { background: "#e5484d" },
});

export function createGitGutter(config: GitGutterConfig): GitGutter {
  const markers: Record<ChangeKind, ChangeMarker> = {
    added: new ChangeMarker("added", config.titles.added),
    modified: new ChangeMarker("modified", config.titles.modified),
    removed: new ChangeMarker("removed", config.titles.removed),
  };

  const field = StateField.define<RangeSet<GutterMarker>>({
    create: () => RangeSet.empty,
    update(value, tr) {
      // Правки в тексте сдвигают строки, а diff описывает файл на диске: старые полоски
      // становятся враньём, поэтому при любом изменении документа их снимаем до пересчёта.
      if (tr.docChanged) value = RangeSet.empty;
      for (const e of tr.effects) {
        if (!e.is(setMarks)) continue;
        if (!e.value) {
          value = RangeSet.empty;
          continue;
        }
        const doc = tr.state.doc;
        const ranges = [...e.value]
          .filter(([line]) => line >= 1 && line <= doc.lines)
          .sort((a, b) => a[0] - b[0])
          .map(([line, kind]) => markers[kind].range(doc.line(line).from));
        value = RangeSet.of(ranges, true);
      }
      return value;
    },
  });

  const hasMark = (view: EditorView, from: number) => {
    let found = false;
    view.state.field(field).between(from, from, () => {
      found = true;
    });
    return found;
  };

  const extension: Extension = [
    field,
    theme,
    gutter({
      class: "aide-git-gutter",
      markers: (v) => v.state.field(field),
      initialSpacer: () => spacer,
      domEventHandlers: {
        mousedown(view, line) {
          if (!hasMark(view, line.from)) return false;
          config.onClick();
          return true;
        },
      },
    }),
  ];

  return {
    extension,
    set(view, marks) {
      view.dispatch({ effects: setMarks.of(marks) });
    },
  };
}
