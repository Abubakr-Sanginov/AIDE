// AIDE: a small Debug Adapter (DAP over stdio) for Node.js programs.
// It starts `node --inspect-brk=127.0.0.1:0 <program>` and translates DAP requests into the
// Chrome DevTools Protocol of Node's built-in inspector (a WebSocket on the loopback interface).
// Only Node built-ins are used (global WebSocket: Node 22+). Started by AIDE (dap.rs) on an explicit
// Run/Debug action only.
"use strict";

const { spawn } = require("node:child_process");
const { pathToFileURL, fileURLToPath } = require("node:url");

if (typeof WebSocket === "undefined") {
  process.stderr.write("AIDE debugger needs Node.js 22 or newer (global WebSocket)\n");
  process.exit(2);
}

// ───────── DAP framing (Content-Length) ─────────
let inbuf = Buffer.alloc(0);
let seq = 1;
function send(msg) {
  const body = Buffer.from(JSON.stringify({ seq: seq++, ...msg }), "utf8");
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}
const respond = (req, body) => send({ type: "response", request_seq: req.seq, success: true, command: req.command, body: body || {} });
const fail = (req, message) => send({ type: "response", request_seq: req.seq, success: false, command: req.command, message });
const event = (name, body) => send({ type: "event", event: name, body: body || {} });

process.stdin.on("data", (chunk) => {
  inbuf = Buffer.concat([inbuf, chunk]);
  for (;;) {
    const sep = inbuf.indexOf("\r\n\r\n");
    if (sep < 0) return;
    const m = /Content-Length:\s*(\d+)/i.exec(inbuf.subarray(0, sep).toString("ascii"));
    if (!m) { inbuf = inbuf.subarray(sep + 4); continue; }
    const len = Number(m[1]);
    if (inbuf.length < sep + 4 + len) return;
    const body = inbuf.subarray(sep + 4, sep + 4 + len).toString("utf8");
    inbuf = inbuf.subarray(sep + 4 + len);
    let req;
    try { req = JSON.parse(body); } catch { continue; }
    if (req.type === "request") handle(req).catch((e) => fail(req, String((e && e.message) || e)));
  }
});
process.stdin.on("end", () => shutdown(0));

// ───────── CDP over WebSocket ─────────
let ws = null;
let cdpId = 1;
const cdpPending = new Map();
function cdp(method, params) {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== 1) return reject(new Error("debuggee is not connected"));
    const id = cdpId++;
    cdpPending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}

// ───────── state ─────────
let child = null;
let stopOnEntry = false;
let paused = null; // { callFrames, reason }
let terminated = false;
const scripts = new Map(); // scriptId -> url
const bpIds = new Map(); // source path -> [breakpointId]
let nextRef = 1;
const refs = new Map(); // variablesReference -> { objectId }

function scriptPath(url) {
  if (!url) return undefined;
  if (url.startsWith("file://")) { try { return fileURLToPath(url); } catch { return undefined; } }
  return undefined;
}

function onPaused(p) {
  paused = { callFrames: p.callFrames, reason: p.reason, hit: p.hitBreakpoints || [] };
  refs.clear();
  const atEntry = p.reason === "Break on start" || (p.reason === "other" && !paused.hit.length && !firstResumeDone);
  if (atEntry && !firstResumeDone) {
    firstResumeDone = true;
    if (!stopOnEntry) { paused = null; void cdp("Debugger.resume").catch(() => {}); return; }
    return event("stopped", { reason: "entry", threadId: 1, allThreadsStopped: true });
  }
  firstResumeDone = true;
  let reason = "pause";
  if (paused.hit.length) reason = "breakpoint";
  else if (p.reason === "exception" || p.reason === "promiseRejection") reason = "exception";
  else if (stepping) reason = "step";
  stepping = false;
  event("stopped", { reason, threadId: 1, allThreadsStopped: true, text: p.data && p.data.description });
}
let firstResumeDone = false;
let stepping = false;

function onCdp(msg) {
  if (msg.id !== undefined) {
    const p = cdpPending.get(msg.id);
    if (!p) return;
    cdpPending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result || {});
    return;
  }
  switch (msg.method) {
    case "Debugger.scriptParsed": scripts.set(msg.params.scriptId, msg.params.url); break;
    case "Debugger.paused": onPaused(msg.params); break;
    case "Debugger.resumed": paused = null; refs.clear(); break;
    // Node keeps a debugged process alive after the program ended ("Waiting for the debugger to disconnect"):
    // that is the end of the program for us.
    case "NodeRuntime.waitingForDisconnect": finish(); break;
    default: break;
  }
}

function waitForInspectorUrl(proc) {
  return new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("node did not start the inspector in time")), 15000);
    proc.stderr.on("data", (d) => {
      const s = d.toString();
      buf += s;
      const m = /Debugger listening on (ws:\/\/[^\s]+)/.exec(buf);
      if (m) { clearTimeout(timer); resolve(m[1]); }
      // Only the diagnostics node prints itself are hidden; everything else is the program's stderr.
      const text = s.split(/\r?\n/).filter((l) => l && !/^Debugger listening on|^For help, see:|^Debugger attached|^Waiting for the debugger/.test(l)).join("\n");
      if (text) event("output", { category: "stderr", output: text + "\n" });
    });
    proc.on("error", (e) => { clearTimeout(timer); reject(e); });
    proc.on("exit", () => { clearTimeout(timer); reject(new Error("node exited before the inspector started")); });
  });
}

async function launch(args) {
  const program = args.program;
  if (typeof program !== "string" || !program) throw new Error("launch: program is required");
  stopOnEntry = !!args.stopOnEntry;
  const extra = Array.isArray(args.args) ? args.args.map(String) : [];
  const nodeArgs = ["--inspect-brk=127.0.0.1:0", program, ...extra];
  child = spawn(process.execPath, nodeArgs, { cwd: args.cwd || process.cwd(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: false });
  child.stdout.on("data", (d) => event("output", { category: "stdout", output: d.toString() }));
  const url = await waitForInspectorUrl(child);
  child.on("exit", (code) => finish(code));
  await new Promise((resolve, reject) => {
    ws = new WebSocket(url);
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("cannot connect to the Node inspector"));
    ws.onmessage = (e) => { try { onCdp(JSON.parse(e.data)); } catch { /* ignore */ } };
    ws.onclose = () => { ws = null; };
  });
  await cdp("NodeRuntime.notifyWhenWaitingForDisconnect", { enabled: true }).catch(() => {});
  await cdp("Runtime.enable");
  await cdp("Debugger.enable");
}

function finish(code) {
  if (terminated) return;
  terminated = true;
  paused = null;
  event("exited", { exitCode: code == null ? (child && child.exitCode) || 0 : code });
  event("terminated");
  try { if (child && child.exitCode === null) child.kill(); } catch { /* ignore */ }
}

function variablesFrom(props, kind) {
  return props
    .filter((p) => p.value || p.get)
    .map((p) => {
      const v = p.value || {};
      const o = { name: String(p.name), value: describe(v, p), variablesReference: 0, type: v.subtype || v.type };
      if (v.objectId && (v.type === "object" || v.type === "function") && v.subtype !== "null") {
        o.variablesReference = nextRef;
        refs.set(nextRef++, { objectId: v.objectId });
      }
      return o;
    });
}
function describe(v, p) {
  if (!v || (v.type === undefined && p && p.get)) return "(getter)";
  if (v.type === "string") return JSON.stringify(v.value);
  if (v.type === "undefined") return "undefined";
  if (v.subtype === "null") return "null";
  if ("value" in v && v.type !== "object") return String(v.value);
  if (v.unserializableValue) return v.unserializableValue;
  return v.description || v.className || v.type;
}

const THIS_REQUESTS = {
  async initialize(req) {
    respond(req, { supportsConfigurationDoneRequest: true, supportsEvaluateForHovers: true });
  },
  async launch(req) {
    await launch(req.arguments || {});
    respond(req);
    event("initialized");
  },
  async setBreakpoints(req) {
    const a = req.arguments || {};
    const path = a.source && a.source.path;
    if (!path) return respond(req, { breakpoints: [] });
    const old = bpIds.get(path) || [];
    if (ws) await Promise.all(old.map((id) => cdp("Debugger.removeBreakpoint", { breakpointId: id }).catch(() => {})));
    const url = pathToFileURL(path).href;
    const lines = (a.breakpoints || []).map((b) => b.line);
    const ids = [];
    const out = [];
    for (const line of lines) {
      try {
        const r = await cdp("Debugger.setBreakpointByUrl", { lineNumber: line - 1, url });
        ids.push(r.breakpointId);
        out.push({ verified: true, line });
      } catch (e) {
        out.push({ verified: false, line, message: String(e.message) });
      }
    }
    bpIds.set(path, ids);
    respond(req, { breakpoints: out });
  },
  async setExceptionBreakpoints(req) { respond(req); },
  async configurationDone(req) {
    respond(req);
    await cdp("Runtime.runIfWaitingForDebugger");
  },
  async threads(req) { respond(req, { threads: [{ id: 1, name: "main" }] }); },
  async continue(req) { await cdp("Debugger.resume"); respond(req, { allThreadsContinued: true }); },
  async next(req) { stepping = true; await cdp("Debugger.stepOver"); respond(req); },
  async stepIn(req) { stepping = true; await cdp("Debugger.stepInto"); respond(req); },
  async stepOut(req) { stepping = true; await cdp("Debugger.stepOut"); respond(req); },
  async pause(req) { await cdp("Debugger.pause"); respond(req); },
  async stackTrace(req) {
    const frames = (paused ? paused.callFrames : []).map((f, i) => {
      const url = (f.url) || scripts.get(f.location.scriptId) || "";
      const path = scriptPath(url);
      const name = f.functionName || "(anonymous)";
      const src = path ? { name: path.split(/[\\/]/).pop(), path } : { name: url || "(internal)" };
      return { id: i, name, source: src, line: f.location.lineNumber + 1, column: (f.location.columnNumber || 0) + 1 };
    });
    respond(req, { stackFrames: frames, totalFrames: frames.length });
  },
  async scopes(req) {
    const f = paused && paused.callFrames[req.arguments.frameId];
    if (!f) return respond(req, { scopes: [] });
    const out = [];
    for (const s of f.scopeChain) {
      if (s.type === "global") continue;
      const ref = nextRef++;
      refs.set(ref, { objectId: s.object.objectId });
      const label = s.type === "local" ? "Local" : s.type === "closure" ? "Closure" : s.type === "block" ? "Block" : s.type === "script" ? "Script" : s.type === "module" ? "Module" : s.type;
      out.push({ name: s.name ? `${label}: ${s.name}` : label, variablesReference: ref, expensive: false });
    }
    respond(req, { scopes: out });
  },
  async variables(req) {
    const r = refs.get(req.arguments.variablesReference);
    if (!r) return respond(req, { variables: [] });
    const res = await cdp("Runtime.getProperties", { objectId: r.objectId, ownProperties: true, generatePreview: false });
    const vars = variablesFrom(res.result || []);
    if (vars.length > 300) vars.length = 300;
    respond(req, { variables: vars });
  },
  async evaluate(req) {
    const a = req.arguments || {};
    const expr = String(a.expression || "");
    let res;
    const f = paused && a.frameId !== undefined ? paused.callFrames[a.frameId] : null;
    if (f) res = await cdp("Debugger.evaluateOnCallFrame", { callFrameId: f.callFrameId, expression: expr, silent: a.context === "hover", generatePreview: false });
    else res = await cdp("Runtime.evaluate", { expression: expr, silent: a.context === "hover" });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error((d.exception && d.exception.description) || d.text || "evaluation failed");
    }
    const v = res.result || {};
    let ref = 0;
    if (v.objectId && (v.type === "object" || v.type === "function") && v.subtype !== "null") { ref = nextRef++; refs.set(ref, { objectId: v.objectId }); }
    respond(req, { result: describe(v), variablesReference: ref, type: v.subtype || v.type });
  },
  async terminate(req) { respond(req); shutdown(0); },
  async disconnect(req) { respond(req); shutdown(0); },
};

async function handle(req) {
  const fn = THIS_REQUESTS[req.command];
  if (!fn) return fail(req, `unsupported request: ${req.command}`);
  await fn(req);
}

function shutdown(code) {
  terminated = true;
  try { if (ws) ws.close(); } catch { /* ignore */ }
  try { if (child && child.exitCode === null) child.kill(); } catch { /* ignore */ }
  setTimeout(() => process.exit(code), 50);
}
process.on("uncaughtException", (e) => { process.stderr.write(`adapter error: ${e && e.stack || e}\n`); shutdown(1); });
