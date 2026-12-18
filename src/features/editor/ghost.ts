import { completionStatus } from "@codemirror/autocomplete";
import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type ViewUpdate } from "@codemirror/view";
import { ai, onAiChunk, onAiDone, onAiError } from "@/api/ai";
import { cleanSuggestion, completionPrefixKey, completionPrompt, COMPLETION_SYSTEM, isSecretPath, takeSuggestionLine, takeSuggestionPiece, worthAsking } from "@/lib/completion";
import {
  completionDelayMs,
  completionEnabled,
  completionMaxLines,
  completionModelFor,
  completionMuted,
  completionOnCursor,
  completionTakeSlot,
} from "@/lib/completionSettings";
import { setCompletionStatus } from "@/features/editor/completionState";
import { authOf, uaOf, useAi } from "@/stores/ai";

// Grey text from the model: after typing/focus/cursor movement, or by Alt+\;
// Tab takes all, Alt+↓ a line, Ctrl+→ a word, Esc drops it. Off until switched on in Settings → Agent.

const CACHE_LIMIT = 24;
const pending = new Map<string, { text: string; finish: (text: string, ok: boolean) => void }>();
// точный ключ запроса и ключ «хвост кода перед курсором» (быстрые повторы после отката правки)
const cache = new Map<string, string>();
const tailCache = new Map<string, string>();

function remember(map: Map<string, string>, key: string, reply: string) {
  if (map.has(key)) map.delete(key);
  map.set(key, reply);
  if (map.size > CACHE_LIMIT) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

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
    p.finish(ok ? p.text : "", ok);
  };
  onAiDone((e) => end(e.request_id, true));
  onAiError((e) => end(e.request_id, false));
}

const setGhost = StateEffect.define<{ pos: number; text: string } | null>();
const requestGhost = StateEffect.define<boolean>();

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

/** Ask for a model suggestion right now (Alt+\ or the command palette). */
export function triggerGhost(view: EditorView): boolean {
  view.focus();
  view.dispatch({ effects: requestGhost.of(true) });
  return true;
}

export function ghostCompletion(path: string): Extension {
  if (isSecretPath(path)) return [];
  const fileName = path.split(/[\\/]/).pop() ?? "";

  // Subscribe before the first request: listen() is asynchronous inside api/ai, and early chunks
  // could arrive before a listener registered inside ask() is active.
  listen();

  const requester = ViewPlugin.fromClass(
    class {
      timer: number | undefined;
      requestId: string | null = null;

      constructor(view: EditorView) {
        // Opening a file with completion on offers text without waiting for a keystroke.
        if (completionEnabled() && !completionMuted(path) && view.hasFocus) this.schedule(view);
      }

      schedule(view: EditorView) {
        window.clearTimeout(this.timer);
        setCompletionStatus("waiting");
        this.timer = window.setTimeout(() => {
          this.timer = undefined;
          this.ask(view);
        }, completionDelayMs());
      }

      update(u: ViewUpdate) {
        const manual = u.transactions.some((t) => t.effects.some((e) => e.is(requestGhost)));
        if (!manual && !u.focusChanged && !u.docChanged && !u.selectionSet) return;
        this.stop();
        if (manual) {
          // Asked from a keymap/palette: dispatch the decoration after this update ends.
          window.clearTimeout(this.timer);
          this.timer = window.setTimeout(() => {
            this.timer = undefined;
            this.ask(u.view, true);
          }, 0);
          return;
        }
        if (!completionEnabled()) {
          setCompletionStatus("off");
          return;
        }
        if (!u.view.hasFocus) {
          setCompletionStatus("idle");
          return;
        }
        if (completionMuted(path)) {
          setCompletionStatus("muted");
          return;
        }
        if (u.transactions.some((t) => t.isUserEvent("input.complete"))) return;
        const moved = u.selectionSet || u.focusChanged;
        if (u.docChanged || (moved && completionOnCursor())) this.schedule(u.view);
        else setCompletionStatus("idle");
      }

      ask(view: EditorView, force = false) {
        const s = useAi.getState();
        const provider = s.provider();
        const sel = view.state.selection.main;
        if (!completionEnabled()) {
          setCompletionStatus("off");
          return;
        }
        if (completionMuted(path)) {
          setCompletionStatus("muted");
          return;
        }
        if (!force && view.state.field(ghost)) return;
        if ((!view.hasFocus && !force) || !sel.empty) return;
        if (!force && completionStatus(view.state)) {
          setCompletionStatus("idle");
          return;
        }
        if (!s.hasKey) {
          setCompletionStatus("no-key");
          return;
        }
        const model = completionModelFor(provider.id) || s.model;
        if (!model) {
          setCompletionStatus("no-model");
          return;
        }
        const doc = view.state.doc;
        const before = doc.sliceString(Math.max(0, sel.head - 4000), sel.head);
        const after = doc.sliceString(sel.head, Math.min(doc.length, sel.head + 1000));
        if (!force && !worthAsking(after)) {
          setCompletionStatus("idle");
          return;
        }
        const prompt = completionPrompt(fileName, before, after);
        const maxLines = completionMaxLines();
        const key = `${provider.id}\u0000${model}\u0000${prompt}`;
        // Тот же хвост кода перед курсором — тот же ответ, даже если правка была выше по файлу.
        const tailKey = `${provider.id}\u0000${model}\u0000${fileName}\u0000${completionPrefixKey(before)}`;
        const cached = cache.get(key) ?? tailCache.get(tailKey);
        if (cached !== undefined && !force) {
          const text = cleanSuggestion(cached, before, maxLines);
          if (text && view.state.doc === doc && view.state.selection.main.head === sel.head) {
            view.dispatch({ effects: setGhost.of({ pos: sel.head, text }) });
            setCompletionStatus("ready");
          } else setCompletionStatus(text ? "idle" : "empty");
          return;
        }
        listen();
        // Часовая норма: ответ из кэша её не тратит, новый запрос к модели — тратит.
        if (!completionTakeSlot()) {
          setCompletionStatus("limit");
          return;
        }
        const requestId = crypto.randomUUID();
        this.requestId = requestId;
        setCompletionStatus("loading");
        pending.set(requestId, {
          text: "",
          finish: (reply, ok) => {
            if (this.requestId !== requestId) return;
            this.requestId = null;
            if (!ok) {
              setCompletionStatus("error");
              return;
            }
            remember(cache, key, reply);
            remember(tailCache, tailKey, reply);
            const text = cleanSuggestion(reply, before, maxLines);
            if (text && view.state.doc === doc && view.state.selection.main.head === sel.head) {
              view.dispatch({ effects: setGhost.of({ pos: sel.head, text }) });
              setCompletionStatus("ready");
            } else setCompletionStatus(text ? "idle" : "empty");
          },
        });
        void ai
          .chat({
            requestId,
            providerId: provider.id,
            kind: provider.kind,
            baseUrl: provider.baseUrl,
            model,
            messages: [{ role: "user", content: prompt }],
            context: null,
            system: COMPLETION_SYSTEM,
            maxTokens: 256,
            auth: authOf(provider.id),
            userAgent: uaOf(provider.id),
          })
          .catch(() => {
            pending.delete(requestId);
            if (this.requestId !== requestId) return;
            this.requestId = null;
            setCompletionStatus("error");
          });
      }

      stop() {
        window.clearTimeout(this.timer);
        this.timer = undefined;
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
          view.dispatch({
            changes: { from: g.pos, insert: g.text },
            selection: { anchor: g.pos + g.text.length },
            userEvent: "input.complete",
          });
          setCompletionStatus("idle");
          return true;
        },
      },
      {
        key: "Mod-ArrowRight",
        run: (view) => {
          const g = view.state.field(ghost);
          if (!g) return false;
          const { piece, rest } = takeSuggestionPiece(g.text);
          if (!piece) return false;
          const pos = g.pos + piece.length;
          view.dispatch({
            changes: { from: g.pos, insert: piece },
            selection: { anchor: pos },
            userEvent: "input.complete",
            effects: rest ? [setGhost.of({ pos, text: rest })] : [],
          });
          setCompletionStatus(rest ? "ready" : "idle");
          return true;
        },
      },
      {
        key: "Alt-ArrowDown",
        run: (view) => {
          const g = view.state.field(ghost);
          if (!g) return false;
          const { piece, rest } = takeSuggestionLine(g.text);
          if (!piece) return false;
          const pos = g.pos + piece.length;
          view.dispatch({
            changes: { from: g.pos, insert: piece },
            selection: { anchor: pos },
            userEvent: "input.complete",
            effects: rest ? [setGhost.of({ pos, text: rest })] : [],
          });
          setCompletionStatus(rest ? "ready" : "idle");
          return true;
        },
      },
      {
        key: "Alt-\\",
        run: (view) => {
          triggerGhost(view);
          return true;
        },
      },
      {
        key: "Escape",
        run: (view) => {
          if (!view.state.field(ghost)) return false;
          view.dispatch({ effects: setGhost.of(null) });
          setCompletionStatus("idle");
          return true;
        },
      },
    ]),
  );

  return [ghost, requester, keys];
}
