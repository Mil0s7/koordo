# Remote work: local and online

## Goal

Chat with the agents from a phone: read the chat, write messages, answer their questions,
pick how deep a review should be, and stop the work. Not in this version: images, terminal,
files, push notifications.

## The same app, in a browser

- The computer serves its own React build; `src/web.ts` stands in for Tauri in the browser.
- On a wide screen it looks like the desktop window. On a narrow one it shows one screen at a time:
  projects and channels, chat, team.
- The browser can read what the window draws and do four things: `send`, `answer`, `review`, `stop`.
  Everything else is view only.
- The app validates every call (`parseCall` in `src/state.ts`) before acting on it.

## Local (same Wi-Fi), built first

- A small HTTP server in Rust (`src-tauri/src/lan.rs`), bound to the LAN address only.
- `GET /state` returns the latest snapshot, `POST /read` runs an allowed read for a project folder,
  `POST /call` passes a call to the app; other `GET`s serve the app's files.
- A random key travels in the link fragment (QR code); `/state`, `/read` and `/call` need it in the `X-Key` header.
- Off by default and after every restart.
- Known limit: plain HTTP, so someone on the same network could capture the key. The app says so.

## Online, built second

- The existing private Supabase channel also receives calls; stale and repeated ones are dropped,
  as in Bocian's `remoteBridge.ts`.
- The same app is published at `koordo.dev/remote` behind the account login.
- Publishing it is confirmed with the owner separately.
