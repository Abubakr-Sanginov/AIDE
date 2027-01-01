// DEV-ONLY: lets the UI render in a plain browser (no Tauri) with a fake project.
// It also records Tauri event listeners so tests can emit backend events
// (window.__aideEmit) and see every invoked command (window.__aideCalls).
const ROOT = "D:/Projects/AIDE";
const dirs: Record<string, [string, boolean][]> = {
  [ROOT]: [
    [".sharrowkin", true], ["public", true], ["src", true], ["src-tauri", true],
    [".gitignore", false], ["AGENTS.md", false], ["index.html", false],
    ["package-lock.json", false], ["package.json", false], ["project-page.html", false],
    ["README.md", false], ["tsconfig.json", false], ["tsconfig.node.json", false], ["vite.config.ts", false],
  ],
  [`${ROOT}/src`]: [["app", true], ["shell", true], ["main.tsx", false], ["vite-env.d.ts", false]],
};
const code = `import { useEffect } from "react";\n\nexport default function App() {\n  useEffect(() => {\n    console.log("hello");\n  }, []);\n  return <div className="shell">AIDE</div>;\n}\n`;

/** Fake project texts for search_project / replace_project in the browser build. */
const searchFiles: Record<string, string> = {
  "README.md": "# AIDE\n\nOld note: старый поиск и старая замена.\nЕщё старая строка.\n",
  "src/app/App.tsx": "const old = 1;\nconsole.log(old);\n",
};
const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c);
/** Совпадения запроса в строке (упрощённо — индексы JS-строки). */
function mockMatches(line: string, query: string, caseSensitive: boolean, wholeWord: boolean): [number, number][] {
  const hay = caseSensitive ? line : line.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const out: [number, number][] = [];
  if (!needle) return out;
  let from = 0;
  for (;;) {
    const pos = hay.indexOf(needle, from);
    if (pos === -1) break;
    const end = pos + needle.length;
    const ok = !wholeWord || (!isWordChar(line[pos - 1]) && !isWordChar(line[end]));
    if (ok) out.push([pos, end]);
    from = end;
  }
  return out;
}

const gitFiles: { path: string; orig_path: string | null; index: string; worktree: string }[] = [
  { path: "src/app/App.tsx", orig_path: null, index: " ", worktree: "M" },
  { path: "README.md", orig_path: null, index: "M", worktree: " " },
  { path: "notes.txt", orig_path: null, index: "?", worktree: "?" },
];

const gitBranchesMock: { name: string; current: boolean }[] = [
  { name: "main", current: true },
  { name: "feature/gutter", current: false },
  { name: "fix/diff-hunks", current: false },
];
const gitStashesMock: { index: number; message: string }[] = [{ index: 0, message: "wip: правки по кускам" }];

/** Правдоподобный diff файла: две правки, чтобы было что индексировать по кускам. */
const mockUnified = (path: string) =>
  [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1,4 +1,5 @@",
    ' import { useEffect } from "react";',
    "+// новая строка",
    " ",
    " export default function App() {",
    "-  const unused = 1;",
    "+  const value = 1;",
    '   return <div className="shell">AIDE</div>;',
    "",
  ].join("\n");

if (!("__TAURI_INTERNALS__" in window)) {
  localStorage.setItem("aide.workspaceRoot", ROOT);
  let cb = 1;
  const callbacks: Record<number, (e: unknown) => void> = {};
  const listeners: Record<string, number[]> = {};
  const w = window as unknown as Record<string, unknown>;
  w.__aideCalls = [] as string[];
  w.__aideEmit = (event: string, payload: unknown) => {
    for (const h of listeners[event] ?? []) callbacks[h]?.({ event, id: 0, payload });
  };
  w.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: (fn: (e: unknown) => void) => {
      const id = cb++;
      callbacks[id] = fn;
      return id;
    },
    unregisterCallback: (id: number) => {
      delete callbacks[id];
    },
    invoke: async (cmd: string, args: Record<string, string>) => {
      (w.__aideCalls as string[]).push(cmd);
      if (cmd === "list_dir") {
        // joinPath() склеивает через обратный слеш, а ключи dirs — через прямой: выравниваем.
        const key = args.path.replace(/\\/g, "/");
        return (dirs[key] ?? []).map(([name, is_dir]) => ({ name, path: `${key}/${name}`, is_dir }));
      }
      if (cmd === "search_project") {
        const { query, caseSensitive, wholeWord } = args as unknown as { query: string; caseSensitive: boolean; wholeWord: boolean };
        const q = query.trim();
        const out: { path: string; line: number; column: number; text: string }[] = [];
        if (!q) return out;
        for (const [path, text] of Object.entries(searchFiles)) {
          text.split("\n").forEach((raw, i) => {
            for (const [s] of mockMatches(raw, q, caseSensitive, wholeWord)) {
              out.push({ path, line: i + 1, column: s + 1, text: raw });
            }
          });
        }
        return out.slice(0, 500);
      }
      if (cmd === "replace_project") {
        const { query, replacement, caseSensitive, wholeWord, apply } = args as unknown as {
          query: string; replacement: string; caseSensitive: boolean; wholeWord: boolean; apply: boolean;
        };
        const q = query.trim();
        let files = 0;
        let matches = 0;
        if (q) {
          for (const [path, text] of Object.entries(searchFiles)) {
            let touched = 0;
            const next = text.split("\n").map((raw) => {
              const ranges = mockMatches(raw, q, caseSensitive, wholeWord);
              touched += ranges.length;
              if (!ranges.length) return raw;
              let out = "";
              let at = 0;
              for (const [s, e] of ranges) {
                out += raw.slice(at, s) + replacement;
                at = e;
              }
              return out + raw.slice(at);
            });
            if (!touched) continue;
            files++;
            matches += touched;
            if (apply) searchFiles[path] = next.join("\n");
          }
        }
        return { files, matches, applied: apply, failed: [] };
      }
      if (cmd === "trash_entries" || cmd === "delete_entries") {
        // Removes the entries from the fake project, as the real commands do on disk.
        const paths = (args as unknown as { paths: string[] }).paths;
        for (const p of paths) {
          const slash = p.lastIndexOf("/");
          const parent = p.slice(0, slash);
          dirs[parent] = (dirs[parent] ?? []).filter(([name]) => name !== p.slice(slash + 1));
        }
        return { done: paths, failed: [] };
      }
      if (cmd === "list_agent_keys") {
        return [
          { id: "~\\.genspark\\config.json|/api_key", file: "~\\.genspark\\config.json", field: "api_key", preview: "gsk-… (308 симв.)", kind: "openai", base_url: null, blocked: null },
          { id: "~\\.genspark\\config.json|/oauth/token", file: "~\\.genspark\\config.json", field: "oauth.token", preview: "sk-a… (60 симв.)", kind: "anthropic", base_url: null, blocked: "Токен подписки Claude: его можно использовать только в Claude Code" },
        ];
      }
      if (cmd === "computer_log_list") {
        const now = Date.now();
        return [
          { ts: now - 5000, tool: "computer_click", summary: "клик left ×1 в (640, 360)", ok: true, note: "" },
          { ts: now - 9000, tool: "computer_type", summary: "ввод текста, 12 симв.", ok: true, note: "" },
          { ts: now - 15000, tool: "computer_click", summary: "клик left ×1 в (2, 2)", ok: false, note: "Левый верхний угол экрана зарезервирован под аварийную остановку" },
        ];
      }
      if (cmd === "computer_log_clear") return null;
      if (cmd === "import_agent_key") return null;
      if (cmd === "qoder_status") return { cli: null, desktop: true, token_saved: false, token_env: false };
      if (cmd === "qoder_set_token" || cmd === "qoder_clear_token") return null;
      if (cmd === "context_breakdown") {
        return { system_prompt: 3_100, tools: 6_400, tools_count: 27, mcp_tools: 4_800, mcp_count: 12, mcp_names: ["mcp__blender__get_scene_info", "mcp__blender__execute_code", "mcp__memory__create_entities"], mcp_instructions: 700, skills: 1_900, skills_count: 8, memory: 2_600, memory_files: [{ name: "AGENTS.md", tokens: 2_300 }, { name: "memory.md", tokens: 300 }] };
      }
      if (cmd === "git_branches") return gitBranchesMock.map((b) => ({ ...b }));
      if (cmd === "list_agent_models") return ["glm-5.3-flash", "glm-5.3", "kimi-k3"];
      if (cmd === "scan_agent_accounts") {
        return [
          { id: "claude-code", name: "Claude Code", known: true, location: "~\\.claude", plan: "Max", account: "al***@mail.com", expires_at: Date.now() + 3600_000, facts: [["Уровень", "default_claude_max_5x"]], signed_in: true },
          { id: "codex", name: "Codex (OpenAI)", known: true, location: "~\\.codex", plan: "Plus", account: "me***@mail.com", expires_at: null, facts: [["Подписка до", "2026-12-01"]], signed_in: true },
          { id: "gemini", name: "Gemini CLI", known: true, location: "~\\.gemini", plan: null, account: null, expires_at: null, facts: [], signed_in: false },
          { id: "found-genspark", name: "Genspark-tool-cli", known: false, location: "~\\.genspark-tool-cli", plan: null, account: null, expires_at: null, facts: [], signed_in: true },
        ];
      }
      if (cmd === "read_file") return code;
      if (cmd === "fetch_site") {
        const { url: rawUrl, html: pasted } = args as unknown as { url: string; html: string | null };
        const url = String(rawUrl);
        if (pasted) return { finalUrl: url, html: pasted, stylesheets: [] };
        if (/blocked\.example/i.test(url)) throw "Сайт не разрешил автоматическую загрузку (ошибка 403). Откройте страницу в браузере, нажмите Ctrl+U, скопируйте исходный код и вставьте его ниже.";
        if (/^https?:\/\/(localhost|127\.|10\.|169\.254)/i.test(url)) throw "Локальные адреса недоступны";
        return {
          finalUrl: url,
          html: '<html lang="en"><head><title>Acme Cloud - Ship faster</title><meta name="description" content="Deploy in seconds."><style>:root{--brand:#635bff;--bg:#0a2540}body{background:#ffffff;color:#0a2540;font-family:"Inter",sans-serif}.hero{background:linear-gradient(135deg,#635bff,#00d4ff);border-radius:24px;box-shadow:0 10px 30px rgba(0,0,0,.2)}.card{border-radius:12px;max-width:1200px}</style></head><body><header><nav><a>Products</a><a>Pricing</a><a>Docs</a></nav></header><section class="hero"><h1>Ship faster</h1><p>Deploy in seconds.</p><button>Get started</button></section><section class="cards"><div class="card"><h3>Fast</h3></div><div class="card"><h3>Safe</h3></div><div class="card"><h3>Simple</h3></div></section><footer><a>Terms</a></footer></body></html>',
          stylesheets: [{ url: url + "/app.css", css: ".btn{background:#635bff;color:#fff;border-radius:8px}.link{color:#635bff}" }],
        };
      }
      if (cmd.endsWith("|listen")) {
        (listeners[args.event] ??= []).push(args.handler as unknown as number);
        return 1;
      }
      if (cmd.endsWith("|unlisten")) return null;
      // Stands in for src-tauri/src/kv_store.rs: a "file" that lives outside localStorage.
      if (cmd === "kv_load") return JSON.parse(sessionStorage.getItem("__aide_kv_file") ?? "{}");
      if (cmd === "kv_save") {
        const file = JSON.parse(sessionStorage.getItem("__aide_kv_file") ?? "{}") as Record<string, string>;
        for (const [k, v] of Object.entries((args as unknown as { changes: Record<string, string | null> }).changes)) {
          if (v === null) delete file[k];
          else file[k] = v;
        }
        sessionStorage.setItem("__aide_kv_file", JSON.stringify(file));
        return null;
      }
      // Dev stand-in for src-tauri/src/extensions.rs: talks to Open VSX directly (CORS is open).
      if (cmd.startsWith("ext_")) {
        const store = JSON.parse(localStorage.getItem("__mock_ext") ?? "{}") as Record<string, string>;
        const API = "https://open-vsx.org/api";
        if (cmd === "ext_search") {
          const a = args as unknown as { query: string; offset: number; category: string | null };
          const q = new URLSearchParams({ query: a.query, size: "20", offset: String(a.offset), sortBy: "downloadCount", ...(a.category ? { category: a.category } : {}) });
          const v = await (await fetch(`${API}/-/search?${q}`)).json();
          return { total: v.totalSize, items: v.extensions.map((e: Record<string, unknown> & { files: { icon?: string } }) => ({ ...e, iconUrl: e.files.icon })) };
        }
        if (cmd === "ext_install") {
          const { namespace, name } = args as unknown as { namespace: string; name: string };
          const meta = await (await fetch(`${API}/${namespace}/${name}`)).json();
          store[`${namespace}.${name}`] = meta.version;
          localStorage.setItem("__mock_ext", JSON.stringify(store));
          return `${namespace}.${name}`;
        }
        if (cmd === "ext_list") return Object.keys(store);
        if (cmd === "ext_remove") {
          delete store[(args as unknown as { id: string }).id];
          localStorage.setItem("__mock_ext", JSON.stringify(store));
          return null;
        }
        if (cmd === "ext_read") {
          const { id, path } = args as unknown as { id: string; path: string };
          const [ns, ...rest] = id.split(".");
          const res = await fetch(`${API}/${ns}/${rest.join(".")}/${store[id]}/file/${path}`);
          if (!res.ok) throw "Файл не найден";
          return await res.text();
        }
      }
      // Dev stand-in for src-tauri/src/git_service.rs: an in-memory repository.
      if (cmd === "tests_detect") {
        // Stand-in for src-tauri/src/test_runner.rs: this project's own npm test.
        return [
          { id: "npm-test-node", label: "npm test", command: "npm test -- --test-name-pattern", filter: true, file: false },
          { id: "vitest", label: "Vitest", command: "npx --no-install vitest run", filter: true, file: true },
        ];
      }
      if (cmd === "tests_run") {
        const args0 = args as unknown as { filter?: string | null; file?: string | null };
        const needle = args0.file ? null : (args0.filter ?? null);
        const output = [
          "✔ a provider key is never shown in the log (4.1203ms)",
          "✔ the plan is read from the tool result (1.0344ms)",
          "✖ a failing case (3.5162ms)",
          "﹣ a skipped case (0.7221ms) # SKIP",
          "ℹ tests 4",
          "ℹ pass 2",
          "ℹ fail 1",
          "ℹ skipped 1",
          "",
          "✖ failing tests:",
          "",
          "test at tests/demo.test.ts:6:1",
          "✖ a failing case (3.5162ms)",
          "  AssertionError [ERR_ASSERTION]: 1 == 2",
          "      at TestContext.<anonymous> (file:///D:/Projects/AIDE/tests/demo.test.ts:7:10)",
          "",
        ].join("\n");
        const trimmed = needle ? output.split("\n").filter((l) => !l.startsWith("✔") || l.includes(needle)).join("\n") : output;
        return { id: "npm-test-node", command: "npm test", ok: false, output: trimmed, duration_ms: 4123 };
      }
      if (cmd === "app_info") {
        return {
          version: "0.7.3",
          changelog: [
            "# AIDE 0.7.3",
            "",
            "## Что нового",
            "",
            "- Панель «Тесты»: дерево по файлам, статусы и переход к падению.",
            "- Полоски изменений Git в редакторе и правка по кускам.",
            "- Отложенные изменения и ветки прямо в панели Git.",
            "- Режим фокуса и «Копировать путь и строку» в палитре.",
            "",
            "## Исправлено",
            "",
            "- Счётчик упавших тестов в значке панели.",
          ].join("\n"),
        };
      }
      if (cmd.startsWith("git_") && cmd !== "git_branch") {
        const a = args as unknown as { path: string; rev: string; paths: string[]; message: string };
        const find = (p: string) => gitFiles.find((f) => f.path === p);
        if (cmd === "git_diff_unified") {
          const { path } = args as unknown as { path: string };
          return mockUnified(path);
        }
        if (cmd === "git_apply_hunk") {
          const { path } = args as unknown as { path: string };
          const f = find(path);
          if (f) Object.assign(f, { index: "M", worktree: " " });
          return null;
        }
        if (cmd === "git_log" || cmd === "git_log_file" || cmd === "git_blame") return [];
        if (cmd === "git_stash_list") return gitStashesMock.map((s) => ({ ...s }));
        if (cmd === "git_stash_save") {
          const { message } = args as unknown as { message: string };
          gitStashesMock.unshift({ index: 0, message: message || "WIP" });
          gitStashesMock.forEach((s, i) => (s.index = i));
          for (const f of gitFiles) Object.assign(f, { index: " ", worktree: " " });
          return gitStashesMock.map((s) => ({ ...s }));
        }
        if (cmd === "git_stash_apply") {
          const { index, pop } = args as unknown as { index: number; pop: boolean };
          if (pop) gitStashesMock.splice(index, 1);
          gitStashesMock.forEach((s, i) => (s.index = i));
          if (gitFiles[0]) Object.assign(gitFiles[0], { worktree: "M" });
          return null;
        }
        if (cmd === "git_stash_drop") {
          const { index } = args as unknown as { index: number };
          gitStashesMock.splice(index, 1);
          gitStashesMock.forEach((s, i) => (s.index = i));
          return null;
        }
        if (cmd === "git_branch_create") {
          const { name } = args as unknown as { name: string };
          for (const b of gitBranchesMock) b.current = false;
          gitBranchesMock.push({ name, current: true });
          return null;
        }
        if (cmd === "git_branch_delete") {
          const { name } = args as unknown as { name: string };
          const at = gitBranchesMock.findIndex((b) => b.name === name);
          if (at < 0) throw "Ветка не найдена";
          if (gitBranchesMock[at].current) throw "Нельзя удалить текущую ветку";
          gitBranchesMock.splice(at, 1);
          return null;
        }
        if (cmd === "git_checkout") {
          const { branch } = args as unknown as { branch: string };
          for (const b of gitBranchesMock) b.current = b.name === branch;
          return null;
        }
        if (cmd === "git_status") {
          return { top: ROOT, branch: "main", ahead: 1, behind: 0, files: gitFiles.map((f) => ({ ...f })), truncated: false };
        }
        if (cmd === "git_show") {
          if (a.path === "README.md") return "# AIDE\n";
          if (a.path === "notes.txt") return a.rev === "index" && find(a.path)?.index === "A" ? "notes\n" : null;
          return code.replace('console.log("hello")', 'console.log("hi")');
        }
        if (cmd === "git_stage") {
          for (const p of a.paths) {
            const f = find(p);
            if (!f) continue;
            if (f.index === "?") Object.assign(f, { index: "A", worktree: " " });
            else if (f.worktree !== " ") Object.assign(f, { index: f.worktree === "D" ? "D" : f.index === "A" ? "A" : "M", worktree: " " });
          }
          return null;
        }
        if (cmd === "git_unstage") {
          for (const p of a.paths) {
            const f = find(p);
            if (!f) continue;
            if (f.index === "A") Object.assign(f, { index: "?", worktree: "?" });
            else if (f.index !== " ") Object.assign(f, { worktree: f.worktree === " " ? f.index : f.worktree, index: " " });
          }
          return null;
        }
        if (cmd === "git_discard") {
          for (const p of a.paths) {
            const f = find(p);
            if (!f || f.index === "?") throw "error: pathspec did not match any file(s) known to git";
            if (f.index === " ") gitFiles.splice(gitFiles.indexOf(f), 1);
            else f.worktree = " ";
          }
          return null;
        }
        if (cmd === "git_commit") {
          if (!String(a.message ?? "").trim()) throw "Введите сообщение коммита";
          for (const f of [...gitFiles]) {
            if (f.index === " " || f.index === "?") continue;
            if (f.worktree === " ") gitFiles.splice(gitFiles.indexOf(f), 1);
            else f.index = " ";
          }
          return "abc1234";
        }
      }
      if (cmd === "dep_audit") {
        // Dev stand-in for src-tauri/src/dep_audit.rs: one known vulnerability of a fake lockfile.
        return {
          npm: JSON.stringify({
            vulnerabilities: {
              "left-pad": {
                name: "left-pad",
                severity: "high",
                range: "<1.3.0",
                via: [{ title: "Prototype pollution", url: "https://example.invalid/1", severity: "high" }],
                fixAvailable: { name: "left-pad", version: "1.3.0" },
              },
            },
          }),
          cargo: null,
          cargo_error: "cargo audit не установлен",
        };
      }
      // Подсессии и разрешения агента в моковом режиме.
      if (cmd === "worktree_list") return [];
      if (cmd === "worktree_commit") return { committed: false, hash: "", files: 0 };
      if (cmd === "respond_permission") return null;
      if (cmd === "git_branch") return "main";
      if (cmd.includes("is_maximized")) return false;
      // Dev stand-in for src-tauri/src/browser_view.rs: tab-less, just an address.
      if (cmd.startsWith("bv_")) {
        void args;
        if (cmd === "bv_tabs") return JSON.stringify({ tabs: [], active: null });
        if (cmd === "bv_info") return null;
        if (cmd === "bv_snapshot") return "Снимок страницы (mock): демо-страница";
        if (cmd === "bv_open" || cmd === "bv_activate" || cmd === "bv_close_tab" || cmd === "bv_bounds" || cmd === "bv_viewport" || cmd === "bv_viewport_get" || cmd === "bv_visible" || cmd === "bv_navigate" || cmd === "bv_action" || cmd === "bv_close") return null;
        if (cmd === "bv_eval") return "[mock] ok";
        if (cmd === "bv_console") return JSON.stringify({ epoch: "mock", total: 0, entries: [] });
        if (cmd === "bv_devtools") return null;
      }
      return null;
    },
  };
}
export {};
