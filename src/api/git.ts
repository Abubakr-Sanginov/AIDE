import { invoke } from "@tauri-apps/api/core";

// Tauri commands from src-tauri/src/git_service.rs. Paths are relative to the repo root (`/`).

export interface GitFile {
  path: string;
  orig_path: string | null;
  /** X from porcelain: " ", M, A, D, R, C, U, ? */
  index: string;
  /** Y from porcelain. */
  worktree: string;
}

export interface GitStatus {
  /** Absolute path of the repository root. */
  top: string;
  branch: string | null;
  ahead: number;
  behind: number;
  files: GitFile[];
  truncated: boolean;
}

export interface GitDiff {
  path: string;
  original: string;
  modified: string;
}

export interface GitLogEntry {
  hash: string;
  author: string;
  /** ISO 8601. */
  date: string;
  subject: string;
}

export interface GitBranch {
  name: string;
  current: boolean;
}

export const git = {
  /** `null` when the workspace is not inside a git repository. */
  status: () => invoke<GitStatus | null>("git_status"),
  /** File content at HEAD or in the index; `null` when the file is absent there. */
  show: (path: string, rev: "head" | "index") => invoke<string | null>("git_show", { path, rev }),
  stage: (paths: string[]) => invoke<void>("git_stage", { paths }),
  unstage: (paths: string[]) => invoke<void>("git_unstage", { paths }),
  /** Restores tracked files from the index. Untracked files are never deleted. */
  discard: (paths: string[]) => invoke<void>("git_discard", { paths }),
  /** Returns the short hash of the new commit. */
  commit: async (message: string) =>
    (await invoke<{ hash: string }>("git_commit", { message })).hash,
};

// Typed wrappers with an explicit `root` (an absolute path inside the open workspace;
// the backend canonicalizes it and rejects anything outside).

/** `null` when `root` is not inside a git repository. */
export const gitStatus = (root: string) => invoke<GitStatus | null>("git_status", { root });

/** `staged`: HEAD vs index; otherwise index vs working tree. A missing side is `""`. */
export const gitDiffFile = (root: string, path: string, staged: boolean) =>
  invoke<GitDiff>("git_diff_file", { root, path, staged });

export const gitStage = (root: string, paths: string[]) =>
  invoke<null>("git_stage", { root, paths });

export const gitUnstage = (root: string, paths: string[]) =>
  invoke<null>("git_unstage", { root, paths });

/** Restores tracked files from the index. Untracked files are never deleted. */
export const gitDiscard = (root: string, paths: string[]) =>
  invoke<null>("git_discard", { root, paths });

/** Rejects an empty message. */
export const gitCommit = (root: string, message: string) =>
  invoke<{ hash: string }>("git_commit", { root, message });

/** `limit` must be 1..200. */
export const gitLog = (root: string, limit: number) =>
  invoke<GitLogEntry[]>("git_log", { root, limit });

export const gitBranches = (root: string) => invoke<GitBranch[]>("git_branches", { root });

/** Switches to an existing local branch; name must match `^[A-Za-z0-9._/-]{1,200}$`, no leading `-`. */
export const gitCheckout = (root: string, branch: string) =>
  invoke<null>("git_checkout", { root, branch });

/** Unified diff of one file: `staged` — HEAD vs index, otherwise index vs working tree. */
export const gitDiffUnified = (root: string, path: string, staged: boolean) =>
  invoke<string>("git_diff_unified", { root, path, staged });

/**
 * Applies one hunk of a unified diff — to the index (`reverse: false`) or backwards
 * into the working tree (`reverse: true`). The backend re-validates the single file
 * and the path before calling git, so a hand-made patch cannot touch another file.
 */
export const gitApplyHunk = (root: string, path: string, patch: string, reverse: boolean) =>
  invoke<null>("git_apply_hunk", { root, path, patch, reverse });

export interface GitStash {
  index: number;
  message: string;
}

export const gitStashList = (root: string) => invoke<GitStash[]>("git_stash_list", { root });

/** Stashes working tree changes; returns the new list. */
export const gitStashSave = (root: string, message: string) =>
  invoke<GitStash[]>("git_stash_save", { root, message });

export const gitStashApply = (root: string, index: number, pop: boolean) =>
  invoke<null>("git_stash_apply", { root, index, pop });

export const gitStashDrop = (root: string, index: number) =>
  invoke<null>("git_stash_drop", { root, index });

/** Creates a branch from the current state and switches to it. */
export const gitBranchCreate = (root: string, name: string) =>
  invoke<null>("git_branch_create", { root, name });

/** Deletes a merged branch; git itself refuses the current or unmerged one. */
export const gitBranchDelete = (root: string, name: string) =>
  invoke<null>("git_branch_delete", { root, name });

export interface GitBlameLine {
  /** 1-based line number in the working-tree file. */
  line: number;
  /** Short (8 chars) commit hash; empty for an uncommitted line. */
  hash: string;
  author: string;
  /** Commit time in unix seconds. */
  time: number;
  summary: string;
  uncommitted: boolean;
}

/** Who last touched each line of the file (working tree). */
export const gitBlame = (root: string, path: string) => invoke<GitBlameLine[]>("git_blame", { root, path });

/** Commits that touched the file, newest first. `limit` must be 1..200. */
export const gitLogFile = (root: string, path: string, limit: number) =>
  invoke<GitLogEntry[]>("git_log_file", { root, path, limit });

/** The file as that commit changed it: its parent (empty for a root commit) vs the commit. */
export const gitFileCommit = (root: string, path: string, hash: string) =>
  invoke<GitDiff>("git_file_commit", { root, path, hash });

/** Moves a commit into the current branch. Rejects when the hash is not hex. */
export const gitCherryPick = (root: string, hash: string) =>
  invoke<null>("git_cherry_pick", { root, hash });

/** Reverts a commit with an inverse commit in the current branch. */
export const gitRevert = (root: string, hash: string) => invoke<null>("git_revert", { root, hash });

export interface GitWorktree {
  /** Folder name inside the AIDE worktrees directory. */
  dir: string;
  /** Full path of the working copy — the key used to remove it. */
  path: string;
  /** Checked out branch (or HEAD when detached). */
  branch: string;
  /** True when the copy has uncommitted changes. */
  dirty: boolean;
}

/** Sub-session working copies (git worktrees) kept in the AIDE data folder. */
export const gitWorktrees = () => invoke<GitWorktree[]>("worktree_list");

/** Removes a working copy; a dirty one only with force (uncommitted changes are lost). */
export const gitWorktreeRemove = (dir: string, force: boolean) =>
  invoke<null>("worktree_remove", { dir, force });

export interface GitWorktreeCommit {
  /** False when the copy had nothing to commit. */
  committed: boolean;
  /** Short hash of the new commit on the copy's branch. */
  hash: string;
  /** How many files went into the commit. */
  files: number;
}

/** Commits everything in a sub-session working copy onto its branch (no-op when nothing changed). */
export const gitWorktreeCommit = (dir: string, message: string) =>
  invoke<GitWorktreeCommit>("worktree_commit", { dir, message });
