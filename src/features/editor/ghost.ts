import { completionStatus } from "@codemirror/autocomplete";
import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type ViewUpdate } from "@codemirror/view";
import { ai, onAiChunk, onAiDone, onAiError } from "@/api/ai";
import { cleanSuggestion, completionPrompt, COMPLETION_SYSTEM, isSecretPath, worthAsking } from "@/lib/completion";
import { authOf, uaOf, useAi } from "@/stores/ai";

// Grey text from the model after a pause in typing; Tab takes it, Esc drops it. Off until switched on in
// Settings → Agent, because it sends the code around the cursor to the chosen provider.

const KEY = "aide.completion";
const DELAY_MS = 700;

export function completionEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setCompletionEnabled(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
}

const pending = new Map<string, { text: string; finish: (text: string) => void }>();
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  onAiChunk((e) => {
    const p = pending.get(e.request_id);
    if (p) p.text += e.text;
  });
  const end = (id: string, ok: boolean) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    p.finish(ok ? p.text : "");
  };
  onAiDone((e) => end(e.request_id, true));
  onAiError((e) => end(e.request_id, false));
}

const setGhost = StateEffect.define<{ pos: number; text: string } | null>();

class GhostWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: GhostWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const span = document.createElement("span");
    span.textContent = this.text; // model output is text, never markup
    span.style.opacity = "0.45";
    span.style.whiteSpace = "pre";
    return span;
  }
}

const ghost = StateField.define<{ pos: number; text: string } | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setGhost)) return e.value;
    return tr.docChanged || tr.selection ? null : value;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (g) => (g ? Decoration.set([Decoration.widget({ widget: new GhostWidget(g.text), side: 1 }).range(g.pos)]) : Decoration.none)),
});

export function ghostCompletion(path: string): Extension {
  if (isSecretPath(path)) return [];
  const fileName = path.split(/[\\/]/).pop() ?? "";

  const requester = ViewPlugin.fromClass(
    class {
      timer: number | undefined;
      requestId: string | null = null;

      update(u: ViewUpdate) {
        if (!u.docChanged && !u.selectionSet) return;
        this.stop();
        if (u.docChanged && u.transactions.some((t) => t.isUserEvent("input") || t.isUserEvent("delete")) && completionEnabled()) {
          this.timer = window.setTimeout(() => this.ask(u.view), DELAY_MS);
        }
      }

      ask(view: EditorView) {
        const s = useAi.getState();
        const provider = s.provider();
        const sel = view.state.selection.main;
        if (!view.hasFocus || !sel.empty || completionStatus(view.state) || !s.hasKey || !s.model || provider.kind === "qoder") return;
        const doc = view.state.doc;
        const before = doc.sliceString(Math.max(0, sel.head - 4000), sel.head);
        const after = doc.sliceString(sel.head, Math.min(doc.length, sel.head + 1000));
        if (!worthAsking(before, after)) return;
        listen();
        const requestId = crypto.randomUUID();
        this.requestId = requestId;
        pending.set(requestId, {
          text: "",
          finish: (reply) => {
            if (this.requestId !== requestId) return;
            this.requestId = null;
            const text = cleanSuggestion(reply, before);
            if (text && view.state.doc === doc && view.state.selection.main.head === sel.head) {
              view.dispatch({ effects: setGhost.of({ pos: sel.head, text }) });
            }
          },
        });
        void ai
          .chat({
            requestId,
            providerId: provider.id,
            kind: provider.kind,
            baseUrl: provider.baseUrl,
            model: s.model,
            messages: [{ role: "user", content: completionPrompt(fileName, before, after) }],
            context: null,
            system: COMPLETION_SYSTEM,
            maxTokens: 256,
            auth: authOf(provider.id),
            userAgent: uaOf(provider.id),
          })
          .catch(() => pending.delete(requestId));
      }

      stop() {
        window.clearTimeout(this.timer);
        if (!this.requestId) return;
        pending.delete(this.requestId);
        void ai.cancelChat(this.requestId).catch(() => {});
        this.requestId = null;
      }

      destroy() {
        this.stop();
      }
    },
  );

  const keys = Prec.highest(
    keymap.of([
      {
        key: "Tab",
        run: (view) => {
          const g = view.state.field(ghost);
          if (!g) return false;
          view.dispatch({ changes: { from: g.pos, insert: g.text }, selection: { anchor: g.pos + g.text.length }, userEvent: "input.complete" });
          return true;
        },
      },
      {
        key: "Escape",
        run: (view) => {
          if (!view.state.field(ghost)) return false;
          view.dispatch({ effects: setGhost.of(null) });
          return true;
        },
      },
    ]),
  );

  return [ghost, requester, keys];
}
