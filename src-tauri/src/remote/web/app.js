"use strict";
// Удалённый экран AIDE. Весь текст из чата выводится через textContent: ничего не вставляется как разметка.
const $ = (id) => document.getElementById(id);
const post = (path, body) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-aide-remote": "1" }, body: JSON.stringify(body || {}) });
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

let live = null; // пузырь ответа, который сейчас пишется
let source = null;

const get = (path) => fetch(path, { headers: { "x-aide-remote": "1" } });
const panes = { chat: "chat", files: "files", term: "term" };
function openTab(name) {
  for (const key of Object.keys(panes)) $(panes[key]).hidden = key !== name;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  if (name === "files" && !$("list").childElementCount) openDir("");
}
async function openDir(path) {
  $("view").hidden = true; $("list").hidden = false;
  $("path").textContent = "/" + path;
  const res = await get("/api/files?path=" + encodeURIComponent(path));
  const list = $("list");
  list.replaceChildren();
  if (!res.ok) { list.appendChild(el("div", "tool", res.status === 403 ? "Доступ к файлам выключен на компьютере." : "Не удалось открыть.")); return; }
  if (path) { const up = el("button", "", ".."); up.type = "button"; up.onclick = () => openDir(path.split("/").slice(0, -1).join("/")); list.appendChild(up); }
  for (const item of await res.json()) {
    const full = path ? path + "/" + item.name : item.name;
    const b = el("button", "", (item.dir ? "📁 " : "") + item.name); b.type = "button";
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
async function loadAccess() {
  const res = await get("/api/access");
  if (!res.ok) return;
  const a = await res.json();
  $("tab-files").hidden = !a.files;
  $("tab-term").hidden = !a.terminal;
  $("tabs").hidden = !(a.files || a.terminal);
}
function setStatus(text) { $("status").textContent = text; }
function show(which) {
  $("login").hidden = which !== "login";
  $("chat").hidden = which !== "chat";
  $("logout").hidden = which !== "chat";
  if (which !== "chat") { $("tabs").hidden = true; $("files").hidden = true; $("term").hidden = true; }
}
function scroll() { const log = $("log"); log.scrollTop = log.scrollHeight; }

function renderMessages(messages) {
  const log = $("log");
  log.replaceChildren();
  live = null;
  for (const m of messages || []) {
    const box = el("div", "msg " + (m.role === "user" ? "user" : "assistant"));
    for (const t of m.tools || []) log.appendChild(el("div", "tool", `${t.tool} · ${t.status}`));
    box.textContent = m.content || "";
    if (m.role === "assistant" && !m.content && m.pending) { box.textContent = "…"; live = box; }
    log.appendChild(box);
  }
  scroll();
}

async function refresh() {
  const res = await fetch("/api/state");
  if (res.status === 401) return false;
  const data = await res.json();
  renderMessages(data.messages);
  setStatus(data.streaming ? "агент работает" : "готов");
  $("stop").hidden = !data.streaming;
  return true;
}

function card(title, detail) {
  const box = el("div", "card");
  box.appendChild(el("strong", "", title));
  if (detail) box.appendChild(el("pre", "", detail));
  $("cards").appendChild(box);
  return box;
}

function onEvent(type, d) {
  if (type === "ai-chunk") {
    if (!live) { live = el("div", "msg assistant"); $("log").appendChild(live); }
    if (live.textContent === "…") live.textContent = "";
    live.textContent += d.text;
    scroll();
  } else if (type === "ai-tool" && d.status !== "running") {
    $("log").appendChild(el("div", "tool", `${d.tool} · ${d.status}`));
  } else if (type === "ai-done" || type === "ai-error") {
    live = null;
    if (type === "ai-error") $("log").appendChild(el("div", "msg assistant", "Ошибка: " + String(d.message || "").slice(0, 300)));
    setTimeout(refresh, 900);
  } else if (type === "ai-permission") {
    const box = card("Агент просит разрешение: " + d.tool, String(d.args || "").slice(0, 1500));
    const row = el("div", "row");
    const done = (allow) => { post("/api/permission", { request_id: d.request_id, allow }); box.remove(); };
    const yes = el("button", "primary", "Разрешить"); yes.type = "button"; yes.onclick = () => done(true);
    const no = el("button", "danger", "Отклонить"); no.type = "button"; no.onclick = () => done(false);
    row.append(yes, no); box.appendChild(row);
  } else if (type === "ai-question") {
    const box = card("Вопрос агента", "");
    const answers = [];
    (d.questions || []).forEach((q, i) => {
      box.appendChild(el("div", "", q.question));
      const input = el("input"); input.maxLength = 1000; input.placeholder = "Ответ";
      const row = el("div", "row");
      for (const o of q.options || []) {
        const b = el("button", "", o.label); b.type = "button"; b.onclick = () => { input.value = o.label; };
        row.appendChild(b);
      }
      box.append(row, input);
      answers.push(() => ({ questionId: "q" + (i + 1), answer: input.value.slice(0, 1000) }));
    });
    const send = el("button", "primary", "Ответить"); send.type = "button";
    send.onclick = () => { post("/api/answer", { request_id: d.request_id, answers: answers.map((f) => f()) }); box.remove(); };
    box.appendChild(send);
  }
}

function connect() {
  if (source) source.close();
  source = new EventSource("/api/events");
  source.onmessage = (e) => { try { const m = JSON.parse(e.data); onEvent(m.t, m.d); } catch { /* пропуск */ } };
  source.onerror = () => setStatus("связь потеряна, переподключаюсь…");
  source.onopen = () => { setStatus("подключено"); loadAccess(); };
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

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("input").value.trim();
  if (!text) return;
  $("input").value = "";
  $("log").appendChild(el("div", "msg user", text));
  scroll();
  await post("/api/send", { text });
});
document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => openTab(b.dataset.tab)));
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
$("logout").addEventListener("click", async () => { await post("/api/logout"); if (source) source.close(); show("login"); $("login-text").textContent = "Вы вышли."; });

start().catch(() => { $("login-text").textContent = "Нет связи с AIDE."; show("login"); });
