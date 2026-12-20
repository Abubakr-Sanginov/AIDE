import { CircleNotch as Loader2, GitBranch, ShieldWarning as ShieldAlert, Sparkle as Sparkles, UserCircle as UserRound, Warning as AlertTriangle, WarningCircle as CircleAlert, WifiSlash as WifiOff } from "@phosphor-icons/react";
import { invoke } from "@tauri-apps/api/core";
import { useUi } from "@/stores/ui";
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n";
import { fmt, useFeatureText } from "@/i18n/features";
import { useTabs } from "@/stores/tabs";
import { useWorkspace } from "@/stores/workspace";
import { useAi } from "@/stores/ai";
import { basename } from "@/lib/fsUtils";
import { useExtHost } from "@/features/exthost/store";
import { useSecurity } from "@/features/security/store";
import { useSecurityText } from "@/features/security/strings";
import { useGit } from "@/features/git/store";
import { isSecretPath } from "@/lib/completion";
import { completionEnabled, completionMuted } from "@/lib/completionSettings";
import { useCompletion, type CompletionStatus } from "@/features/editor/completionState";
import { completionStrings } from "@/features/editor/completionStrings";
import { requestSettingsPage } from "@/features/settings/settingsPage";

export function StatusBar() {
  const { t, lang } = useI18n();
  const ft = useFeatureText();
  const root = useWorkspace((s) => s.root);
  const active = useTabs((s) => s.tabs.find((tab) => tab.id === s.activeId));
  const cursor = useTabs((s) => s.cursor);
  const error = useTabs((s) => s.error);
  const setError = useTabs((s) => s.setError);
  const mode = useAi((s) => s.mode);
  const model = useAi((s) => s.model);
  const providerName = useAi((s) => s.providers.find((p) => p.id === s.providerId)?.name);
  const [online, setOnline] = useState(navigator.onLine);
  const streaming = useAi((s) => s.streaming);
  const diagnostics = useExtHost((s) => s.diagnostics);
  const secText = useSecurityText();
  const secRisky = useSecurity((s) => s.summary.high + s.summary.medium);
  const secStatus = useSecurity((s) => s.status);
  const blameOn = useGit((s) => s.blameOn);
  const completionRaw = useCompletion((s) => s.status);
  const [branch, setBranch] = useState<string | null>(null);
  let compStatus: CompletionStatus;
  if (!completionEnabled()) compStatus = "off";
  else if (!active) compStatus = "no-editor";
  else if (isSecretPath(active.path)) compStatus = "secret";
  else if (completionMuted(active.path)) compStatus = "muted";
  else if (completionRaw === "off" || completionRaw === "secret" || completionRaw === "no-editor" || completionRaw === "muted") compStatus = "idle";
  else compStatus = completionRaw;
  const cs = completionStrings(lang);
  const compKey =
    compStatus === "no-editor" ? "noEditor" : compStatus === "no-key" ? "noKey" : compStatus === "no-model" ? "noModel" : compStatus;
  const compLabel = cs.status[compKey];
  const compShort = cs.short[compKey];
  const counts = Object.values(diagnostics).reduce((acc, list) => {
    for (const d of list) {
      if (d.severity === 0) acc.errors++;
      else if (d.severity === 1) acc.warnings++;
    }
    return acc;
  }, { errors: 0, warnings: 0 });

  useEffect(() => {
    let alive = true;
    const read = () => void invoke<string | null>("git_branch").then((b) => alive && setBranch(b ?? null)).catch(() => alive && setBranch(null));
    read();
    const timer = window.setInterval(read, 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [root]);

  const openProblems = () => {
    useUi.setState({ dockTab: "problems", terminalVisible: true });
  };
  const openSecurity = () => {
    const ui = useUi.getState();
    if (!ui.sidebarVisible) ui.toggleSidebar();
    ui.setPanel("security");
  };
  const extItems = useExtHost((s) => s.statusItems);
  const leftExt = Object.values(extItems).filter((i) => i.alignment !== 2).sort((a, b) => b.priority - a.priority);
  const rightExt = Object.values(extItems).filter((i) => i.alignment === 2).sort((a, b) => b.priority - a.priority);
  const extButton = (i: (typeof leftExt)[number]) => (
    <button
      key={i.id}
      title={i.tooltip || undefined}
      disabled={!i.command}
      onClick={() => i.command && void useExtHost.getState().runCommand(i.command).catch(() => {})}
      className="max-w-[220px] truncate hover:text-ink-100 disabled:hover:text-ink-400"
    >
      {i.text.replace(/\$\([\w-]+\)\s*/g, "")}
    </button>
  );

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const modeLabel =
    mode === "agent" ? t("statusBar.agent") : mode === "plan" ? t("statusBar.plan") : mode === "computer" ? "Computer" : mode === "studio" ? "3D Studio" : t("statusBar.chat");

  return (
    <footer className="aide-statusbar flex h-7 shrink-0 select-none items-center justify-between gap-3 px-3 text-[11.5px] text-ink-400">
      <div className="flex min-w-0 items-center gap-3">
        {branch ? (
          <button
            onClick={() => useUi.getState().setPanel("git")}
            className="flex shrink-0 items-center gap-1.5 hover:text-ink-100"
            title={ft.scmShortcut}
          >
            <GitBranch size={12} />
            {branch}
          </button>
        ) : (
          <span className="shrink-0" title={root ?? undefined}>
            {root ? basename(root) : t("statusBar.noFolder")}
          </span>
        )}
        {branch && active && (
          <button
            onClick={() => useGit.getState().toggleBlame()}
            title={blameOn ? ft.blameOn : ft.blameToggle}
            aria-pressed={blameOn}
            className={"flex shrink-0 items-center gap-1 hover:text-ink-100 " + (blameOn ? "text-brand-300" : "")}
          >
            <UserRound size={12} />
            {ft.blameTitle}
          </button>
        )}
        <button onClick={openProblems} className="flex shrink-0 items-center gap-2 hover:text-ink-100" title="Problems">
          <span className="flex items-center gap-1">
            <CircleAlert size={12} />
            <span key={counts.errors} className="aide-bump inline-block tabular-nums">{counts.errors}</span>
          </span>
          <span className="flex items-center gap-1">
            <AlertTriangle size={12} />
            <span key={counts.warnings} className="aide-bump inline-block tabular-nums">{counts.warnings}</span>
          </span>
        </button>
        {streaming && (
          <span className="aide-slide-in-left flex shrink-0 items-center gap-1.5 text-teal-200">
            <Loader2 size={12} className="animate-spin" />
            {t("statusBar.agent")}…
          </span>
        )}
        {leftExt.map(extButton)}
        {error && (
          <button
            title={error}
            onClick={() => setError(null)}
            className="aide-shake min-w-0 truncate text-red-400 hover:text-red-300"
          >
            {error}
          </button>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {rightExt.map(extButton)}
        {!online && (
          <span title={t("statusBar.offline")} className="flex items-center">
            <WifiOff size={11} />
          </span>
        )}
        {secStatus === "scanning" && (
          <span title={secText.title} className="flex items-center text-ink-500">
            <Loader2 size={11} className="animate-spin" />
          </span>
        )}
        {secStatus !== "scanning" && secRisky > 0 && (
          <button
            onClick={openSecurity}
            title={fmt(secText.statusBar, { n: secRisky })}
            className="flex items-center gap-1 text-red-300 transition-colors hover:text-red-200"
          >
            <ShieldAlert size={11} />
            <span className="tabular-nums">{secRisky}</span>
          </button>
        )}
        <button
          onClick={() => {
            requestSettingsPage("agent");
            useUi.getState().setPanel("settings");
          }}
          title={`${cs.title}: ${compLabel}`}
          aria-label={`${cs.title}: ${compLabel}`}
          className={
            "flex shrink-0 items-center gap-1 transition-colors hover:text-ink-100 " +
            (compStatus === "error" || compStatus === "no-key" || compStatus === "no-model" || compStatus === "limit"
              ? "text-amber-300"
              : compStatus === "loading"
                ? "text-teal-200"
                : compStatus === "off" || compStatus === "muted"
                  ? "text-ink-500"
                  : "text-ink-400")
          }
        >
          {compStatus === "loading" || compStatus === "waiting" ? (
            <Loader2 size={11} className="animate-spin" />
          ) : compStatus === "error" || compStatus === "no-key" || compStatus === "no-model" || compStatus === "limit" ? (
            <AlertTriangle size={11} />
          ) : (
            <Sparkles size={11} />
          )}
          <span className="hidden xl:inline">{compShort}</span>
        </button>
        {model && (
          <span
            className="flex max-w-[240px] items-center gap-1 truncate"
            title={providerName ? `${providerName} · ${model}` : model}
          >
            <span className="size-1.5 shrink-0 rounded-full bg-ink-300" aria-hidden />
            <span className="truncate">{model}</span>
          </span>
        )}
        <span key={modeLabel} className="aide-fade-in flex items-center gap-1 text-ink-300">
          <Sparkles size={11} />
          {modeLabel}
        </span>
        {active && (
          <>
            <span>
              {t("statusBar.line")} {cursor.line}, {t("statusBar.column")} {cursor.col}
            </span>
            {(cursor.sel ?? 1) > 1 && <span className="text-ink-200">{fmt(ft.selections, { n: cursor.sel ?? 1 })}</span>}
            <span>{active.language}</span>
          </>
        )}
        <span>UTF-8</span>
      </div>
    </footer>
  );
}
