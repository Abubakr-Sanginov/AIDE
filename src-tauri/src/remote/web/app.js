"use strict";
// Удалённый экран AIDE. Весь текст из чата выводится через textContent: ничего не вставляется как разметка.
// Живая картинка: /api/state (снимок чата с компьютера) + SSE-события стрима.
// Ключевое: рендер снимка и живой стрим делят ОДИН пузырь live — раньше в renderMessages
// была локальная live, и текст ai-chunk писался в мировой пузырь, которого не было на экране.
// Снимок несёт и меню окна: чаты этого проекта, недавние проекты и текущий раздел.
// Телефон только просит: чат, проект и раздел выбираются на компьютере, он же их проверяет.
const $ = (id) => document.getElementById(id);
const post = (path, body) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-aide-remote": "1" }, body: JSON.stringify(body || {}) });
const get = (path) => fetch(path, { headers: { "x-aide-remote": "1" } });
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

let live = null;      // пузырь стрима: сюда пишется текст ai-chunk
let liveId = null;    // id сообщения стрима (payload ai-chunk.d.id)
let source = null;
let lastRefresh = 0;  // защита от вечного цикла refresh() на ai-done

/** Что телефон знает об окне на компьютере. Приходит в снимке, значения проверяет компьютер. */
const menu = { chat: { id: null, title: "" }, chats: [], projects: [], project: "", mode: "", panel: "", rightTab: "", terminal: false };
const MODES = [["ide", "IDE"], ["design", "Дизайн"], ["vibe", "Vibe"]];
const RIGHT_TABS = [["chat", "Чат"], ["context", "Контекст"], ["kins", "Kins"], ["browser", "Браузер"]];
const PANELS = [["explorer", "Проводник"], ["search", "Поиск"], ["git", "Git"], ["snippets", "Сниппеты"], ["settings", "Настройки"]];

const panes = { chat: "chat", files: "files", term: "term" };

function openTab(name) {
  for (const key of Object.keys(panes)) $(panes[key]).hidden = key !== name;
  document.querySelectorAll("#pane-nav button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  closeDrawer();
  if (name === "files" && !$("list").childElementCount) openDir("");
}

/* ───────────── Меню: чаты, проекты, разделы ───────────── */

function openDrawer() {
  $("drawer").hidden = false;
  $("scrim").hidden = false;
  $("menu").setAttribute("aria-expanded", "true");
  document.body.classList.add("locked");
}

function closeDrawer() {
  $("drawer").hidden = true;
  $("scrim").hidden = true;
  $("menu").setAttribute("aria-expanded", "false");
  document.body.classList.remove("locked");
}

function whenAgo(ts) {
  const at = Number(ts) || 0;
  if (!at) return "";
  const mins = Math.floor((Date.now() - at) / 60000);
  if (mins < 1) return "только что";
  if (mins < 60) return mins + " мин назад";
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + " ч назад";
  const days = Math.floor(hours / 24);
  if (days < 7) return days + " дн назад";
  return new Date(at).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

function itemRow(opts) {
  const row = el("div", "item" + (opts.active ? " on" : ""));
  const main = el("button", "item-main");
  main.type = "button";
  if (opts.active) main.setAttribute("aria-current", "true");
  main.appendChild(el("span", "item-title", opts.title));
  if (opts.note) main.appendChild(el("span", "item-note", opts.note));
  main.onclick = opts.onPick;
  row.appendChild(main);
  if (opts.onDelete) {
    const x = el("button", "item-x");
    x.type = "button";
    x.setAttribute("aria-label", "Удалить: " + opts.title);
    x.appendChild(svgIcon("M6 6l12 12M18 6L6 18"));
    x.onclick = opts.onDelete;
    row.appendChild(x);
  }
  return row;
}

function fillChips(host, pairs, active, pick) {
  host.replaceChildren();
  for (const [value, label] of pairs) {
    const on = value === active;
    const b = el("button", "chip" + (on ? " on" : ""), label);
    b.type = "button";
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.onclick = () => pick(value);
    host.appendChild(b);
  }
}

function renderMenu() {
  const open = menu.chat && menu.chat.id ? menu.chat : null;
  $("title").textContent = open ? open.title || "Чат" : "Новый чат";
  $("title").title = open ? open.title || "" : "";

  const chats = $("chats");
  chats.replaceChildren();
  if (!menu.chats.length) chats.appendChild(el("p", "muted", "Сохранённых чатов пока нет."));
  for (const c of menu.chats) {
    chats.appendChild(itemRow({
      title: c.title || "Без названия",
      note: whenAgo(c.updatedAt),
      active: !!open && c.id === open.id,
      onPick: () => openChat(c.id),
      onDelete: () => deleteChat(c.id),
    }));
  }

  const projects = $("projects");
  projects.replaceChildren();
  if (!menu.projects.length) projects.appendChild(el("p", "muted", "Недавних проектов нет."));
  for (const p of menu.projects) {
    projects.appendChild(itemRow({
      title: p.name || p.root,
      note: p.root === menu.project ? "открыт" : p.root,
      active: p.root === menu.project,
      onPick: () => openProject(p.root),
    }));
  }

  fillChips($("modes"), MODES, menu.mode, (v) => section({ mode: v }));
  fillChips($("right-tabs"), RIGHT_TABS, menu.rightTab, (v) => section({ right_tab: v }));
  fillChips($("panels"), PANELS, menu.panel, (v) => section({ panel: v }));

  const term = $("terminal-toggle");
  term.textContent = "Терминал в окне: " + (menu.terminal ? "включён" : "выключен");
  term.setAttribute("aria-pressed", menu.terminal ? "true" : "false");
  term.onclick = () => section({ terminal: !menu.terminal });
}

/** Просьба к окну: сервер передаёт её дальше, отказ виден в строке состояния. */
async function ask(path, body, what) {
  let res;
  try { res = await post(path, body); } catch { setStatus("нет связи", ""); return false; }
  if (res.ok) return true;
  setStatus(what + ": не удалось", "");
  setTimeout(refresh, 500);
  return false;
}

async function openChat(id) {
  closeDrawer();
  if (!await ask("/api/chat", { action: "open", id }, "открыть чат")) return;
  setStatus("открываю чат…", "busy");
  setTimeout(refresh, 700);
}

async function newChat() {
  closeDrawer();
  if (!await ask("/api/chat", { action: "new" }, "новый чат")) return;
  setStatus("создаю чат…", "busy");
  setTimeout(refresh, 700);
}

async function deleteChat(id) {
  const found = menu.chats.find((c) => c.id === id);
  const title = found && found.title ? found.title : "этот чат";
  if (!window.confirm("Удалить «" + title + "»? Чат исчезнет и на компьютере.")) return;
  closeDrawer();
  if (!await ask("/api/chat", { action: "delete", id }, "удалить чат")) return;
  setStatus("удаляю чат…", "busy");
  setTimeout(refresh, 700);
}

async function openProject(root) {
  closeDrawer();
  if (!await ask("/api/project", { root }, "открыть проект")) return;
  setStatus("переключаю проект…", "busy");
  setTimeout(refresh, 1600);
}

async function section(patch) {
  // Выбор помечаем сразу: ждать круг «снимок → экран» для кнопки незачем.
  if (patch.mode) menu.mode = patch.mode;
  if (patch.panel) menu.panel = patch.panel;
  if (patch.right_tab) menu.rightTab = patch.right_tab;
  if (typeof patch.terminal === "boolean") menu.terminal = patch.terminal;
  renderMenu();
  if (!await ask("/api/section", patch, "раздел")) return;
  setTimeout(refresh, 800);
}

/* ───────────── Файлы ───────────── */

async function openDir(path) {
  $("view").hidden = true; $("list").hidden = false;
  $("path").textContent = "/" + path;
  const res = await get("/api/files?path=" + encodeURIComponent(path));
  const list = $("list");
  list.replaceChildren();
  if (!res.ok) { list.appendChild(el("div", "tool", res.status === 403 ? "Доступ к файлам выключен на компьютере." : "Не удалось открыть.")); return; }
  if (path) {
    const up = el("button", "", "← Вверх");
    up.type = "button";
    up.onclick = () => openDir(path.split("/").slice(0, -1).join("/"));
    list.appendChild(up);
  }
  for (const item of await res.json()) {
    const full = path ? path + "/" + item.name : item.name;
    const b = el("button", "", item.name);
    b.type = "button";
    b.onclick = () => (item.dir ? openDir(full) : openFile(full));
    list.appendChild(b);
  }
}

async function openFile(path) {
  const res = await get("/api/file?path=" + encodeURIComponent(path));
  $("path").textContent = "/" + path;
  $("list").hidden = true; $("view").hidden = false;
  $("view").textContent = res.ok ? await res.text() : "Не показывается: " + (await res.text());
}

/* ───────────── Доступ и состояние ───────────── */

const loadAccessState = { hasFiles: false, hasTerm: false };

async function loadAccess() {
  const res = await get("/api/access");
  if (!res.ok) return;
  const a = await res.json();
  loadAccessState.hasFiles = !!a.files;
  loadAccessState.hasTerm = !!a.terminal;
  $("tab-files").hidden = !a.files;
  $("tab-term").hidden = !a.terminal;
  // Выключенный на компьютере раздел не оставляем открытым на экране.
  if (!a.files && !$("files").hidden) openTab("chat");
  if (!a.terminal && !$("term").hidden) openTab("chat");
}

function setStatus(text, mode) {
  const s = $("status");
  $("status-text").textContent = text;
  s.classList.toggle("online", mode === "online");
  s.classList.toggle("busy", mode === "busy");
}

function show(which) {
  $("login").hidden = which !== "login";
  $("chat").hidden = which !== "chat";
  $("logout").hidden = which !== "chat";
  if (which !== "chat") { $("files").hidden = true; $("term").hidden = true; }
  closeDrawer();
}

function scroll() {
  const log = $("log");
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 160;
  if (nearBottom) { log.scrollTop = log.scrollHeight; }
}

function msgBox(role, text, opts) {
  const kind = opts && opts.error ? "error" : role === "user" ? "user" : role === "assistant" ? "assistant" : "system";
  const box = el("div", "msg msg-" + kind);
  const bubble = el("div", "bubble", text || "");
  box.append(bubble);
  return { box, bubble };
}

/* ───────────── Иконки и копирование ───────────── */

const SVG_NS = "http://www.w3.org/2000/svg";
function svgIcon(d, viewBox) {
  const s = document.createElementNS(SVG_NS, "svg");
  s.setAttribute("viewBox", viewBox || "0 0 24 24");
  s.setAttribute("width", "17");
  s.setAttribute("height", "17");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG_NS, "path");
  p.setAttribute("d", d);
  p.setAttribute("fill", "none");
  p.setAttribute("stroke", "currentColor");
  p.setAttribute("stroke-width", "1.8");
  p.setAttribute("stroke-linecap", "round");
  p.setAttribute("stroke-linejoin", "round");
  s.appendChild(p);
  return s;
}

function copyIcon() {
  // Два листа (lucide «copy»): передний лист и контур заднего — так значок читается как копия.
  const s = document.createElementNS(SVG_NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("width", "17");
  s.setAttribute("height", "17");
  s.setAttribute("aria-hidden", "true");
  for (const r of [s]) { r.setAttribute("fill", "none"); r.setAttribute("stroke", "currentColor"); r.setAttribute("stroke-width", "1.8"); r.setAttribute("stroke-linecap", "round"); r.setAttribute("stroke-linejoin", "round"); }
  const front = document.createElementNS(SVG_NS, "rect");
  front.setAttribute("x", "8");
  front.setAttribute("y", "8");
  front.setAttribute("width", "13");
  front.setAttribute("height", "13");
  front.setAttribute("rx", "2.5");
  front.setAttribute("fill", "none");
  front.setAttribute("stroke", "currentColor");
  front.setAttribute("stroke-width", "1.8");
  const back = document.createElementNS(SVG_NS, "path");
  back.setAttribute("d", "M5 16a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2");
  back.setAttribute("fill", "none");
  back.setAttribute("stroke", "currentColor");
  back.setAttribute("stroke-width", "1.8");
  back.setAttribute("stroke-linecap", "round");
  s.append(back, front);
  return s;
}

function checkIcon() {
  return svgIcon("M5 12.5l4.5 4.5L19 7.5");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
}

function addCopyAction(box, text) {
  if (!text || !String(text).trim()) return;
  const row = el("div", "msg-actions");
  const b = document.createElement("button");
  b.type = "button";
  b.setAttribute("aria-label", "Скопировать ответ");
  b.title = "Скопировать";
  b.appendChild(copyIcon());
  b.onclick = async () => {
    const ok = await copyText(String(text));
    if (!ok) return;
    b.classList.add("copied");
    b.replaceChildren(checkIcon());
    setTimeout(() => { b.classList.remove("copied"); b.replaceChildren(copyIcon()); }, 1600);
  };
  row.appendChild(b);
  box.appendChild(row);
}

/* ───────────── Чат ───────────── */

function renderMessages(messages) {
  const log = $("log");
  log.replaceChildren();
  live = null;
  liveId = null;
  if (!messages || !messages.length) {
    const empty = el("div", "empty-hint");
    empty.appendChild(el("strong", "", "Чем помочь?"));
    empty.appendChild(document.createTextNode("Напишите сообщение ниже — ответ агента появится здесь."));
    log.appendChild(empty);
    return;
  }
  for (const m of messages) {
    for (const t of m.tools || []) log.appendChild(el("div", "tool", `${t.tool} · ${t.status}`));
    const pending = m.role === "assistant" && m.pending;
    const isError = m.role === "assistant" && m.error;
    const { box, bubble } = msgBox(m.role, m.content || (pending ? "…" : ""), isError ? { error: true } : {});
    log.appendChild(box);
    // Пузырь, в который продолжает писать стрим, — тот самый мировой live.
    if (pending) { live = bubble; liveId = m.id; box.classList.add("pending"); }
    else if (!isError && m.role === "assistant" && m.content) addCopyAction(box, m.content);
  }
  const nb = log.scrollHeight;
  log.scrollTop = nb;
}

async function refresh() {
  const res = await fetch("/api/state");
  if (res.status === 401) return false;
  const data = await res.json();
  // Если стрим уже пишет в live-пузырь, снимок мог отставать: короткий троттлинг источника.
  lastRefresh = Date.now();
  if (data && data.chat && Array.isArray(data.chats)) {
    menu.chat = { id: data.chat.id || null, title: String(data.chat.title || "") };
    menu.chats = data.chats.filter((c) => c && typeof c.id === "string").map((c) => ({ id: c.id, title: String(c.title || ""), updatedAt: Number(c.updatedAt) || 0 }));
    menu.projects = Array.isArray(data.projects) ? data.projects.filter((p) => p && typeof p.root === "string").map((p) => ({ root: p.root, name: String(p.name || "") })) : [];
    menu.project = typeof data.project === "string" ? data.project : "";
    menu.mode = typeof data.mode === "string" ? data.mode : "";
    menu.panel = typeof data.panel === "string" ? data.panel : "";
    menu.rightTab = typeof data.rightTab === "string" ? data.rightTab : "";
    menu.terminal = !!data.terminal;
    renderMenu();
  }
  renderMessages(data.messages);
  setStatus(data.streaming ? "агент работает" : "готов", data.streaming ? "busy" : "online");
  $("stop").hidden = !data.streaming;
  return true;
}

function card(title, detail) {
  const box = el("div", "card");
  box.appendChild(el("strong", "", title));
  if (detail) {
    const pre = el("pre", "", detail);
    box.appendChild(pre);
  }
  $("cards").appendChild(box);
  return box;
}

function onEvent(type, d) {
  if (!d || typeof d !== "object") return;
  if (type === "ai-chunk") {
    const text = typeof d.text === "string" ? d.text : "";
    if (!text) return;
    // Новое сообщение стрима (другой id) — новый пузырь; тот же id — дописываем.
    if (!live || (d.id && liveId && d.id !== liveId)) {
      const made = msgBox("assistant", "");
      $("log").appendChild(made.box);
      live = made.bubble;
      liveId = d.id || null;
    }
    if (live.textContent === "…") live.textContent = "";
    live.textContent += text;
    live.closest(".msg")?.classList.remove("pending");
    scroll();
  } else if (type === "ai-tool" && d.status && d.status !== "running") {
    $("log").appendChild(el("div", "tool", `${d.tool || "инструмент"} · ${d.status}`));
    scroll();
  } else if (type === "ai-done" || type === "ai-error") {
    const wasLive = live;
    live = null; liveId = null;
    if (type === "ai-error") {
      const made = msgBox("assistant", "Ошибка: " + String(d.message || "неизвестная ошибка").slice(0, 500), { error: true });
      $("log").appendChild(made.box);
    }
    setStatus(wasLive ? "готово" : "готов", "online");
    $("stop").hidden = true;
    // Снимок с компьютера уже содержит финальный текст: перечитываем его (с троттлингом).
    if (Date.now() - lastRefresh > 600) setTimeout(refresh, 700);
  } else if (type === "ai-permission") {
    const box = card("Агент просит разрешение: " + (d.tool || ""), String(d.args || "").slice(0, 1500));
    const row = el("div", "row");
    const done = (allow) => { post("/api/permission", { request_id: d.request_id, allow }); box.remove(); };
    const yes = el("button", "primary", "Разрешить"); yes.type = "button"; yes.onclick = () => done(true);
    const no = el("button", "danger", "Отклонить"); no.type = "button"; no.onclick = () => done(false);
    row.append(yes, no); box.appendChild(row);
    box.scrollIntoView({ block: "nearest" });
  } else if (type === "ai-question") {
    const box = card("Вопрос агента", "");
    const answers = [];
    (d.questions || []).forEach((q, i) => {
      const wrap = el("div", "q");
      wrap.appendChild(el("p", "", q.question || ""));
      const input = el("input");
      input.maxLength = 1000;
      input.placeholder = "Ответ";
      const row = el("div", "row");
      for (const o of q.options || []) {
        const b = el("button", "", o.label);
        b.type = "button";
        b.onclick = () => { input.value = o.label; };
        row.appendChild(b);
      }
      wrap.append(row, input);
      answers.push(() => ({ questionId: "q" + (i + 1), answer: input.value.slice(0, 1000) }));
      box.appendChild(wrap);
    });
    const send = el("button", "primary", "Ответить"); send.type = "button";
    send.onclick = () => { post("/api/answer", { request_id: d.request_id, answers: answers.map((f) => f()) }); box.remove(); };
    box.appendChild(send);
    box.scrollIntoView({ block: "nearest" });
  }
}

function connect() {
  if (source) source.close();
  source = new EventSource("/api/events");
  source.onmessage = (e) => { try { const m = JSON.parse(e.data); onEvent(m.t, m.d); } catch { /* пропуск */ } };
  source.onerror = () => setStatus("связь потеряна, переподключаюсь…", "");
  source.onopen = () => { setStatus("подключено", "online"); loadAccess(); refresh(); };
}

async function start() {
  const code = location.hash.slice(1);
  if (await refresh()) { show("chat"); connect(); return; }
  if (!code) { $("login-text").textContent = "Откройте ссылку из AIDE на компьютере (Настройки → Удалённое управление)."; show("login"); return; }
  $("login-text").textContent = "Подтвердите подключение в окне на компьютере…";
  show("login");
  const res = await post("/api/pair", { code });
  history.replaceState(null, "", location.pathname);
  if (res.ok) { show("chat"); await refresh(); connect(); return; }
  const why = { 403: "Подключение отклонено или код не подошёл.", 423: "Слишком много попыток: выдайте новый код на компьютере.", 429: "Слишком часто, подождите минуту." };
  $("login-text").textContent = why[res.status] || "Не удалось подключиться.";
}

/* ───────────── Ввод и обработчики ───────────── */

const inputEl = $("input");
const sendEl = $("send");
function syncComposer() {
  inputEl.style.height = "auto";
  inputEl.style.height = Math.min(inputEl.scrollHeight, 160) + "px";
  sendEl.disabled = !inputEl.value.trim();
}
inputEl.addEventListener("input", syncComposer);
syncComposer();

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = inputEl.value.trim();
  if (!text) return;
  inputEl.value = "";
  syncComposer();
  const made = msgBox("user", text);
  $("log").appendChild(made.box);
  scroll();
  await post("/api/send", { text });
  setTimeout(refresh, 1200);
});

document.querySelectorAll("#pane-nav button").forEach((b) => b.addEventListener("click", () => openTab(b.dataset.tab)));
$("menu").addEventListener("click", openDrawer);
$("drawer-close").addEventListener("click", closeDrawer);
$("scrim").addEventListener("click", closeDrawer);
$("new-chat").addEventListener("click", newChat);
$("new-chat-2").addEventListener("click", newChat);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("drawer").hidden) closeDrawer();
});

$("run").addEventListener("submit", async (e) => {
  e.preventDefault();
  const command = $("cmd").value.trim();
  if (!command) return;
  $("cmd").value = "";
  $("out").textContent += "> " + command + "\n";
  const res = await post("/api/run", { command });
  $("out").textContent += (res.ok ? await res.text() : res.status === 403 ? "Терминал выключен на компьютере." : "Не выполнено (" + res.status + ").") + "\n";
  $("out").scrollTop = $("out").scrollHeight;
});
setInterval(() => { if (!$("chat").hidden || !$("files").hidden || !$("term").hidden) loadAccess(); }, 15000);
$("stop").addEventListener("click", () => post("/api/stop"));
$("logout").addEventListener("click", async () => {
  await post("/api/logout");
  if (source) source.close();
  source = null;
  show("login");
  $("login-text").textContent = "Сессия завершена. Откройте новую ссылку из AIDE на компьютере.";
});
start();
