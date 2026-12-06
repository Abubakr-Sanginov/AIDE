import { ai, onAiChunk, onAiDone, onAiError } from "@/api/ai";
import { authOf, uaOf, useAi } from "@/stores/ai";

const TIMEOUT_MS = 60_000;
const pending = new Map<string, { text: string; end: (ok: boolean) => void }>();
let listening = false;

/** One short question to the chosen model, outside the chat. `null` when there is no answer. */
export function askModel(system: string, question: string): Promise<string | null> {
  if (!listening) {
    listening = true;
    onAiChunk((e) => {
      const p = pending.get(e.request_id);
      if (p) p.text += e.text;
    });
    onAiDone((e) => pending.get(e.request_id)?.end(true));
    onAiError((e) => pending.get(e.request_id)?.end(false));
  }
  const s = useAi.getState();
  const provider = s.provider();
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      void ai.cancelChat(requestId).catch(() => {});
      pending.get(requestId)?.end(false);
    }, TIMEOUT_MS);
    const entry = {
      text: "",
      end: (ok: boolean) => {
        window.clearTimeout(timer);
        pending.delete(requestId);
        resolve(ok ? entry.text : null);
      },
    };
    pending.set(requestId, entry);
    void ai
      .chat({
        requestId,
        providerId: provider.id,
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        model: s.model,
        messages: [{ role: "user", content: question }],
        context: null,
        system,
        maxTokens: 300,
        auth: authOf(provider.id),
        userAgent: uaOf(provider.id),
      })
      .catch(() => entry.end(false));
  });
}
