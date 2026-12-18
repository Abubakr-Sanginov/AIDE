import { create } from "zustand";
import {
  git,
  gitBranchCreate,
  gitBranchDelete,
  gitBranches,
  gitCherryPick,
  gitCheckout,
  gitRevert,
  gitStashApply,
  gitStashDrop,
  gitStashList,
  gitStashSave,
  gitWorktreeRemove,
  gitWorktrees,
  type GitBranch,
  type GitStash,
  type GitStatus,
  type GitWorktree,
} from "@/api/git";
import { useWorkspace } from "@/stores/workspace";
import { featureText } from "@/i18n/features";
import { isStaged } from "@/features/git/model";

interface GitState {
  status: GitStatus | null;
  /** At least one status request finished for the current folder. */
  loaded: boolean;
  loading: boolean;
  /** A stage/unstage/discard/commit is running. */
  busy: boolean;
  /** Error of the last action (shown in the panel). */
  error: string | null;
  /** Error of the last status request. */
  statusError: string | null;
  message: string;
  /** Local branches of the repository (loaded on demand by the panel). */
  branches: GitBranch[];
  /** Stash entries, newest first. */
  stashes: GitStash[];
  /** Рабочие копии подсессий (git worktree в папке данных AIDE). */
  worktrees: GitWorktree[];
  /** Полоса blame в редакторе: авторы строк на полях. Живёт до перезапуска. */
  blameOn: boolean;
  toggleBlame: () => void;
  setMessage: (message: string) => void;
  clearError: () => void;
  refresh: () => Promise<void>;
  stage: (paths: string[]) => Promise<void>;
  unstage: (paths: string[]) => Promise<void>;
  discard: (paths: string[]) => Promise<void>;
  /** Returns the short hash, or null when nothing was committed. */
  commit: () => Promise<string | null>;
  /** Branches and stashes: they change rarely, so the panel asks for them separately. */
  refreshMeta: () => Promise<void>;
  checkout: (branch: string) => Promise<void>;
  createBranch: (name: string) => Promise<void>;
  deleteBranch: (name: string) => Promise<void>;
  stashSave: (message: string) => Promise<void>;
  stashApply: (index: number, pop: boolean) => Promise<void>;
  stashDrop: (index: number) => Promise<void>;
  /** Перенести коммит в текущую ветку (cherry-pick). */
  cherryPick: (hash: string) => Promise<void>;
  /** Отменить коммит обратным коммитом (revert). */
  revert: (hash: string) => Promise<void>;
  /** Удалить рабочую копию подсессии; грязная — только с force (правки теряются). */
  worktreeRemove: (dir: string, force: boolean) => Promise<void>;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// One status request at a time; calls made meanwhile cause exactly one re-run.
let inflight: Promise<void> | null = null;
let again = false;

/** Root the backend accepts: the open workspace folder (it resolves the repository itself). */
const callRoot = () => useWorkspace.getState().root;

export const useGit = create<GitState>((set, get) => {
  const act = async (fn: () => Promise<unknown>) => {
    set({ busy: true, error: null });
    try {
      await fn();
    } catch (e) {
      set({ error: errText(e) });
    } finally {
      set({ busy: false });
      await get().refresh();
    }
  };

  return {
    status: null,
    loaded: false,
    loading: false,
    busy: false,
    error: null,
    statusError: null,
    message: "",
    branches: [],
    stashes: [],
    worktrees: [],
    blameOn: false,
    toggleBlame: () => set((s) => ({ blameOn: !s.blameOn })),
    setMessage: (message) => set({ message }),
    clearError: () => set({ error: null }),
    refresh: () => {
      if (inflight) {
        again = true;
        return inflight;
      }
      const run = async () => {
        do {
          again = false;
          if (!useWorkspace.getState().root) {
            set({ status: null, loaded: true, statusError: null });
            return;
          }
          set({ loading: true });
          try {
            const status = await git.status();
            set({ status, loaded: true, statusError: null });
          } catch (e) {
            set({ status: null, loaded: true, statusError: errText(e) });
          }
        } while (again);
      };
      inflight = run().finally(() => {
        inflight = null;
        set({ loading: false });
      });
      return inflight;
    },
    stage: (paths) => act(() => git.stage(paths)),
    unstage: (paths) => act(() => git.unstage(paths)),
    discard: (paths) => act(() => git.discard(paths)),
    commit: async () => {
      const ft = featureText();
      const message = get().message.trim();
      if (!message) {
        set({ error: ft.commitPlaceholder });
        return null;
      }
      if (!get().status?.files.some(isStaged)) {
        set({ error: ft.nothingStaged });
        return null;
      }
      let hash: string | null = null;
      await act(async () => {
        hash = await git.commit(message);
        set({ message: "" });
      });
      return hash;
    },
    refreshMeta: async () => {
      const root = callRoot();
      // Рабочие копии подсессий живут в папке AIDE и видны и без git-репозитория в открытой папке.
      const worktrees = await gitWorktrees().catch(() => get().worktrees);
      if (!root || !get().status) {
        set({ branches: [], stashes: [], worktrees });
        return;
      }
      try {
        const [branches, stashes] = await Promise.all([gitBranches(root), gitStashList(root)]);
        set({ branches, stashes, worktrees });
      } catch (e) {
        // Панель уже показывает ошибку статуса; метаданные просто остаются прежними.
        set({ error: get().error ?? errText(e), worktrees });
      }
    },
    checkout: (branch) => act(() => gitCheckout(callRoot() ?? "", branch)),
    createBranch: async (name) => {
      await act(() => gitBranchCreate(callRoot() ?? "", name.trim()));
      await get().refreshMeta();
    },
    deleteBranch: async (name) => {
      await act(() => gitBranchDelete(callRoot() ?? "", name));
      await get().refreshMeta();
    },
    stashSave: async (message) => {
      await act(() => gitStashSave(callRoot() ?? "", message.trim()));
      await get().refreshMeta();
    },
    stashApply: async (index, pop) => {
      await act(() => gitStashApply(callRoot() ?? "", index, pop));
      await get().refreshMeta();
    },
    stashDrop: async (index) => {
      await act(() => gitStashDrop(callRoot() ?? "", index));
      await get().refreshMeta();
    },
    cherryPick: (hash) => act(() => gitCherryPick(callRoot() ?? "", hash)),
    revert: (hash) => act(() => gitRevert(callRoot() ?? "", hash)),
    worktreeRemove: async (dir, force) => {
      await act(() => gitWorktreeRemove(dir, force));
      await get().refreshMeta();
    },
  };
});

// A different folder means a different repository (or none).
useWorkspace.subscribe((s, prev) => {
  if (s.root === prev.root) return;
  useGit.setState({
    status: null,
    loaded: false,
    error: null,
    statusError: null,
    message: "",
    branches: [],
    stashes: [],
    worktrees: [],
  });
  void useGit.getState().refresh();
});
