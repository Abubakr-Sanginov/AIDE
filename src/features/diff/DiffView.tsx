import { useEffect, useRef, useState } from "react";
import { CaretDown as ChevronDown, CaretUp as ChevronUp, FileText, ArrowsInLineVertical as FoldVertical, CircleNotch as Loader2, Plus, ArrowArcLeft as Undo2, X } from "@phosphor-icons/react";
import { EditorState } from "@codemirror/state";
import { EditorView, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { MergeView, goToNextChunk, goToPreviousChunk } from "@codemirror/merge";
import { fmt, useFeatureText } from "@/i18n/features";
import { useTabs } from "@/stores/tabs";
import { languageForPath } from "@/lib/editorLang";
import { editorTheme } from "@/lib/editorTheme";
import { appearanceFor } from "@/lib/editorAppearance";
import { useDiff, type DiffDoc } from "@/features/diff/store";
import { gitApplyHunk, gitDiffUnified } from "@/api/git";
import { useGit } from "@/features/git/store";
import { openGitDiff } from "@/features/diff/open";
import { buildHunkPatch, parseUnifiedDiff, type DiffHunk, type FileDiff } from "@/lib/gitDiff";

// Side-by-side, read-only comparison. Both panes are aligned and scroll together.
export function DiffView({ doc }: { doc: DiffDoc }) {
  const ft = useFeatureText();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<MergeView | null>(null);
  const [collapse, setCollapse] = useState(true);
  const [chunks, setChunks] = useState(0);
  const [hunkFile, setHunkFile] = useState<FileDiff | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmHunk, setConfirmHunk] = useState<string | null>(null);
  const gitRoot = doc.git?.root;
  const gitPath = doc.git?.path;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const ext = [
      lineNumbers(),
      highlightSpecialChars(),
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      keymap.of([...defaultKeymap, ...searchKeymap]),
      editorTheme,
      appearanceFor(),
      languageForPath(doc.path),
    ];
    const view = new MergeView({
      a: { doc: doc.left, extensions: ext },
      b: { doc: doc.right, extensions: ext },
      parent: host,
      gutter: true,
      highlightChanges: true,
      collapseUnchanged: collapse ? { margin: 3, minSize: 6 } : undefined,
    });
    viewRef.current = view;
    setChunks(view.chunks.length);
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, [doc.nonce, collapse]);

  const jump = (dir: 1 | -1) => {
    const v = viewRef.current?.b;
    if (!v) return;
    (dir === 1 ? goToNextChunk : goToPreviousChunk)(v);
    v.focus();
  };

  // Куски берутся из того же diff, что показывает панель Git: индекс → диск.
  useEffect(() => {
    if (!gitRoot || !gitPath) {
      setHunkFile(null);
      return;
    }
    setConfirmHunk(null);
    let alive = true;
    void gitDiffUnified(gitRoot, gitPath, false)
      .then((text) => {
        if (alive) setHunkFile(parseUnifiedDiff(text)[0] ?? null);
      })
      .catch(() => {
        if (alive) setHunkFile(null);
      });
    return () => {
      alive = false;
    };
  }, [gitRoot, gitPath, doc.nonce]);

  const jumpTo = (hunk: DiffHunk) => {
    const v = viewRef.current?.b;
    if (!v) return;
    const line = Math.min(Math.max(hunk.newStart, 1), v.state.doc.lines);
    v.dispatch({ selection: { anchor: v.state.doc.line(line).from }, scrollIntoView: true });
    v.focus();
  };

  // Эта же пара действий есть в палитре команд: patch собирается из одного куска,
  // бэкенд проверяет путь и единственность файла, а git — применимость.
  const applyHunk = async (hunk: DiffHunk, reverse: boolean) => {
    if (!gitRoot || !gitPath || !hunkFile || busy) return;
    setBusy(true);
    try {
      await gitApplyHunk(gitRoot, gitPath, buildHunkPatch(hunkFile, hunk), reverse);
      await useGit.getState().refresh();
      const file = useGit.getState().status?.files.find((f) => f.path === gitPath);
      // Файл полностью вернулся к индексу — diff больше не о чем.
      if (file) openGitDiff(file, false);
      else useDiff.getState().close();
    } catch (e) {
      useTabs.getState().setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const btn = "flex size-7 items-center justify-center rounded-md text-ink-500 hover:bg-white/[0.06] hover:text-ink-100 disabled:opacity-40";

  return (
    <div className="flex min-h-0 flex-1 flex-col" role="region" aria-label={doc.title}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-white/[0.055] px-3 text-[12px]">
        <span className="truncate font-medium text-ink-100" title={doc.path}>
          {doc.title}
        </span>
        <span className="shrink-0 text-ink-500">
          {doc.leftLabel} ↔ {doc.rightLabel}
        </span>
        <span className="shrink-0 rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-ink-300">
          {chunks === 0 ? ft.diffNoChanges : fmt(ft.diffChanges, { n: chunks })}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <button className={btn} title={ft.diffPrev} aria-label={ft.diffPrev} disabled={chunks === 0} onClick={() => jump(-1)}>
            <ChevronUp size={14} />
          </button>
          <button className={btn} title={ft.diffNext} aria-label={ft.diffNext} disabled={chunks === 0} onClick={() => jump(1)}>
            <ChevronDown size={14} />
          </button>
          <button
            className={btn + (collapse ? " bg-white/[0.06] text-ink-100" : "")}
            title={ft.diffCollapse}
            aria-label={ft.diffCollapse}
            aria-pressed={collapse}
            onClick={() => setCollapse((c) => !c)}
          >
            <FoldVertical size={14} />
          </button>
          <button className={btn} title={ft.openFile} aria-label={ft.openFile} onClick={() => void useTabs.getState().open(doc.path)}>
            <FileText size={14} />
          </button>
          <button className={btn} title={ft.diffClose} aria-label={ft.diffClose} onClick={() => useDiff.getState().close()}>
            <X size={14} />
          </button>
        </div>
      </div>
      <div className="grid shrink-0 grid-cols-2 border-b border-white/[0.04] text-[11px] text-ink-500">
        <span className="truncate px-3 py-1">{doc.leftLabel}</span>
        <span className="truncate border-l border-white/[0.04] px-3 py-1">{doc.rightLabel}</span>
      </div>
      {doc.git && hunkFile && hunkFile.hunks.length > 0 ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.055] px-3 py-1">
          <span className="shrink-0 text-[10px] uppercase tracking-wide text-ink-500">{ft.hunks}</span>
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
            {hunkFile.hunks.map((hunk, index) => (
              <div
                key={`${hunk.header}-${index}`}
                className="flex shrink-0 items-center gap-0.5 rounded-md border border-white/10 bg-white/[0.03] pl-1"
              >
                <button
                  className="px-1 font-mono text-[11px] text-ink-400 hover:text-ink-100"
                  title={`${hunk.header} · ${ft.hunkJump}`}
                  onClick={() => jumpTo(hunk)}
                >
                  {`+${hunk.newStart}`}
                </button>
                <button
                  className={btn + " size-6"}
                  title={ft.hunkStage}
                  aria-label={ft.hunkStage}
                  disabled={busy}
                  onClick={() => void applyHunk(hunk, false)}
                >
                  <Plus size={13} />
                </button>
                <button
                  className={
                    btn +
                    " size-6 " +
                    (confirmHunk === hunk.header ? "text-red-400 hover:text-red-300" : "")
                  }
                  title={confirmHunk === hunk.header ? ft.hunkDiscardConfirm : ft.hunkDiscard}
                  aria-label={ft.hunkDiscard}
                  disabled={busy}
                  onClick={() => {
                    if (confirmHunk === hunk.header) {
                      setConfirmHunk(null);
                      void applyHunk(hunk, true);
                      return;
                    }
                    setConfirmHunk(hunk.header);
                  }}
                >
                  <Undo2 size={13} />
                </button>
              </div>
            ))}
          </div>
          {busy ? <Loader2 size={13} className="ml-auto shrink-0 animate-spin text-ink-500" /> : null}
        </div>
      ) : null}
      <div ref={hostRef} className="aide-diff min-h-0 flex-1 overflow-hidden" />
    </div>
  );
}
