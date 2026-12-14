<div align="center">

<img src="docs/logo.png" width="140" alt="Koordo logo, a gradient letter K">

# Koordo

**A team of AI coding agents that can't just claim "it works".**

[![Latest release](https://img.shields.io/github/v/release/Mil0s7/koordo?label=latest&color=2ea44f)](https://github.com/Mil0s7/koordo/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D4?logo=windows&logoColor=white)](#install)
[![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri%20%2B%20Rust-FFC131?logo=tauri&logoColor=white)](https://tauri.app)
[![License](https://img.shields.io/badge/license-PolyForm%20Shield-blue)](LICENSE.md)
[![Status](https://img.shields.io/badge/status-early%20alpha-orange)](#install)

[![Download for Windows](https://img.shields.io/badge/Download%20for%20Windows-2ea44f?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Mil0s7/koordo/releases/latest)

**[koordo.dev](https://koordo.dev)**

</div>

---

## What is Koordo?

**Koordo is a Windows desktop app that runs Claude Code, Codex, OpenCode and Qwen Code as one team** in a Discord-like window. You write what you want. A coordinator hands the work to a programmer, the app itself runs your project's checks, and a reviewer reads the change before it counts as done.

### At a glance

| | |
|---|---|
| Category | Desktop app that coordinates AI coding agents |
| Agents | Claude Code, Codex CLI, OpenCode, Qwen Code, mixed in one team |
| Quality gate | `typecheck`, `lint`, `test`, `build` run by the app, not by a model |
| Ship | One click to GitHub and Cloudflare, plus a Supabase card |
| Accounts | Your own, through the CLIs. It has no server of its own |
| Platform | Windows 10 / 11 (early alpha) |
| License | [PolyForm Shield 1.0.0](LICENSE.md), source-available |

![Demo with sample data: the programmer writes a shop page, a failing test and a review send it back, then it goes to GitHub and Cloudflare](docs/demo.webp)

*The real app running a demo with stand-in agents and sample data.*

## How the quality loop works

1. The **Coordinator** gives a task to the **Programmer**. When the team has a Programmer, the coordinator cannot write files.
2. When the Programmer changes files, **Koordo runs `typecheck`, `lint`, `test` and `build`** from your `package.json` (and `cargo test` for Rust). No model is asked whether they passed.
3. A failure goes straight back to the Programmer.
4. If everything passes, the **Reviewer** reads the change in a fresh conversation, without write access.
5. After **two fix rounds** Koordo stops and asks you.

## What else it does

- Pick a tool, model and effort for each agent; edit roles and their instructions.
- Ideas, tasks and open questions are filed into `#ideas`, `#build` and `#decisions`.
- Agents keep their conversation between messages, and you see the steps they take.
- Starts your project's dev server inside the app, with its log and a stop button.
- When work is done, **Ready to ship** cards send it to GitHub and deploy it to Cloudflare with one click. Once you are signed in to Cloudflare, the agents also get its MCP tools, which reach your whole account (switch them off in the sidebar). In projects with dependencies the agents also get **Context7** for current library documentation (their queries go to context7.com), and in web projects a browser. Both are on by default; turn them off under **⋯** next to MCP. A **Supabase** card signs you in, connects a project or creates a new one, and gives the agents Supabase tools for that one project.
- Code blocks in the chat have a copy button.
- Paste or drop images into the chat.
- Shows the project's MCP servers (off until you switch them on), skills, and usage limits: Claude and Codex when that data is on your computer, OpenCode Go by asking opencode.ai with your own key.
- English and Polish interface.
- Tells you when a new version is out. On Windows one click installs it and restarts the app; on macOS and Linux it opens the release page.
- Tells you when an agent CLI has an update and runs it for you.

## Install

Download the Windows installer (or the macOS `.dmg`, Apple Silicon or Intel, or the Linux `.deb` / `.AppImage`) from the [latest release](https://github.com/Mil0s7/koordo/releases/latest) and run it. It is not code-signed yet, so Windows SmartScreen may warn on the first run, and on macOS you need to right-click the app and choose Open. On Linux, `chmod +x` the `.AppImage` before running it, or install the `.deb` with `sudo apt install ./koordo_*.deb`.

You need at least one of these, installed and signed in: [Claude Code](https://code.claude.com/docs/en/overview), [Codex CLI](https://github.com/openai/codex), [OpenCode](https://opencode.ai), [Qwen Code](https://github.com/QwenLM/qwen-code). Windows 10 or 11 with WebView2 (already there on Windows 11).

Koordo uses your own accounts through those command-line tools. It has no server of its own.

## Run it from source

You also need [Node.js](https://nodejs.org) 24 or newer and [Rust](https://rustup.rs) with the MSVC build tools.

```bat
git clone https://github.com/Mil0s7/koordo.git
cd koordo
start.bat
```

The first build takes a few minutes. After that the app opens right away.

The default team uses all three tools. If you only have one, right-click an agent to remove it, or right-click the project icon to add another.

## Read this before you use it

- Agents **read and change files** in your project folder and **run commands**.
- **Antigravity runs with `--dangerously-skip-permissions`**: it executes any command without asking and is not sandboxed. Koordo has no window where it could ask you.
- The automatic checks **run code the agents wrote, with your user permissions**. If an agent edits the scripts in `package.json`, Koordo does not run them.
- Use it on projects under version control, so you can undo anything.

## Development

```bat
dev.bat     :: live reload
npm test    :: tests
```

The UI is React (`src/`), the engine is Rust (`src-tauri/src/`). Code comments are in Polish for now.

## License

[PolyForm Shield 1.0.0](LICENSE.md). The source is public and free to use, including for paid work. You may **not** use it to build a product that competes with Koordo. This is source-available, not open source.

The Claude, OpenAI, OpenCode, Qwen, GitHub, Vercel and other logos belong to their owners and only show which tool or service is involved. Koordo is not affiliated with them.
