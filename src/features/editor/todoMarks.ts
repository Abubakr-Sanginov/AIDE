import { Decoration, EditorView, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

// Подсветка меток TODO, FIXME, HACK… внутри комментариев прямо в редакторе — цветом тега, чтобы заметки не терялись в коде.

const TAGS = "TODO|FIXME|HACK|XXX|BUG|OPTIMIZE|NOTE";
const matcher = new MatchDecorator({
  regexp: new RegExp(String.raw`(?:\/\/+|#+|\/\*+|<!--|--|^\s*\*)\s*(` + TAGS + String.raw`)\b`, "g"),
  decorate: (add, from, _to, match) => {
    const tag = match[1];
    const start = from + match[0].length - tag.length;
    add(start, start + tag.length, Decoration.mark({ class: `cm-todo-tag cm-todo-${tag.toLowerCase()}` }));
  },
});

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = matcher.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.decorations = matcher.updateDeco(u, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

const theme = EditorView.baseTheme({
  ".cm-todo-tag": { fontWeight: "700", borderRadius: "3px", padding: "0 2px" },
  ".cm-todo-todo": { color: "#7dd3fc", backgroundColor: "rgba(125,211,252,0.12)" },
  ".cm-todo-fixme, .cm-todo-bug": { color: "#fca5a5", backgroundColor: "rgba(252,165,165,0.14)" },
  ".cm-todo-hack, .cm-todo-xxx": { color: "#fcd34d", backgroundColor: "rgba(252,211,77,0.14)" },
  ".cm-todo-optimize": { color: "#c4b5fd", backgroundColor: "rgba(196,181,253,0.14)" },
  ".cm-todo-note": { color: "#a1a1aa", backgroundColor: "rgba(161,161,170,0.12)" },
});

export const todoMarks = [plugin, theme];
