// Browser-side extras for the Design section: static accessibility audit and
// PNG/PDF export of a frame. The pure string tools live in `designTools.ts`.

import { buildDocument, parseRoot } from "@/features/design/dom";
import { contrastRatio, normalizeColor } from "@/features/design/designTools";
import { getLiveDoc } from "@/features/design/live";
import type { Frame } from "@/features/design/store";

export interface AuditIssue {
  aid: string;
  kind: "contrast" | "touch" | "alt" | "heading" | "smallText" | "name";
  /** Human-readable detail (already localized by caller templates where needed). */
  detail: string;
  ratio?: number;
}

function inlineStyle(el: Element, prop: string): string {
  return (el as HTMLElement).style?.getPropertyValue(prop) ?? "";
}

function ownText(el: Element): string {
  let text = "";
  for (const n of Array.from(el.childNodes)) if (n.nodeType === 3) text += n.textContent ?? "";
  return text.trim();
}

function effectiveBg(el: Element): string {
  let cur: Element | null = el;
  while (cur) {
    const bg = inlineStyle(cur, "background-color");
    const norm = bg && bg !== "transparent" ? normalizeColor(bg) : null;
    if (norm) return norm;
    cur = cur.parentElement;
  }
  return "#ffffff";
}

const BASE_CSS =
  "*,*::before,*::after{box-sizing:border-box}body{margin:0;background:#fff;color:#111827;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;line-height:1.5}";

/** Static checks over the (sanitized) design HTML. Inline styles only, so class-based styling can hide issues — it is a smoke test, not a WCAG certification. */
export function auditDesign(html: string): AuditIssue[] {
  const issues: AuditIssue[] = [];
  if (!html.trim()) return issues;
  const root = parseRoot(html);
  const els = Array.from(root.querySelectorAll("[data-aid]"));
  let lastHeading = 0;
  for (const el of els) {
    const aid = el.getAttribute("data-aid") ?? "";
    if (!aid) continue;
    const tag = el.tagName.toLowerCase();
    const text = ownText(el);
    const fullText = (el.textContent ?? "").trim();

    if (tag === "img" && !el.hasAttribute("alt")) {
      issues.push({ aid, kind: "alt", detail: "img without alt" });
    }
    if ((tag === "a" || tag === "button") && !fullText && !el.hasAttribute("aria-label")) {
      issues.push({ aid, kind: "name", detail: `${tag} without accessible name` });
    }
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      if (lastHeading > 0 && level > lastHeading + 1) {
        issues.push({ aid, kind: "heading", detail: `h${lastHeading} -> h${level}` });
      }
      lastHeading = level;
    }
    // Touch target: only when both dimensions are pinned inline.
    if (tag === "button" || tag === "a" || tag === "input") {
      const w = parseFloat(inlineStyle(el, "width"));
      const h = parseFloat(inlineStyle(el, "height"));
      if ((Number.isFinite(w) && w > 0 && w < 44) || (Number.isFinite(h) && h > 0 && h < 44)) {
        if (inlineStyle(el, "width") || inlineStyle(el, "height")) {
          issues.push({ aid, kind: "touch", detail: `${Math.round(w) || "?"}x${Math.round(h) || "?"} < 44` });
        }
      }
    }
    if (text) {
      const fs = parseFloat(inlineStyle(el, "font-size"));
      if (Number.isFinite(fs) && fs > 0 && fs < 12) {
        issues.push({ aid, kind: "smallText", detail: `${Math.round(fs)}px` });
      }
      const fg = normalizeColor(inlineStyle(el, "color"));
      if (fg) {
        const bg = effectiveBg(el);
        const ratio = contrastRatio(fg, bg);
        if (ratio !== null) {
          const weight = parseInt(inlineStyle(el, "font-weight") || "400", 10) || 400;
          const large = (Number.isFinite(fs) && fs >= 24) || (Number.isFinite(fs) && fs >= 19 && weight >= 700);
          const need = large ? 3 : 4.5;
          if (ratio < need) issues.push({ aid, kind: "contrast", detail: `${fg} on ${bg}`, ratio });
        }
      }
    }
  }
  return issues;
}

/* ── Downloads / export ────────────────────────────────────── */

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "screen";
}

/** Rasterizes the live frame document to PNG and downloads it. Returns false when the frame is not on the canvas. */
export async function exportFramePng(frame: Frame): Promise<boolean> {
  const doc = getLiveDoc(frame.id);
  if (!doc) return false;
  try {
    const root = doc.documentElement;
    const w = Math.max(1, root.scrollWidth);
    const h = Math.max(1, root.scrollHeight);
    const clone = root.cloneNode(true) as HTMLElement;
    clone.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    clone.setAttribute("style", `width:${w}px;height:${h}px;overflow:hidden`);
    const styles = Array.from(doc.querySelectorAll("style")).map((s) => s.outerHTML).join("");
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
      `<foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml"><style>${BASE_CSS}</style>${styles}` +
      `${new XMLSerializer().serializeToString(clone)}` +
      `</div></foreignObject></svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("rasterize"));
        img.src = url;
      });
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
      if (!blob) return false;
      downloadBlob(blob, `${slug(frame.name)}.png`);
      return true;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return false;
  }
}

/** Prints a frame through a hidden iframe (the OS print dialog makes the PDF). */
export function printFrame(frame: Frame): boolean {
  try {
    const iframe = document.createElement("iframe");
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    iframe.srcdoc = buildDocument(frame.html, { forExport: true, title: frame.name });
    iframe.onload = () => {
      setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          /* print unavailable in this webview */
        }
        setTimeout(() => iframe.remove(), 1000);
      }, 250);
    };
    document.body.appendChild(iframe);
    return true;
  } catch {
    return false;
  }
}
