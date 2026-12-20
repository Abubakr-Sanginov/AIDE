import { useMemo, useState, type ReactNode } from "react";
import { DownloadSimple as Download, Globe, Trash as Trash2 } from "@phosphor-icons/react";
import { extractTokens, type TokenKind } from "@/features/design/designTools";
import { auditDesign } from "@/features/design/extras";
import { useDesign } from "@/features/design/store";
import { useDesignText } from "@/features/design/strings";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-5 border-t border-line pt-3 first:border-t-0 first:pt-1">
      <h3 className="mb-2.5 text-[12px] font-medium uppercase tracking-wide text-ink-500">{title}</h3>
      {children}
    </section>
  );
}

function TokenRow({ kind, from, count }: { kind: TokenKind; from: string; count: number }) {
  const T = useDesignText();
  const [draft, setDraft] = useState(from);
  const changed = draft.trim() !== from;
  return (
    <div className="mb-1.5 flex h-8 items-center gap-2">
      {kind === "color" ? (
        <label
          className="relative size-6 shrink-0 cursor-pointer overflow-hidden rounded-md border border-line-strong"
          style={{ background: from }}
          title={from}
        >
          <input type="color" value={from} onChange={(e) => setDraft(e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
        </label>
      ) : (
        <span className="flex h-6 min-w-10 shrink-0 items-center justify-center rounded-md border border-line-strong px-1.5 font-mono text-[11px] text-ink-300">
          {kind === "radius" ? `${from}px` : kind === "spacing" ? `${from}px` : from.slice(0, 8)}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-200" title={from}>
        {from}
      </span>
      <span className="shrink-0 text-[11px] text-ink-500">{T.tokenUses.replace("{n}", String(count))}</span>
      {kind === "color" ? (
        <button
          disabled={!changed}
          onClick={() => useDesign.getState().applyToken(kind, from, draft)}
          className="h-6 shrink-0 rounded-md bg-white/[0.08] px-2 text-[11.5px] text-ink-100 transition-colors hover:bg-white/[0.14] disabled:opacity-35"
        >
          {T.applyToken}
        </button>
      ) : (
        <>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label={from}
            className="h-6 w-20 shrink-0 rounded-md border border-line-strong bg-canvas px-1.5 font-mono text-[11.5px] text-ink-100 outline-none focus:border-white/30"
          />
          <button
            disabled={!changed}
            onClick={() => useDesign.getState().applyToken(kind, from, draft.trim())}
            className="h-6 shrink-0 rounded-md bg-white/[0.08] px-2 text-[11.5px] text-ink-100 transition-colors hover:bg-white/[0.14] disabled:opacity-35"
          >
            {T.applyToken}
          </button>
        </>
      )}
    </div>
  );
}

export function ThemeTab() {
  const T = useDesignText();
  const frames = useDesign((s) => s.frames);
  const html = useDesign((s) => s.html);
  const components = useDesign((s) => s.components);
  const selectedId = useDesign((s) => s.selectedId);
  const reviewEdits = useDesign((s) => s.reviewEdits);
  const [compName, setCompName] = useState("");
  const [figmaUrl, setFigmaUrl] = useState("");
  const [figmaPaste, setFigmaPaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [figmaErr, setFigmaErr] = useState(false);

  const tokens = useMemo(() => extractTokens(frames.map((f) => f.html)), [frames]);
  const issues = useMemo(() => auditDesign(html), [html]);
  const issueLabel = (kind: string) =>
    kind === "contrast"
      ? T.auditContrast
      : kind === "touch"
        ? T.auditTouch
        : kind === "alt"
          ? T.auditAlt
          : kind === "heading"
            ? T.auditHeading
            : kind === "smallText"
              ? T.auditSmall
              : T.auditName;

  const tokensEmpty = tokens.colors.length + tokens.fonts.length + tokens.radii.length + tokens.spacings.length === 0;

  return (
    <div className="aide-scroll h-full overflow-y-auto px-4 pb-8">
      <Section title={T.tokens}>
        <label className="mb-3 flex cursor-pointer items-center gap-2 text-[13px] text-ink-200">
          <input
            type="checkbox"
            checked={reviewEdits}
            onChange={(e) => useDesign.getState().setReviewEdits(e.target.checked)}
            className="size-3.5 accent-[#6ea8ff]"
          />
          {T.reviewEdits}
        </label>
        {tokensEmpty ? (
          <p className="text-[12.5px] leading-5 text-ink-500">{T.noDesign}</p>
        ) : (
          <>
            {tokens.colors.length > 0 && (
              <>
                <div className="mb-1.5 mt-2 text-[12px] text-ink-400">{T.colorsTok}</div>
                {tokens.colors.slice(0, 12).map((c) => (
                  <TokenRow key={`c${c.value}`} kind="color" from={c.value} count={c.count} />
                ))}
              </>
            )}
            {tokens.fonts.length > 0 && (
              <>
                <div className="mb-1.5 mt-3 text-[12px] text-ink-400">{T.fontsTok}</div>
                {tokens.fonts.slice(0, 6).map((c) => (
                  <TokenRow key={`f${c.value}`} kind="font" from={c.value} count={c.count} />
                ))}
              </>
            )}
            {tokens.radii.length > 0 && (
              <>
                <div className="mb-1.5 mt-3 text-[12px] text-ink-400">{T.radiiTok}</div>
                {tokens.radii.slice(0, 8).map((c) => (
                  <TokenRow key={`r${c.value}`} kind="radius" from={String(c.value)} count={c.count} />
                ))}
              </>
            )}
            {tokens.spacings.length > 0 && (
              <>
                <div className="mb-1.5 mt-3 text-[12px] text-ink-400">{T.spacingsTok}</div>
                {tokens.spacings.slice(0, 8).map((c) => (
                  <TokenRow key={`s${c.value}`} kind="spacing" from={String(c.value)} count={c.count} />
                ))}
              </>
            )}
          </>
        )}
      </Section>

      <Section title={T.components}>
        <div className="mb-2 flex items-center gap-1.5">
          <input
            value={compName}
            onChange={(e) => setCompName(e.target.value)}
            placeholder={T.componentNamePh}
            aria-label={T.componentNamePh}
            className="h-8 min-w-0 flex-1 rounded-lg border border-line-strong bg-canvas px-2.5 text-[13px] text-ink-100 outline-none placeholder:text-ink-500 focus:border-white/30"
          />
          <button
            disabled={!selectedId}
            onClick={() => {
              useDesign.getState().saveComponent(compName);
              setCompName("");
            }}
            className="h-8 shrink-0 rounded-lg bg-white/[0.08] px-2.5 text-[12.5px] text-ink-100 transition-colors hover:bg-white/[0.14] disabled:opacity-35"
          >
            {T.saveComponent}
          </button>
        </div>
        {components.length === 0 ? (
          <p className="text-[12.5px] leading-5 text-ink-500">{T.noComponents}</p>
        ) : (
          components.map((c) => (
            <div key={c.id} className="group mb-1 flex h-8 items-center gap-2 rounded-lg px-1.5 transition-colors hover:bg-white/[0.04]">
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink-200">{c.name}</span>
              <button
                onClick={() => useDesign.getState().insertComponent(c.id)}
                className="h-6 shrink-0 rounded-md bg-white/[0.07] px-2 text-[11.5px] text-ink-100 transition-colors hover:bg-white/[0.13]"
              >
                {T.insertComponent}
              </button>
              <button
                title={T.deleteSelected}
                aria-label={T.deleteSelected}
                onClick={() => useDesign.getState().deleteComponent(c.id)}
                className="flex size-6 shrink-0 items-center justify-center rounded text-ink-400 opacity-0 transition-opacity hover:text-red-300 group-hover:opacity-100"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))
        )}
      </Section>

      <Section title={T.accessibility}>
        {issues.length === 0 ? (
          <p className="text-[12.5px] leading-5 text-ink-500">{html.trim() ? T.auditClean : T.noDesign}</p>
        ) : (
          issues.slice(0, 30).map((issue, i) => (
            <button
              key={`${issue.aid}-${i}`}
              onClick={() => useDesign.getState().select(issue.aid)}
              className="mb-1 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/[0.05]"
            >
              <span className={"size-2 shrink-0 rounded-full " + (issue.kind === "contrast" ? "bg-red-400" : "bg-amber-400")} />
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-200">
                {issueLabel(issue.kind)}
                <span className="text-ink-500"> · {issue.detail}</span>
                {issue.ratio !== undefined && <span className="text-ink-500"> · {issue.ratio}:1</span>}
              </span>
            </button>
          ))
        )}
      </Section>

      <Section title={T.figmaTitle}>
        <p className="mb-2 text-[12.5px] leading-5 text-ink-400">{T.figmaHint}</p>
        <div className="mb-2 flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Globe size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-500" />
            <input
              value={figmaUrl}
              onChange={(e) => {
                setFigmaUrl(e.target.value);
                setFigmaErr(false);
              }}
              placeholder={T.figmaUrlPh}
              aria-label={T.figmaTitle}
              className="h-8 w-full rounded-lg border border-line-strong bg-canvas pl-7 pr-2 text-[12.5px] text-ink-100 outline-none placeholder:text-ink-500 focus:border-white/30"
            />
          </div>
          <button
            onClick={() => {
              const url = figmaUrl.trim();
              if (!/^https?:\/\/[^ ]*figma\.com\//i.test(url)) {
                setFigmaErr(true);
                return;
              }
              useDesign.getState().send(
                `Recreate the Figma design at ${url} as an HTML+CSS screen on the canvas. If a Figma MCP/tool is available, fetch the frame from it; otherwise say what access is missing instead of inventing the layout.`,
              );
            }}
            className="h-8 shrink-0 rounded-lg bg-accent px-2.5 text-[12.5px] font-medium text-canvas transition-[filter] hover:brightness-110"
          >
            {T.figmaImportAi}
          </button>
        </div>
        {figmaErr && <p className="mb-2 text-[12px] text-red-300">{T.figmaBadUrl}</p>}
        <button onClick={() => setShowPaste((v) => !v)} className="mb-1.5 flex items-center gap-1.5 text-[12.5px] text-ink-400 transition-colors hover:text-ink-100">
          <Download size={13} />
          {T.figmaPasteToggle}
        </button>
        {showPaste && (
          <>
            <textarea
              value={figmaPaste}
              onChange={(e) => setFigmaPaste(e.target.value)}
              placeholder={T.figmaPastePh}
              aria-label={T.figmaPastePh}
              rows={5}
              className="mb-2 w-full resize-none rounded-lg border border-line-strong bg-canvas px-2.5 py-1.5 font-mono text-[12px] leading-5 text-ink-100 outline-none placeholder:text-ink-500 focus:border-white/30"
            />
            <button
              disabled={!figmaPaste.trim()}
              onClick={() => {
                useDesign.getState().importHtmlAsFrame(figmaPaste, "Figma");
                setFigmaPaste("");
              }}
              className="h-8 rounded-lg bg-white/[0.08] px-3 text-[12.5px] text-ink-100 transition-colors hover:bg-white/[0.14] disabled:opacity-35"
            >
              {T.figmaAddFrame}
            </button>
          </>
        )}
      </Section>
    </div>
  );
}
