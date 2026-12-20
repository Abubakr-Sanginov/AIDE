// AIDE site — cinematic black. A drifting dust backdrop, the language menu and copy buttons. No 3D, no scroll scenes.
// Static content only: nothing from the network or the URL is ever rendered as HTML.

import { initDust } from "./dust.js";
import { initMotion } from "./motion.js";

const root = document.documentElement;
initDust();
initMotion();
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

/* ───────────── i18n ─────────────
   Each language is a static page built by scripts/build-pages.mjs, so the HTML is already translated.
   The script only needs its own few strings, which the build embeds as <script type="application/json" id="i18n-js">. */
const LANGS = ["ru", "en", "de", "fr", "es", "pt", "it", "zh", "ja", "ko", "tg"];
const lang = LANGS.includes(window.__aideLang) ? window.__aideLang : "ru";
const JS_RU = {
  "js.copy": "Копировать", "js.copied": "Скопировано", "js.copyFail": "Не вышло", "js.copyOk": "Команда скопирована",
  "js.copyErr": "Не удалось скопировать", "js.liteOn": "Лёгкая версия: вкл", "js.liteOff": "Лёгкая версия: выкл",
  "js.toast": "Включена лёгкая версия для плавности", "js.lang": "Язык",
};
let dict = JS_RU;
try {
  const el = document.getElementById("i18n-js");
  if (el) dict = Object.assign({}, JS_RU, JSON.parse(el.textContent || "{}"));
} catch (e) { /* malformed block: keep Russian strings */ }
const t = (k) => (typeof dict[k] === "string" ? dict[k] : JS_RU[k] || k);
const NUM_LOCALE = { ru: "ru-RU", tg: "ru-RU", en: "en-US", de: "de-DE", fr: "fr-FR", es: "es-ES", pt: "pt-BR", it: "it-IT", zh: "zh-CN", ja: "ja-JP", ko: "ko-KR" };

/* Language menu in the nav */
const langBtn = $(".lang__btn"), langMenu = $("#lang-menu");
if (langBtn && langMenu) {
  const code = $(".lang__code", langBtn);
  if (code) code.textContent = lang.toUpperCase();
  const items = $$("[data-lang]", langMenu);
  items.forEach((b) => { if (b.getAttribute("data-lang") === lang) b.setAttribute("aria-current", "true"); });
  const open = (v, focus) => {
    langMenu.hidden = !v;
    langBtn.setAttribute("aria-expanded", String(v));
    if (v && focus) (items.find((b) => b.hasAttribute("aria-current")) || items[0]).focus();
  };
  langBtn.addEventListener("click", () => open(langMenu.hidden, true));
  langMenu.addEventListener("keydown", (e) => {
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === "Escape") { open(false); langBtn.focus(); }
  });
  document.addEventListener("click", (e) => { if (!langMenu.hidden && !e.target.closest(".lang")) open(false); });
  // Items are real links to the language pages; we only remember the choice for the next visit to the root.
  items.forEach((a) => a.addEventListener("click", () => {
    const next = a.getAttribute("data-lang");
    if (LANGS.includes(next)) { try { localStorage.setItem("aide-lang", next); } catch (e) { /* storage unavailable */ } }
  }));
}

/* ───────────── Copy buttons ───────────── */
const status = $("#copy-status");
$$(".copy").forEach((btn) => {
  btn.addEventListener("click", () => {
    const text = btn.getAttribute("data-copy") || "";
    const done = (ok) => {
      btn.textContent = ok ? t("js.copied") : t("js.copyFail");
      btn.classList.toggle("is-done", ok);
      status.textContent = ok ? t("js.copyOk") : t("js.copyErr");
      setTimeout(() => { btn.textContent = t("js.copy"); btn.classList.remove("is-done"); }, 1800);
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => done(true), () => done(false));
    else done(false);
  });
});

