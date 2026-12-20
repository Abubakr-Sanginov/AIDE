import { useEffect, useRef, useState } from "react";
import { Check, CopySimple as Copy } from "@phosphor-icons/react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, indentWithTab } from "@codemirror/commands";
import { buildDocument, prettyHtml } from "@/features/design/dom";
import { createZip, toJsxComponent, toTailwindComponent } from "@/features/design/designTools";
import { downloadBlob, exportFramePng, printFrame } from "@/features/design/extras";
import { useDesign } from "@/features/design/store";
import { useDesignText } from "@/features/design/strings";
import { editorTheme } from "@/lib/editorTheme";
import { languageForPath } from "@/lib/editorLang";

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "screen";
}

const scrollTheme = EditorView.theme({
  "&": { height: "100%" },
  ".cm-scroller": { overflow: "auto", fontFamily: "'JetBrains Mono', ui-monospace, monospace", fontSize: "12.5px" },
});

// Editable HTML source of the active screen (switch screens with the chips).
// "Apply" sanitizes and pushes the code back onto the canvas as one undo step.
export function CodeView() {
  const T = useDesignText();
  const frames = useDesign((s) => s.frames);
  const activeFrameId = useDesign((s) => s.activeFrameId);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const activeFrame = frames.find((f) => f.id === activeFrameId) ?? frames[0];
  const hasAny = frames.some((f) => f.html.trim());

  // (Re)create the editor when the active screen changes; the doc is the
  // pretty-printed screen html at that moment. Canvas edits made while this
  // view is open are picked up by switching away and back.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !activeFrame) return;
    const initial = prettyHtml(useDesign.getState().frames.find((f) => f.id === activeFrame.id)?.html ?? "");
    const view = new EditorView({
      state: EditorState.create({
        doc: initial,
        extensions: [
          lineNumbers(),
          history(),
          keymap.of([...defaultKeymap, indentWithTab]),
          editorTheme,
          languageForPath("index.html"),
          scrollTheme,
        ],
      }),
      parent: container,
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFrame?.id]);

  if (!hasAny) {
    return <div className="flex flex-1 items-center justify-center text-[13px] text-ink-500">{T.noDesign}</div>;
  }

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1200);
    } catch {
      /* clipboard unavailable */
    }
  };

  const prettyOf = (html: string) => prettyHtml(html);

  const downloadZip = () => {
    const filled = frames.filter((f) => f.html.trim());
    const used = new Set<string>();
    const files: { name: string; data: string }[] = [];
    const links: string[] = [];
    for (const f of filled) {
      let s = slug(f.name);
      while (used.has(s)) s += "-x";
      used.add(s);
      files.push({ name: `${s}.html`, data: buildDocument(f.html, { forExport: true, title: f.name }) });
      files.push({ name: `${s}.tsx`, data: toTailwindComponent(prettyOf(f.html), f.name) });
      links.push(`<li><a href="${s}.html">${f.name.replace(/[<>&"]/g, "")}</a></li>`);
    }
    files.push({
      name: "index.html",
      data: `<!doctype html><html><head><meta charset="utf-8"><title>Design</title></head><body style="font-family:system-ui;padding:32px"><h1>Design</h1><ul>${links.join("")}</ul></body></html>`,
    });
    downloadBlob(new Blob([createZip(files)], { type: "application/zip" }), "aide-design.zip");
  };

  const btn =
    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-white/[0.07] px-2.5 text-[12.5px] text-ink-200 transition-colors hover:bg-white/[0.12]";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {frames.length > 1 && (
        <div className="aide-scroll flex shrink-0 items-center gap-1 overflow-x-auto px-3 pt-3">
          {frames.map((f) => (
            <button
              key={f.id}
              onClick={() => useDesign.getState().activateFrame(f.id)}
              className={
                "h-7 shrink-0 rounded-lg px-2.5 text-[12.5px] transition-colors " +
                (f.id === activeFrameId ? "bg-white/[0.09] text-ink-50" : "text-ink-400 hover:bg-white/[0.04] hover:text-ink-100")
              }
            >
              {f.name}
            </button>
          ))}
        </div>
      )}
      <div className="aide-scroll flex shrink-0 flex-wrap items-center gap-1.5 px-3 pb-1 pt-2.5">
        <button
          className={btn}
          onClick={() => {
            const text = viewRef.current?.state.doc.toString() ?? prettyOf(activeFrame?.html ?? "");
            void copyText("html", text);
          }}
        >
          {copied === "html" ? <Check size={13} /> : <Copy size={13} />}
          {copied === "html" ? T.copied : T.copy}
        </button>
        <button className={btn} onClick={() => void copyText("jsx", toJsxComponent(prettyHtml(activeFrame?.html ?? ""), activeFrame?.name ?? "Screen"))}>
          {copied === "jsx" ? <Check size={13} /> : <Copy size={13} />}
          {copied === "jsx" ? T.copied : T.copyJsx}
        </button>
        <button className={btn} onClick={() => void copyText("tw", toTailwindComponent(prettyHtml(activeFrame?.html ?? ""), activeFrame?.name ?? "Screen"))}>
          {copied === "tw" ? <Check size={13} /> : <Copy size={13} />}
          {copied === "tw" ? T.copied : T.copyTailwind}
        </button>
        <span className="mx-1 h-4 w-px bg-line-strong" />
        <button
          className={btn}
          onClick={() => {
            const text = viewRef.current?.state.doc.toString() ?? "";
            const ok = activeFrame ? useDesign.getState().setFrameHtmlFromCode(activeFrame.id, text) : false;
            setNote(ok ? T.codeApplied : null);
            if (ok) setTimeout(() => setNote(null), 2500);
          }}
        >
          {T.applyToCanvas}
        </button>
        <button
          className={btn}
          onClick={async () => {
            if (!activeFrame) return;
            const ok = await exportFramePng(activeFrame);
            setNote(ok ? `${T.downloadPng} ✓` : `${T.downloadPng} ✗`);
            setTimeout(() => setNote(null), 2500);
          }}
        >
          {T.downloadPng}
        </button>
        <button
          className={btn}
          onClick={() => {
            if (activeFrame) printFrame(activeFrame);
          }}
        >
          {T.downloadPdf}
        </button>
        <button className={btn} onClick={downloadZip}>
          {T.downloadZip}
        </button>
        {note && <span className="aide-fade-in text-[12px] text-ink-400">{note}</span>}
      </div>
      <div ref={containerRef} className="min-h-0 flex-1 px-3 pb-3" />
    </div>
  );
}
