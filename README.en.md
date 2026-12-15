# AIDE

[Русский](README.md) | **English**

![AIDE logo](public/logo.svg)

**AIDE is a Windows desktop code editor with an AI studio built in** — a coding agent, a visual design canvas, and a crew of twelve roles working together in one window. Built from scratch on Tauri 2, Rust, and React 19. No VS Code fork, no Electron.

![Platform](https://img.shields.io/badge/platform-Windows-0a7bbb)
![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB)
![React](https://img.shields.io/badge/React-19-61DAFB)
![Rust](https://img.shields.io/badge/Rust-stable-orange)
![License](https://img.shields.io/badge/license-MIT-green)
![Version](https://img.shields.io/github/v/release/Abubakr-Sanginov/AIDE)

- **Website:** [aide.victoryapp.online](https://aide.victoryapp.online/)
- **Documentation:** [aide.victoryapp.online/docs](https://aide.victoryapp.online/docs/)
- **Changelog:** [aide.victoryapp.online/changelog](https://aide.victoryapp.online/changelog/)
- **Releases:** [github.com/Abubakr-Sanginov/AIDE/releases](https://github.com/Abubakr-Sanginov/AIDE/releases)

---

## Why AIDE

Most AI coding tools bolt a chat window onto an existing editor. AIDE was designed the other way around: the agent is a first-class part of the workspace, with explicit permissions, checkpoints, and a visible cost and speed for every action.

- **One window for the whole loop:** editor, terminal, Git, language servers, debugger, test runner, security checks, and the agent.
- **Local-first by default:** connect a local model via Ollama or LM Studio and your code never leaves your machine. No telemetry.
- **Permissioned automation:** file writes, shell commands, and network access require approval unless you explicitly enable full access.
- **Built for real projects:** project map and code index, `AGENTS.md` / `CLAUDE.md` rules, reusable agents and commands, test discovery, and structured verification after edits.
- **Extensible through MCP:** one-click presets for Blender, Unity, Unreal Engine, and Godot, plus support for custom MCP servers.

## Three modes, one workspace

- **IDE** — classic code editing: project tree, tabs, terminal, Git, search, LSP, debugger.
- **Vibe** — describe an interface and let the agent build and preview it.
- **Design** — a visual canvas for editing HTML and CSS screens.

## Features

### Editor

- CodeMirror 6 with syntax highlighting for dozens of languages, line numbers, autocomplete, search and replace, multi-cursor, and code folding.
- Node.js debugger: breakpoints, stepping, call stack, variables, and hover evaluation.
- Language Server Protocol support: type hints, diagnostics, go-to-definition, find references, rename, and formatting.
- Built-in viewers for images, PDFs, and fonts.
- Git merge view with one-click accept for conflicting changes.
- Change strips beside line numbers, per-hunk staging and reverting, branch management, and stash support.

### Coding agent

- Reads the project before acting: code map, symbol definitions, and ranked code search.
- Tools for reading and writing files, patch-based edits, code search, project tree, terminal, diagnostics, web search, and skills.
- Permission gates for file writes, commands, and network access; checkpoints let you undo an agent's changes in one click.
- Message queue: send a follow-up while the agent is working, or interrupt and send immediately.
- Background commands: start dev servers or tests in the background and let the agent read their output.
- Slash commands: `/review`, `/commit`, `/init`, `/goal <condition>`, `/cost`, `/doctor`.
- `@file` mentions attach project files (excluding files detected as secrets).
- Model autocomplete (optional; code around the cursor is sent only to the selected provider, never files with secrets).

### Chat and workflow

- Voice input with Whisper on Groq (`Ctrl+Shift+M`; requires your own Groq key).
- Token speed, time to first token, and total duration under every response.
- Optional per-model price configuration to estimate chat costs.
- Export conversations to Markdown.
- Focus mode hides sidebars and panels so only code remains.
- Copy `path/to/file:line` references straight to the clipboard.

### 3D Studio

A dedicated agent mode for Blender, Unity, Unreal Engine, and Godot. AIDE talks to the engines through their MCP servers and shows previews without switching windows.

- Pinned MCP presets: Blender (`mcp-for-blender@2.3.1`), Unity (`mcpforunityserver==10.3.0`), Unreal Engine (`@runreal/unreal-mcp@0.1.4`), Godot (`@coding-solo/godot-mcp@0.1.1`).
- Built-in skills: `3d-studio-workflow`, `blender-bpy`, `unity-scene-csharp`, `unreal-blueprint-cpp`, `godot-gdscript`.
- Inline previews for viewport captures, renders, and 3D models (three.js viewer for `.glb` / `.gltf`).
- Hardened preview pipeline: only PNG, JPEG, WebP, and GIF images are accepted, with file signature and size limits; tool output is treated as data, not instructions.

### Crew

Twelve roles with distinct responsibilities: team lead, design, frontend, backend, QA, DevOps, analyst, lawyer, accountant, marketer, intern, and comedian. Only roles with write access can edit files or run commands; you decide what lands in the code.

### Terminal, Git, and tests

- Real PTY terminal with interactive programs, colors, Ctrl+C, and multiple tabs.
- Git panel with changed files, line-by-line diffs, branches, stash, history, and commits.
- Test panel that detects `npm test` scripts (including Vitest, Jest, Mocha, `node --test`), `cargo test`, `pytest`, and `go test`.
- Structured test results: passed, failed, skipped, duration, filtering, jump to failure, and re-run a single test.
- Runner commands are assembled on the Rust side from a fixed allowlist.

### Security audit

A local project audit panel based on safe-development rules from `AGENTS.md`. Nothing is uploaded; it works offline.

- Detects private keys, cloud and AI-provider tokens, hardcoded passwords, credentials in URLs.
- Flags dangerous calls (`eval`, `innerHTML`, `child_process.exec`, `subprocess(shell=True)`, `os.system`, unsafe YAML/pickle loading, TLS verification disabled, permissive CORS, tokens in `localStorage`).
- Checks configuration: `.env` missing from `.gitignore`, unpinned dependencies, missing lockfiles.
- Findings are grouped by file and risk, secrets are masked in the UI and Markdown reports, and files over 400 KB are skipped.

### Remote control and Android companion

- Control the agent from a phone or another computer: read responses, send messages, and answer permission prompts.
- The local server binds only to `127.0.0.1`; remote access is exposed through a Cloudflare tunnel that you configure yourself.
- Every device must be approved on the desktop; sessions expire, and file/terminal access are separate opt-in toggles.
- Android companion app (thin shell around the remote-control page, `INTERNET` permission only) in `mobile/`.

### Local models and providers

- Ollama and LM Studio auto-discovery with one-click model selection.
- Any OpenAI-compatible local server (llama.cpp, vLLM, etc.).
- Qoder subscription via the official Qoder CLI in ACP mode.
- Puter account sign-in with usage billed to your account.
- Compact agent mode tuned for smaller local models (8K context minimum, 16K+ recommended).

### Updates and privacy

- Signed auto-updates verified against the Tauri public key.
- No telemetry: AIDE sends no usage statistics. Requests go only to the model provider you configure (and to Groq if you use voice input).
- API keys are stored in the Windows Credential Manager, never in project files, logs, or the repository.
- A saved key is bound to its provider URL and is not sent to a different address.

## Requirements

To use the installer:

- Windows 10 or 11, 64-bit
- WebView2 (already present on current Windows builds)

To build from source:

- Node.js 20 or newer
- Rust (stable) and Tauri 2 dependencies for Windows (Microsoft C++ Build Tools, WebView2)

To use the agent, connect a model provider or run a local model server such as Ollama.

## Installation

### Installer

1. Download `AIDE_<version>_x64-setup.exe` from the [website](https://aide.victoryapp.online/#start) or [GitHub Releases](https://github.com/Abubakr-Sanginov/AIDE/releases).
2. Run the installer.
3. Windows SmartScreen may warn because the installer is not signed with a paid code-signing certificate; app updates themselves are cryptographically signed and verified.

### Build from source

```bash
git clone https://github.com/Abubakr-Sanginov/AIDE.git
cd AIDE
npm install
npm run tauri dev      # development with hot reload
npm run tauri build    # build NSIS and MSI installers
```

### First run

1. Open a project folder with `Ctrl+O`.
2. Configure a model provider in Settings (the API key is stored in Windows Credential Manager).
3. Or open **Settings → Local Models** to auto-detect Ollama or LM Studio.
4. Describe your task in the chat panel on the right.

## Project configuration

- **`AGENTS.md` or `CLAUDE.md`** in the project root gives the agent project rules.
- **`.aide/commands/<name>.md`** defines custom chat commands, available as `/<name>`.
- **`.aide/agents/<name>.md`** defines reusable helper roles.
- **`.aide/checks.json`** defines project verification commands.
- **Hooks** live in `%APPDATA%\dev.aide.app\hooks.json`, never in the project folder.
- **Isolated subsessions** run helpers in separate Git worktrees on `aide/sub-...` branches.

## Development checks

```bash
npx tsc --noEmit    # TypeScript types
npm test            # Node test runner
npm run build       # frontend production build

cd src-tauri
cargo test --lib --locked   # Rust tests
```

CI runs the frontend checks, Windows Rust tests, and informational Rust jobs on other platforms.

## Project structure

```
src/            React frontend (features, stores, API bindings, UI shell)
src-tauri/      Rust backend (fs, terminal, git, LSP, index, agent, MCP, tests, security)
src-tauri/exthost/  Extension host
mobile/         Android companion app
site/           Marketing site and documentation (11 languages)
tests/          Node test runner suites
```

## Status

AIDE is an early-stage project under active development. Windows is the primary supported platform; features and interfaces may change between releases. Issues and pull requests are welcome.

## License

[MIT](LICENSE)
