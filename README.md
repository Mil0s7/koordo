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
| Agents | Claude Code, Codex CLI, OpenCode, Qwen Code, Antigravity, Cursor CLI, and local Ollama or llama.cpp models (run through OpenCode or Qwen Code, your choice per agent; OpenCode Go models have the same choice), mixed in one team |
| Quality gate | `typecheck`, `lint`, `test`, `build` run by the app, not by a model |
| Ship | One click to GitHub or GitLab and to Cloudflare, plus a Supabase card |
| Remote | Work from your phone or another computer on the same network |
| Accounts | Your own, through the CLIs. A Koordo account is optional |
| Platform | Windows 10 / 11, macOS, Linux (early alpha) |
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
- Ideas, tasks and open questions are filed into the ideas, build and decisions channels.
- Agents keep their conversation between messages, and you see the steps they take.
- **Subagents**: turn them on for an agent in its right-click menu and it can start its own helpers. Each one shows up under the agent's steps with its name, what it is doing and how long it has worked. They are off by default because they use up more of your limit. Antigravity and Cursor have no switch for them, so there they are always on. In Qwen Code its own `auto` check decides whether a helper may start.
- Starts your project's dev server inside the app, with its log and a stop button.
- When work is done, **Ready to ship** cards send it to GitHub or GitLab (gitlab.com, through the official `glab` CLI) and deploy it to Cloudflare with one click. Once you are signed in to Cloudflare, the agents also get its MCP tools, which reach your whole account (switch them off in the sidebar). In projects with dependencies the agents also get **Context7** for current library documentation (their queries go to context7.com), and in web projects a browser. Both are on by default; turn them off under **⋯** next to MCP. A **Supabase** card signs you in, connects a project or creates a new one, and gives the agents Supabase tools for that one project. A **Stripe** card signs you in through your browser. The agents can then do whatever you allow on the Stripe page, so choose a sandbox there. Signing in to Stripe again disconnects your other projects.
- **Sign-in e-mails for Supabase** (Windows): without its own SMTP a Supabase project sends e-mail only to its team. The Supabase card connects Resend and your domain and turns sending on. The key goes straight from Resend to Supabase; agents never see it.
- **Google Cloud CLI** is optional. Install [gcloud](https://cloud.google.com/sdk/docs/install) and Node.js 20+ with npx, then restart Koordo. In MCP, choose Google Cloud, sign in, save a default project ID and switch the server on. The [official MCP server](https://github.com/googleapis/gcloud-mcp) uses the active gcloud account. Agents can change resources and incur costs across projects accessible to that account. The selected ID sets a default for this folder without changing the global gcloud project. Read-only roles do not get this server.
- An **AWS Amplify** card signs you in with the AWS CLI (2.32 or newer) in your browser, connects one Amplify app and branch, starts a build from its repository and shows the result. The sign-in goes to a separate `koordo` profile and lasts up to 12 hours; until you use it, the card reads your default AWS profile. Agent access is off until you turn it on: the [official AWS MCP server](https://github.com/aws/mcp-proxy-for-aws) needs uv and reaches your whole AWS account, so agents can change other resources and incur costs. Read-only roles do not get this server. Create new Amplify apps in the AWS console.
- Recognizes **Firebase** projects (`firebase.json` or `.firebaserc`) and lets agents read and change Firestore and Data Connect data, and read security rules, function logs and Remote Config. Roles without write access can only read. Deploying, deleting databases, Auth users and push messages are left out. It uses your Firebase CLI sign-in (`npx firebase-tools login`), which covers your whole Google account: agents are told to stay in this project, but nothing enforces it.
- Recognizes **Shopify** apps, themes and Hydrogen stores and gives the agents Shopify's own documentation and code validation tools. They need no sign-in and have no access to your store. Documentation searches go to shopify.dev; Koordo turns off the server's usage statistics.
- Projects on GitHub get a github channel with their open issues. **Fix** hands an issue to the team, and the change goes through the same checks and review.
- Shows running GitHub Actions live in the chat, step by step, wherever they were started.
- Code blocks in the chat have a copy button.
- Paste or drop images into the chat.
- **Usage and cost** in Settings: tokens per day and per model for the last 30 days, and what they would cost at public API prices. It is counted on your computer from the logs Claude Code, Codex, OpenCode and Qwen Code keep there; only the price list is downloaded, from models.dev.
- Shows the project's MCP servers, skills, and usage limits: Codex from its logs on your computer, Claude by asking Anthropic with your Claude Code sign-in (Windows and Linux; the token is sent only to api.anthropic.com), OpenCode Go by asking opencode.ai with your own key. MCP servers from the project's own files are off until you switch them on. Servers for services connected to the project (Sentry, GitHub in read-only mode, Supabase, Resend, Stripe, Railway, the Shopify docs server in Shopify projects, Firebase in Firebase projects, and Cloudflare where the project uses it) are on until you switch them off, and agents can use all of their tools.
- English, Polish and Spanish interface, with plum (default), dark, gray and light themes.
- Tells you when a new version is out. One click installs it and restarts the app; the Linux `.deb` asks for your password first.
- Tells you when an agent CLI has an update and runs it for you.
- **Settings → Agents** installs any supported agent and signs you in to it. Each agent runs its own sign-in and keeps its keys in its own files; Koordo does not store them. Qwen Code finishes its sign-in in a terminal window.

## Shared project memory

Open the project menu (**…** next to the project name), then **Project memory**, and turn it on. This setting starts off for each project. Review the project folder first. Koordo reads and updates Markdown files there and sends short excerpts to the configured agents. This adds prompt tokens without a separate AI call.

| Channel | File | What is shared |
| --- | --- | --- |
| Ideas | IDEAS.md | Markdown checklists. |
| Build | PROGRESS.md | Tasks as checkboxes, and verified work with its result in a progress table. The conversation stays in Koordo. STATUS.md from older versions is no longer used; you can delete it. |
| (no channel) | KNOWLEDGE.md | Lasting facts agents learned about the project, one `topic: fact` per line. You can edit it. |
| Decisions | DECISIONS.md | Open questions as checklist items and answers in a decision table. Only answered decisions enter agent context. |

Agents save facts as they work: a programmer's facts are kept only after the change is merged, and a new fact replaces the old one with the same topic. Values that look like keys or passwords are dropped. **Learn the project** in the same menu asks one agent to read the project and fill KNOWLEDGE.md; it uses that agent's tokens. A continuing conversation gets the excerpt again only when it changed.

Koordo also reads AGENTS.md and creates a short index if it is missing. Existing instructions stay untouched. Coordinators receive recent ideas too. Reviewers receive a shorter task list.

Koordo checks memory files when the app regains focus and every ten seconds while the project is idle. A conflict or error appears below the channels. After a conflict, review the files and channels before retrying or discarding conflicting channel edits. Each file is saved separately. Use regular UTF-8 files up to 1 MiB each.

Disabling sync leaves files and imported notes in place. Koordo skips new files marked `<!-- koordo:memory -->` during automatic Git staging. Existing project files remain subject to normal Git and deployment rules. Review them before sharing.

## Work from your phone or another computer

Click the phone icon, choose **Locally** and scan the QR code on the same trusted Wi-Fi. Koordo generates a self-signed HTTPS certificate for each session. Before proceeding, compare the full SHA-256 certificate fingerprint shown by your browser with the one in Koordo. If your device cannot display it or it differs, do not connect. Never install a root certificate for this feature. The computer must stay on with Koordo open.

- It is off until you switch it on, and again after a restart.
- **Keep the link private.** Its holder can see shared state and send tasks to agents with their existing permissions. Turn off local access to revoke the link. Turning it back on creates a new key and certificate.
- The LAN and online interfaces accept text chat, decision replies, stopping work, language selection, dismissing suggestions and selected status queries for open projects. Manage attachments, project configuration, reviews and deployments on the computer.
- Signing in to GitHub, Cloudflare and other services opens a browser window on the computer, so do that there.

**Credential storage.** On Windows, Koordo protects Resend and Stripe data and the desktop Supabase remote session with [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata). Windows Credential Manager holds separate protection secrets for Koordo/Resend, Koordo/Stripe and Koordo/Remote. The encrypted data remains in `resend.json`, `stripe-login.json` and WebView storage. Migration runs on startup for Resend and on session access for Supabase. Keep the Windows profile and credential entries intact. Older versions cannot read migrated data. On macOS and Linux the same data is encrypted with AES-256-GCM and its keys are in the macOS Keychain or, through `secret-tool`, in the Linux keyring. On Linux without a keyring or `secret-tool` (package `libsecret-tools`), the files stay unencrypted and only your user can read them. The browser site's login, project environment files, chat history and third-party CLI credentials are separate.

**Koordo account (optional).** Settings → Account signs you in with an e-mail and password on the Koordo project in Supabase, also in a copy cloned from GitHub. The address and key in the code are public by design; access is limited by the database rules. Koordo works without an account.

**From anywhere (experimental).** Sign in under Settings → Account and turn on browser access there. To use your own Supabase project instead: run [`docs/remote.sql`](docs/remote.sql) in it, put `{"url": "https://<project>.supabase.co", "anonKey": "<public anon key>"}` in `remote.json` next to `koordo.json`, build the web version with `npm run build:site`, and serve `dist-site/` at `/remote/` on a site whose sign-in page is `/login` and uses the same Supabase project. Only your signed-in account can reach your computer.

## Friends

In the desktop app, sign in and open Settings → Account → Friends. Pick a permanent username and share it with someone you know. Enter their username to send a request. Reopen Account or click Refresh to see incoming requests. Only the recipient can accept. Either person can remove a friendship. Friends cannot access your projects or control your computer.

For server setup, run [friends.sql](docs/friends.sql) once in the Supabase SQL editor for the project configured in `remote.json`. Browser access can stay off. To test the migration locally with three simulated accounts, run `npm ci --prefix friends-test` and then `node friends-test/test.mjs`.

## Install

Download the Windows installer (or the macOS `.dmg`, Apple Silicon or Intel, or the Linux `.deb` / `.AppImage`) from the [latest release](https://github.com/Mil0s7/koordo/releases/latest) and run it. It is not code-signed yet, so Windows SmartScreen may warn on the first run, and on macOS you need to right-click the app and choose Open. On Linux, `chmod +x` the `.AppImage` before running it, or install the `.deb` with `sudo apt install ./koordo_*.deb`.

You need at least one of these, installed and signed in: [Claude Code](https://code.claude.com/docs/en/overview), [Codex CLI](https://github.com/openai/codex), [OpenCode](https://opencode.ai), [Qwen Code](https://github.com/QwenLM/qwen-code). Windows 10 or 11 with WebView2 (already there on Windows 11).

Koordo uses your own accounts through those command-line tools. The optional remote access is served by your own computer, or goes through Supabase: the Koordo project by default, or one you set up.

## Run it from source

You also need [Node.js](https://nodejs.org) 24 or newer and [Rust](https://rustup.rs) with the MSVC build tools.

```bat
git clone https://github.com/Mil0s7/koordo.git
cd koordo
start.bat
```

On macOS and Linux (experimental) run `./start.sh` instead of `start.bat`. It needs the [Tauri system libraries](https://tauri.app/start/prerequisites/) instead of the MSVC build tools.

The first build takes a few minutes. After that the app opens right away. When the branch you cloned gets new commits, the app offers to update: it pulls them and rebuilds itself.

The default team uses all three tools. If you only have one, right-click an agent to remove it, or right-click the project icon to add another.

## Read this before you use it

- Agents **read and change files** in your project folder and **run commands**.
- **Antigravity runs with `--dangerously-skip-permissions`**: it executes any command without asking and is not sandboxed. Koordo has no window where it could ask you. Roles without write access run it in plan mode with its file-writing tool blocked, because its subagents do not follow plan mode; a shell command run by such a subagent is not blocked.
- **Cursor runs with `--force`** for the same reason: it executes commands without asking. Roles without write access, such as the Reviewer, run it in its read-only plan mode instead.
- The automatic checks **run code the agents wrote, with your user permissions**. If an agent writes scripts in `package.json` other than plain framework commands, Koordo runs them only after you click **Check now**. Work whose code was not checked is never merged by itself.
- Use it on projects under version control, so you can undo anything.

## Development

Run `npm run frontend:map` to rebuild the interactive UI preview in `docs/frontend-map.html`. Open the file locally. The preview uses the app's React components with simulated projects and services. Edit scenes in `docs/preview/`.

Run `npm run frontend:check` to test the interface in that preview (needs Google Chrome or Edge; nothing leaves your computer). It covers every integration state, keyboard behaviour, and the main screens in four themes and three window sizes, with axe and screenshots in `node_modules/.cache/koordo-preview/`. Run one part with `npm run frontend:check -- states`, `behaviour` or `screens`. Accessibility problems that are already known are listed in `docs/preview/known-issues.json`; a run fails when there are more. After fixing some, save the lower numbers with `npm run frontend:check -- screens accept`. The preview does not test the Rust engine or the real window.

```bat
dev.bat     :: live reload
npm test    :: tests
```

The UI is React (`src/`), the engine is Rust (`src-tauri/src/`). Code comments are in Polish for now.

## License

[PolyForm Shield 1.0.0](LICENSE.md). The source is public and free to use, including for paid work. You may **not** use it to build a product that competes with Koordo. This is source-available, not open source.

The Claude, OpenAI, OpenCode, Qwen, GitHub, Vercel and other logos belong to their owners and only show which tool or service is involved. Koordo is not affiliated with them.
