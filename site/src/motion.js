// Motion for the cinematic page: the big title assembles letter by letter, titles reveal word by word, blocks rise
// into view as they are scrolled to, a soft light follows the cursor, the title leans against the pointer and the nav
// slides away while scrolling down. DOM only (no innerHTML). Everything is skipped for reduced motion.

const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const root = document.documentElement;

function splitInto(el, unit, cls) {
  const text = el.textContent || "";
  el.textContent = "";
  el.setAttribute("aria-label", text.replace(/\s+/g, " ").trim());
  const parts = unit === "char" ? Array.from(text) : text.split(/(\s+)/);
  let i = 0;
  for (const part of parts) {
    if (/^\s+$/.test(part) || part === "") { el.append(part); continue; }
    const span = document.createElement("span");
    span.className = cls;
    span.setAttribute("aria-hidden", "true");
    span.style.setProperty("--i", String(i++));
    span.textContent = part;
    el.append(span);
  }
}

export function initMotion() {
  if (reduce) return;
  root.classList.add("has-motion");

  const mark = document.querySelector(".v-mark");
  if (mark) splitInto(mark, "char", "ch");
  document.querySelectorAll(".v-title").forEach((t) => { splitInto(t, "word", "wd"); t.setAttribute("data-reveal-words", ""); });

  // Everything that should rise into view: marked once here, so the static HTML stays fully visible without scripts.
  const groups = [".v-sub", ".v-actions a", ".v-list li", ".v-rows > div", ".v-label", ".v-cmd", ".v-foot > *"];
  const targets = [];
  groups.forEach((sel) => {
    document.querySelectorAll(sel).forEach((el, i) => {
      el.setAttribute("data-reveal", "");
      el.style.setProperty("--d", String(Math.min(i, 8)));
      targets.push(el);
    });
  });
  document.querySelectorAll("[data-reveal-words]").forEach((el) => targets.push(el));

  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); } });
  }, { threshold: 0.18, rootMargin: "0px 0px -6% 0px" });
  targets.forEach((el) => io.observe(el));

  // A soft light that trails the cursor, and the title leaning slightly against it.
  const glow = document.createElement("div");
  glow.id = "cursor-glow";
  glow.setAttribute("aria-hidden", "true");
  document.body.prepend(glow);
  const p = { tx: innerWidth / 2, ty: innerHeight / 2, x: innerWidth / 2, y: innerHeight / 2, on: false };
  addEventListener("pointermove", (e) => { p.tx = e.clientX; p.ty = e.clientY; if (!p.on) { p.x = p.tx; p.y = p.ty; p.on = true; glow.style.opacity = "1"; } }, { passive: true });
  document.addEventListener("pointerleave", () => { glow.style.opacity = "0"; p.on = false; });
  const tick = () => {
    p.x += (p.tx - p.x) * 0.1;
    p.y += (p.ty - p.y) * 0.1;
    glow.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
    root.style.setProperty("--mx", ((p.x / innerWidth - 0.5) * 2).toFixed(3));
    root.style.setProperty("--my", ((p.y / innerHeight - 0.5) * 2).toFixed(3));
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  // The nav steps aside while reading downward and comes back on the way up.
  const nav = document.querySelector(".nav");
  let lastY = scrollY;
  addEventListener("scroll", () => {
    const y = scrollY;
    if (nav) nav.classList.toggle("is-away", y > lastY && y > 160);
    lastY = y;
  }, { passive: true });
}
