import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Copy, Download, FileText, GitBranch, Loader2, Minus, Plus, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { useInsight } from "@/features/insight/store";
import { PreCommit } from "@/features/git/PreCommit";
import { deltaOf, dropped } from "@/lib/qualityTrend";
import { gitLogFile, type GitFile, type GitLogEntry } from "@/api/git";
import { useI18n } from "@/i18n";
import { fmt, useFeatureText } from "@/i18n/features";
import { useWorkspace } from "@/stores/workspace";
import { useTabs } from "@/stores/tabs";
import { useGit } from "@/features/git/store";
import { groupFiles, isUntracked, joinRepoPath, pathsFor, splitRel, statusLetter, toRepoPath } from "@/features/git/model";
import { openCommitDiff, openGitDiff } from "@/features/diff/open";
import { useSecurity } from "@/features/security/store";

/** Время проверки качества, о падении по которой уже предупредили при коммите. */
let qualityWarnedAt = 0;

const LETTER_COLOR: Record<string, string> = {
  M: "text-amber-300",
  A: "text-emerald-400",
  U: "text-emerald-400",
  D: "text-red-400",
  R: "text-sky-300",
  C: "text-sky-300",
  T: "text-amber-300",
  "!": "text-red-400",
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type SectionId = "conflicts" | "staged" | "changes";

export function GitPanel() {
  const { t } = useI18n();
  const ft = useFeatureText();
  const root = useWorkspace((s) => s.root);
  const status = useGit((s) => s.status);
  const loaded = useGit((s) => s.loaded);
  const loading = useGit((s) => s.loading);
  const busy = useGit((s) => s.busy);
  const error = useGit((s) => s.error);
  const statusError = useGit((s) => s.statusError);
  const message = useGit((s) => s.message);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<SectionId, boolean>>({ conflicts: false, staged: false, changes: false });
  /** Показанный ввод имени новой ветки; `null` — скрыт. */
  const [branchInput, setBranchInput] = useState<string | null>(null);
  const [metaOpen, setMetaOpen] = useState({ branches: false, stash: false, history: true, worktrees: false });
  const confirmTimer = useRef<number | undefined>(undefined);
  /** Второе нажатие «Коммит» при критичных находках аудита (первое только предупреждает). */
  const [highArmed, setHighArmed] = useState(false);
  const highTimer = useRef<number | undefined>(undefined);
  const branches = useGit((s) => s.branches);
  const stashes = useGit((s) => s.stashes);
  const worktrees = useGit((s) => s.worktrees);

  // The .git folder is not watched, so poll while the panel is open (commands run in the terminal).
  // Branches and stashes change far less often: they are refreshed on every third tick.
  useEffect(() => {
    void useGit.getState().refresh();
    void useGit.getState().refreshMeta();
    let tick = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void useGit.getState().refresh();
      tick += 1;
      if (tick % 3 === 0) void useGit.getState().refreshMeta();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [root]);

  useEffect(
    () => () => {
      window.clearTimeout(confirmTimer.current);
      window.clearTimeout(highTimer.current);
    },
    [],
  );

  const groups = useMemo(() => groupFiles(status?.files ?? []), [status]);

  // История активного файла: перезагружается при смене файла, ветки и состава
  // изменений (коммит, cherry-pick, revert), а также по кнопке «обновить».
  const active = useTabs((s) => s.tabs.find((x) => x.id === s.activeId));
  const rel = active && status ? toRepoPath(status.top, active.path) : null;
  const [fileLog, setFileLog] = useState<GitLogEntry[]>([]);
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const [logTick, setLogTick] = useState(0);
  const top = status?.top ?? null;
  const branch = status?.branch ?? null;
  const fileCount = status?.files.length ?? 0;
  useEffect(() => {
    if (!rel || !top) {
      setFileLog([]);
      setLogError(null);
      setLogLoading(false);
      return;
    }
    let alive = true;
    setLogLoading(true);
    void gitLogFile(top, rel, 30)
      .then((list) => {
        if (!alive) return;
        setFileLog(list);
        setLogError(null);
      })
      .catch((e) => {
        if (!alive) return;
        setFileLog([]);
        setLogError(errText(e));
      })
      .finally(() => {
        if (alive) setLogLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [rel, top, branch, fileCount, logTick]);

  const askDiscard = (key: string, run: () => void) => {
    if (confirm === key) {
      window.clearTimeout(confirmTimer.current);
      setConfirm(null);
      run();
      return;
    }
    setConfirm(key);
    window.clearTimeout(confirmTimer.current);
    confirmTimer.current = window.setTimeout(() => setConfirm(null), 3000);
  };

  // Перед коммитом — быстрый аудит безопасности (один раз на проект): при критичных находках
  // первый клик только предупреждает, второй (в течение 5 с) коммитит всё равно. Сбой скана не блокирует.
  const doCommit = async () => {
    setNotice(null);
    if (!highArmed) {
      const sec = useSecurity.getState();
      if (sec.root !== root) sec.reset(root);
      if (useSecurity.getState().status === "idle") await useSecurity.getState().scan();
      const high = useSecurity.getState().summary.high;
      if (high > 0) {
        setHighArmed(true);
        setNotice(fmt(ft.commitHighFindings, { count: high }));
        window.clearTimeout(highTimer.current);
        highTimer.current = window.setTimeout(() => setHighArmed(false), 5000);
        return;
      }
      // Оценка качества упала с прошлой проверки (только если её запускали): предупреждаем один раз на проверку.
      const ins = useInsight.getState();
      const lastSample = ins.history[ins.history.length - 1];
      if (ins.root === root && lastSample && lastSample.t !== qualityWarnedAt && dropped(ins.history)) {
        qualityWarnedAt = lastSample.t;
        setHighArmed(true);
        setNotice(fmt(ft.commitQualityDrop, { n: Math.abs(deltaOf(ins.history) ?? 0) }));
        window.clearTimeout(highTimer.current);
        highTimer.current = window.setTimeout(() => setHighArmed(false), 5000);
        return;
      }
    }
    window.clearTimeout(highTimer.current);
    setHighArmed(false);
    const hash = await useGit.getState().commit();
    if (hash) setNotice(fmt(ft.committed, { hash }));
  };

  if (!root) {
    return (
      <div className="px-4 py-10 text-center text-[12px] leading-5 text-ink-600">
        {t("explorer.openFolderHint")}
        <br />
        {t("explorer.openFolderHint2")}
      </div>
    );
  }

  const header = (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-white/[0.055] px-3">
      <span className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wide text-ink-500">
        {ft.scmTitle}
      </span>
      {loading && <Loader2 size={12} className="shrink-0 animate-spin text-ink-500" aria-hidden />}
      <button
        title={ft.refresh}
        aria-label={ft.refresh}
        onClick={() => void useGit.getState().refresh()}
        className="flex size-7 items-center justify-center rounded-md text-ink-500 hover:bg-white/[0.06] hover:text-ink-100"
      >
        <RefreshCw size={13} />
      </button>
    </div>
  );

  if (!loaded) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-ink-600">
          <Loader2 size={13} className="animate-spin" /> {t("common.loading")}
        </div>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <div className="px-4 py-10 text-center text-[12px] leading-5 text-ink-500">
          {statusError ? (
            <span className="text-red-400">{statusError}</span>
          ) : (
            <>
              {ft.notRepo}
              <br />
              <span className="text-ink-600">{ft.notRepoHint}</span>
            </>
          )}
        </div>
      </div>
    );
  }

  const total = groups.staged.length + groups.changes.length + groups.conflicts.length;

  const row = (f: GitFile, section: SectionId) => {
    const staged = section === "staged";
    const { name, dir } = splitRel(f.path);
    const letter = statusLetter(f, staged);
    const key = section + ":" + f.path;
    const abs = joinRepoPath(status.top, f.path);
    const deleted = (staged ? f.index : f.worktree) === "D";
    return (
      <div
        key={key}
        className="group flex h-7 items-center gap-1.5 pl-5 pr-1.5 text-[12.5px] hover:bg-white/[0.04]"
      >
        <button
          onClick={() => void openGitDiff(f, staged)}
          title={f.orig_path ? `${f.orig_path} → ${f.path}` : f.path}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <FileText size={12} className="shrink-0 text-ink-600" aria-hidden />
          <span className={"truncate " + (deleted ? "text-ink-500 line-through" : "text-ink-200")}>{name}</span>
          {dir && <span className="min-w-0 truncate text-[11px] text-ink-600">{dir}</span>}
        </button>
        <div className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {!deleted && (
            <IconBtn label={ft.openFile} onClick={() => void useTabs.getState().open(abs)}>
              <FileText size={12} />
            </IconBtn>
          )}
          {section === "changes" && !isUntracked(f) && (
            <IconBtn
              label={confirm === key ? ft.discardConfirm : ft.discard}
              danger={confirm === key}
              disabled={busy}
              onClick={() => askDiscard(key, () => void useGit.getState().discard([f.path]))}
            >
              {confirm === key ? <Check size={12} /> : <Undo2 size={12} />}
            </IconBtn>
          )}
          {staged ? (
            <IconBtn label={ft.unstage} disabled={busy} onClick={() => void useGit.getState().unstage(pathsFor(f, true))}>
              <Minus size={12} />
            </IconBtn>
          ) : (
            <IconBtn label={ft.stage} disabled={busy} onClick={() => void useGit.getState().stage(pathsFor(f, false))}>
              <Plus size={12} />
            </IconBtn>
          )}
        </div>
        <span className={"w-3 shrink-0 text-center font-mono text-[11px] font-semibold " + (LETTER_COLOR[letter] ?? "text-ink-400")}>
          {letter}
        </span>
      </div>
    );
  };

  const section = (id: SectionId, title: string, files: GitFile[]) => {
    if (files.length === 0) return null;
    const open = !collapsed[id];
    const all = files.flatMap((f) => pathsFor(f, id === "staged"));
    return (
      <div key={id}>
        <div className="group flex h-7 items-center gap-1 pl-1.5 pr-1.5">
          <button
            onClick={() => setCollapsed((c) => ({ ...c, [id]: !c[id] }))}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px] font-semibold uppercase tracking-wide text-ink-400 hover:text-ink-200"
          >
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span className="truncate">{title}</span>
          </button>
          {id === "staged" ? (
            <IconBtn label={ft.unstageAll} disabled={busy} onClick={() => void useGit.getState().unstage(all)}>
              <Minus size={12} />
            </IconBtn>
          ) : (
            <IconBtn label={ft.stageAll} disabled={busy} onClick={() => void useGit.getState().stage(all)}>
              <Plus size={12} />
            </IconBtn>
          )}
          <span className="min-w-5 rounded-full bg-white/[0.07] px-1.5 text-center text-[10px] text-ink-300">{files.length}</span>
        </div>
        {open && files.map((f) => row(f, id))}
      </div>
    );
  };

  const canCommit = !busy && message.trim() !== "" && groups.staged.length > 0;

  const metaHeader = (id: "branches" | "stash" | "history" | "worktrees", title: string, count: number, action?: React.ReactNode) => {
    const open = metaOpen[id];
    return (
      <div className="group flex h-7 items-center gap-1 pl-1.5 pr-1.5">
        <button
          onClick={() => setMetaOpen((s) => ({ ...s, [id]: !s[id] }))}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px] font-semibold uppercase tracking-wide text-ink-400 hover:text-ink-200"
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span className="truncate">{title}</span>
        </button>
        {action}
        <span className="min-w-5 rounded-full bg-white/[0.07] px-1.5 text-center text-[10px] text-ink-300">{count}</span>
      </div>
    );
  };

  // Рабочие копии подсессий: удаление вторым нажатием; с несохранёнными правками — с force.
  const worktreesSection = (
    <div>
      {metaHeader("worktrees", ft.worktreesTitle, worktrees.length)}
      {metaOpen.worktrees &&
        worktrees.map((w) => {
          const key = "worktree:" + w.path;
          const armed = confirm === key;
          return (
            <div key={key} className="flex h-7 items-center gap-1.5 pl-5 pr-1.5 text-[12.5px] hover:bg-white/[0.04]">
              <GitBranch size={12} className="shrink-0 text-ink-500" />
              <span className="min-w-0 flex-1 truncate text-ink-200" title={w.path}>
                {w.branch}
                <span className="ml-1.5 text-[10px] text-ink-600">{w.dir}</span>
              </span>
              {w.dirty && (
                <span
                  role="img"
                  aria-label={ft.worktreeDirty}
                  title={ft.worktreeDirty}
                  className="size-1.5 shrink-0 rounded-full bg-amber-300"
                />
              )}
              <IconBtn
                label={armed ? ft.worktreeRemoveConfirm : ft.worktreeRemove}
                danger={armed}
                disabled={busy}
                onClick={() =>
                  askDiscard(key, () => {
                    void useGit
                      .getState()
                      .worktreeRemove(w.path, w.dirty)
                      .then(() => setNotice(ft.worktreeRemoved));
                  })
                }
              >
                {armed ? <Check size={12} /> : <Trash2 size={12} />}
              </IconBtn>
            </div>
          );
        })}
    </div>
  );

  // Ветки: переключение кликом, удаление — с подтверждением вторым нажатием.
  const branchesSection = (
    <div>
      {metaHeader(
        "branches",
        ft.branchesTitle,
        branches.length,
        <IconBtn label={ft.branchNew} onClick={() => setBranchInput("")}>
          <Plus size={12} />
        </IconBtn>,
      )}
      {metaOpen.branches &&
        branches.map((b) => {
          const key = "branch:" + b.name;
          return (
            <div key={key} className="group flex h-7 items-center gap-1.5 pl-5 pr-1.5 text-[12.5px] hover:bg-white/[0.04]">
              <button
                onClick={() => {
                  if (!b.current) void useGit.getState().checkout(b.name);
                }}
                disabled={busy || b.current}
                title={b.current ? ft.branchCurrent : b.name}
                className={
                  "flex min-w-0 flex-1 items-center gap-1.5 text-left disabled:cursor-default " +
                  (b.current ? "text-brand-300" : "text-ink-200")
                }
              >
                <GitBranch size={12} className="shrink-0 text-ink-600" aria-hidden />
                <span className="truncate">{b.name}</span>
                {b.current && <Check size={11} className="shrink-0 text-emerald-400" />}
              </button>
              {!b.current && (
                <div className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                  <IconBtn
                    label={confirm === key ? ft.branchDeleteConfirm : ft.branchDelete}
                    danger={confirm === key}
                    disabled={busy}
                    onClick={() => askDiscard(key, () => void useGit.getState().deleteBranch(b.name))}
                  >
                    {confirm === key ? <Check size={12} /> : <Trash2 size={12} />}
                  </IconBtn>
                </div>
              )}
            </div>
          );
        })}
    </div>
  );

  // Отложенное: сохранить текущие изменения, применить, применить с удалением, удалить.
  const stashSection = (
    <div>
      {metaHeader(
        "stash",
        ft.stashTitle,
        stashes.length,
        <IconBtn
          label={ft.stashSave}
          disabled={busy || groups.changes.length + groups.staged.length === 0}
          onClick={() => void useGit.getState().stashSave(message.trim() || "WIP")}
        >
          <Archive size={12} />
        </IconBtn>,
      )}
      {metaOpen.stash &&
        (stashes.length === 0 ? (
          <div className="px-5 py-2 text-[11.5px] text-ink-600">{ft.stashEmpty}</div>
        ) : (
          stashes.map((s) => {
            const key = "stash:" + s.index;
            return (
              <div key={key} className="group flex h-7 items-center gap-1.5 pl-5 pr-1.5 text-[12.5px] hover:bg-white/[0.04]">
                <span className="w-4 shrink-0 text-center font-mono text-[11px] text-ink-500">{s.index}</span>
                <span className="min-w-0 flex-1 truncate text-ink-200" title={s.message}>
                  {s.message}
                </span>
                <div className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                  <IconBtn label={ft.stashApply} disabled={busy} onClick={() => void useGit.getState().stashApply(s.index, false)}>
                    <Download size={12} />
                  </IconBtn>
                  <IconBtn label={ft.stashPop} disabled={busy} onClick={() => void useGit.getState().stashApply(s.index, true)}>
                    <Check size={12} />
                  </IconBtn>
                  <IconBtn
                    label={confirm === key ? ft.stashDropConfirm : ft.stashDrop}
                    danger={confirm === key}
                    disabled={busy}
                    onClick={() => askDiscard(key, () => void useGit.getState().stashDrop(s.index))}
                  >
                    <Trash2 size={12} />
                  </IconBtn>
                </div>
              </div>
            );
          })
        ))}
    </div>
  );

  // История активного файла: клик по строке — diff коммита (родитель → коммит),
  // перенос и отмена коммита — с подтверждением вторым нажатием.
  const historyRow = (e: GitLogEntry, path: string) => {
    const pickKey = "pick:" + e.hash;
    const revertKey = "revert:" + e.hash;
    const short = e.hash.slice(0, 7);
    return (
      <div key={e.hash} className="group flex h-7 items-center gap-1.5 pl-5 pr-1.5 text-[12.5px] hover:bg-white/[0.04]">
        <button
          onClick={() => void openCommitDiff(status.top, path, e.hash)}
          title={`${short} · ${e.subject}`}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <span className="shrink-0 font-mono text-[11px] text-ink-500">{short}</span>
          <span className="truncate text-ink-200">{e.subject}</span>
        </button>
        <div className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          <IconBtn
            label={confirm === pickKey ? ft.cherryPickConfirm : ft.cherryPick}
            danger={confirm === pickKey}
            disabled={busy}
            onClick={() => askDiscard(pickKey, () => void useGit.getState().cherryPick(e.hash))}
          >
            {confirm === pickKey ? <Check size={12} /> : <Copy size={12} />}
          </IconBtn>
          <IconBtn
            label={confirm === revertKey ? ft.revertConfirm : ft.revert}
            danger={confirm === revertKey}
            disabled={busy}
            onClick={() => askDiscard(revertKey, () => void useGit.getState().revert(e.hash))}
          >
            {confirm === revertKey ? <Check size={12} /> : <Undo2 size={12} />}
          </IconBtn>
        </div>
      </div>
    );
  };

  const historySection = (
    <div>
      {metaHeader(
        "history",
        ft.fileHistoryTitle,
        fileLog.length,
        <IconBtn label={ft.refresh} disabled={!rel} onClick={() => setLogTick((n) => n + 1)}>
          <RefreshCw size={12} />
        </IconBtn>,
      )}
      {metaOpen.history && (
        <>
          {!rel && <div className="px-4 py-2 text-[11.5px] leading-4 text-ink-600">{ft.fileHistoryNeedFile}</div>}
          {rel && logError && <div className="px-4 py-2 text-[11.5px] leading-4 text-red-400">{logError}</div>}
          {rel && !logError && fileLog.length === 0 && (
            <div className="px-4 py-2 text-[11.5px] leading-4 text-ink-600">
              {logLoading ? ft.fileHistoryLoading : ft.fileHistoryEmpty}
            </div>
          )}
          {rel && fileLog.map((e) => historyRow(e, rel))}
        </>
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      {header}
      <div className="shrink-0 space-y-2 border-b border-white/[0.055] px-3 py-2.5">
        <div className="flex items-center gap-2 text-[12px] text-ink-400">
          <GitBranch size={12} className="shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{status.branch ?? ft.detached}</span>
          <IconBtn label={ft.branchNew} onClick={() => setBranchInput("")}>
            <Plus size={12} />
          </IconBtn>
          {status.ahead > 0 && (
            <span className="flex items-center gap-0.5" title={fmt(ft.ahead, { n: status.ahead })}>
              <ArrowUp size={11} />
              {status.ahead}
            </span>
          )}
          {status.behind > 0 && (
            <span className="flex items-center gap-0.5" title={fmt(ft.behind, { n: status.behind })}>
              <ArrowDown size={11} />
              {status.behind}
            </span>
          )}
        </div>
        {branchInput !== null && (
          <input
            autoFocus
            value={branchInput}
            aria-label={ft.branchNewPlaceholder}
            placeholder={ft.branchNewPlaceholder}
            spellCheck={false}
            onChange={(e) => setBranchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setBranchInput(null);
              if (e.key === "Enter" && branchInput.trim() !== "") {
                void useGit.getState().createBranch(branchInput).then(() => setBranchInput(null));
              }
            }}
            onBlur={() => setBranchInput(null)}
            className="block h-7 w-full rounded-md border border-white/[0.09] bg-black/20 px-2 text-[12px] text-ink-200 placeholder-ink-600 outline-none focus:border-brand-400/50"
          />
        )}
        <div className="-mx-3">
          <PreCommit root={root} />
        </div>
        <textarea
          value={message}
          rows={2}
          aria-label={ft.commitPlaceholder}
          placeholder={ft.commitPlaceholder}
          spellCheck={false}
          onChange={(e) => useGit.getState().setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void doCommit();
            }
          }}
          className="block max-h-40 min-h-[52px] w-full resize-y rounded-lg border border-white/[0.09] bg-black/20 px-2.5 py-2 text-[13px] text-ink-200 placeholder-ink-600 outline-none focus:border-brand-400/50"
        />
        <button
          onClick={() => void doCommit()}
          disabled={!canCommit}
          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-300 text-[13px] font-medium text-ink-950 transition-colors hover:bg-brand-200 disabled:cursor-not-allowed disabled:bg-white/[0.06] disabled:text-ink-500"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
          {busy ? ft.committing : ft.commit}
        </button>
        {error && (
          <button
            onClick={() => useGit.getState().clearError()}
            className="block w-full whitespace-pre-wrap break-words text-left text-[11.5px] leading-4 text-red-400"
          >
            {error}
          </button>
        )}
        {notice && !error && <div className="text-[11.5px] text-emerald-400">{notice}</div>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {total === 0 ? (
          <div className="px-4 py-8 text-center text-[12px] text-ink-600">{ft.noChanges}</div>
        ) : (
          <>
            {section("conflicts", ft.conflicts, groups.conflicts)}
            {section("staged", ft.staged, groups.staged)}
            {section("changes", ft.changes, groups.changes)}
          </>
        )}
        {status.truncated && <div className="px-4 py-2 text-[11px] text-amber-300">{ft.truncated}</div>}
        <div className="mt-1 border-t border-white/[0.055] pt-1">
          {historySection}
          {branchesSection}
          {stashSection}
        {worktreesSection}
        </div>
      </div>
    </div>
  );
}

export default GitPanel;

function IconBtn({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={
        "flex size-6 items-center justify-center rounded-md disabled:opacity-40 " +
        (danger ? "bg-red-500/20 text-red-300" : "text-ink-500 hover:bg-white/[0.08] hover:text-ink-100")
      }
    >
      {children}
    </button>
  );
}
