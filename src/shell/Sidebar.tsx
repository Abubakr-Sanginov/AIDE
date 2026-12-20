import { Flask, FolderSimple, GitBranch, ListChecks, MagnifyingGlass, Scissors, ShieldWarning, type Icon } from "@phosphor-icons/react";
import { useI18n } from "@/i18n";
import { useFeatureText } from "@/i18n/features";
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

/** Width of the icon rail, on top of the user-resizable panel width. */
const RAIL = 56;

// Side panel: a vertical rail of duotone icons switches the view; the active one is marked by a glowing edge.
export function Sidebar() {
  const { t } = useI18n();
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

  return (
    <aside style={{ width: sidebarWidth + RAIL }} className="aide-flat aide-sidebar-card aide-vt-sidebar flex shrink-0 select-none">
      <div
        ref={indicator.ref}
        role="tablist"
        aria-orientation="vertical"
        style={{ width: RAIL }}
        className="aide-rail relative isolate flex shrink-0 flex-col items-center gap-1.5 border-r border-line py-3"
      >
        <Indicator box={indicator.box} radius={14} />
        {tabs.map(({ id, icon: Icon, title, badge, tone }) => (
          <button
            key={id}
            role="tab"
            aria-selected={activePanel === id}
            title={title}
            aria-label={badge ? `${title} (${badge})` : title}
            onClick={() => setPanel(id)}
            className={
              "aide-rail-item relative flex size-10 items-center justify-center rounded-[14px] transition-colors duration-150 " +
              (activePanel === id ? "text-ink-50" : "text-ink-500 hover:bg-white/[0.05] hover:text-ink-100")
            }
          >
            <Icon size={21} weight={activePanel === id ? "duotone" : "regular"} className="transition-transform duration-300" />
            {!!badge && (
              <span
                key={badge}
                aria-hidden
                className={
                  "aide-bump absolute right-0 top-0 min-w-4 rounded-full px-1 text-center text-[9px] font-semibold leading-4 " +
                  (tone === "danger" ? "bg-red-400 text-ink-950" : "bg-brand-300 text-ink-950")
                }
              >
                {badge > 99 ? "99+" : badge}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="aide-vt-sidebar-body min-h-0 min-w-0 flex-1">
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
