import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { ai, onAiChunk, onAiDone, onAiError, onAiPermission, onAiQuestion, onAiRetry, onAiThinking, onAiTool } from "@/api/ai";
import { authOf, uaOf, useAi } from "@/stores/ai";
import { addArchivedChat, ensureActiveId } from "@/stores/chats";
import { useWorkspace } from "@/stores/workspace";
import { agentNotice } from "@/lib/notify";
import { isLocalProvider } from "@/lib/localProviders";
import { roleInstruction, type AgentRole } from "@/lib/agentFiles";
import { gitWorktreeCommit } from "@/api/git";
import { humanMessageId, noticeText, startBlocker, subsessionInstruction, MAX_TASK, type Finished } from "@/lib/subsessionRules";

// Subsessions: the agent hands a separate task to a helper that runs next to its own chat. The helper uses the same
// provider, model and permission mode (never more), asks for permission the same way, and ends up as an ordinary chat
// of the project. When it finishes, AIDE tells the parent chat, so its agent can report to the person.

// The backend allows 10 minutes of silence per attempt; do not cancel it before its retry.
const IDLE_MS = 11 * 60_000;

export interface Sub {
  id: string;
  requestId: string;
  title: string;
  parentId: string;
  messageId: string;
  status: "running" | "done" | "error";
}

interface Report extends Finished {
  parentId: string;
}

export const useSubsessions = create<{ subs: Sub[]; reports: Report[] }>(() => ({ subs: [], reports: [] }));

const patch = (id: string, status: Sub["status"]) =>
  useSubsessions.setState((s) => ({ subs: s.subs.map((x) => (x.id === id ? { ...x, status } : x)) }));

export function startSubsession(title: string, task: string, mode: "agent" | "plan", role?: AgentRole, isolate = false): { id: string } | { error: string } {
  const s = useAi.getState();
  const clean = task.trim().slice(0, MAX_TASK);
  if (!clean) return { error: "task: что поручить подсессии" };
  if (!s.hasKey || !s.model) return { error: "Не настроен провайдер или не выбрана модель" };
  if (!s.streaming || (s.mode !== "agent" && s.mode !== "plan")) return { error: "Подсессию можно запустить только из работающей сессии агента" };
  // A helper never gets more than its parent: a planning chat starts planning helpers only.
  const runMode = s.mode === "plan" ? "plan" : mode;
  const messageId = humanMessageId(s.messages);
  const { subs } = useSubsessions.getState();
  const blocked = startBlocker(subs.filter((x) => x.status === "running").length, subs.filter((x) => x.messageId === messageId).length);
  if (blocked) return { error: blocked };

  const id = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const sub: Sub = { id, requestId, title: title.trim().slice(0, 48) || clean.slice(0, 48), parentId: ensureActiveId(), messageId, status: "running" };
  useSubsessions.setState((st) => ({ subs: [...st.subs, sub] }));

  const root = useWorkspace.getState().root;
  const cfg = s.provider();
  let text = "";
  const tools: { tool: string; ok: boolean }[] = [];
  let settled = false;
  let branchNote = "";
  // Рабочая копия изолированной подсессии (если она создана): в неё же коммитим результат.
  let isolated: { path: string; branch: string } | null = null;
  let idle = 0;
  const offs: (() => void)[] = [];
  const finish = (ok: boolean, error?: string) => {
    if (settled) return;
    settled = true;
    window.clearTimeout(idle);
    offs.forEach((f) => f());
    patch(id, ok ? "done" : "error");
    const done = (note: string) => {
      branchNote = note;
      const did = tools.length ? `\n\nИнструменты: ${tools.map((t) => `${t.tool}${t.ok ? "" : " ✗"}`).join(", ").slice(0, 600)}` : "";
      const report = `${text.trim()}${error ? `\n\nОшибка: ${error}` : ""}${branchNote}`.trim();
      addArchivedChat({
        id,
        root,
        title: sub.title,
        updatedAt: Date.now(),
        messages: [
          { id: crypto.randomUUID(), role: "user", content: clean },
          { id: requestId, role: "assistant", content: `${report}${did}`, error: !ok || undefined },
        ],
      });
      // A helper stopped by the person needs no report.
      if (error !== "canceled") {
        useSubsessions.setState((st) => ({ reports: [...st.reports, { id, parentId: sub.parentId, title: sub.title, ok, report }] }));
        agentNotice(ok ? "done" : "error", sub.title);
      }
    };
    // Изолированная подсессия: коммитим её правки в свою ветку, чтобы в отчёте была не пустая ссылка,
    // а готовый коммит, который человек может посмотреть и влить.
    if (isolated && ok) {
      const copy = isolated;
      void gitWorktreeCommit(copy.path, `aide: подсессия «${sub.title}»`)
        .then((r) =>
          done(
            r.committed
              ? `\n\nРабота закоммичена в ветку ${copy.branch} (${r.hash}, файлов: ${r.files}). Влейте её, если результат подходит. Рабочая копия: ${copy.path}.`
              : `\n\nИзменений нет: ветка ${copy.branch} осталась как была. Рабочая копия: ${copy.path}.`,
          ),
        )
        .catch((e) =>
          done(
            `\n\nРабота лежит в рабочей копии ${copy.path} (ветка ${copy.branch}), но закоммитить её не удалось: ${String(e).slice(0, 200)}`,
          ),
        );
      return;
    }
    done(branchNote);
  };
  const arm = () => {
    window.clearTimeout(idle);
    idle = window.setTimeout(() => {
      void ai.cancelChat(requestId).catch(() => {});
      finish(false, "модель не отвечает 11 минут");
    }, IDLE_MS);
  };
  const mine = (e: { request_id: string }) => {
    if (e.request_id !== requestId) return false;
    arm();
    return true;
  };
  offs.push(
    onAiChunk((e) => {
      if (mine(e)) text = (text + e.text).slice(-20_000);
    }),
    onAiThinking((e) => void mine(e)),
    onAiRetry((e) => void mine(e)),
    onAiPermission((e) => void mine(e)),
    onAiQuestion((e) => void mine(e)),
    onAiTool((e) => {
      if (mine(e) && e.status !== "running") tools.push({ tool: e.tool, ok: e.status === "ok" });
    }),
    onAiDone((e) => {
      if (e.request_id === requestId) finish(true);
    }),
    onAiError((e) => {
      if (e.request_id === requestId) finish(false, e.message);
    }),
  );
  arm();
  // Isolated: a copy of the project on its own branch, made first; the report names the branch to review and merge.
  const prepare: Promise<{ path: string; branch: string } | null> = isolate
    ? invoke<{ path: string; branch: string }>("worktree_create", { id: id.replace(/-/g, "").slice(0, 8) })
    : Promise.resolve(null);
  void prepare
    .then((copy) => {
      isolated = copy;
      if (copy) branchNote = `

Работа лежит на ветке ${copy.branch} (рабочая копия ${copy.path}). Откройте ветку и влейте её, если результат подходит.`;
      return ai.agentChat({
      requestId,
      providerId: cfg.id,
      kind: cfg.kind,
      baseUrl: cfg.baseUrl,
      model: s.model,
      mode: runMode,
      instruction: subsessionInstruction(clean, role ? roleInstruction(role) : undefined),
      history: [],
      permissionMode: s.permissionMode,
      autoCheck: s.autoCheck,
      compact: isLocalProvider(cfg.id) ? s.localCompact : undefined,
      context: null,
      auth: authOf(cfg.id),
      userAgent: uaOf(cfg.id),
      workDir: copy?.path,
      });
    })
    .catch((e) => finish(false, String(e)));
  return { id };
}

export function stopSubsessions(): void {
  for (const sub of useSubsessions.getState().subs) {
    if (sub.status === "running") void ai.cancelChat(sub.requestId).catch(() => {});
  }
}

/** Sends waiting reports to their parent chat as soon as it is open and free. */
function deliver(): void {
  const { reports } = useSubsessions.getState();
  if (reports.length === 0) return;
  const s = useAi.getState();
  // When sending is impossible right now, the reports keep waiting.
  if (s.streaming || !s.hasKey || !s.model || !navigator.onLine || (s.mode !== "agent" && s.mode !== "plan")) return;
  const active = ensureActiveId();
  const mine = reports.filter((r) => r.parentId === active);
  if (mine.length === 0) return;
  useSubsessions.setState({ reports: reports.filter((r) => r.parentId !== active) });
  void s.send(noticeText(mine));
}

/** Starts report delivery and ties helpers to their project. Returns the unsubscribe. */
export function watchSubsessions(): () => void {
  let timer = 0;
  // A short delay: a message the person queued while the agent worked goes first.
  const later = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(deliver, 1500);
  };
  const offs = [
    useSubsessions.subscribe(later),
    useAi.subscribe((now, before) => {
      if (now.streaming !== before.streaming || now.mode !== before.mode || now.messages.length !== before.messages.length) later();
    }),
    // A helper edits the open project: leaving the project stops it, and its report is not carried over.
    useWorkspace.subscribe((now, before) => {
      if (now.root !== before.root && before.root) {
        stopSubsessions();
        useSubsessions.setState({ reports: [] });
      }
    }),
  ];
  return () => {
    window.clearTimeout(timer);
    offs.forEach((f) => f());
  };
}
