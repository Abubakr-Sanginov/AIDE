import { create } from "zustand";
import { useTabs } from "@/stores/tabs";
import { useWorkspace } from "@/stores/workspace";
import { useUi } from "@/stores/ui";
import { useAi } from "@/stores/ai";
import { useExtHost } from "@/features/exthost/store";
import { formatView } from "@/features/exthost/cm";
import { viewFor } from "@/features/exthost/views";
import { addCursorAbove, addCursorBelow } from "@codemirror/commands";
import { selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { featureText, fmt } from "@/i18n/features";
import { useGit } from "@/features/git/store";
import { compareWithSaved } from "@/features/diff/open";
import { newSnippetFromSelection } from "@/features/snippets/actions";
import { useSecurity } from "@/features/security/store";
import { currentSecurityText } from "@/features/security/strings";
import { useTests } from "@/features/tests/store";
import { testNameAtCursor } from "@/features/tests/cursor";
import { currentTestsText } from "@/features/tests/strings";
import { useChangelog } from "@/features/changelog/store";
import { currentChangelogText } from "@/features/changelog/strings";
import { cursorsAtLineEnds, runOnActive } from "@/lib/multiCursor";
import { triggerGhost } from "@/features/editor/ghost";
import { setCompletionStatus } from "@/features/editor/completionState";
import { currentCompletionStrings } from "@/features/editor/completionStrings";
import { saveTab } from "@/features/editor/saveTab";
import { toggleCompletionMuted } from "@/lib/completionSettings";
import { useInsight } from "@/features/insight/store";
import { useBookmarks } from "@/features/insight/bookmarksStore";
import { insightText } from "@/features/insight/strings";
import { appLang, isRuLike } from "@/i18n/ruLike";
import { extractOutline, symbolAtLine } from "@/lib/outline";
import { generateTestsPrompt } from "@/lib/testPrompt";
import { handOffToAgent } from "@/features/insight/agent";
import { textToolItems } from "@/features/editor/textTools";

export interface CommandItem {
  id: string;
  title: string;
  hint?: string;
  run: () => void;
}

interface CommandsState {
  visible: boolean;
  items: CommandItem[];
  open: () => void;
  openWithT: (t: (key: string) => string) => void;
  close: () => void;
  run: (id: string) => void;
}

function buildItems(t: (key: string) => string): CommandItem[] {
  const tabs = useTabs.getState();
  const { openFolder } = useWorkspace.getState();
  const ui = useUi.getState();
  const activeId = tabs.activeId;
  return [
    {
      id: "open-folder",
      title: t("command.openFolder"),
      hint: "Ctrl+O",
      run: () => void openFolder(),
    },
    {
      id: "save",
      title: t("command.saveFile"),
      hint: "Ctrl+S",
      run: () => {
        if (activeId) void saveTab(activeId);
      },
    },
    {
      id: "close-tab",
      title: t("command.closeTab"),
      hint: "Ctrl+W",
      run: () => {
        if (activeId) tabs.close(activeId);
      },
    },
    {
      id: "toggle-sidebar",
      title: t("command.toggleSidebar"),
      hint: "Ctrl+B",
      run: ui.toggleSidebar,
    },
    { id: "panel-explorer", title: t("command.openExplorer"), run: () => ui.setPanel("explorer") },
    { id: "panel-search", title: t("command.openSearch"), run: () => ui.setPanel("search") },
    { id: "panel-settings", title: t("command.openSettings"), run: () => ui.setPanel("settings") },
    {
      id: "toggle-chat",
      title: t("command.toggleChat"),
      run: ui.toggleRightPanel,
    },
    { id: "chat-clear", title: t("command.clearChat"), run: () => useAi.getState().clear() },
    {
      id: "ai-mode-chat",
      title: t("command.modeChat"),
      run: () => {
        useAi.getState().setMode("chat");
        if (!useUi.getState().rightPanelVisible) ui.toggleRightPanel();
      },
    },
    {
      id: "ai-mode-plan",
      title: t("command.modePlan"),
      run: () => {
        useAi.getState().setMode("plan");
        if (!useUi.getState().rightPanelVisible) ui.toggleRightPanel();
      },
    },
    {
      id: "ai-mode-agent",
      title: t("command.modeAgent"),
      run: () => {
        useAi.getState().setMode("agent");
        if (!useUi.getState().rightPanelVisible) ui.toggleRightPanel();
      },
    },
    ...featureItems(),
    ...extensionItems(),
  ];
}

/** Открыть центр безопасности и (по желанию) сразу запустить проверку. */
function openSecurity(scan: boolean): void {
  const ui = useUi.getState();
  if (!ui.sidebarVisible) ui.toggleSidebar();
  ui.setPanel("security");
  if (!scan) return;
  const root = useWorkspace.getState().root;
  if (!root) return;
  const state = useSecurity.getState();
  if (state.root !== root) state.reset(root);
  void useSecurity.getState().scan();
}

/** Открыть панель тестов и, если просили, сразу прогнать (раннер сначала ищем). */
function openTests(run: boolean): void {
  const ui = useUi.getState();
  if (!ui.sidebarVisible) ui.toggleSidebar();
  ui.setPanel("tests");
  const root = useWorkspace.getState().root;
  if (!root) return;
  const state = useTests.getState();
  if (state.root !== root) {
    state.reset(root);
    void useTests
      .getState()
      .detect()
      .then(() => {
        if (run) void useTests.getState().run({ filter: useTests.getState().filter });
      });
    return;
  }
  if (run && state.runnerId) void useTests.getState().run({ filter: state.filter });
}

/** Прогнать тест, внутри которого стоит курсор: имя берём из объявления выше курсора. */
function runTestAtCursor(): void {
  const tabs = useTabs.getState();
  const active = tabs.tabs.find((x) => x.id === tabs.activeId);
  if (!active) return;
  const name = testNameAtCursor(active.content, tabs.cursor.line);
  const tst = currentTestsText();
  if (!name) {
    tabs.setError(tst.noTestAtCursor);
    return;
  }
  const ui = useUi.getState();
  if (!ui.sidebarVisible) ui.toggleSidebar();
  ui.setPanel("tests");
  const root = useWorkspace.getState().root;
  if (!root) return;
  const state = useTests.getState();
  state.setFilter(name);
  const start = () => void useTests.getState().run({ filter: name });
  if (state.root !== root || !state.runnerId) {
    state.reset(root);
    void useTests.getState().detect().then(() => {
      if (useTests.getState().runnerId) start();
    });
    return;
  }
  if (state.status === "running") return;
  start();
}

/** Открыть обзор проекта и (по желанию) заново собрать заметки и статистику. */
function openInsight(scan: boolean, tab?: "outline" | "quality" | "bookmarks" | "notepad"): void {
  const ui = useUi.getState();
  if (!ui.sidebarVisible) ui.toggleSidebar();
  ui.setPanel("insight");
  if (tab) useInsight.getState().setTab(tab);
  const root = useWorkspace.getState().root;
  if (!root) return;
  const state = useInsight.getState();
  if (state.root !== root) {
    state.reset(root);
    void useInsight.getState().scan();
    return;
  }
  if (scan || state.status === "idle") void state.scan();
}

/** Прогнать тесты только из файла активной вкладки (путь от корня проекта). */
function runTestFileOfActive(): void {
  const tabs = useTabs.getState();
  const active = tabs.tabs.find((x) => x.id === tabs.activeId);
  const root = useWorkspace.getState().root;
  const tst = currentTestsText();
  if (!active || !root) return;
  const rel = active.path.replace(/\\/g, "/");
  const base = root.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  if (!rel.toLowerCase().startsWith(base + "/")) {
    tabs.setError(tst.noTestFile);
    return;
  }
  const file = rel.slice(base.length + 1);
  const ui = useUi.getState();
  if (!ui.sidebarVisible) ui.toggleSidebar();
  ui.setPanel("tests");
  const state = useTests.getState();
  if (state.status === "running") return;
  const runIt = () => {
    const st = useTests.getState();
    const runner = st.runners.find((r) => r.id === st.runnerId);
    if (!runner?.file) {
      useTabs.getState().setError(tst.fileUnsupported);
      return;
    }
    void st.run({ file });
  };
  if (state.root !== root || !state.runnerId) {
    state.reset(root);
    void useTests
      .getState()
      .detect()
      .then(runIt);
    return;
  }
  runIt();
}

/** Прогнать только упавшие тесты последнего прогона (по одному имени за раз). */
function runFailedTests(): void {
  const ui = useUi.getState();
  if (!ui.sidebarVisible) ui.toggleSidebar();
  ui.setPanel("tests");
  void useTests.getState().runFailed();
}

/** Путь от корня проекта (или абсолютный, если файл вне его) и номер строки — для ссылок в чате. */
async function copyPathLine(path: string): Promise<void> {
  const root = useWorkspace.getState().root;
  const line = useTabs.getState().cursor.line;
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const abs = norm(path);
  const base = root ? norm(root) : "";
  const inside = base !== "" && abs.toLowerCase().startsWith(base.toLowerCase() + "/");
  const text = `${inside ? abs.slice(base.length + 1) : abs}:${line}`;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Буфер недоступен (нет разрешения) — покажем строку, чтобы её можно было скопировать вручную.
    useTabs.getState().setError(text);
  }
}

/** Source control, diff, multi-cursor, snippets and security commands. */
function featureItems(): CommandItem[] {
  const ft = featureText();
  const sec = currentSecurityText();
  const tst = currentTestsText();
  const cl = currentChangelogText();
  const ui = useUi.getState();
  const tabs = useTabs.getState();
  const active = tabs.tabs.find((x) => x.id === tabs.activeId);
  const items: CommandItem[] = [
    { id: "git-open", title: ft.cmdOpenScm, hint: "Ctrl+Shift+G", run: () => ui.setPanel("git") },
    { id: "git-refresh", title: ft.cmdGitRefresh, run: () => void useGit.getState().refresh() },
    { id: "git-blame", title: ft.cmdToggleBlame, run: () => useGit.getState().toggleBlame() },
    { id: "snippets-open", title: ft.cmdOpenSnippets, run: () => ui.setPanel("snippets") },
    { id: "security-open", title: sec.cmdOpen, run: () => openSecurity(false) },
    { id: "security-scan", title: sec.cmdScan, run: () => openSecurity(true) },
    { id: "insight-open", title: insightText(appLang()).cmdOpen, run: () => openInsight(false) },
    { id: "outline-open", title: insightText(appLang()).cmdOutline, run: () => openInsight(false, "outline") },
    { id: "bookmarks-open", title: insightText(appLang()).cmdBookmarks, run: () => openInsight(false, "bookmarks") },
    { id: "bookmark-prev", title: insightText(appLang()).cmdBookmarkPrev, run: () => useBookmarks.getState().jump(-1) },
    { id: "bookmark-next", title: insightText(appLang()).cmdBookmarkNext, run: () => useBookmarks.getState().jump(1) },
    { id: "notepad-open", title: insightText(appLang()).cmdNotepad, run: () => openInsight(false, "notepad") },
    { id: "quality-open", title: insightText(appLang()).cmdQuality, run: () => openInsight(false, "quality") },
    { id: "insight-scan", title: insightText(appLang()).cmdScan, run: () => openInsight(true) },
    { id: "tests-open", title: tst.cmdOpen, run: () => openTests(false) },
    { id: "tests-run", title: tst.cmdRun, run: () => openTests(true) },
    { id: "tests-run-at-cursor", title: tst.cmdRunAtCursor, run: runTestAtCursor },
    { id: "tests-run-failed", title: tst.cmdRunFailed, run: runFailedTests },
    { id: "tests-run-file", title: tst.cmdRunFile, run: runTestFileOfActive },
    {
      id: "completion-ask",
      title: currentCompletionStrings().cmdAsk,
      hint: "Alt+\\",
      run: () => {
        const view = active ? viewFor(active.path) : undefined;
        if (view) triggerGhost(view);
        else setCompletionStatus("no-editor");
      },
    },
    {
      id: "completion-mute",
      title: currentCompletionStrings().cmdMute,
      run: () => {
        if (!active) return;
        const cs = currentCompletionStrings();
        const muted = toggleCompletionMuted(active.path);
        setCompletionStatus(muted ? "muted" : "idle");
        useTabs.getState().setError(fmt(muted ? cs.mutedOn : cs.mutedOff, { name: active.name }));
      },
    },
    { id: "zen-toggle", title: ft.cmdZen, run: () => ui.toggleZen() },
    { id: "changelog-open", title: cl.command, run: () => void useChangelog.getState().show() },
  ];
  if (!active) return items;
  items.push(
    {
      id: "bookmark-toggle",
      title: insightText(appLang()).cmdBookmarkToggle,
      run: () => {
        const it = insightText(appLang());
        const root = useWorkspace.getState().root;
        const rel = root ? active.path.replace(/\\/g, "/").toLowerCase().startsWith(root.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() + "/") : false;
        if (!rel) return void useTabs.getState().setError(it.bookmarkOutside);
        useTabs.getState().setError(useBookmarks.getState().toggleCurrent() ? it.bookmarkAdded : it.bookmarkRemoved);
      },
    },
    {
      id: "tests-generate",
      title: isRuLike(appLang()) ? "Тесты: сгенерировать для функции под курсором" : "Tests: generate for the function at the cursor",
      run: () => {
        const ru = isRuLike(appLang());
        const root = useWorkspace.getState().root;
        const rel = root ? active.path.replace(/\\/g, "/").replace(root.replace(/\\/g, "/").replace(/\/+$/, "") + "/", "") : active.path;
        const symbols = extractOutline(active.path, active.content);
        const sym = symbols[symbolAtLine(symbols, useTabs.getState().cursor.line)];
        if (!sym || !["function", "method", "class", "struct", "impl", "trait"].includes(sym.kind)) {
          return void useTabs.getState().setError(ru ? "Поставьте курсор внутрь функции или класса" : "Put the cursor inside a function or a class");
        }
        const r = handOffToAgent(generateTestsPrompt({ lang: ru ? "ru" : "en", file: rel, symbol: sym.name, kind: sym.kind, line: sym.line }));
        useTabs.getState().setError(r === "sent" ? (ru ? "Задача отправлена агенту" : "Task sent to the agent") : r === "busy" ? (ru ? "Агент сейчас отвечает — подождите" : "The agent is replying — please wait") : ru ? "Агент не настроен: Настройки → Агент" : "The agent is not set up: Settings → Agent");
      },
    },
    { id: "copy-path-line", title: ft.cmdCopyPathLine, run: () => void copyPathLine(active.path) },
    { id: "snippet-new", title: ft.cmdNewSnippet, run: () => newSnippetFromSelection(active.path) },
    { id: "diff-saved", title: ft.cmdCompareSaved, run: () => void compareWithSaved(active) },
    { id: "mc-above", title: ft.cmdCursorAbove, hint: "Ctrl+Alt+↑", run: () => runOnActive(addCursorAbove) },
    { id: "mc-below", title: ft.cmdCursorBelow, hint: "Ctrl+Alt+↓", run: () => runOnActive(addCursorBelow) },
    { id: "mc-next", title: ft.cmdNextOccurrence, hint: "Ctrl+D", run: () => runOnActive(selectNextOccurrence) },
    { id: "mc-all", title: ft.cmdAllOccurrences, hint: "Ctrl+Shift+L", run: () => runOnActive(selectSelectionMatches) },
    { id: "mc-ends", title: ft.cmdLineEnds, hint: "Shift+Alt+I", run: () => runOnActive(cursorsAtLineEnds) },
    ...textToolItems(active.path),
  );
  return items;
}

/** Commands contributed by trusted extensions (shown once the extension host is running). */
function extensionItems(): CommandItem[] {
  const host = useExtHost.getState();
  const items: CommandItem[] = [];
  const tabs = useTabs.getState();
  const active = tabs.tabs.find((x) => x.id === tabs.activeId);
  if (host.status === "ready" && active) {
    items.push({
      id: "ext-format",
      title: "Format Document",
      hint: "Shift+Alt+F",
      run: () => {
        const v = viewFor(active.path);
        if (v) void formatView(v, active.path).catch((e) => useTabs.getState().setError(String(e)));
      },
    });
  }
  if (host.status !== "ready") return items;
  const seen = new Set<string>();
  for (const c of host.manifestCommands) {
    seen.add(c.id);
    items.push({ id: "ext:" + c.id, title: c.title, run: () => void host.runCommand(c.id).catch((e) => useTabs.getState().setError(String(e instanceof Error ? e.message : e))) });
  }
  for (const id of Object.keys(host.registered)) {
    if (seen.has(id) || id.startsWith("_")) continue;
    items.push({ id: "ext:" + id, title: id, run: () => void host.runCommand(id).catch((e) => useTabs.getState().setError(String(e instanceof Error ? e.message : e))) });
  }
  return items;
}

export const useCommands = create<CommandsState>((set, get) => ({
  visible: false,
  items: [],
  open: () => set({ visible: true, items: [] }),
  openWithT: (t: (key: string) => string) => set({ visible: true, items: buildItems(t) }),
  close: () => set({ visible: false }),
  run: (id) => {
    const item = get().items.find((i) => i.id === id);
    set({ visible: false });
    item?.run();
  },
}));