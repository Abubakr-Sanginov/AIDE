import {
  MessageCircleMore as ChatCircleDots,
  FlaskConical as Flask,
  Folder as FolderSimple,
  GitBranch,
  ListChecks,
  Search as MagnifyingGlass,
  Scissors,
  ShieldAlert as ShieldWarning,
  SlidersHorizontal,
  type LucideIcon as Icon,
} from "lucide-react";
import { useI18n } from "@/i18n";
import { useFeatureText } from "@/i18n/features";
import { useChats } from "@/stores/chats";
import { useUi, type SidebarPanel } from "@/stores/ui";
import { ExplorerPanel } from "@/features/explorer/ExplorerPanel";
import { SearchPanel } from "@/features/search/SearchPanel";
import { GitPanel } from "@/features/git/GitPanel";
import { SnippetsPanel } from "@/features/snippets/SnippetsPanel";
import { SecurityPanel } from "@/features/security/SecurityPanel";
import { useSecurityText } from "@/features/security/strings";
import { useSecurity } from "@/features/security/store";
import { TestPanel } from "@/features/tests/TestPanel";
import { useTestsText } from "@/features/tests/strings";
import { useTests } from "@/features/tests/store";
import { InsightPanel } from "@/features/insight/InsightPanel";
import { useInsightText } from "@/features/insight/strings";
import { useInsight } from "@/features/insight/store";
import { useGit } from "@/features/git/store";
import { Indicator, useIndicator } from "@/ui/Indicator";
import { useChatText } from "@/ui/ChatHistory";

// Side panel: a text-first navigation for the chat workspace, then a compact
// row of project panels (files, search, source control, and so on).
export function Sidebar() {
  const { t } = useI18n();
  const chatText = useChatText();
  const ft = useFeatureText();
  const sec = useSecurityText();
  const activePanel = useUi((s) => s.activePanel);
  const setPanel = useUi((s) => s.setPanel);
  const sidebarWidth = useUi((s) => s.sidebarWidth);
  const changes = useGit((s) => s.status?.files.length ?? 0);
  const risky = useSecurity((s) => s.summary.high);
  const failedTests = useTests((s) => s.cases.filter((c) => c.status === "failed").length);
  const testsText = useTestsText();
  const insightText = useInsightText();
  const todoCount = useInsight((s) => s.insight?.todos.length ?? 0);
  const indicator = useIndicator(activePanel);

  const tabs: { id: SidebarPanel; icon: Icon; title: string; badge?: number; tone?: "danger" }[] = [
    { id: "explorer", icon: FolderSimple, title: t("activityBar.explorer") },
    { id: "search", icon: MagnifyingGlass, title: t("activityBar.search") },
    { id: "git", icon: GitBranch, title: ft.scmShortcut, badge: changes },
    { id: "snippets", icon: Scissors, title: ft.snippetsTitle },
    { id: "security", icon: ShieldWarning, title: sec.shortcut, badge: risky, tone: "danger" },
    { id: "tests", icon: Flask, title: testsText.shortcut, badge: failedTests, tone: "danger" },
    { id: "insight", icon: ListChecks, title: insightText.shortcut, badge: todoCount },
  ];

  const newChat = () => {
    useChats.getState().newChat();
    const ui = useUi.getState();
    if (!ui.rightPanelVisible) ui.toggleRightPanel();
    ui.setRightTab("chat");
  };

  return (
    <aside style={{ width: sidebarWidth }} className="aide-flat aide-sidebar-card aide-vt-sidebar flex shrink-0 flex-col select-none">
      <div className="focus-sidebar-top">
        <button type="button" className="focus-nav-item" onClick={newChat}>
          <ChatCircleDots size={16} />
          {chatText.newChat}
        </button>
        <button
          type="button"
          className="focus-nav-item"
          aria-pressed={activePanel === "search"}
          onClick={() => setPanel("search")}
        >
          <MagnifyingGlass size={16} />
          {t("sidebar.search")}
        </button>
        <button type="button" className="focus-nav-item" onClick={() => setPanel("settings")}>
          <SlidersHorizontal size={16} />
          {t("sidebar.settings")}
        </button>
      </div>
      <div className="focus-sidebar-rule" />
      <div
        ref={indicator.ref}
        role="tablist"
        aria-orientation="horizontal"
        aria-label={t("activityBar.explorer")}
        className="focus-panel-tabs relative isolate"
      >
        <Indicator box={indicator.box} radius={5} />
        {tabs.map(({ id, icon: Icon, title, badge, tone }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activePanel === id}
            aria-pressed={activePanel === id}
            title={title}
            aria-label={badge ? `${title} (${badge})` : title}
            onClick={() => setPanel(id)}
            className="focus-panel-tab"
          >
            <Icon size={16} />
            {!!badge && (
              <span
                key={badge}
                aria-hidden
                className={
                  "absolute right-1.5 top-0 min-w-3.5 rounded-full px-0.5 text-center text-[8px] font-semibold leading-3.5 " +
                  (tone === "danger" ? "bg-red-400 text-ink-950" : "bg-white text-ink-950")
                }
              >
                {badge > 99 ? "99+" : badge}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="focus-sidebar-body aide-vt-sidebar-body min-h-0 min-w-0 flex-1">
        {activePanel === "explorer" && <ExplorerPanel />}
        {activePanel === "search" && <SearchPanel />}
        {activePanel === "git" && <GitPanel />}
        {activePanel === "snippets" && <SnippetsPanel />}
        {activePanel === "security" && <SecurityPanel />}
        {activePanel === "tests" && <TestPanel />}
        {activePanel === "insight" && <InsightPanel />}
      </div>
    </aside>
  );
}
