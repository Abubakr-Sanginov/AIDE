import { create } from "zustand";

/** What the completion request is doing now; shown in the status bar. */
export type CompletionStatus =
  | "off"
  | "secret"
  | "muted"
  | "limit"
  | "no-editor"
  | "no-key"
  | "no-model"
  | "waiting"
  | "loading"
  | "ready"
  | "empty"
  | "error"
  | "idle";

interface CompletionState {
  status: CompletionStatus;
  at: number;
  setStatus: (status: CompletionStatus) => void;
}

export const useCompletion = create<CompletionState>((set) => ({
  status: "off",
  at: 0,
  setStatus: (status) => set({ status, at: Date.now() }),
}));

export function setCompletionStatus(status: CompletionStatus): void {
  useCompletion.setState({ status, at: Date.now() });
}
