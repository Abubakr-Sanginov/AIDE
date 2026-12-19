import { FlaskConical, ListTodo, FolderTree, GitBranch, Scissors, Search, ShieldAlert, type LucideIcon } from "lucide-react";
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

// Flat side panel: a row of icon tabs switches the view (no activity rail).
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

  const tabs: { id: SidebarPanel; icon: LucideIcon; title: string; badge?: number; tone?: "danger" }[] = [
    { id: "explorer", icon: FolderTree, title: t("activityBar.explorer") },
    { id: "search", icon: Search, title: t("activityBar.search") },
    { id: "git", icon: GitBranch, title: ft.scmShortcut, badge: changes },
    { id: "snippets", icon: Scissors, title: ft.snippetsTitle },
    { id: "security", icon: ShieldAlert, title: sec.shortcut, badge: risky, tone: "danger" },
    { id: "tests", icon: FlaskConical, title: testsText.shortcut, badge: failedTests, tone: "danger" },
    { id: "insight", icon: ListTodo, title: insightText.shortcut, badge: todoCount },
  ];

  return (
    <aside style={{ width: sidebarWidth }} className="aide-flat aide-vt-sidebar flex shrink-0 select-none flex-col">
      <div ref={indicator.ref} role="tablist" className="relative isolate flex h-11 shrink-0 items-center gap-1 px-2">
        <Indicator box={indicator.box} radius={8} />
        {tabs.map(({ id, icon: Icon, title, badge, tone }) => (
          <button
            key={id}
            role="tab"
            aria-selected={activePanel === id}
            title={title}
            aria-label={badge ? `${title} (${badge})` : title}
            onClick={() => setPanel(id)}
            className={
              "relative flex size-9 items-center justify-center rounded-lg transition-colors duration-150 " +
              (activePanel === id
                ? "text-ink-50"
                : "text-ink-500 hover:bg-white/[0.05] hover:text-ink-100")
            }
          >
            <Icon size={17} strokeWidth={1.7} className={"transition-transform duration-300 " + (activePanel === id ? "scale-110" : "")} />
            {!!badge && (
              <span
                key={badge}
                aria-hidden
                className={
                  "aide-bump absolute right-0.5 top-0.5 min-w-4 rounded-full px-1 text-center text-[9px] font-semibold leading-4 " +
                  (tone === "danger" ? "bg-red-400 text-ink-950" : "bg-brand-300 text-ink-950")
                }
              >
                {badge > 99 ? "99+" : badge}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="aide-vt-sidebar-body min-h-0 flex-1">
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
