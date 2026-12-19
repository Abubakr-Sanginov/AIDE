import { useEffect, useRef } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import type { Range } from "@codemirror/state";
import { Decoration } from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
} from "@codemirror/language";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { useTabs, type Tab } from "@/stores/tabs";
import { useInlineEdit } from "@/stores/inlineEdit";
import { languageForPath } from "@/lib/editorLang";
import { useExtensions } from "@/features/extensions/store";
import { extensionsFor } from "@/features/extensions/editorExt";
import { hostEditorExtensions, pushDiagnostics } from "@/features/exthost/cm";
import { useExtHost } from "@/features/exthost/store";
import { registerView, unregisterView } from "@/features/exthost/views";
import { lintGutter } from "@codemirror/lint";
import { editorTheme } from "@/lib/editorTheme";
import { appearanceFor } from "@/lib/editorAppearance";
import { multiCursor } from "@/lib/multiCursor";
import { snippetCompletions } from "@/features/snippets/actions";
import { lspExtensionFor, useLsp } from "@/features/lsp/client";
import { bindDebug, debugExtension } from "@/features/debug/cm";
import { ghostCompletion } from "@/features/editor/ghost";
import { canDebug } from "@/lib/breakpoints";
import { gitBlame, gitDiffUnified } from "@/api/git";
import { useGit } from "@/features/git/store";
import { createGitGutter, type GitGutter } from "@/features/git/gutter";
import { createBlameGutter, type BlameGutter } from "@/features/git/blameGutter";
import { blameRows } from "@/features/git/blameModel";
import { isConflict, isUntracked, isUnstaged, toRepoPath } from "@/features/git/model";
import { changedLines, parseUnifiedDiff, type ChangeKind } from "@/lib/gitDiff";
import { openGitDiff } from "@/features/diff/open";
import { featureText } from "@/i18n/features";
import {
  InlineEditWidget,
  inlineEditField,
  removedLineMarks,
  setInlineEditDecos,
} from "@/lib/inlineEdit";
import {
  autoSaveDelayMs,
  editorFontSize,
  editorTabSize,
  editorWordWrap,
  onEditorSettingsChange,
} from "@/lib/editorSettings";
import { saveTab } from "@/features/editor/saveTab";
import { todoMarks } from "@/features/editor/todoMarks";
import { bookmarkGutter, setBookmarkLines } from "@/features/editor/bookmarkGutter";
import { useBookmarks } from "@/features/insight/bookmarksStore";

// Theme / snippets / grammars from installed VS Code extensions are swapped at runtime.
const appearance = new Compartment();
const extra = new Compartment();
// Language server (completion by types, hover, F12, F2, errors): attached once its server is ready.
const lspConf = new Compartment();
// Look and behaviour from Settings → Editor: changed while the file stays open.
const lookConf = new Compartment();
const wrapConf = new Compartment();
const tabConf = new Compartment();

/** Font size and the line height that goes with it (the base theme fixes 25px at 14px). */
function lookTheme() {
  const px = editorFontSize();
  const line = Math.round(px * 1.75);
  return EditorView.theme({
    "&": { fontSize: `${px}px` },
    ".cm-content": { lineHeight: `${line}px` },
    ".cm-gutters": { fontSize: `${Math.max(10, px - 2)}px`, lineHeight: `${line}px` },
  });
}

function wrapExt() {
  return editorWordWrap() ? EditorView.lineWrapping : [];
}

function tabExt() {
  const n = editorTabSize();
  return [EditorState.tabSize.of(n), indentUnit.of(" ".repeat(n))];
}

export function CodeEditor({ tab }: { tab: Tab }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const setContent = useTabs((s) => s.setContent);
  const setCursor = useTabs((s) => s.setCursor);
  const pendingInsert = useTabs((s) => s.pendingInsert);
  const inlineEdit = useInlineEdit();
  const gutterRef = useRef<GitGutter | null>(null);
  const blameRef = useRef<BlameGutter | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const ft = featureText();
    // Полоски изменений против индекса: клик открывает diff, как в VS Code.
    const gitGutter = createGitGutter({
      titles: { added: ft.gitAdded, modified: ft.gitModified, removed: ft.gitRemoved },
      onClick: () => {
        const st = useGit.getState().status;
        if (!st) return;
        const rel = toRepoPath(st.top, tab.path);
        const file = rel ? st.files.find((f) => f.path === rel || f.orig_path === rel) : undefined;
        if (file) void openGitDiff(file, false);
      },
    });
    gutterRef.current = gitGutter;
    // Полоса blame: подписи ставит эффект ниже, когда переключатель включён.
    const blameGutter = createBlameGutter();
    blameRef.current = blameGutter;

    // Autosave: after the configured pause a dirty tab is written; 0 — off.
    let autoSaveTimer: number | undefined;
    const scheduleAutoSave = () => {
      window.clearTimeout(autoSaveTimer);
      const delay = autoSaveDelayMs();
      if (!delay) return;
      autoSaveTimer = window.setTimeout(() => {
        autoSaveTimer = undefined;
        const t = useTabs.getState().tabs.find((x) => x.id === tab.id);
        if (t?.dirty) void saveTab(tab.id);
      }, delay);
    };

    const view = new EditorView({
      state: EditorState.create({
        doc: tab.content,
        extensions: [
          bookmarkGutter(useBookmarks.getState().linesIn(tab.path), (line) => useBookmarks.getState().toggleAt(tab.path, line)),
          todoMarks,
          gitGutter.extension,
          blameGutter.extension,
          debugExtension(tab.path, canDebug(tab.name)),
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          foldGutter(),
          drawSelection(),
          dropCursor(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          autocompletion(),
          multiCursor(),
          snippetCompletions(tab.path),
          highlightActiveLine(),
          highlightSelectionMatches(),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
            indentWithTab,
            {
              key: "Mod-k",
              run: (v) => {
                const sel = v.state.selection.main;
                if (sel.empty) return false;
                useInlineEdit.getState().open(
                  tab.id,
                  sel.from,
                  sel.to,
                  v.state.doc.sliceString(sel.from, sel.to),
                );
                return true;
              },
            },
          ]),
          inlineEditField,
          ghostCompletion(tab.path),
          editorTheme,
          lookConf.of(lookTheme()),
          wrapConf.of(wrapExt()),
          tabConf.of(tabExt()),
          appearance.of(appearanceFor()),
          extra.of([]),
          lspConf.of([]),
          lintGutter(),
          languageForPath(tab.path),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              setContent(tab.id, update.state.doc.toString());
              scheduleAutoSave();
              if (useInlineEdit.getState().tabId === tab.id) {
                useInlineEdit.getState().close();
              }
            }
            if (update.docChanged || update.selectionSet) {
              const head = update.state.selection.main.head;
              const line = update.state.doc.lineAt(head);
              setCursor(line.number, head - line.from + 1, update.state.selection.ranges.length);
            }
          }),
        ],
      }),
      parent: container,
    });
    viewRef.current = view;

    // Re-apply extension contributions whenever the installed set or the theme changes.
    let alive = true;
    const applyExtensions = () => {
      view.dispatch({ effects: appearance.reconfigure(appearanceFor()) });
      void extensionsFor(tab.path)
        .then((list) => {
          if (alive) view.dispatch({ effects: extra.reconfigure([...list, ...hostEditorExtensions(tab.path)]) });
        })
        .catch(() => {});
    };
    applyExtensions();
    const applyLsp = () => {
      void lspExtensionFor(tab.path)
        .then((ext) => {
          if (alive) view.dispatch({ effects: lspConf.reconfigure(ext) });
        })
        .catch(() => {});
    };
    applyLsp();
    const unsubscribeLsp = useLsp.subscribe((s, prev) => {
      if (s.enabled === prev.enabled) return;
      if (s.enabled) applyLsp();
      else view.dispatch({ effects: lspConf.reconfigure([]) });
    });
    const unbindDebug = bindDebug(view, tab.path);
    registerView(tab.path, view);
    pushDiagnostics(view, tab.path);
    // Закладки: загрузить для текущего проекта и обновлять полосу при каждом изменении списка.
    useBookmarks.getState().sync();
    const pushBookmarks = () => view.dispatch({ effects: setBookmarkLines.of(useBookmarks.getState().linesIn(tab.path)) });
    pushBookmarks();
    const unsubscribeMarks = useBookmarks.subscribe((s, prev) => {
      if (s.list !== prev.list) pushBookmarks();
    });
    const unsubscribeDiag = useExtHost.subscribe((s, prev) => {
      if (s.diagnostics !== prev.diagnostics) pushDiagnostics(view, tab.path);
    });
    let lastRev = useExtensions.getState().rev;
    const unsubscribe = useExtensions.subscribe((s) => {
      if (s.rev !== lastRev) {
        lastRev = s.rev;
        applyExtensions();
      }
    });
    // Settings → Editor changes apply to the open file at once.
    const unsubscribeSettings = onEditorSettingsChange(() => {
      view.dispatch({
        effects: [
          lookConf.reconfigure(lookTheme()),
          wrapConf.reconfigure(wrapExt()),
          tabConf.reconfigure(tabExt()),
        ],
      });
    });

    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    setCursor(line.number, head - line.from + 1);

    const onAccept = () => {
      const edit = useInlineEdit.getState();
      if (edit.status !== "done" || edit.tabId !== tab.id) return;
      view.dispatch({
        changes: { from: edit.from, to: edit.to, insert: edit.replacement },
        selection: { anchor: edit.from + edit.replacement.length },
        scrollIntoView: true,
      });
      edit.close();
      view.focus();
    };
    window.addEventListener("aide-inline-accept", onAccept);

    return () => {
      alive = false;
      window.clearTimeout(autoSaveTimer);
      unsubscribe();
      unsubscribeLsp();
      unsubscribeDiag();
      unsubscribeMarks();
      unsubscribeSettings();
      unbindDebug();
      unregisterView(tab.path, view);
      window.removeEventListener("aide-inline-accept", onAccept);
      if (useInlineEdit.getState().tabId === tab.id) {
        useInlineEdit.getState().close();
      }
      gutterRef.current = null;
      blameRef.current = null;
      viewRef.current = null;
      view.destroy();
    };
  }, [tab.id]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== tab.content) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: tab.content },
      });
    }
  }, [tab.content]);

  // Полоски против индекса: пересчитываются при смене статуса Git и после сохранения файла.
  // У несохранённого файла номера строк не совпадают с диском, поэтому полоски снимаются.
  const gitStatus = useGit((s) => s.status);
  const blameOn = useGit((s) => s.blameOn);
  useEffect(() => {
    const view = viewRef.current;
    const gutter = gutterRef.current;
    if (!view || !gutter) return;
    const hide = () => gutter.set(view, null);
    if (tab.dirty || !gitStatus) {
      hide();
      return;
    }
    const rel = toRepoPath(gitStatus.top, tab.path);
    const file = rel ? gitStatus.files.find((f) => f.path === rel || f.orig_path === rel) : undefined;
    if (!file || isConflict(file)) {
      hide();
      return;
    }
    // Новый файл целиком «добавлен»: git diff по неотслеживаемому пуст, помечаем все строки.
    if (isUntracked(file)) {
      const marks = new Map<number, ChangeKind>();
      for (let n = 1; n <= view.state.doc.lines; n += 1) marks.set(n, "added");
      gutter.set(view, marks);
      return;
    }
    if (!isUnstaged(file)) {
      hide();
      return;
    }
    let alive = true;
    void gitDiffUnified(gitStatus.top, file.path, false)
      .then((text) => {
        if (!alive || !viewRef.current) return;
        const hunks = parseUnifiedDiff(text).flatMap((f) => f.hunks);
        gutter.set(viewRef.current, changedLines(hunks, viewRef.current.state.doc.lines));
      })
      .catch(() => {
        if (alive && viewRef.current) gutter.set(viewRef.current, null);
      });
    return () => {
      alive = false;
    };
  }, [gitStatus, tab.path, tab.dirty]);

  // Полоса blame: автор и возраст последнего изменения каждой строки.
  // У несохранённого файла номера строк расходятся с диском — подписи снимаются.
  useEffect(() => {
    const view = viewRef.current;
    const blame = blameRef.current;
    if (!view || !blame) return;
    const hide = () => blame.set(view, null);
    if (!blameOn || tab.dirty || !gitStatus) {
      hide();
      return;
    }
    const rel = toRepoPath(gitStatus.top, tab.path);
    const file = rel ? gitStatus.files.find((f) => f.path === rel || f.orig_path === rel) : undefined;
    if (!rel || !file || isUntracked(file) || isConflict(file)) {
      hide();
      return;
    }
    let alive = true;
    void gitBlame(gitStatus.top, file.path)
      .then((lines) => {
        if (!alive || !viewRef.current || !blameRef.current) return;
        const ft = featureText();
        blameRef.current.set(
          viewRef.current,
          blameRows(lines, Math.floor(Date.now() / 1000), ft.blameUncommitted, (t) => new Date(t * 1000).toLocaleString()),
        );
      })
      .catch(() => {
        if (alive && viewRef.current) blameRef.current?.set(viewRef.current, null);
      });
    return () => {
      alive = false;
    };
  }, [blameOn, gitStatus, tab.path, tab.dirty]);

  const pendingGoto = useTabs((s) => s.pendingGoto);
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !pendingGoto) return;
    const line = Math.min(pendingGoto.line, view.state.doc.lines);
    const col = Math.min(pendingGoto.col, view.state.doc.line(line).length + 1);
    const pos = view.state.doc.line(line).from + Math.max(0, col - 1);
    view.dispatch({
      selection: { anchor: pos },
      scrollIntoView: true,
    });
    view.focus();
    useTabs.getState().clearGoto();
  }, [pendingGoto, tab.id]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (!inlineEdit.tabId || inlineEdit.tabId !== tab.id) return;
    const decos: Range<Decoration>[] = [];
    if (
      inlineEdit.status !== "input" &&
      inlineEdit.replacement &&
      inlineEdit.original !== inlineEdit.replacement
    ) {
      decos.push(
        ...removedLineMarks(
          view,
          inlineEdit.from,
          inlineEdit.original,
          inlineEdit.replacement,
        ),
      );
    }
    decos.push(
      Decoration.widget({
        widget: new InlineEditWidget(
          inlineEdit.status,
          inlineEdit.replacement,
          inlineEdit.error,
        ),
        side: 1,
      }).range(inlineEdit.to),
    );
    setInlineEditDecos(view, decos);
  }, [inlineEdit, tab.id]);

  useEffect(() => {
    if (!pendingInsert) return;
    const view = viewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: pendingInsert.text },
      selection: { anchor: sel.from + pendingInsert.text.length },
      scrollIntoView: true,
    });
    view.focus();
    useTabs.getState().clearInsert();
  }, [pendingInsert]);

  return <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden" />;
}